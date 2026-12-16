-- Workstream 2, part B: one article can produce 1 to 3 draft claims
-- that share one source, and AI-written claim text stays flagged until a
-- person confirms it.
--
-- Code:
-- - claims.body_ai_suggested. Existing rows get false from the default.
--   Approval is refused while it is true.
-- - source_claim_key(prefix, source, slot). Slot 1 is prefix-uuid.
--   Slot 2 and up are prefix-uuid-n. Prefixes: manual, categorize, import.
-- - admin_insert_draft_claims inserts one source and 1 to 3 draft claims.
--   admin_insert_draft is not changed. Old code still calls it.
-- - assert_claim_approvable gains one check. Everything else in it is the
--   same.
--
-- No new trigger. No row is written. Running this file twice changes nothing.
-- Safe to apply before the merge: nothing in the old code reads the column
-- or calls the new functions, and there are no open drafts.
--
-- This file does not connect to the hosted project.


alter table public.claims
  add column if not exists body_ai_suggested boolean not null default false;

comment on column public.claims.body is
  'Hot article, categorization or bulk import may pre-fill this on a draft insert as AI-suggested text (body_ai_suggested = true). It is a short abstract, not a quotation. A person edits or confirms it before approval. Ingest cannot change the body later and cannot set last_verified_at.';

comment on column public.claims.body_ai_suggested is
  'True while the body is AI-suggested and no person has confirmed it against the source. Approval is refused while true.';

grant insert (body_ai_suggested), update (body_ai_suggested) on public.claims to authenticated;
grant insert (body_ai_suggested) on public.claims to ingest;


create or replace function public.assert_claim_approvable(
  p_claim_id uuid,
  p_legal_state legal_state,
  p_body text
)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if p_legal_state is null then
    raise exception 'promote_claim requires legal_state'
      using errcode = '55000';
  end if;

  if p_body is null or nullif(btrim(p_body), '') is null then
    raise exception 'promote_claim requires a non-empty body'
      using errcode = '55000';
  end if;

  if not exists (
    select 1
    from claim_sources cs
    where cs.claim_id = p_claim_id
  ) or exists (
    select 1
    from claim_sources cs
    where cs.claim_id = p_claim_id
      and nullif(btrim(coalesce(cs.quote_or_locator, '')), '') is null
  ) then
    raise exception 'promote_claim requires a non-empty quote_or_locator on every linked source'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from claim_sources cs
    left join sources s on s.id = cs.source_id
    where cs.claim_id = p_claim_id
      and (
        s.id is null
        or s.review_status is distinct from 'approved'
        or s.content_hash is null
        or nullif(btrim(s.content_hash), '') is null
        or s.last_verified_at is null
        or s.rights_class is null
        or s.rights_class not in ('link_only', 'summary_ok', 'short_quote')
      )
  ) then
    raise exception 'promote_claim requires every linked source to be approved, with content_hash, last_verified_at, and a publishable rights_class'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from claims
    where id = p_claim_id
      and body_ai_suggested
  ) then
    raise exception 'Check and confirm the claim text against the source before approving.'
      using errcode = '55000';
  end if;
end;
$$;


