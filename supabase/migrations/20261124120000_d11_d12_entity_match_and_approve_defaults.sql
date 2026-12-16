-- D11 (#77) and D12 (#78): the duplicate "European Central Bank" entity, and
-- hot-article claims approved with no date, no source short_id, and no
-- entity jurisdiction.
--
-- Code:
-- - entity_match_key folds a trailing bracket acronym, so "European Central
--   Bank" matches the alias "European Central Bank (ECB)". resolve_draft_entity
--   tries it after the exact key and the acronym, before the near match.
-- - admin_match_entity lets the hot-article form propose the existing entity.
-- - A new entity takes the jurisdiction the form sends. Without one, the D7
--   kind rule fills EU or International, and other kinds stay null.
-- - On approve, a source with no short_id takes the next free S number. It
--   is taken under an advisory lock, so two approvals at once get two
--   numbers. A claim with no date takes its source publication_date: a full
--   day goes to published_at, a year or a year and month goes to
--   relationship_date. This is the D6 rule.
--
-- Data: apply_d11_d12_fix() looks rows up by name or full id, raises when a
-- row it needs is missing, and is a no-op on a second run. On a database
-- that has none of the 23 Nov rows (the local workbook) it does nothing.
-- review_status, legal_state, body, relation_label, rights_class, and
-- last_verified_at are not written. guard_reviewed_row triggers and
-- claim_sources_guard are disabled only for the write. The function is
-- dropped at the end.
--
-- This file does not connect to the hosted project.

create or replace function public.entity_match_key(p_name text)
returns text
language sql
immutable
parallel safe
set search_path = pg_catalog, public
as $$
  select public.normalize_entity_name(
    case
      when public.entity_bracket_acronym(p_name) is null then p_name
      else regexp_replace(
        regexp_replace(btrim(p_name), '[[:space:]]+', ' ', 'g'),
        '[[:space:]]+\([^()]*\)$',
        ''
      )
    end
  );
$$;

comment on function public.entity_match_key(text) is
  'normalize_entity_name after one trailing bracket acronym is removed. "European Central Bank (ECB)" and "european  central bank" share a key.';

revoke all on function public.entity_match_key(text) from public;
grant execute on function public.entity_match_key(text) to ingest, authenticated, reviewer;


create or replace function public.entity_key_match_ids(p_name text)
returns uuid[]
language sql
stable
set search_path = pg_catalog, public
as $$
  select coalesce(array_agg(distinct hit.id), array[]::uuid[])
  from (
    select e.id
    from public.entities e
    where e.review_status <> 'rejected'
      and public.entity_match_key(e.name) = public.entity_match_key(p_name)
    union
    select e.id
    from public.entity_aliases a
    join public.entities e on e.id = a.entity_id
    where e.review_status <> 'rejected'
      and public.entity_match_key(a.alias) = public.entity_match_key(p_name)
  ) hit
  where coalesce(public.entity_match_key(p_name), '') <> '';
$$;

comment on function public.entity_key_match_ids(text) is
  'Non-rejected entities whose name or alias has the same entity_match_key as this name.';

revoke all on function public.entity_key_match_ids(text) from public;
grant execute on function public.entity_key_match_ids(text) to ingest, authenticated;


create or replace function public.default_entity_jurisdiction(p_kind text)
returns text
language sql
immutable
set search_path = pg_catalog, public
as $$
  select case public.canonical_entity_kind(p_kind)
    when 'EU institution' then 'EU'
    when 'Eurosystem project' then 'EU'
    when 'EU digital infrastructure' then 'EU'
    when 'International body' then 'International'
    else null
  end;
$$;

comment on function public.default_entity_jurisdiction(text) is
  'The D7 jurisdiction a kind implies on its own: EU for EU institutions, Eurosystem projects, and EU digital infrastructure, International for international bodies. Null for every other kind, because a country is not guessed.';

revoke all on function public.default_entity_jurisdiction(text) from public;
grant execute on function public.default_entity_jurisdiction(text) to ingest, authenticated, reviewer;


drop function if exists public.resolve_draft_entity(text, text, uuid);

create or replace function public.resolve_draft_entity(
  p_name text,
  p_kind text,
  p_id uuid default null,
  p_jurisdiction text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $resolve$
declare
  active_role text;
  is_super boolean := false;
  owns_entities boolean := false;
  clean_name text;
  clean_kind text;
  clean_jurisdiction text;
  norm_key text;
  match_ids uuid[];
  acronym text;
  acronym_ids uuid[];
  key_ids uuid[];
  near_ids uuid[];
  matched_id uuid;
  canonical text;
  mapped_kind text;
begin
  active_role := current_setting('role', true);

  select r.rolsuper, c.relowner = r.oid
  into is_super, owns_entities
  from pg_catalog.pg_roles r
  join pg_catalog.pg_class c on c.relname = 'entities'
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where r.rolname = session_user;

  if active_role = 'ingest' then
    null;
  elsif active_role = 'authenticated' and console.is_console_admin() then
    null;
  elsif coalesce(active_role, 'none') in ('none', '')
        and (coalesce(is_super, false) or coalesce(owns_entities, false))
  then
    null;
  else
    raise exception 'entity resolve is not allowed for this role'
      using errcode = '42501';
  end if;

  clean_name := nullif(
    regexp_replace(btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_kind := nullif(
    regexp_replace(btrim(coalesce(p_kind, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_jurisdiction := nullif(
    regexp_replace(btrim(coalesce(p_jurisdiction, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );

  if clean_name is null then
    raise exception 'an entity name is required'
      using errcode = '55000';
  end if;

  if length(clean_name) > 200 then
    raise exception 'an entity name is too long'
      using errcode = '55000';
  end if;

  if clean_kind is null or length(clean_kind) > 80 then
    raise exception 'an entity kind is required'
      using errcode = '55000';
  end if;

  if clean_jurisdiction is not null and length(clean_jurisdiction) > 80 then
    raise exception 'an entity jurisdiction is too long'
      using errcode = '55000';
  end if;

  norm_key := public.normalize_entity_name(clean_name);
  if norm_key is null or norm_key = '' then
    raise exception 'an entity name is required'
      using errcode = '55000';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('dlt.resolve_draft_entity', 0)
  );

  select coalesce(array_agg(distinct hit.id), array[]::uuid[])
  into match_ids
  from (
    select e.id
    from public.entities e
    where e.review_status <> 'rejected'
      and public.normalize_entity_name(e.name) = norm_key
    union
    select e.id
    from public.entity_aliases a
    join public.entities e on e.id = a.entity_id
    where e.review_status <> 'rejected'
      and public.normalize_entity_name(a.alias) = norm_key
  ) hit;

  matched_id := null;
  if coalesce(array_length(match_ids, 1), 0) = 1 then
    matched_id := match_ids[1];
  elsif coalesce(array_length(match_ids, 1), 0) = 0 then
    acronym := public.entity_bracket_acronym(clean_name);
    if acronym is not null then
      select coalesce(array_agg(distinct hit.id), array[]::uuid[])
      into acronym_ids
      from (
        select e.id
        from public.entities e
        where e.review_status <> 'rejected'
          and public.normalize_entity_name(e.name) = public.normalize_entity_name(acronym)
        union
        select e.id
        from public.entity_aliases a
        join public.entities e on e.id = a.entity_id
        where e.review_status <> 'rejected'
          and public.normalize_entity_name(a.alias) = public.normalize_entity_name(acronym)
      ) hit;

      if coalesce(array_length(acronym_ids, 1), 0) = 1 then
        matched_id := acronym_ids[1];
      elsif coalesce(array_length(acronym_ids, 1), 0) > 1 then
        raise exception 'ambiguous entity acronym'
          using errcode = '55000';
      end if;
    end if;

    if matched_id is null then
      key_ids := public.entity_key_match_ids(clean_name);
      if coalesce(array_length(key_ids, 1), 0) = 1 then
        matched_id := key_ids[1];
      elsif coalesce(array_length(key_ids, 1), 0) > 1 then
        raise exception 'ambiguous entity match'
          using errcode = '55000';
      end if;
    end if;

    if matched_id is null then
      near_ids := public.entity_near_match_ids(clean_name);
      if coalesce(array_length(near_ids, 1), 0) = 1 then
        raise exception 'near entity match'
          using errcode = '55000';
      elsif coalesce(array_length(near_ids, 1), 0) > 1 then
        raise exception 'ambiguous entity near match'
          using errcode = '55000';
      end if;
    end if;
  end if;

  if matched_id is not null then
    perform 1
    from public.entities
    where id = matched_id
    for update;

    select e.name into canonical
    from public.entities e
    where e.id = matched_id;

    if regexp_replace(btrim(canonical), '[[:space:]]+', ' ', 'g')
         is distinct from clean_name
       and not exists (
         select 1
         from public.entity_aliases a
         where public.normalize_entity_name(a.alias) = norm_key
       )
    then
      insert into public.entity_aliases (entity_id, alias)
      values (matched_id, clean_name);
    end if;

    return matched_id;
  end if;

  mapped_kind := public.canonical_entity_kind(clean_kind);
  if active_role = 'ingest' and mapped_kind is null then
    raise exception 'unknown entity kind'
      using errcode = '55000';
  end if;
  if mapped_kind is not null then
    clean_kind := mapped_kind;
  end if;

  insert into public.entities (id, kind, name, jurisdiction)
  values (
    coalesce(p_id, gen_random_uuid()),
    clean_kind,
    clean_name,
    coalesce(clean_jurisdiction, public.default_entity_jurisdiction(clean_kind))
  )
  returning id into matched_id;

  return matched_id;
end;
$resolve$;

comment on function public.resolve_draft_entity(text, text, uuid, text) is
  'Reuses one non-rejected entity when the normalized name, an alias, a unique bracket acronym, or the entity_match_key (a trailing bracket acronym folded) matches. A near name or, for ingest, an unknown kind is not inserted. A new entity takes p_jurisdiction, or the D7 kind default. Does not change an existing name, kind, description, or jurisdiction.';

revoke all on function public.resolve_draft_entity(text, text, uuid, text) from public;
grant execute on function public.resolve_draft_entity(text, text, uuid, text) to ingest, authenticated;
revoke all on function public.resolve_draft_entity(text, text, uuid, text) from anon, reviewer;


create or replace function public.admin_match_entity(p_name text)
returns table (id uuid, name text, kind text, jurisdiction text)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  clean_name text;
  hits uuid[];
  acronym text;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  clean_name := regexp_replace(btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g');
  if clean_name = '' or coalesce(public.normalize_entity_name(clean_name), '') = '' then
    return;
  end if;

  select coalesce(array_agg(distinct hit.id), array[]::uuid[])
  into hits
  from (
    select e.id
    from public.entities e
    where e.review_status <> 'rejected'
      and public.normalize_entity_name(e.name) = public.normalize_entity_name(clean_name)
    union
    select e.id
    from public.entity_aliases a
    join public.entities e on e.id = a.entity_id
    where e.review_status <> 'rejected'
      and public.normalize_entity_name(a.alias) = public.normalize_entity_name(clean_name)
  ) hit;

  if coalesce(array_length(hits, 1), 0) = 0 then
    acronym := public.entity_bracket_acronym(clean_name);
    if acronym is not null then
      select coalesce(array_agg(distinct hit.id), array[]::uuid[])
      into hits
      from (
        select e.id
        from public.entities e
        where e.review_status <> 'rejected'
          and public.normalize_entity_name(e.name) = public.normalize_entity_name(acronym)
        union
        select e.id
        from public.entity_aliases a
        join public.entities e on e.id = a.entity_id
        where e.review_status <> 'rejected'
          and public.normalize_entity_name(a.alias) = public.normalize_entity_name(acronym)
      ) hit;
    end if;
  end if;

  if coalesce(array_length(hits, 1), 0) = 0 then
    hits := public.entity_key_match_ids(clean_name);
  end if;

  if coalesce(array_length(hits, 1), 0) <> 1 then
    return;
  end if;

  return query
  select e.id, e.name, e.kind, e.jurisdiction
  from public.entities e
  where e.id = hits[1];
end;
$$;

comment on function public.admin_match_entity(text) is
  'The one existing entity resolve_draft_entity would reuse for this name, or no row when none or more than one matches. Read only. Admin only.';

revoke all on function public.admin_match_entity(text) from public, anon, ingest, reviewer;
grant execute on function public.admin_match_entity(text) to authenticated;


drop function if exists public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text, text
);

create or replace function public.admin_insert_draft(
  p_url text,
  p_title text,
  p_relation text,
  p_legal_state legal_state,
  p_body text,
  p_locator text,
  p_from_entity_name text default null,
  p_from_entity_kind text default null,
  p_to_entity_name text default null,
  p_to_entity_kind text default null,
  p_publication_date text default null,
  p_from_entity_jurisdiction text default null,
  p_to_entity_jurisdiction text default null
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  new_source_id uuid;
  new_claim_id uuid;
  from_id uuid;
  to_id uuid;
  clean_url text;
  clean_title text;
  clean_relation text;
  clean_body text;
  clean_locator text;
  clean_from text;
  clean_from_kind text;
  clean_to text;
  clean_to_kind text;
  clean_date text;
  clean_from_jurisdiction text;
  clean_to_jurisdiction text;
  relation_problem text;
  existing_status review_status;
  existing_claim uuid;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  clean_url := btrim(p_url);
  clean_title := nullif(
    regexp_replace(btrim(coalesce(p_title, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_relation := regexp_replace(btrim(coalesce(p_relation, '')), '[[:space:]]+', ' ', 'g');
  clean_body := btrim(p_body);
  clean_locator := btrim(p_locator);
  clean_from := nullif(
    regexp_replace(btrim(coalesce(p_from_entity_name, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_to := nullif(
    regexp_replace(btrim(coalesce(p_to_entity_name, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_from_kind := nullif(
    regexp_replace(btrim(coalesce(p_from_entity_kind, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_to_kind := nullif(
    regexp_replace(btrim(coalesce(p_to_entity_kind, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_from_jurisdiction := nullif(
    regexp_replace(btrim(coalesce(p_from_entity_jurisdiction, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_to_jurisdiction := nullif(
    regexp_replace(btrim(coalesce(p_to_entity_jurisdiction, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );

  if clean_url is null or clean_url !~* '^https://' then
    raise exception 'a source URL must be https'
      using errcode = '55000';
  end if;

  if clean_url ~ '://[^/?#]*@' then
    raise exception 'a source URL must not include a password'
      using errcode = '55000';
  end if;

  if length(clean_url) > 2000 then
    raise exception 'a source URL is too long'
      using errcode = '55000';
  end if;

  if not public.source_url_is_english(clean_url) then
    raise exception 'a source URL must be the English page'
      using errcode = '55000';
  end if;

  relation_problem := public.draft_relation_problem(clean_relation, clean_from, clean_to);
  if relation_problem is not null then
    raise exception 'The word "%" cannot be in the relation. Nothing was saved.', relation_problem
      using errcode = '55000';
  end if;

  if clean_relation = '' then
    raise exception 'a draft relation must be a short verb phrase for the document'
      using errcode = '55000';
  end if;

  if p_legal_state is null then
    raise exception 'a draft claim needs a legal_state'
      using errcode = '55000';
  end if;

  if clean_body is null or length(clean_body) = 0 or length(clean_body) > 4000 then
    raise exception 'a draft claim needs a body'
      using errcode = '55000';
  end if;

  if clean_locator is null or length(clean_locator) = 0 or length(clean_locator) > 500 then
    raise exception 'a draft claim needs a quote_or_locator'
      using errcode = '55000';
  end if;

  if clean_title is not null and (
    length(clean_title) > 300
    or lower(clean_title) in ('untitled', '(none)', 'none')
    or right(clean_title, 1) in ('.', '!', '?')
    or lower(clean_title) = lower(clean_relation)
  ) then
    raise exception 'a source title must be the document title'
      using errcode = '55000';
  end if;

  if clean_from is null
     or clean_to is null
     or clean_from_kind is null
     or clean_to_kind is null
     or public.normalize_entity_name(clean_from) = public.normalize_entity_name(clean_to)
     or length(clean_from) > 200
     or length(clean_to) > 200
     or length(clean_from_kind) > 80
     or length(clean_to_kind) > 80
     or length(coalesce(clean_from_jurisdiction, '')) > 80
     or length(coalesce(clean_to_jurisdiction, '')) > 80
  then
    raise exception 'a draft claim needs both parties'
      using errcode = '55000';
  end if;

  clean_date := nullif(btrim(coalesce(p_publication_date, '')), '');
  if clean_date is not null
     and clean_date !~ '^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$' then
    raise exception 'a publication date must be a year, a year and month, or a full day'
      using errcode = '55000';
  end if;

  select s.review_status, c.id
  into existing_status, existing_claim
  from sources s
  left join claim_sources cs on cs.source_id = s.id
  left join claims c on c.id = cs.claim_id and c.review_status <> 'rejected'
  where s.url_normalized = public.normalize_source_url(clean_url)
    and s.review_status <> 'rejected'
  order by case when s.review_status = 'approved' then 0 else 1 end,
           c.created_at desc nulls last
  limit 1;

  if existing_status is not null then
    if existing_status = 'approved' and existing_claim is not null then
      raise exception 'This URL is already confirmed. Open /confirmed/%. Nothing was saved.', existing_claim
        using errcode = '55000';
    elsif existing_claim is not null then
      raise exception 'This URL already has an open draft. Open /drafts/%. Nothing was saved.', existing_claim
        using errcode = '55000';
    else
      raise exception 'This URL is already stored. Nothing was saved.'
        using errcode = '55000';
    end if;
  end if;

  insert into sources (url, url_normalized, title, publisher, publication_date)
  values (
    clean_url,
    public.normalize_source_url(clean_url),
    clean_title,
    clean_from,
    clean_date
  )
  returning id into new_source_id;

  from_id := public.resolve_draft_entity(clean_from, clean_from_kind, null, clean_from_jurisdiction);
  to_id := public.resolve_draft_entity(clean_to, clean_to_kind, null, clean_to_jurisdiction);

  if from_id = to_id then
    raise exception 'a draft claim needs both parties'
      using errcode = '55000';
  end if;

  insert into claims (
    claim_key,
    version,
    from_entity_id,
    to_entity_id,
    relation_label,
    legal_state,
    body
  )
  values (
    'manual-' || new_source_id::text,
    1,
    from_id,
    to_id,
    clean_relation,
    p_legal_state,
    clean_body
  )
  returning id into new_claim_id;

  insert into claim_sources (claim_id, source_id, quote_or_locator)
  values (new_claim_id, new_source_id, clean_locator);

  return new_claim_id;
end;
$$;

comment on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text, text, text, text
) is
  'Inserts one draft source and one draft claim. Refuses a url_normalized that already has a non-rejected source. Stores the publisher on the source, and a publication date when one was extracted. Reuses the entity resolve_draft_entity matches, and stores a different spelling as an alias. A new entity takes the jurisdiction passed for that party. Does not change an existing entity. Does not set rights_class, review_status, or last_verified_at. Does not approve and does not update an existing claim.';

revoke all on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text, text, text, text
) from public;

grant execute on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text, text, text, text
) to authenticated;

revoke all on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text, text, text, text
) from anon, ingest, reviewer;

create or replace function public.next_source_short_id()
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  top bigint;
begin
  -- Held to the end of the transaction, so a second approval waits and then
  -- reads the number the first one stored.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('dlt.next_source_short_id', 0)
  );

  select max(substring(s.short_id from 2)::bigint)
  into top
  from public.sources s
  where s.short_id ~ '^S[0-9]{1,18}$';

  return 'S' || (coalesce(top, 0) + 1)::text;
end;
$$;

comment on function public.next_source_short_id() is
  'The S number after the highest one any source uses, rejected rows included. An advisory lock keeps two approvals in parallel from taking the same number.';

revoke all on function public.next_source_short_id() from public, anon, authenticated, ingest, reviewer;


create or replace function public.source_approve_defaults()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.review_status = 'approved'
     and old.review_status is distinct from 'approved'
     and nullif(btrim(coalesce(new.short_id, '')), '') is null
  then
    new.short_id := public.next_source_short_id();
  end if;
  return new;
end;
$$;

comment on function public.source_approve_defaults() is
  'On approve, a source with no short_id takes next_source_short_id(). Does not change an existing short_id.';

revoke all on function public.source_approve_defaults() from public, anon, authenticated, ingest, reviewer;

drop trigger if exists sources_approve_defaults on public.sources;
create trigger sources_approve_defaults
  before update of review_status on public.sources
  for each row execute function public.source_approve_defaults();


create or replace function public.claim_date_from_sources(p_claim_id uuid)
returns text
language sql
stable
set search_path = pg_catalog, public
as $$
  select s.publication_date
  from public.claim_sources cs
  join public.sources s on s.id = cs.source_id
  where cs.claim_id = p_claim_id
    and s.review_status <> 'rejected'
    and s.publication_date ~ '^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$'
  order by length(s.publication_date) desc, s.publication_date, s.id
  limit 1;
$$;

comment on function public.claim_date_from_sources(uuid) is
  'The publication_date of a non-rejected source the claim cites. A full day is preferred to a month or a year.';

revoke all on function public.claim_date_from_sources(uuid) from public, anon, authenticated, ingest, reviewer;


create or replace function public.claim_approve_defaults()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  stated text;
begin
  if new.review_status = 'approved'
     and old.review_status is distinct from 'approved'
     and new.published_at is null
     and new.adopted_at is null
     and new.applicable_from is null
     and new.observed_at is null
     and new.relationship_date is null
  then
    stated := public.claim_date_from_sources(new.id);
    if stated ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      begin
        new.published_at := stated::date;
      exception
        when others then
          new.relationship_date := stated;
      end;
    elsif stated is not null then
      new.relationship_date := stated;
    end if;
  end if;
  return new;
end;
$$;

comment on function public.claim_approve_defaults() is
  'On approve, a claim with all five dates null takes its source publication_date: a full day in published_at, a year or a year and month in relationship_date. A date already set is left alone.';

revoke all on function public.claim_approve_defaults() from public, anon, authenticated, ingest, reviewer;

drop trigger if exists claims_approve_defaults on public.claims;
create trigger claims_approve_defaults
  before update of review_status on public.claims
  for each row execute function public.claim_approve_defaults();


create or replace function public.apply_d11_d12_fix()
returns void
language plpgsql
set search_path = pg_catalog, public
as $apply$
declare
  claim_uuid constant uuid := 'e1c9989c-b39e-4ded-a35f-3ead6c1e4de4';
  source_uuid constant uuid := 'b180c410-575b-4c7c-855f-381162f98177';
  claim_row public.claims%rowtype;
  source_row public.sources%rowtype;
  ecb_id uuid;
  dup_id uuid;
  orphan_id uuid;
  framework_id uuid;
  topic_id uuid;
  gone_id uuid;
  alias_name text;
  owner_id uuid;
  stated text;
  remaining bigint;
  fk record;
  guard record;
  sid_row record;
  undated bigint;
  n int;
begin
  select * into claim_row from public.claims where id = claim_uuid;
  select * into source_row from public.sources where id = source_uuid;

  if claim_row.id is null and source_row.id is null then
    if exists (
      select 1
      from public.entities e
      where e.review_status <> 'rejected'
        and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') in (
          'European Central Bank', 'Eurosystem', 'DLT-based assets'
        )
    ) then
      raise exception 'D11/D12: claim % and source % are missing, but 23 Nov entities are present', claim_uuid, source_uuid;
    end if;
    raise notice 'D11/D12: the 23 Nov claim, source, and entities are not in this database. No data was changed.';
    return;
  end if;

  if claim_row.id is null then
    raise exception 'D11/D12: claim % is missing', claim_uuid;
  end if;
  if source_row.id is null then
    raise exception 'D11/D12: source % is missing', source_uuid;
  end if;
  if not exists (
    select 1 from public.claim_sources
    where claim_id = claim_uuid and source_id = source_uuid
  ) then
    raise exception 'D11/D12: claim % does not cite source %', claim_uuid, source_uuid;
  end if;

  select array_length(array_agg(e.id), 1), (array_agg(e.id))[1]
  into n, ecb_id
  from public.entities e
  where e.review_status <> 'rejected'
    and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = 'ECB / Eurosystem';
  if coalesce(n, 0) <> 1 then
    raise exception 'D11/D12: expected one entity named "ECB / Eurosystem", found %', coalesce(n, 0);
  end if;

  select array_length(array_agg(e.id), 1), (array_agg(e.id))[1]
  into n, topic_id
  from public.entities e
  where e.review_status <> 'rejected'
    and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = 'DLT-based assets';
  if coalesce(n, 0) <> 1 then
    raise exception 'D11/D12: expected one entity named "DLT-based assets", found %', coalesce(n, 0);
  end if;
  if claim_row.to_entity_id is distinct from topic_id then
    raise exception 'D11/D12: claim % does not point at "DLT-based assets"', claim_uuid;
  end if;

  select array_length(array_agg(e.id), 1), (array_agg(e.id))[1]
  into n, dup_id
  from public.entities e
  where e.review_status <> 'rejected'
    and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = 'European Central Bank';
  if coalesce(n, 0) > 1 then
    raise exception 'D11/D12: more than one entity is named "European Central Bank"';
  end if;
  if dup_id is null and claim_row.from_entity_id is distinct from ecb_id then
    raise exception 'D11/D12: "European Central Bank" is gone but claim % does not point at "ECB / Eurosystem"', claim_uuid;
  end if;
  if dup_id is not null and claim_row.from_entity_id is distinct from dup_id
     and claim_row.from_entity_id is distinct from ecb_id
  then
    raise exception 'D11/D12: claim % points at neither "European Central Bank" nor "ECB / Eurosystem"', claim_uuid;
  end if;

  select e.id into orphan_id
  from public.entities e
  where e.review_status <> 'rejected'
    and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = 'Eurosystem';

  select e.id into framework_id
  from public.entities e
  where e.review_status <> 'rejected'
    and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = 'Eurosystem collateral framework';

  if exists (
    select 1
    from public.entities e
    where e.id in (dup_id, orphan_id)
      and e.review_status = 'approved'
  ) then
    raise exception 'D11/D12: an entity to delete is approved';
  end if;

  if orphan_id is not null and exists (
    select 1 from public.claims c
    where orphan_id in (c.from_entity_id, c.to_entity_id)
  ) then
    raise exception 'D11/D12: the "Eurosystem" entity has claims';
  end if;

  if exists (
    select 1 from public.maintenance_suggestions m
    where m.entity_id in (dup_id, orphan_id)
       or m.survivor_entity_id in (dup_id, orphan_id)
  ) then
    raise exception 'D11/D12: a maintenance suggestion still names an entity to delete';
  end if;

  drop table if exists pg_temp.d11_claim_gate;
  drop table if exists pg_temp.d11_source_gate;
  drop table if exists pg_temp.d11_fks;
  drop table if exists pg_temp.d11_guards;

  create temp table d11_claim_gate on commit drop as
  select id, review_status, legal_state, body, relation_label, last_verified_at
  from public.claims;

  create temp table d11_source_gate on commit drop as
  select id, review_status, rights_class, last_verified_at
  from public.sources;

  create temp table d11_fks on commit drop as
  select n2.nspname as nsp, c.relname as rel, a.attname as col
  from pg_catalog.pg_constraint con
  join pg_catalog.pg_class c on c.oid = con.conrelid
  join pg_catalog.pg_namespace n2 on n2.oid = c.relnamespace
  join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum = con.conkey[1]
  where con.contype = 'f'
    and con.confrelid = 'public.entities'::regclass
    and pg_catalog.array_length(con.conkey, 1) = 1;

  create temp table d11_guards on commit drop as
  select distinct n2.nspname as nsp, c.relname as rel, t.tgname as tg
  from pg_catalog.pg_trigger t
  join pg_catalog.pg_class c on c.oid = t.tgrelid
  join pg_catalog.pg_namespace n2 on n2.oid = c.relnamespace
  join pg_catalog.pg_proc p on p.oid = t.tgfoid
  join pg_catalog.pg_namespace pn on pn.oid = p.pronamespace
  where not t.tgisinternal
    and (
      (pn.nspname = 'public' and p.proname = 'guard_reviewed_row')
      or t.tgname = 'claim_sources_guard'
    );

  for guard in select nsp, rel, tg from d11_guards order by nsp, rel, tg loop
    execute format('alter table %I.%I disable trigger %I', guard.nsp, guard.rel, guard.tg);
  end loop;

  begin
    -- #77: everything that points at the duplicate or the orphan moves to
    -- ECB / Eurosystem. A spelling already stored elsewhere is dropped.
    foreach gone_id in array array_remove(array[dup_id, orphan_id], null) loop
      delete from public.entity_aliases gone
      where gone.entity_id = gone_id
        and exists (
          select 1 from public.entity_aliases kept
          where kept.id <> gone.id
            and public.normalize_entity_name(kept.alias) = public.normalize_entity_name(gone.alias)
        );

      for fk in select nsp, rel, col from d11_fks loop
        execute format('update %I.%I set %I = $1 where %I = $2', fk.nsp, fk.rel, fk.col, fk.col)
        using ecb_id, gone_id;
      end loop;

      for fk in select nsp, rel, col from d11_fks loop
        execute format('select count(*) from %I.%I where %I = $1', fk.nsp, fk.rel, fk.col)
        into remaining
        using gone_id;
        if remaining > 0 then
          raise exception 'D11/D12: entity % is still referenced by %.%', gone_id, fk.nsp, fk.rel;
        end if;
      end loop;

      delete from public.entities where id = gone_id;
      raise notice 'D11/D12: deleted entity %', gone_id;
    end loop;

    if framework_id is not null then
      if exists (
        select 1 from public.claims c
        where framework_id in (c.from_entity_id, c.to_entity_id)
      ) or exists (
        select 1 from public.events ev
        where framework_id in (ev.entity_id, ev.other_entity_id)
      ) or exists (
        select 1 from public.maintenance_suggestions m
        where framework_id in (m.entity_id, m.survivor_entity_id)
      ) then
        raise notice 'D11/D12: kept "Eurosystem collateral framework" because a claim, draft, event, or suggestion uses it';
      else
        delete from public.entity_aliases where entity_id = framework_id;
        delete from public.entities where id = framework_id;
        framework_id := null;
        raise notice 'D11/D12: deleted "Eurosystem collateral framework" (0 claims, no draft uses it)';
      end if;
    end if;

    foreach alias_name in array array['European Central Bank', 'Eurosystem'] loop
      owner_id := null;
      select a.entity_id into owner_id
      from public.entity_aliases a
      where public.normalize_entity_name(a.alias) = public.normalize_entity_name(alias_name);

      if owner_id is null then
        if exists (
          select 1 from public.entities e
          where e.review_status <> 'rejected'
            and e.id <> ecb_id
            and public.normalize_entity_name(e.name) = public.normalize_entity_name(alias_name)
        ) then
          raise exception 'D11/D12: another entity is still named "%"', alias_name;
        end if;
        insert into public.entity_aliases (entity_id, alias) values (ecb_id, alias_name);
      elsif owner_id <> ecb_id then
        raise exception 'D11/D12: the alias "%" belongs to another entity', alias_name;
      end if;
    end loop;

    if exists (
      select 1
      from public.claims c
      join public.claims o
        on o.id <> c.id
       and o.claim_key <> c.claim_key
       and o.from_entity_id = c.from_entity_id
       and o.to_entity_id = c.to_entity_id
       and o.relation_label is not distinct from c.relation_label
       and o.review_status <> 'rejected'
      where c.id = claim_uuid
    ) then
      raise exception 'D11/D12: the repointed claim duplicates another edge';
    end if;

    -- #78: the D6 rule on this claim, a short_id on every approved source,
    -- and the D7 rule on the surviving 23 Nov entities and this source.
    select * into claim_row from public.claims where id = claim_uuid;
    if claim_row.published_at is null
       and claim_row.adopted_at is null
       and claim_row.applicable_from is null
       and claim_row.observed_at is null
       and claim_row.relationship_date is null
    then
      stated := public.claim_date_from_sources(claim_uuid);
      if stated is null then
        raise exception 'D11/D12: source % has no publication_date', source_uuid;
      elsif stated ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        update public.claims set published_at = stated::date where id = claim_uuid;
      else
        update public.claims set relationship_date = stated where id = claim_uuid;
      end if;
      raise notice 'D11/D12: claim % dated % from its source publication_date', claim_uuid, stated;
    end if;

    for sid_row in
      select s.id
      from public.sources s
      where s.review_status = 'approved'
        and nullif(btrim(coalesce(s.short_id, '')), '') is null
      order by s.created_at, s.id
    loop
      update public.sources
      set short_id = public.next_source_short_id()
      where id = sid_row.id;
      raise notice 'D11/D12: source % short_id %', sid_row.id,
        (select short_id from public.sources where id = sid_row.id);
    end loop;

    update public.entities
    set jurisdiction = 'EU'
    where id in (topic_id, framework_id)
      and jurisdiction is null;

    update public.sources s
    set jurisdiction = picked.jurisdiction
    from (
      select min(e.jurisdiction) as jurisdiction
      from public.claim_sources cs
      join public.claims c on c.id = cs.claim_id
      join public.entities e on e.id in (c.from_entity_id, c.to_entity_id)
      where cs.source_id = source_uuid
        and nullif(btrim(e.jurisdiction), '') is not null
      having count(distinct e.jurisdiction) = 1
    ) picked
    where s.id = source_uuid
      and s.jurisdiction is null;

    if exists (
      select 1
      from d11_claim_gate g
      join public.claims c on c.id = g.id
      where c.review_status is distinct from g.review_status
         or c.legal_state is distinct from g.legal_state
         or c.body is distinct from g.body
         or c.relation_label is distinct from g.relation_label
         or c.last_verified_at is distinct from g.last_verified_at
    ) or (select count(*) from public.claims) is distinct from (select count(*) from d11_claim_gate)
    then
      raise exception 'D11/D12: the fix changed a protected claim column';
    end if;

    if exists (
      select 1
      from d11_source_gate g
      join public.sources s on s.id = g.id
      where s.review_status is distinct from g.review_status
         or s.rights_class is distinct from g.rights_class
         or s.last_verified_at is distinct from g.last_verified_at
    ) or (select count(*) from public.sources) is distinct from (select count(*) from d11_source_gate)
    then
      raise exception 'D11/D12: the fix changed a protected source column';
    end if;
  exception
    when others then
      for guard in select nsp, rel, tg from d11_guards order by nsp, rel, tg loop
        execute format('alter table %I.%I enable trigger %I', guard.nsp, guard.rel, guard.tg);
      end loop;
      raise;
  end;

  for guard in select nsp, rel, tg from d11_guards order by nsp, rel, tg loop
    execute format('alter table %I.%I enable trigger %I', guard.nsp, guard.rel, guard.tg);
  end loop;

  select * into claim_row from public.claims where id = claim_uuid;
  select * into source_row from public.sources where id = source_uuid;

  if claim_row.from_entity_id is distinct from ecb_id then
    raise exception 'D11/D12: claim % is not under "ECB / Eurosystem"', claim_uuid;
  end if;
  if source_row.short_id is null then
    raise exception 'D11/D12: source % has no short_id', source_uuid;
  end if;
  if exists (
    select 1 from public.sources
    where review_status = 'approved'
      and nullif(btrim(coalesce(short_id, '')), '') is null
  ) then
    raise exception 'D11/D12: an approved source still has no short_id';
  end if;
  if exists (
    select 1 from public.entities e
    where e.review_status <> 'rejected'
      and e.id <> ecb_id
      and public.entity_match_key(e.name) in ('european central bank', 'ecb', 'eurosystem')
  ) then
    raise exception 'D11/D12: a second ECB entity is still present';
  end if;

  select count(*) into undated
  from public.claims c
  where c.review_status = 'approved'
    and c.published_at is null
    and c.adopted_at is null
    and c.applicable_from is null
    and c.observed_at is null
    and c.relationship_date is null;
  raise notice 'D11/D12: approved claims with no date: %', undated;
end;
$apply$;

revoke all on function public.apply_d11_d12_fix() from public, anon, authenticated, ingest, reviewer;

select public.apply_d11_d12_fix();

drop function public.apply_d11_d12_fix();
