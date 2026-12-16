-- Store the document's two parties on a console draft.
--
-- claims.entity_id and claims.other_entity_id already exist. This replaces
-- admin_insert_draft so a hot-article save can fill them when the categorizer
-- names the publisher (or the institution the document speaks for) and the
-- subject. A name that is already stored is reused. An existing entity is
-- not updated. review_status stays the default draft. last_verified_at stays
-- null. rights_class is not set. An existing claim is not updated.
--
-- The six-argument call still works: the party arguments default to null,
-- and then the claim's entity columns stay null.
--
-- This file does not connect to the hosted project and does not approve.

drop function if exists public.admin_insert_draft(text, text, text, legal_state, text, text);

create function public.admin_insert_draft(
  p_url text,
  p_title text,
  p_relation text,
  p_legal_state legal_state,
  p_body text,
  p_locator text,
  p_entity_name text default null,
  p_entity_kind text default null,
  p_other_entity_name text default null,
  p_other_entity_kind text default null
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  new_source_id uuid;
  new_claim_id uuid;
  party_id uuid;
  other_party_id uuid;
  clean_url text;
  clean_title text;
  clean_relation text;
  clean_body text;
  clean_locator text;
  clean_entity text;
  clean_entity_kind text;
  clean_other text;
  clean_other_kind text;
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
  clean_entity := nullif(
    regexp_replace(btrim(coalesce(p_entity_name, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_other := nullif(
    regexp_replace(btrim(coalesce(p_other_entity_name, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_entity_kind := nullif(
    regexp_replace(btrim(coalesce(p_entity_kind, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_other_kind := nullif(
    regexp_replace(btrim(coalesce(p_other_entity_kind, '')), '[[:space:]]+', ' ', 'g'),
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

  if clean_relation = ''
     or length(clean_relation) > 300
     or clean_relation ~ '[.!?;:]'
     or cardinality(regexp_split_to_array(clean_relation, ' ')) > 8
     or cardinality(regexp_split_to_array(clean_relation, ' ')) < 1
     or lower(split_part(clean_relation, ' ', 1)) in (
       'the', 'a', 'an', 'this', 'that', 'these', 'those'
     )
     or substring(clean_relation from 2) ~ '[[:upper:]]'
     or clean_relation ~* '\m(for example|for instance|one example|this example|an example|case study|this case|the case of|this deal|the deal|this transaction|the transaction|the first|minibonds?)\M'
  then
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

  if (clean_entity is null) is distinct from (clean_other is null) then
    raise exception 'a draft claim needs both parties'
      using errcode = '55000';
  end if;

  if clean_entity is not null and lower(clean_entity) = lower(clean_other) then
    raise exception 'a draft claim needs two parties'
      using errcode = '55000';
  end if;

  if clean_entity is not null and (
    clean_entity_kind is null
    or clean_other_kind is null
    or length(clean_entity) > 200
    or length(clean_other) > 200
    or length(clean_entity_kind) > 80
    or length(clean_other_kind) > 80
  ) then
    raise exception 'a draft claim needs both parties'
      using errcode = '55000';
  end if;

  insert into sources (url, url_normalized, title)
  values (clean_url, public.normalize_source_url(clean_url), clean_title)
  returning id into new_source_id;

  if clean_entity is not null then
    select e.id into party_id
    from entities e
    where lower(regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g')) = lower(clean_entity)
      and e.review_status <> 'rejected'
    order by case e.review_status
      when 'approved' then 0
      when 'needs_review' then 1
      when 'draft' then 2
      else 3
    end, e.created_at, e.id
    limit 1;

    if party_id is null then
      insert into entities (kind, name)
      values (clean_entity_kind, clean_entity)
      returning id into party_id;
    end if;

    select e.id into other_party_id
    from entities e
    where lower(regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g')) = lower(clean_other)
      and e.review_status <> 'rejected'
    order by case e.review_status
      when 'approved' then 0
      when 'needs_review' then 1
      when 'draft' then 2
      else 3
    end, e.created_at, e.id
    limit 1;

    if other_party_id is null then
      insert into entities (kind, name)
      values (clean_other_kind, clean_other)
      returning id into other_party_id;
    end if;
  end if;

  insert into claims (
    claim_key,
    version,
    entity_id,
    other_entity_id,
    relation_label,
    legal_state,
    body
  )
  values (
    'manual-' || new_source_id::text,
    1,
    party_id,
    other_party_id,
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
  text, text, text, legal_state, text, text, text, text, text, text
) is
  'Inserts one draft source and one draft claim. When party names are given, stores them on entity_id and other_entity_id and reuses an existing entity with the same name. Does not set rights_class, review_status, or last_verified_at. Does not approve and does not update an existing claim.';

revoke all on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text
) from public;

grant execute on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text
) to authenticated;

revoke all on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text
) from anon, ingest, reviewer;

grant select on public.entities to authenticated;

grant insert (kind, name) on public.entities to authenticated;

grant insert (entity_id, other_entity_id) on public.claims to authenticated;

create policy entities_admin_select on public.entities
  for select to authenticated
  using (console.is_console_admin());

create policy entities_admin_insert on public.entities
  for insert to authenticated
  with check (
    console.is_console_admin()
    and review_status = 'draft'
  );
