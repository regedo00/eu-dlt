-- QA data group: duplicate entities, source URLs, kinds, dates, jurisdictions.
--
-- Does not connect to the hosted project. Approved rows stay approved,
-- except S16 when a working EUR-Lex row already exists: that dead row is
-- rejected and the working row supersedes it. legal_state, rights_class,
-- and last_verified_at are not written. guard_reviewed_row triggers, and
-- claim_sources_guard, are disabled only for the write and enabled again
-- before this function returns. The function is dropped at the end.
-- The two-row S16 proof and the collision proof live in
-- supabase/tests/qa_data_group.sql. They are not part of this file.
--
-- Issue 25 merges four named pairs and renames DG FISMA. It does not merge
-- that row into European Commission, and it does not add a "part of" claim:
-- no stored source states that relation as its own edge.
-- Issue 30 sets a date only when the cited page states it. The eight hosted
-- claims are updated by claim_key below. A missing day stays missing.
-- Bank of Lithuania and Czech National Bank stay Central bank.

create function public.fold_source_query(p_query text, p_host text)
returns text
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  pos int := 1;
  buf bytea := ''::bytea;
  hex text;
  decoded text;
  piece text;
  folded text := '';
  eq int;
  key text;
  rest text;
begin
  if p_query is null or p_query = '' then
    return '';
  end if;

  while pos <= length(p_query) loop
    if substring(p_query from pos for 1) = '%'
       and pos + 2 <= length(p_query)
       and substring(p_query from pos + 1 for 2) ~ '^[0-9A-Fa-f]{2}$'
    then
      hex := substring(p_query from pos + 1 for 2);
      buf := buf || decode(hex, 'hex');
      pos := pos + 3;
    else
      buf := buf || convert_to(substring(p_query from pos for 1), 'UTF8');
      pos := pos + 1;
    end if;
  end loop;

  begin
    decoded := convert_from(buf, 'UTF8');
  exception
    when others then
      decoded := p_query;
  end;

  if decoded is null or decoded = '' then
    return '';
  end if;

  -- CELEX values are case-insensitive. Other hosts keep the value case and
  -- only lowercase the parameter keys.
  if lower(btrim(coalesce(p_host, ''))) = 'eur-lex.europa.eu' then
    return lower(decoded);
  end if;

  for piece in
    select item
    from unnest(string_to_array(decoded, '&')) as item
  loop
    eq := position('=' in piece);
    if eq = 0 then
      key := lower(piece);
      rest := '';
    else
      key := lower(substring(piece from 1 for eq - 1));
      rest := substring(piece from eq);
    end if;
    if folded <> '' then
      folded := folded || '&';
    end if;
    folded := folded || key || rest;
  end loop;

  return folded;
end;
$$;

comment on function public.fold_source_query(text, text) is
  'Percent-decodes a query. EUR-Lex queries are case-folded. Other hosts lowercase only the parameter keys.';

grant execute on function public.fold_source_query(text, text) to public;


create or replace function public.normalize_source_url(p_url text)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  parts jsonb;
  path text;
  host text;
  port text;
  query text;
  netloc text;
begin
  if p_url is null then
    return null;
  end if;

  parts := public.source_url_parts(p_url);
  if coalesce((parts ->> 'ok')::boolean, false) is not true then
    return btrim(p_url);
  end if;

  path := parts ->> 'path';
  host := parts ->> 'host';
  port := parts ->> 'port';
  query := public.fold_source_query(coalesce(parts ->> 'query', ''), host);
  if length(path) > 1 and right(path, 1) = '/' then
    path := rtrim(path, '/');
  end if;

  netloc := host;
  if port is not null and port <> '' then
    netloc := host || ':' || port;
  end if;

  if query <> '' then
    return (parts ->> 'scheme') || '://' || netloc || path || '?' || query;
  end if;

  return (parts ->> 'scheme') || '://' || netloc || path;
end;
$$;

comment on function public.normalize_source_url(text) is
  'Lowercase scheme and host, drop the fragment and trailing slashes, percent-decode the query, and case-fold it only for EUR-Lex. Other hosts lowercase parameter keys only.';