create or replace function public.source_claim_key(
  p_prefix text,
  p_source_id uuid,
  p_slot int
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
begin
  if p_prefix is null or p_prefix not in ('manual', 'categorize', 'import') then
    raise exception 'unknown claim key prefix'
      using errcode = '55000';
  end if;

  if p_source_id is null then
    raise exception 'a claim key needs a source'
      using errcode = '55000';
  end if;

  if p_slot is null or p_slot < 1 then
    raise exception 'a claim key slot starts at 1'
      using errcode = '55000';
  end if;

  if p_slot = 1 then
    return p_prefix || '-' || p_source_id::text;
  end if;

  return p_prefix || '-' || p_source_id::text || '-' || p_slot::text;
end;
$$;

comment on function public.source_claim_key(text, uuid, int) is
  'Claim key for one slot of a source. Slot 1 is prefix-uuid. Slot 2 and up are prefix-uuid-n. Prefixes are manual, categorize, and import.';

revoke all on function public.source_claim_key(text, uuid, int) from public;
grant execute on function public.source_claim_key(text, uuid, int) to authenticated, ingest;
revoke all on function public.source_claim_key(text, uuid, int) from anon;


create or replace function public.admin_insert_draft_claims(
  p_url text,
  p_title text,
  p_publication_date text,
  p_claims jsonb
)
returns uuid[]
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  new_source_id uuid;
  new_claim_id uuid;
  from_id uuid;
  to_id uuid;
  claim_ids uuid[] := '{}';
  clean_url text;
  clean_title text;
  clean_date text;
  claim_count int;
  i int;
  j int;
  item jsonb;
  clean_relation text;
  clean_body text;
  clean_locator text;
  clean_from text;
  clean_from_kind text;
  clean_to text;
  clean_to_kind text;
  clean_from_jurisdiction text;
  clean_to_jurisdiction text;
  clean_state text;
  relation_problem text;
  ai_value jsonb;
  ai_flag boolean;
  from_names text[] := '{}';
  from_kinds text[] := '{}';
  from_jurisdictions text[] := '{}';
  to_names text[] := '{}';
  to_kinds text[] := '{}';
  to_jurisdictions text[] := '{}';
  relations text[] := '{}';
  states legal_state[] := '{}';
  bodies text[] := '{}';
  locators text[] := '{}';
  flags boolean[] := '{}';
  existing_status review_status;
  existing_claim uuid;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  if jsonb_typeof(p_claims) is distinct from 'array' then
    raise exception 'A hot article saves 1 to 3 claims. Nothing was saved.'
      using errcode = '55000';
  end if;

  claim_count := jsonb_array_length(p_claims);
  if claim_count < 1 or claim_count > 3 then
    raise exception 'A hot article saves 1 to 3 claims. Nothing was saved.'
      using errcode = '55000';
  end if;

  clean_url := btrim(p_url);
  clean_title := nullif(
    regexp_replace(btrim(coalesce(p_title, '')), '[[:space:]]+', ' ', 'g'),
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

  if clean_title is not null and (
    length(clean_title) > 300
    or lower(clean_title) in ('untitled', '(none)', 'none')
    or right(clean_title, 1) in ('.', '!', '?')
  ) then
    raise exception 'a source title must be the document title'
      using errcode = '55000';
  end if;

  clean_date := nullif(btrim(coalesce(p_publication_date, '')), '');
  if clean_date is not null
     and clean_date !~ '^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$' then
    raise exception 'a publication date must be a year, a year and month, or a full day'
      using errcode = '55000';
  end if;

  for i in 0 .. claim_count - 1 loop
    item := p_claims -> i;
    if jsonb_typeof(item) is distinct from 'object' then
      raise exception 'A hot article saves 1 to 3 claims. Nothing was saved.'
        using errcode = '55000';
    end if;

    clean_relation := regexp_replace(btrim(coalesce(item ->> 'relation', '')), '[[:space:]]+', ' ', 'g');
    clean_body := btrim(coalesce(item ->> 'body', ''));
    clean_locator := btrim(coalesce(item ->> 'locator', ''));
    clean_from := nullif(
      regexp_replace(btrim(coalesce(item ->> 'from_entity_name', '')), '[[:space:]]+', ' ', 'g'),
      ''
    );
    clean_to := nullif(
      regexp_replace(btrim(coalesce(item ->> 'to_entity_name', '')), '[[:space:]]+', ' ', 'g'),
      ''
    );
    clean_from_kind := nullif(
      regexp_replace(btrim(coalesce(item ->> 'from_entity_kind', '')), '[[:space:]]+', ' ', 'g'),
      ''
    );
    clean_to_kind := nullif(
      regexp_replace(btrim(coalesce(item ->> 'to_entity_kind', '')), '[[:space:]]+', ' ', 'g'),
      ''
    );
    clean_from_jurisdiction := nullif(
      regexp_replace(btrim(coalesce(item ->> 'from_entity_jurisdiction', '')), '[[:space:]]+', ' ', 'g'),
      ''
    );
    clean_to_jurisdiction := nullif(
      regexp_replace(btrim(coalesce(item ->> 'to_entity_jurisdiction', '')), '[[:space:]]+', ' ', 'g'),
      ''
    );
    clean_state := nullif(btrim(coalesce(item ->> 'legal_state', '')), '');
    ai_value := item -> 'body_ai_suggested';

    relation_problem := public.draft_relation_problem(clean_relation, clean_from, clean_to);
    if relation_problem is not null then
      raise exception 'The word "%" cannot be in the relation. Nothing was saved.', relation_problem
        using errcode = '55000';
    end if;

    if clean_relation = '' then
      raise exception 'a draft relation must be a short verb phrase for the document'
        using errcode = '55000';
    end if;

    if clean_title is not null and lower(clean_title) = lower(clean_relation) then
      raise exception 'a source title must be the document title'
        using errcode = '55000';
    end if;

    if clean_state is null or clean_state not in (
      'proposal', 'adopted', 'in_force', 'applicable', 'repealed', 'guidance'
    ) then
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

    if jsonb_typeof(ai_value) is distinct from 'boolean' then
      raise exception 'a claim needs body_ai_suggested true or false'
        using errcode = '55000';
    end if;

    ai_flag := (ai_value = 'true'::jsonb);
    from_names := from_names || clean_from;
    from_kinds := from_kinds || clean_from_kind;
    from_jurisdictions := from_jurisdictions || coalesce(clean_from_jurisdiction, '');
    to_names := to_names || clean_to;
    to_kinds := to_kinds || clean_to_kind;
    to_jurisdictions := to_jurisdictions || coalesce(clean_to_jurisdiction, '');
    relations := relations || clean_relation;
    states := states || clean_state::legal_state;
    bodies := bodies || clean_body;
    locators := locators || clean_locator;
    flags := flags || ai_flag;
  end loop;

  for i in 1 .. claim_count loop
    for j in 1 .. i - 1 loop
      if public.normalize_entity_name(from_names[i]) = public.normalize_entity_name(from_names[j])
         and public.normalize_entity_name(to_names[i]) = public.normalize_entity_name(to_names[j])
         and lower(btrim(relations[i])) = lower(btrim(relations[j]))
         and states[i] = states[j]
      then
        raise exception 'Two claims are the same. Nothing was saved.'
          using errcode = '55000';
      end if;
    end loop;
  end loop;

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
    from_names[1],
    clean_date
  )
  returning id into new_source_id;

  for i in 1 .. claim_count loop
    from_id := public.resolve_draft_entity(
      from_names[i],
      from_kinds[i],
      null,
      nullif(from_jurisdictions[i], '')
    );
    to_id := public.resolve_draft_entity(
      to_names[i],
      to_kinds[i],
      null,
      nullif(to_jurisdictions[i], '')
    );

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
      body,
      body_ai_suggested
    )
    values (
      public.source_claim_key('manual', new_source_id, i),
      1,
      from_id,
      to_id,
      relations[i],
      states[i],
      bodies[i],
      flags[i]
    )
    returning id into new_claim_id;

    insert into claim_sources (claim_id, source_id, quote_or_locator)
    values (new_claim_id, new_source_id, locators[i]);

    claim_ids := claim_ids || new_claim_id;
  end loop;

  return claim_ids;
end;
$$;

comment on function public.admin_insert_draft_claims(text, text, text, jsonb) is
  'Inserts one draft source and 1 to 3 draft claims that share it. Refuses a url_normalized that already has a non-rejected source. Refuses two claims with the same parties, relation, and legal state. Stores body_ai_suggested from the input. Does not set rights_class, review_status, or last_verified_at. Does not approve. Does not change admin_insert_draft.';

revoke all on function public.admin_insert_draft_claims(text, text, text, jsonb) from public;
grant execute on function public.admin_insert_draft_claims(text, text, text, jsonb) to authenticated;
revoke all on function public.admin_insert_draft_claims(text, text, text, jsonb) from anon, ingest, reviewer;