create function public.canonical_entity_kind(p_kind text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select case regexp_replace(lower(btrim(coalesce(p_kind, ''))), '[[:space:]]+', ' ', 'g')
    when 'regulation' then 'Regulation'
    when 'policy' then 'Policy'
    when 'policy package' then 'Policy'
    when 'eu institution' then 'EU institution'
    when 'eu authority' then 'EU institution'
    when 'national authority' then 'National authority'
    when 'central bank' then 'Central bank'
    when 'eurosystem project' then 'Eurosystem project'
    when 'dlt market infrastructure' then 'DLT market infrastructure'
    when 'dlt market infrastructure operator' then 'DLT market infrastructure'
    when 'market platform' then 'Market platform'
    when 'issuer' then 'Issuer'
    when 'industry association' then 'Industry association'
    when 'eu digital infrastructure' then 'EU digital infrastructure'
    when 'jurisdiction' then 'Jurisdiction'
    when 'sovereign state' then 'Jurisdiction'
    when 'international organization' then 'International body'
    when 'international organisation' then 'International body'
    when 'international body' then 'International body'
    when 'financial-market activity' then 'Topic'
    when 'financial market activity' then 'Topic'
    when 'financial instrument' then 'Topic'
    when 'financial instruments' then 'Topic'
    when 'topic' then 'Topic'
    else null
  end;
$$;

comment on function public.canonical_entity_kind(text) is
  'The 14 entity kinds approved on 23 Nov 2026, or null when the text is not one of them. National authority and Central bank stay themselves.';

revoke all on function public.canonical_entity_kind(text) from public;
grant execute on function public.canonical_entity_kind(text) to ingest, authenticated;


create function public.entity_bracket_acronym(p_name text)
returns text
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  raw text;
  inner_text text;
  depth int := 0;
  i int;
  ch text;
begin
  raw := regexp_replace(btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g');
  if raw = '' or right(raw, 1) <> ')' then
    return null;
  end if;

  i := length(raw);
  while i >= 1 loop
    ch := substring(raw from i for 1);
    if ch = ')' then
      depth := depth + 1;
    elsif ch = '(' then
      depth := depth - 1;
      if depth = 0 then
        exit;
      end if;
    end if;
    i := i - 1;
  end loop;

  if i < 1 or depth <> 0 or (i > 1 and substring(raw from i - 1 for 1) !~ '[[:space:]]') then
    return null;
  end if;

  inner_text := btrim(substring(raw from i + 1 for length(raw) - i - 1));
  if inner_text ~ '^[A-Za-z][A-Za-z0-9]{1,11}$' then
    return inner_text;
  end if;
  return null;
end;
$$;

comment on function public.entity_bracket_acronym(text) is
  'A trailing parenthetical of 2 to 12 letters or digits, such as ESMA. A citation or a multi-word parenthetical is not an acronym.';

revoke all on function public.entity_bracket_acronym(text) from public;
grant execute on function public.entity_bracket_acronym(text) to ingest, authenticated;


create function public.entity_name_tokens(p_name text)
returns text[]
language sql
immutable
set search_path = pg_catalog, public
as $$
  select coalesce(array_agg(tok), array[]::text[])
  from (
    select tok
    from unnest(regexp_split_to_array(coalesce(public.normalize_entity_name(p_name), ''), ' ')) as tok
    where tok <> '' and tok <> 'and'
  ) words;
$$;

revoke all on function public.entity_name_tokens(text) from public;
grant execute on function public.entity_name_tokens(text) to ingest, authenticated;


create function public.entity_tokens_are_near(p_left text[], p_right text[])
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  with shared as (
    select count(*)::numeric as n
    from (
      select unnest(coalesce(p_left, array[]::text[]))
      intersect
      select unnest(coalesce(p_right, array[]::text[]))
    ) hit
  ),
  united as (
    select count(*)::numeric as n
    from (
      select unnest(coalesce(p_left, array[]::text[]))
      union
      select unnest(coalesce(p_right, array[]::text[]))
    ) hit
  )
  select shared.n >= 3 and united.n > 0 and shared.n / united.n >= 0.8
  from shared, united;
$$;

revoke all on function public.entity_tokens_are_near(text[], text[]) from public;
grant execute on function public.entity_tokens_are_near(text[], text[]) to ingest, authenticated;


create function public.entity_near_match_ids(p_name text)
returns uuid[]
language sql
stable
set search_path = pg_catalog, public
as $$
  with incoming as (
    select public.entity_name_tokens(p_name) as tokens
    union all
    select public.entity_name_tokens(
      regexp_replace(p_name, '[[:space:]]+\(' || public.entity_bracket_acronym(p_name) || '\)[[:space:]]*$', '')
    )
    where public.entity_bracket_acronym(p_name) is not null
  ),
  spellings as (
    select e.id, public.entity_name_tokens(e.name) as tokens
    from public.entities e
    where e.review_status <> 'rejected'
    union all
    select e.id, public.entity_name_tokens(a.alias)
    from public.entity_aliases a
    join public.entities e on e.id = a.entity_id
    where e.review_status <> 'rejected'
  )
  select coalesce(array_agg(distinct spellings.id), array[]::uuid[])
  from spellings
  join incoming on public.entity_tokens_are_near(incoming.tokens, spellings.tokens)
  where public.normalize_entity_name(p_name) <> ''
    and not exists (
      select 1
      from public.entities e
      where e.id = spellings.id
        and public.normalize_entity_name(e.name) = public.normalize_entity_name(p_name)
    );
$$;

comment on function public.entity_near_match_ids(text) is
  'Entities whose name or alias shares at least three tokens and four fifths of the token set with this name. An exact normalized name is not a near match.';

revoke all on function public.entity_near_match_ids(text) from public;
grant execute on function public.entity_near_match_ids(text) to ingest, authenticated;


create or replace function public.resolve_draft_entity(
  p_name text,
  p_kind text,
  p_id uuid default null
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
  norm_key text;
  match_ids uuid[];
  acronym text;
  acronym_ids uuid[];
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

  insert into public.entities (id, kind, name)
  values (coalesce(p_id, gen_random_uuid()), clean_kind, clean_name)
  returning id into matched_id;

  return matched_id;
end;
$resolve$;

comment on function public.resolve_draft_entity(text, text, uuid) is
  'Reuses one non-rejected entity when the normalized name, an alias, or a unique bracket acronym matches. A near name or, for ingest, an unknown kind is not inserted. More than one exact name stays a separate row. Does not change an existing name, kind, or description.';


create function public.entity_pair_is_narrower(p_a uuid, p_b uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from (
      select e.name as spelling
      from public.entities e
      where e.id = p_a
      union
      select a.alias
      from public.entity_aliases a
      where a.entity_id = p_a
    ) left_name
    cross join (
      select e.name as spelling
      from public.entities e
      where e.id = p_b
      union
      select a.alias
      from public.entity_aliases a
      where a.entity_id = p_b
    ) right_name
    where public.maintenance_names_are_narrower(left_name.spelling, right_name.spelling)
  );
$$;

comment on function public.entity_pair_is_narrower(uuid, uuid) is
  'True when any spelling of one entity only adds words to a spelling of the other. Used so DG FISMA is not merged into European Commission.';

revoke all on function public.entity_pair_is_narrower(uuid, uuid) from public;


create function public.guard_narrow_entity_merge()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.job = 'merge'
     and new.entity_id is not null
     and new.survivor_entity_id is not null
     and public.entity_pair_is_narrower(new.entity_id, new.survivor_entity_id)
  then
    raise exception 'that merge is not allowed'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

drop trigger if exists maintenance_suggestions_narrow_guard on public.maintenance_suggestions;
create trigger maintenance_suggestions_narrow_guard
  before insert on public.maintenance_suggestions
  for each row execute function public.guard_narrow_entity_merge();


alter table public.maintenance_suggestions
  drop constraint maintenance_suggestions_job_check;
alter table public.maintenance_suggestions
  drop constraint maintenance_suggestions_shape_check;

alter table public.maintenance_suggestions
  add constraint maintenance_suggestions_job_check check (
    job in ('kind', 'merge', 'relation', 'empty_field', 'match')
  );

alter table public.maintenance_suggestions
  add constraint maintenance_suggestions_shape_check check (
    case job
      when 'kind' then
        entity_id is not null
        and survivor_entity_id is null
        and claim_id is null
        and source_id is null
        and field_name is null
      when 'merge' then
        entity_id is not null
        and survivor_entity_id is not null
        and entity_id <> survivor_entity_id
        and claim_id is null
        and source_id is null
        and field_name is null
      when 'relation' then
        claim_id is not null
        and entity_id is null
        and survivor_entity_id is null
        and source_id is null
        and field_name is null
      when 'empty_field' then
        source_id is not null
        and field_name is not null
        and entity_id is null
        and survivor_entity_id is null
        and claim_id is null
      when 'match' then
        source_id is not null
        and entity_id is null
        and claim_id is null
        and field_name is null
      else false
    end
  );

comment on column public.maintenance_suggestions.job is
  'kind, merge, relation, empty_field, or match. match is a near name or an unknown kind from categorization, not a model choice.';

drop index public.maintenance_suggestions_open_target_uidx;

create unique index maintenance_suggestions_open_target_uidx
  on public.maintenance_suggestions (
    job,
    coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(survivor_entity_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(claim_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(field_name, '')
  )
  where status = 'open' and job <> 'match';

create unique index maintenance_suggestions_open_match_uidx
  on public.maintenance_suggestions (
    source_id,
    coalesce(survivor_entity_id, '00000000-0000-0000-0000-000000000000'::uuid),
    proposed_value
  )
  where status = 'open' and job = 'match';


create function public.record_entity_near_match(
  p_source_id uuid,
  p_survivor_entity_id uuid,
  p_proposed_value text,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  active_role text;
  clean_value text;
  clean_reason text;
  existing_id uuid;
  new_id uuid;
begin
  active_role := current_setting('role', true);
  if active_role is distinct from 'ingest'
     and current_user not in ('postgres', 'supabase_admin')
  then
    raise exception 'a near match is recorded by ingest'
      using errcode = '42501';
  end if;

  clean_value := regexp_replace(btrim(coalesce(p_proposed_value, '')), '[[:space:]]+', ' ', 'g');
  clean_reason := regexp_replace(btrim(coalesce(p_reason, '')), '[[:space:]]+', ' ', 'g');
  if p_source_id is null
     or clean_value = ''
     or length(clean_value) > 300
     or clean_reason = ''
     or length(clean_reason) > 200
     or position(E'\n' in clean_reason) > 0
  then
    raise exception 'a suggestion reason is one short line'
      using errcode = '55000';
  end if;

  if not exists (select 1 from public.sources where id = p_source_id) then
    raise exception 'source was not found'
      using errcode = 'P0002';
  end if;

  if p_survivor_entity_id is not null and not exists (
    select 1
    from public.entities
    where id = p_survivor_entity_id
      and review_status <> 'rejected'
  ) then
    raise exception 'entity was not found'
      using errcode = 'P0002';
  end if;

  select s.id
  into existing_id
  from public.maintenance_suggestions s
  where s.status = 'open'
    and s.job = 'match'
    and s.source_id = p_source_id
    and s.survivor_entity_id is not distinct from p_survivor_entity_id
    and s.proposed_value = clean_value;

  if existing_id is not null then
    return existing_id;
  end if;

  insert into public.maintenance_suggestions (
    job,
    status,
    entity_id,
    survivor_entity_id,
    claim_id,
    source_id,
    field_name,
    proposed_value,
    reason,
    model_id
  )
  values (
    'match',
    'open',
    null,
    p_survivor_entity_id,
    null,
    p_source_id,
    null,
    clean_value,
    clean_reason,
    'rules'
  )
  returning id into new_id;

  return new_id;
end;
$$;

comment on function public.record_entity_near_match(uuid, uuid, text, text) is
  'Stores one open match suggestion for ingest. model_id is rules because no model produced it. Does not insert an entity or change a protected column.';

revoke all on function public.record_entity_near_match(uuid, uuid, text, text)
  from public, anon, authenticated, reviewer;
grant execute on function public.record_entity_near_match(uuid, uuid, text, text) to ingest;


-- Map search can see spellings. The view text does not name the alias table.
drop view if exists public.map_claims;
drop function if exists reader.map_claim_rows();

create function reader.map_claim_rows()
returns table (
  id uuid,
  claim_key text,
  version int,
  review_status review_status,
  legal_state legal_state,
  body text,
  relation_label text,
  published_at date,
  adopted_at date,
  applicable_from date,
  observed_at date,
  relationship_date text,
  last_verified_at timestamptz,
  from_entity_id uuid,
  from_entity_short_id text,
  from_entity_kind text,
  from_entity_name text,
  from_entity_description text,
  from_entity_jurisdiction text,
  from_spellings jsonb,
  to_entity_id uuid,
  to_entity_short_id text,
  to_entity_kind text,
  to_entity_name text,
  to_entity_description text,
  to_entity_jurisdiction text,
  to_spellings jsonb,
  sources jsonb
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    c.id,
    c.claim_key,
    c.version,
    c.review_status,
    c.legal_state,
    c.body,
    c.relation_label,
    c.published_at,
    c.adopted_at,
    c.applicable_from,
    c.observed_at,
    c.relationship_date,
    c.last_verified_at,
    e.id,
    e.short_id,
    e.kind,
    e.name,
    e.description,
    e.jurisdiction,
    coalesce((
      select jsonb_agg(a.alias order by a.alias)
      from public.entity_aliases a
      where a.entity_id = e.id
    ), '[]'::jsonb),
    o.id,
    o.short_id,
    o.kind,
    o.name,
    o.description,
    o.jurisdiction,
    coalesce((
      select jsonb_agg(a.alias order by a.alias)
      from public.entity_aliases a
      where a.entity_id = o.id
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'url', s.url,
          'title', s.title,
          'publisher', s.publisher,
          'short_id', s.short_id,
          'publication_date', s.publication_date,
          'source_type', s.source_type,
          'topic', s.topic,
          'jurisdiction', s.jurisdiction,
          'relevance', s.relevance,
          'key_point', s.key_point,
          'review_status', s.review_status,
          'rights_class', s.rights_class,
          'content_hash', s.content_hash,
          'last_verified_at', s.last_verified_at,
          'quote_or_locator', cs.quote_or_locator
        )
        order by s.id
      )
      from public.claim_sources cs
      join public.sources s on s.id = cs.source_id
      where cs.claim_id = c.id
    ), '[]'::jsonb)
  from public.claims_current c
  join public.entities e on e.id = c.from_entity_id
  join public.entities o on o.id = c.to_entity_id;
$$;

comment on function reader.map_claim_rows() is
  'Reads claims_current as the function owner. from_spellings and to_spellings are other names of the two entities. anon and authenticated can execute it so they can select map_claims. It does not write.';

revoke all on function reader.map_claim_rows() from public;
grant execute on function reader.map_claim_rows() to current_user, anon, authenticated;

create view public.map_claims
with (security_barrier = true, security_invoker = false) as
select
  id,
  claim_key,
  version,
  review_status,
  legal_state,
  body,
  relation_label,
  published_at,
  adopted_at,
  applicable_from,
  observed_at,
  relationship_date,
  last_verified_at,
  from_entity_id,
  from_entity_short_id,
  from_entity_kind,
  from_entity_name,
  from_entity_description,
  from_entity_jurisdiction,
  from_spellings,
  to_entity_id,
  to_entity_short_id,
  to_entity_kind,
  to_entity_name,
  to_entity_description,
  to_entity_jurisdiction,
  to_spellings,
  sources
from reader.map_claim_rows();

comment on view public.map_claims is
  'Public read of claims that already qualify for claims_current. The edge is from_entity_id to to_entity_id. Spellings are included so search can find another name. anon and authenticated may select.';

revoke all on table public.map_claims from public;
revoke all on table public.map_claims from anon, authenticated;
grant select on table public.map_claims to anon, authenticated;


create function public.apply_qa_data_group()
returns void
language plpgsql
set search_path = pg_catalog, public
as $apply$
declare
  pair record;
  fk record;
  guard record;
  claim_row record;
  kept_id uuid;
  drop_id uuid;
  kept_name text;
  alias_text text;
  acronym text;
  dead_id uuid;
  live_id uuid;
  retired_id uuid;
  collision_text text;
  live_url text := 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943';
  dead_marker text := 'celex%3A52025PC0943';
  slash_url text := 'https://www.regulationtomorrow.com/2026/10/european-parliament-progresses-negotiations-on-misp-package/';
  bare_url text := 'https://www.regulationtomorrow.com/2026/10/european-parliament-progresses-negotiations-on-misp-package';
  new_norm text;
  date_row record;
  null_row record;
  source_row record;
  open_name text;
begin
  drop table if exists pg_temp.qa_entity_gate;
  drop table if exists pg_temp.qa_claim_gate;
  drop table if exists pg_temp.qa_source_gate;
  drop table if exists pg_temp.qa_event_gate;
  drop table if exists pg_temp.qa_guards;
  drop table if exists pg_temp.qa_fks;

  create temp table qa_entity_gate on commit drop as
  select id, review_status from public.entities;

  create temp table qa_claim_gate on commit drop as
  select id, review_status, legal_state, body, last_verified_at
  from public.claims;

  create temp table qa_source_gate on commit drop as
  select id, review_status, rights_class, last_verified_at
  from public.sources;

  create temp table qa_event_gate on commit drop as
  select id, review_status, last_verified_at
  from public.events;

  create temp table qa_fks on commit drop as
  select
    n.nspname as nsp,
    c.relname as rel,
    a.attname as col
  from pg_catalog.pg_constraint con
  join pg_catalog.pg_class c on c.oid = con.conrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_attribute a
    on a.attrelid = c.oid
   and a.attnum = con.conkey[1]
  where con.contype = 'f'
    and con.confrelid = 'public.entities'::regclass
    and pg_catalog.array_length(con.conkey, 1) = 1;

  create temp table qa_guards on commit drop as
  select distinct n.nspname as nsp, c.relname as rel, t.tgname as tg
  from pg_catalog.pg_trigger t
  join pg_catalog.pg_class c on c.oid = t.tgrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_proc p on p.oid = t.tgfoid
  join pg_catalog.pg_namespace pn on pn.oid = p.pronamespace
  where not t.tgisinternal
    and (
      (pn.nspname = 'public' and p.proname = 'guard_reviewed_row')
      or t.tgname = 'claim_sources_guard'
    );

  for guard in select nsp, rel, tg from qa_guards order by nsp, rel, tg loop
    execute format('alter table %I.%I disable trigger %I', guard.nsp, guard.rel, guard.tg);
  end loop;

  begin
    for pair in
      select *
      from (
        values
          ('ECB / Eurosystem', 'European Central Bank (ECB)'),
          ('ESMA', 'European Securities and Markets Authority (ESMA)'),
          ('Market Integration & Supervision Package', 'market integration and supervision package (MISP)'),
          (
            'United Kingdom of Great Britain and Northern Ireland',
            'United Kingdom of Great Britain and Northern Ireland (UK)'
          )
      ) as listed (keep_name, drop_name)
    loop
      kept_id := null;
      drop_id := null;
      kept_name := null;
      select e.id, regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g')
      into kept_id, kept_name
      from public.entities e
      where e.review_status <> 'rejected'
        and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = pair.keep_name
      order by e.created_at, e.id
      limit 1;

      select e.id
      into drop_id
      from public.entities e
      where e.review_status <> 'rejected'
        and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = pair.drop_name
        and e.id is distinct from kept_id
      order by e.created_at, e.id
      limit 1;

      if kept_id is null or drop_id is null then
        continue;
      end if;

      alias_text := pair.drop_name;
      if alias_text is distinct from kept_name
         and not exists (
           select 1
           from public.entity_aliases a
           where public.normalize_entity_name(a.alias) = public.normalize_entity_name(alias_text)
         )
      then
        insert into public.entity_aliases (entity_id, alias)
        values (kept_id, alias_text);
      end if;

      acronym := public.entity_bracket_acronym(alias_text);
      if acronym is not null
         and public.normalize_entity_name(acronym) is distinct from public.normalize_entity_name(kept_name)
         and not exists (
           select 1
           from public.entities e
           where e.review_status <> 'rejected'
             and public.normalize_entity_name(e.name) = public.normalize_entity_name(acronym)
         )
         and not exists (
           select 1
           from public.entity_aliases a
           where public.normalize_entity_name(a.alias) = public.normalize_entity_name(acronym)
         )
      then
        insert into public.entity_aliases (entity_id, alias)
        values (kept_id, acronym);
      end if;

      delete from public.entity_aliases gone
      where gone.entity_id = drop_id
        and exists (
          select 1
          from public.entity_aliases kept
          where public.normalize_entity_name(kept.alias) = public.normalize_entity_name(gone.alias)
        );

      update public.entity_aliases
      set entity_id = kept_id
      where entity_id = drop_id;

      for fk in select nsp, rel, col from qa_fks loop
        execute format(
          'update %I.%I set %I = $1 where %I = $2',
          fk.nsp, fk.rel, fk.col, fk.col
        )
        using kept_id, drop_id;
      end loop;

      delete from public.entities where id = drop_id;
      raise notice 'merged entity "%" into "%"', pair.drop_name, pair.keep_name;
    end loop;

    update public.entities
    set name = 'DG FISMA'
    where review_status <> 'rejected'
      and regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g') = 'European Commission (DG FISMA)';

    insert into public.entity_aliases (entity_id, alias)
    select e.id, 'European Commission (DG FISMA)'
    from public.entities e
    where e.review_status <> 'rejected'
      and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = 'DG FISMA'
      and (
        e.short_id = 'EC'
        or e.kind = 'EU institution'
      )
      and not exists (
        select 1
        from public.entity_aliases a
        where public.normalize_entity_name(a.alias)
          = public.normalize_entity_name('European Commission (DG FISMA)')
      );

    -- No "part of" edge. Creating European Commission, or a claim whose body
    -- is not in a stored source, would add a node the sources do not state.

    for claim_row in
      select c.id
      from public.claims c
      where c.claim_key like 'categorize-%'
        and c.review_status <> 'rejected'
        and exists (
          select 1
          from public.claims other
          where other.id <> c.id
            and other.review_status <> 'rejected'
            and other.from_entity_id = c.from_entity_id
            and other.to_entity_id = c.to_entity_id
            and other.relation_label is not distinct from c.relation_label
            and (
              other.claim_key not like 'categorize-%'
              or other.created_at < c.created_at
              or (other.created_at = c.created_at and other.id < c.id)
            )
        )
    loop
      update public.events
      set claim_id = null
      where claim_id = claim_row.id;

      update public.claims
      set supersedes_claim_id = null
      where supersedes_claim_id = claim_row.id;

      delete from public.claim_sources where claim_id = claim_row.id;
      delete from public.claims where id = claim_row.id;
      raise notice 'collapsed duplicate categorize claim %', claim_row.id;
    end loop;

    -- Central bank stays Central bank. Bank of Lithuania and Czech National
    -- Bank are Central bank on the hosted project and are not rewritten to
    -- National authority.
    update public.entities
    set kind = public.canonical_entity_kind(kind)
    where public.canonical_entity_kind(kind) is not null
      and public.canonical_entity_kind(kind) is distinct from kind;

    if exists (
      select 1
      from public.entities
      where kind not in (
        'Regulation',
        'Policy',
        'EU institution',
        'National authority',
        'Central bank',
        'Eurosystem project',
        'DLT market infrastructure',
        'Market platform',
        'Issuer',
        'Industry association',
        'EU digital infrastructure',
        'Jurisdiction',
        'International body',
        'Topic'
      )
    ) then
      raise exception 'an entity kind is outside the 14 canonical kinds';
    end if;

    if not exists (
      select 1
      from pg_constraint
      where conname = 'entities_kind_canonical'
        and conrelid = 'public.entities'::regclass
    ) then
      alter table public.entities
        add constraint entities_kind_canonical check (
          kind in (
            'Regulation',
            'Policy',
            'EU institution',
            'National authority',
            'Central bank',
            'Eurosystem project',
            'DLT market infrastructure',
            'Market platform',
            'Issuer',
            'Industry association',
            'EU digital infrastructure',
            'Jurisdiction',
            'International body',
            'Topic'
          )
        );
    end if;

    select s.id
    into dead_id
    from public.sources s
    where s.review_status <> 'rejected'
      and (
        s.short_id = 'S16'
        or position(dead_marker in s.url) > 0
      )
    order by case when s.short_id = 'S16' then 0 else 1 end, s.created_at
    limit 1;

    select s.id
    into live_id
    from public.sources s
    where s.review_status <> 'rejected'
      and s.id is distinct from dead_id
      and position('CELEX:52025PC0943' in s.url) > 0
      and position('%3A' in s.url) = 0
      and position('%3a' in s.url) = 0
    order by s.created_at, s.id
    limit 1;

    if dead_id is not null and live_id is not null then
      delete from public.claim_sources gone
      where gone.source_id = dead_id
        and exists (
          select 1
          from public.claim_sources kept
          where kept.claim_id = gone.claim_id
            and kept.source_id = live_id
        );

      update public.claim_sources
      set source_id = live_id
      where source_id = dead_id;

      update public.sources
      set supersedes_source_id = null
      where id = dead_id;

      update public.sources
      set supersedes_source_id = dead_id
      where id = live_id;

      update public.sources
      set review_status = 'rejected'
      where id = dead_id
        and review_status = 'approved';

      if found then
        retired_id := dead_id;
      end if;
      raise notice 'working EUR-Lex row % supersedes rejected S16 %', live_id, dead_id;
    elsif dead_id is not null then
      new_norm := public.normalize_source_url(live_url);
      update public.sources
      set url = live_url,
          url_normalized = new_norm
      where id = dead_id
        and url is distinct from live_url;
      raise notice 'stored the working EUR-Lex URL on S16 because no second row exists';
    end if;

    update public.sources
    set url = slash_url
    where (
        short_id = 'S26'
        or url = bare_url
      )
      and url = bare_url;

    -- S16 is already rejected when a second row exists, so it is outside the
    -- approved URL index. Recompute every remaining non-rejected URL, and
    -- stop if two of them would share a key.
    select string_agg(collided.normalized, ', ')
    into collision_text
    from (
      select public.normalize_source_url(s.url) as normalized
      from public.sources s
      where s.review_status = 'approved'
      group by 1
      having count(*) > 1
    ) collided;

    if collision_text is not null then
      raise exception 'approved url_normalized collision: %', collision_text;
    end if;

    select string_agg(collided.normalized, ', ')
    into collision_text
    from (
      select public.normalize_source_url(s.url) as normalized
      from public.sources s
      where s.review_status in ('draft', 'needs_review')
      group by 1
      having count(*) > 1
    ) collided;

    if collision_text is not null then
      raise exception 'open url_normalized collision: %', collision_text;
    end if;

    select string_agg(collided.normalized || ' ' || collided.content_hash, ', ')
    into collision_text
    from (
      select public.normalize_source_url(s.url) as normalized, s.content_hash
      from public.sources s
      where s.review_status <> 'rejected'
        and s.content_hash is not null
      group by 1, 2
      having count(*) > 1
    ) collided;

    if collision_text is not null then
      raise exception 'url and content hash collision: %', collision_text;
    end if;

    drop index if exists public.sources_open_url_normalized_uidx;
    drop index if exists public.sources_approved_url_normalized_uidx;
    drop index if exists public.sources_url_hash_active_uidx;

    update public.sources
    set url_normalized = public.normalize_source_url(url)
    where review_status <> 'rejected'
      and url_normalized is distinct from public.normalize_source_url(url);

    create unique index sources_open_url_normalized_uidx
      on public.sources (url_normalized)
      where review_status in ('draft', 'needs_review');

    create unique index sources_approved_url_normalized_uidx
      on public.sources (url_normalized)
      where review_status = 'approved';

    create unique index sources_url_hash_active_uidx
      on public.sources (url_normalized, content_hash)
      where content_hash is not null
        and review_status <> 'rejected';

    -- Dates taken from the cited page. Applied only when every claim date is
    -- still null, so a date a person already set is left alone.
    update public.claims
    set relationship_date = '2026-11-10'
    where claim_key = 'categorize-0069b486-cb9a-46e9-97df-a7c2e9a221e9'
      and relationship_date is null
      and published_at is null
      and adopted_at is null
      and applicable_from is null
      and observed_at is null;
    if found then
      raise notice 'date 2026-11-10 relationship_date for categorize-0069b486-cb9a-46e9-97df-a7c2e9a221e9 source https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en locator took place in Brussels on 10 November 2026';
    end if;

    update public.claims
    set published_at = date '2026-10-05'
    where claim_key = 'categorize-336e4fb2-0635-4aa3-a052-4e26a550224a'
      and relationship_date is null
      and published_at is null
      and adopted_at is null
      and applicable_from is null
      and observed_at is null;
    if found then
      raise notice 'date 2026-10-05 published_at for categorize-336e4fb2-0635-4aa3-a052-4e26a550224a source https://data.consilium.europa.eu/doc/document/ST-13777-2026-INIT/en/pdf locator Brussels, 5 October 2026';
    end if;

    update public.claims
    set relationship_date = '2026-11-10'
    where claim_key = 'categorize-48c16d21-58b3-416a-8fb1-5e94d6374ebb'
      and relationship_date is null
      and published_at is null
      and adopted_at is null
      and applicable_from is null
      and observed_at is null;
    if found then
      raise notice 'date 2026-11-10 relationship_date for categorize-48c16d21-58b3-416a-8fb1-5e94d6374ebb source https://finance.ec.europa.eu/document/download/041e52d2-38b7-4a6b-b6dc-03ae35aa7f97_en?filename=261111-uk-eu-forum-joint-statement_en.pdf locator Brussels, 10 November 2026';
    end if;

    update public.claims
    set published_at = date '2026-11-09'
    where claim_key = 'categorize-5ef1c65b-d7f3-45e5-b01d-897a23984616'
      and relationship_date is null
      and published_at is null
      and adopted_at is null
      and applicable_from is null
      and observed_at is null;
    if found then
      raise notice 'date 2026-11-09 published_at for categorize-5ef1c65b-d7f3-45e5-b01d-897a23984616 source https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en locator Publication date 9 November 2026';
    end if;

    update public.claims
    set applicable_from = date '2023-03-23'
    where claim_key = 'categorize-5f3c20d6-10f3-4b5d-87d7-c865f4bcd513'
      and relationship_date is null
      and published_at is null
      and adopted_at is null
      and applicable_from is null
      and observed_at is null;
    if found then
      raise notice 'date 2023-03-23 applicable_from for categorize-5f3c20d6-10f3-4b5d-87d7-c865f4bcd513 source https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/dlt-pilot-regime locator started applying in the EU as of 23 March 2023';
    end if;

    update public.claims
    set relationship_date = '2026-10-16'
    where claim_key = 'categorize-ae717322-b986-498a-b966-0c44ce0aac4c'
      and relationship_date is null
      and published_at is null
      and adopted_at is null
      and applicable_from is null
      and observed_at is null;
    if found then
      raise notice 'date 2026-10-16 relationship_date for categorize-ae717322-b986-498a-b966-0c44ce0aac4c source https://www.esma.europa.eu/sites/default/files/2026-01/Authorised_DLT_Market_Infrastructures.pdf locator Starting date of specific permission 16 October 2026';
    end if;

    update public.claims
    set relationship_date = '2026-10-09'
    where claim_key = 'categorize-e81fa79f-e2b5-44f9-9988-c59bc0cf5520'
      and relationship_date is null
      and published_at is null
      and adopted_at is null
      and applicable_from is null
      and observed_at is null;
    if found then
      raise notice 'date 2026-10-09 relationship_date for categorize-e81fa79f-e2b5-44f9-9988-c59bc0cf5520 source https://www.consilium.europa.eu/en/policies/market-integration-and-supervision-misp locator On 9 October 2026, the Council agreed on the key elements of its negotiating position';
    end if;

    update public.claims
    set relationship_date = '2026-11'
    where claim_key = 'manual-2f18187a-32d5-4d67-a065-9ffa6250c9f2'
      and relationship_date is null
      and published_at is null
      and adopted_at is null
      and applicable_from is null
      and observed_at is null;
    if found then
      raise notice 'date 2026-11 relationship_date for manual-2f18187a-32d5-4d67-a065-9ffa6250c9f2 source https://www.iosco.org/library/pubdocs/pdf/IOSCOPD832.pdf locator cover November 2026';
    end if;

    for null_row in
      select c.claim_key, s.url, s.short_id, s.publication_date
      from public.claims c
      left join public.claim_sources cs on cs.claim_id = c.id
      left join public.sources s on s.id = cs.source_id
      where c.relationship_date is null
        and c.published_at is null
        and c.adopted_at is null
        and c.applicable_from is null
        and c.observed_at is null
        and c.review_status <> 'rejected'
    loop
      raise notice 'date left null: % source % % publication_date %',
        null_row.claim_key,
        coalesce(null_row.short_id, '(no short id)'),
        coalesce(null_row.url, '(no source)'),
        coalesce(null_row.publication_date, '(null)');
    end loop;

    update public.entities
    set jurisdiction = 'EU'
    where jurisdiction is null
      and short_id in (
        'DLTPR', 'MISP', 'MASTER_REG', 'MASTER_DIR', 'SFR', 'CSDR', 'MIFID', 'MICA',
        'SIU', 'EC', 'COUNCIL', 'EP', 'ESMA', 'ECB', 'TRIALS24', 'PONTES', 'APPIA',
        'EBSI', 'EBP', 'SANDBOX', 'EIB', 'ESM', 'AFME', 'EFAMA'
      );

    update public.entities set jurisdiction = 'DE'
    where jurisdiction is null and short_id in ('BAFIN', 'BUBA', 'X21', 'X360', 'SETUR');

    update public.entities set jurisdiction = 'CZ'
    where jurisdiction is null and short_id in ('CNB', 'CSDP');

    update public.entities set jurisdiction = 'LT'
    where jurisdiction is null and short_id in ('LB', 'AXIO');

    update public.entities set jurisdiction = 'FR'
    where jurisdiction is null and short_id in ('ACPR', 'BDF', 'LISE', 'CDC');

    update public.entities set jurisdiction = 'ES'
    where jurisdiction is null and short_id in ('CNMV', 'SECZ');

    update public.entities set jurisdiction = 'FR / IT'
    where jurisdiction is null and short_id = 'AMF_CONSOB';

    update public.entities set jurisdiction = 'IT'
    where jurisdiction is null and short_id in ('BDI', 'ASSOG');

    update public.entities set jurisdiction = 'SI'
    where jurisdiction is null and short_id = 'SLO';

    update public.entities set jurisdiction = 'LU'
    where jurisdiction is null and short_id = 'LUX';

    -- S48 stores 'BE / EU'. The platform is Euroclear's Belgian infrastructure.
    update public.entities set jurisdiction = 'BE'
    where jurisdiction is null and short_id = 'DFMI';

    update public.entities set jurisdiction = 'International'
    where jurisdiction is null and short_id = 'GBBC';

    -- D7 is not set. The description names both Deutsche Boerse and Luxembourg.

    update public.entities
    set jurisdiction = 'EU'
    where jurisdiction is null
      and review_status <> 'rejected'
      and regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g') in (
        'European Union',
        'European Commission'
      );

    update public.entities
    set jurisdiction = 'GB'
    where jurisdiction is null
      and review_status <> 'rejected'
      and regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g') in (
        'United Kingdom of Great Britain and Northern Ireland',
        'United Kingdom of Great Britain and Northern Ireland (UK)'
      );

    update public.entities e
    set jurisdiction = 'International'
    where e.jurisdiction is null
      and e.review_status <> 'rejected'
      and (
        regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') in (
          'IOSCO',
          'International Organization of Securities Commissions'
        )
        or exists (
          select 1
          from public.entity_aliases a
          where a.entity_id = e.id
            and regexp_replace(btrim(a.alias), '[[:space:]]+', ' ', 'g') in (
              'IOSCO',
              'International Organization of Securities Commissions'
            )
        )
      );

    update public.entities
    set jurisdiction = 'DE'
    where jurisdiction is null
      and review_status <> 'rejected'
      and regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g')
        = 'Baden-Württembergische Wertpapierbörse GmbH';

    update public.sources s
    set jurisdiction = picked.jurisdiction
    from (
      select s2.id, min(e.jurisdiction) as jurisdiction
      from public.sources s2
      join public.claim_sources cs on cs.source_id = s2.id
      join public.claims c on c.id = cs.claim_id
      join public.entities e on e.id in (c.from_entity_id, c.to_entity_id)
      where s2.jurisdiction is null
        and nullif(btrim(e.jurisdiction), '') is not null
      group by s2.id
      having count(distinct e.jurisdiction) = 1
    ) picked
    where s.id = picked.id
      and s.jurisdiction is null;

    for source_row in
      select coalesce(s.short_id, '(no short id)') as short_id, s.url
      from public.sources s
      where s.review_status <> 'rejected'
        and s.jurisdiction is null
    loop
      raise notice 'source jurisdiction left null: % %', source_row.short_id, source_row.url;
    end loop;

    for open_name in
      select e.name
      from public.entities e
      where e.review_status <> 'rejected'
        and e.jurisdiction is null
      order by e.name
    loop
      raise notice 'entity jurisdiction left null: %', open_name;
    end loop;

    if exists (
      select 1
      from qa_entity_gate g
      join public.entities e on e.id = g.id
      where e.review_status is distinct from g.review_status
    ) then
      raise exception 'qa data fix changed an entity review_status';
    end if;

    if exists (
      select 1
      from qa_claim_gate g
      join public.claims c on c.id = g.id
      where c.review_status is distinct from g.review_status
         or c.legal_state is distinct from g.legal_state
         or c.body is distinct from g.body
         or c.last_verified_at is distinct from g.last_verified_at
    ) then
      raise exception 'qa data fix changed a protected claim column';
    end if;

    if exists (
      select 1
      from qa_source_gate g
      join public.sources s on s.id = g.id
      where (
          s.review_status is distinct from g.review_status
          and s.id is distinct from retired_id
        )
         or s.rights_class is distinct from g.rights_class
         or s.last_verified_at is distinct from g.last_verified_at
    ) then
      raise exception 'qa data fix changed a protected source column';
    end if;

    if exists (
      select 1
      from qa_event_gate g
      join public.events e on e.id = g.id
      where e.review_status is distinct from g.review_status
         or e.last_verified_at is distinct from g.last_verified_at
    ) then
      raise exception 'qa data fix changed a protected event column';
    end if;
  exception
    when others then
      for guard in select nsp, rel, tg from qa_guards order by nsp, rel, tg loop
        execute format('alter table %I.%I enable trigger %I', guard.nsp, guard.rel, guard.tg);
      end loop;
      raise;
  end;

  for guard in select nsp, rel, tg from qa_guards order by nsp, rel, tg loop
    execute format('alter table %I.%I enable trigger %I', guard.nsp, guard.rel, guard.tg);
  end loop;
end;
$apply$;

comment on function public.apply_qa_data_group() is
  'Applies the QA data fixes once. S16 is rejected when a working EUR-Lex row exists. Other review_status values, and legal_state, rights_class, and last_verified_at, are not changed.';

revoke all on function public.apply_qa_data_group() from public, anon, authenticated, ingest, reviewer;

select public.apply_qa_data_group();

create or replace function public.accept_maintenance_suggestion(p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  sug public.maintenance_suggestions%rowtype;
  entity_status review_status;
  entity_kind text;
  entity_name text;
  survivor_status review_status;
  survivor_name text;
  clean_kind text;
  clean_relation text;
  clean_value text;
  claim_status review_status;
  claim_relation text;
  snap_legal legal_state;
  snap_body text;
  snap_verified timestamptz;
  snap_rights text;
  source_status review_status;
  source_value text;
  updated_count integer;
  pair_dropped uuid;
  pair_survivor uuid;
  kept_name text;
  alias_text text;
  fk record;
  guard record;
  remaining bigint;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select *
  into sug
  from public.maintenance_suggestions
  where id = p_id
  for update;

  if not found then
    raise exception 'suggestion was not found'
      using errcode = 'P0002';
  end if;

  if sug.status is distinct from 'open' then
    raise exception 'suggestion is not open'
      using errcode = '55000';
  end if;

  if sug.job = 'kind' then
    clean_kind := regexp_replace(btrim(sug.proposed_value), '[[:space:]]+', ' ', 'g');

    select e.review_status, e.kind
    into entity_status, entity_kind
    from public.entities e
    where e.id = sug.entity_id
    for update;

    if entity_status is null then
      raise exception 'entity was not found'
        using errcode = 'P0002';
    end if;

    if entity_status = 'approved' then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if entity_status not in ('draft', 'needs_review') then
      raise exception 'a rejected entity is not changed'
        using errcode = '55000';
    end if;

    if clean_kind = '' or length(clean_kind) > 80 then
      raise exception 'a kind suggestion must be a new kind'
        using errcode = '55000';
    end if;

    if clean_kind = regexp_replace(btrim(entity_kind), '[[:space:]]+', ' ', 'g') then
      raise exception 'the kind is already set'
        using errcode = '55000';
    end if;

    update public.entities
    set kind = clean_kind
    where id = sug.entity_id
      and review_status in ('draft', 'needs_review');

    get diagnostics updated_count = row_count;
    if updated_count <> 1 then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;
  elsif sug.job = 'merge' then
    pair_dropped := sug.entity_id;
    pair_survivor := sug.survivor_entity_id;

    if pair_dropped is null
       or pair_survivor is null
       or pair_dropped = pair_survivor
    then
      raise exception 'a merge suggestion needs two entities'
        using errcode = '55000';
    end if;

    perform 1
    from public.entities e
    where e.id in (pair_dropped, pair_survivor)
    order by e.id
    for update;

    select e.review_status, e.name
    into entity_status, entity_name
    from public.entities e
    where e.id = pair_dropped;

    select e.review_status, e.name
    into survivor_status, survivor_name
    from public.entities e
    where e.id = pair_survivor;

    if entity_status is null or survivor_status is null then
      raise exception 'entity was not found'
        using errcode = 'P0002';
    end if;

    if entity_status = 'approved' then
      raise exception 'an approved entity is not dropped'
        using errcode = '55000';
    end if;

    if entity_status not in ('draft', 'needs_review')
       or survivor_status not in ('draft', 'needs_review', 'approved')
       or entity_status = 'rejected'
       or survivor_status = 'rejected'
    then
      raise exception 'a rejected entity is not changed'
        using errcode = '55000';
    end if;

    if public.maintenance_names_are_narrower(entity_name, survivor_name) then
      raise exception 'that merge is not allowed'
        using errcode = '55000';
    end if;

    if exists (
      select 1
      from pg_catalog.pg_constraint con
      where con.contype = 'f'
        and con.confrelid = 'public.entities'::regclass
        and pg_catalog.array_length(con.conkey, 1) is distinct from 1
    ) then
      raise exception 'entity merge cannot move a multi-column foreign key'
        using errcode = '55000';
    end if;

    create temp table if not exists merge_claim_gate (
      id uuid,
      review_status review_status,
      legal_state legal_state,
      body text,
      last_verified_at timestamptz,
      relation_label text
    ) on commit drop;

    create temp table if not exists merge_source_gate (
      id uuid,
      review_status review_status,
      rights_class text,
      last_verified_at timestamptz
    ) on commit drop;

    create temp table if not exists merge_event_gate (
      id uuid,
      review_status review_status,
      last_verified_at timestamptz
    ) on commit drop;

    create temp table if not exists merge_survivor_gate (
      id uuid,
      kind text,
      name text,
      review_status review_status,
      description text
    ) on commit drop;

    truncate merge_claim_gate, merge_source_gate, merge_event_gate, merge_survivor_gate;

    insert into merge_claim_gate
    select id, review_status, legal_state, body, last_verified_at, relation_label
    from public.claims;

    insert into merge_source_gate
    select id, review_status, rights_class, last_verified_at
    from public.sources;

    insert into merge_event_gate
    select id, review_status, last_verified_at
    from public.events;

    insert into merge_survivor_gate
    select id, kind, name, review_status, description
    from public.entities
    where id = pair_survivor;

    create temp table if not exists merge_fks (
      nsp name,
      rel name,
      col name
    ) on commit drop;

    truncate merge_fks;

    insert into merge_fks (nsp, rel, col)
    select n.nspname, c.relname, a.attname
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_class c on c.oid = con.conrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a
      on a.attrelid = c.oid
     and a.attnum = con.conkey[1]
    where con.contype = 'f'
      and con.confrelid = 'public.entities'::regclass
      and pg_catalog.array_length(con.conkey, 1) = 1
      and c.relname <> 'maintenance_suggestions';

    create temp table if not exists merge_guards (
      nsp name,
      rel name,
      tg name
    ) on commit drop;

    truncate merge_guards;

    insert into merge_guards (nsp, rel, tg)
    select distinct n.nspname, c.relname, t.tgname
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_proc p on p.oid = t.tgfoid
    join pg_catalog.pg_namespace pn on pn.oid = p.pronamespace
    where not t.tgisinternal
      and pn.nspname = 'public'
      and p.proname = 'guard_reviewed_row'
      and (n.nspname, c.relname) in (
        select f.nsp, f.rel from merge_fks f
      );

    kept_name := regexp_replace(btrim(survivor_name), '[[:space:]]+', ' ', 'g');
    alias_text := regexp_replace(btrim(entity_name), '[[:space:]]+', ' ', 'g');

    if alias_text is distinct from kept_name
       and not exists (
         select 1
         from public.entity_aliases a
         where public.normalize_entity_name(a.alias)
             = public.normalize_entity_name(alias_text)
       )
       and not exists (
         select 1
         from public.entities e
         where e.id <> pair_dropped
           and e.id <> pair_survivor
           and e.review_status <> 'rejected'
           and public.normalize_entity_name(e.name)
             = public.normalize_entity_name(alias_text)
       )
    then
      insert into public.entity_aliases (entity_id, alias)
      values (pair_survivor, alias_text);
    elsif exists (
      select 1
      from public.entities e
      where e.id <> pair_dropped
        and e.id <> pair_survivor
        and e.review_status <> 'rejected'
        and public.normalize_entity_name(e.name)
          = public.normalize_entity_name(alias_text)
    ) or exists (
      select 1
      from public.entity_aliases a
      where a.entity_id <> pair_survivor
        and a.entity_id <> pair_dropped
        and public.normalize_entity_name(a.alias)
          = public.normalize_entity_name(alias_text)
    ) then
      raise exception 'that name already belongs to another entity'
        using errcode = '23505';
    end if;

    for guard in select nsp, rel, tg from merge_guards order by nsp, rel, tg loop
      execute format('alter table %I.%I disable trigger %I', guard.nsp, guard.rel, guard.tg);
    end loop;

    begin
      delete from public.entity_aliases gone
      where gone.entity_id = pair_dropped
        and exists (
          select 1
          from public.entity_aliases kept
          where kept.id <> gone.id
            and public.normalize_entity_name(kept.alias)
              = public.normalize_entity_name(gone.alias)
        );

      for fk in select nsp, rel, col from merge_fks loop
        execute format(
          'update %I.%I set %I = $1 where %I = $2',
          fk.nsp, fk.rel, fk.col, fk.col
        )
        using pair_survivor, pair_dropped;
      end loop;

      for fk in select nsp, rel, col from merge_fks loop
        execute format(
          'select count(*) from %I.%I where %I = $1',
          fk.nsp, fk.rel, fk.col
        )
        into remaining
        using pair_dropped;

        if remaining > 0 then
          raise exception 'entity % still referenced by %.%',
            pair_dropped, fk.nsp, fk.rel
            using errcode = '55000';
        end if;
      end loop;

      if exists (
        select 1
        from merge_claim_gate g
        join public.claims c on c.id = g.id
        where c.review_status is distinct from g.review_status
           or c.legal_state is distinct from g.legal_state
           or c.body is distinct from g.body
           or c.last_verified_at is distinct from g.last_verified_at
           or c.relation_label is distinct from g.relation_label
      ) or (select count(*) from public.claims) is distinct from (select count(*) from merge_claim_gate)
      then
        raise exception 'entity merge changed a protected claim column'
          using errcode = '55000';
      end if;

      if exists (
        select 1
        from merge_source_gate g
        join public.sources s on s.id = g.id
        where s.review_status is distinct from g.review_status
           or s.rights_class is distinct from g.rights_class
           or s.last_verified_at is distinct from g.last_verified_at
      ) or (select count(*) from public.sources) is distinct from (select count(*) from merge_source_gate)
      then
        raise exception 'entity merge changed a protected source column'
          using errcode = '55000';
      end if;

      if exists (
        select 1
        from merge_event_gate g
        join public.events e on e.id = g.id
        where e.review_status is distinct from g.review_status
           or e.last_verified_at is distinct from g.last_verified_at
      ) then
        raise exception 'entity merge changed a protected event column'
          using errcode = '55000';
      end if;

      if exists (
        select 1
        from merge_survivor_gate g
        join public.entities e on e.id = g.id
        where e.kind is distinct from g.kind
           or e.name is distinct from g.name
           or e.review_status is distinct from g.review_status
           or e.description is distinct from g.description
      ) then
        raise exception 'entity merge changed the survivor'
          using errcode = '55000';
      end if;
    exception
      when others then
        for guard in select nsp, rel, tg from merge_guards order by nsp, rel, tg loop
          execute format('alter table %I.%I enable trigger %I', guard.nsp, guard.rel, guard.tg);
        end loop;
        raise;
    end;

    for guard in select nsp, rel, tg from merge_guards order by nsp, rel, tg loop
      execute format('alter table %I.%I enable trigger %I', guard.nsp, guard.rel, guard.tg);
    end loop;

    if (select t.tgenabled from pg_catalog.pg_trigger t where t.tgname = 'claims_review_guard')
         is distinct from 'O'
    then
      raise exception 'claims_review_guard was not restored'
        using errcode = '55000';
    end if;

    delete from public.entities
    where id = pair_dropped
      and review_status in ('draft', 'needs_review');

    get diagnostics updated_count = row_count;
    if updated_count <> 1 then
      raise exception 'an approved entity is not dropped'
        using errcode = '55000';
    end if;

    update public.maintenance_suggestions
    set status = 'dismissed'
    where status = 'open'
      and id <> sug.id
      and (
        entity_id = pair_dropped
        or survivor_entity_id = pair_dropped
      );
  elsif sug.job = 'relation' then
    clean_relation := regexp_replace(btrim(sug.proposed_value), '[[:space:]]+', ' ', 'g');

    if public.maintenance_relation_problem(clean_relation) is not null then
      raise exception 'a draft relation must be a short verb phrase for the document'
        using errcode = '55000';
    end if;

    select c.review_status, c.relation_label, c.legal_state, c.body, c.last_verified_at
    into claim_status, claim_relation, snap_legal, snap_body, snap_verified
    from public.claims c
    where c.id = sug.claim_id
    for update;

    if claim_status is null then
      raise exception 'claim was not found'
        using errcode = 'P0002';
    end if;

    if claim_status = 'approved' then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if claim_status not in ('draft', 'needs_review') then
      raise exception 'a rejected claim is not changed'
        using errcode = '55000';
    end if;

    if regexp_replace(btrim(coalesce(claim_relation, '')), '[[:space:]]+', ' ', 'g')
         = clean_relation
    then
      raise exception 'the relation is already set'
        using errcode = '55000';
    end if;

    update public.claims
    set relation_label = clean_relation
    where id = sug.claim_id
      and review_status in ('draft', 'needs_review');

    get diagnostics updated_count = row_count;
    if updated_count <> 1 then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if exists (
      select 1
      from public.claims c
      where c.id = sug.claim_id
        and (
          c.review_status is distinct from claim_status
          or c.legal_state is distinct from snap_legal
          or c.body is distinct from snap_body
          or c.last_verified_at is distinct from snap_verified
          or c.relation_label is distinct from clean_relation
        )
    ) then
      raise exception 'a relation change touched another claim column'
        using errcode = '55000';
    end if;
  elsif sug.job = 'empty_field' then
    clean_value := regexp_replace(btrim(sug.proposed_value), '[[:space:]]+', ' ', 'g');

    if public.maintenance_field_problem(sug.field_name, clean_value) is not null then
      raise exception 'a source field is required'
        using errcode = '55000';
    end if;

    select s.review_status,
      s.rights_class,
      s.last_verified_at,
      case sug.field_name
        when 'publisher' then s.publisher
        when 'title' then s.title
        when 'jurisdiction' then s.jurisdiction
        when 'source_type' then s.source_type
      end
    into source_status, snap_rights, snap_verified, source_value
    from public.sources s
    where s.id = sug.source_id
    for update;

    if source_status is null then
      raise exception 'source was not found'
        using errcode = 'P0002';
    end if;

    if source_status = 'approved' then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if source_status not in ('draft', 'needs_review') then
      raise exception 'a rejected source is not changed'
        using errcode = '55000';
    end if;

    if nullif(btrim(coalesce(source_value, '')), '') is not null then
      raise exception 'that field is already set'
        using errcode = '55000';
    end if;

    if sug.field_name = 'publisher' then
      update public.sources
      set publisher = clean_value
      where id = sug.source_id
        and review_status in ('draft', 'needs_review')
        and nullif(btrim(coalesce(publisher, '')), '') is null;
    elsif sug.field_name = 'title' then
      update public.sources
      set title = clean_value
      where id = sug.source_id
        and review_status in ('draft', 'needs_review')
        and nullif(btrim(coalesce(title, '')), '') is null;
    elsif sug.field_name = 'jurisdiction' then
      update public.sources
      set jurisdiction = clean_value
      where id = sug.source_id
        and review_status in ('draft', 'needs_review')
        and nullif(btrim(coalesce(jurisdiction, '')), '') is null;
    elsif sug.field_name = 'source_type' then
      update public.sources
      set source_type = clean_value
      where id = sug.source_id
        and review_status in ('draft', 'needs_review')
        and nullif(btrim(coalesce(source_type, '')), '') is null;
    else
      raise exception 'a source field is required'
        using errcode = '55000';
    end if;

    get diagnostics updated_count = row_count;
    if updated_count <> 1 then
      raise exception 'that field is already set'
        using errcode = '55000';
    end if;

    if exists (
      select 1
      from public.sources s
      where s.id = sug.source_id
        and (
          s.review_status is distinct from source_status
          or s.rights_class is distinct from snap_rights
          or s.last_verified_at is distinct from snap_verified
        )
    ) then
      raise exception 'an empty field change touched a protected source column'
        using errcode = '55000';
    end if;
  elsif sug.job = 'match' then
    if sug.survivor_entity_id is null then
      raise exception 'an unknown kind is not stored as a chip'
        using errcode = '55000';
    end if;

    perform 1
    from public.entities
    where id = sug.survivor_entity_id
    for update;

    if not found then
      raise exception 'entity was not found'
        using errcode = 'P0002';
    end if;

    if exists (
      select 1
      from public.entities e
      where e.review_status <> 'rejected'
        and e.id <> sug.survivor_entity_id
        and public.normalize_entity_name(e.name) = public.normalize_entity_name(sug.proposed_value)
    ) or exists (
      select 1
      from public.entity_aliases a
      join public.entities e on e.id = a.entity_id
      where e.review_status <> 'rejected'
        and a.entity_id <> sug.survivor_entity_id
        and public.normalize_entity_name(a.alias) = public.normalize_entity_name(sug.proposed_value)
    ) then
      raise exception 'that name is already another entity'
        using errcode = '55000';
    end if;

    if public.normalize_entity_name(sug.proposed_value)
         is distinct from public.normalize_entity_name(
           (select e.name from public.entities e where e.id = sug.survivor_entity_id)
         )
       and not exists (
         select 1
         from public.entity_aliases a
         where public.normalize_entity_name(a.alias) = public.normalize_entity_name(sug.proposed_value)
       )
    then
      insert into public.entity_aliases (entity_id, alias)
      values (
        sug.survivor_entity_id,
        regexp_replace(btrim(sug.proposed_value), '[[:space:]]+', ' ', 'g')
      );
    end if;
  else
    raise exception 'a suggestion must be a change'
      using errcode = '55000';
  end if;

  update public.maintenance_suggestions
  set status = 'accepted'
  where id = sug.id
    and status = 'open';
end;
$$;


comment on function public.accept_maintenance_suggestion(uuid) is
  'Applies one open suggestion. Kind sets entities.kind. Merge stores the dropped name as an alias, repoints foreign keys, and deletes the dropped draft entity. Match stores the proposed name as an alias and does not insert a chip for an unknown kind. Relation sets relation_label. Empty field fills one blank publisher, title, jurisdiction, or source_type. Does not approve and does not set legal_state, review_status, rights_class, or last_verified_at.';

drop function public.apply_qa_data_group();
