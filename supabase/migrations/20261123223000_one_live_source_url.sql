-- One live source per normalised URL.
--
-- Production had two non-rejected pairs. This file removes only those draft
-- rows, then stops if any other non-rejected pair remains. It does not delete
-- a third group to make the index fit.
--
-- ECB: draft claim f5cef9f8-fcdc-4834-bf80-68337dadc52b and draft source
-- 0d279e3e-660a-4801-ae4a-853f4f78ef9b. The approved claim
-- 59e95764-91da-4411-9671-65f980e8d03a and approved source
-- 74f16090-798f-4903-83b3-bdd5c07fb783 stay.
-- ESMA DLT Pilot Regime: orphan draft source
-- e367e7ea-6468-4e20-b052-611ece9c9b96, which has no claim. Approved source
-- 5f3c20d6-10f3-4b5d-87d7-c865f4bcd513 stays.
--
-- There is no claim_entities table. A claim points at shared entities, and
-- those entities are not deleted. claim_sources, language pages, and draft
-- hits are not cascaded (on delete restrict). An event or a supersedes link
-- stops the migration instead of being removed. The statements match on id
-- and an open review status, so a database without these rows is unchanged.
--
-- The split open and approved URL indexes are replaced by one index of every
-- non-rejected url_normalized. admin_insert_draft refuses that same key,
-- stores the publisher, and stores a publication date when one was given.
--
-- This file does not connect to the hosted project.

do $$
declare
  draft_claim constant uuid := 'f5cef9f8-fcdc-4834-bf80-68337dadc52b';
  draft_source constant uuid := '0d279e3e-660a-4801-ae4a-853f4f78ef9b';
  approved_claim constant uuid := '59e95764-91da-4411-9671-65f980e8d03a';
  approved_source constant uuid := '74f16090-798f-4903-83b3-bdd5c07fb783';
  orphan_source constant uuid := 'e367e7ea-6468-4e20-b052-611ece9c9b96';
  approved_claim_present boolean;
  approved_source_present boolean;
  duplicate_groups text;
begin
  approved_claim_present := exists (
    select 1 from claims
    where id = approved_claim
      and review_status = 'approved'
  );
  approved_source_present := exists (
    select 1 from sources
    where id = approved_source
      and review_status = 'approved'
  );

  if exists (
    select 1 from claims
    where id = approved_claim
      and review_status is distinct from 'approved'
  ) then
    raise exception 'the confirmed ECB claim is not approved. Nothing was deleted.'
      using errcode = '55000';
  end if;

  if exists (
    select 1 from sources
    where id = approved_source
      and review_status is distinct from 'approved'
  ) then
    raise exception 'the confirmed ECB source is not approved. Nothing was deleted.'
      using errcode = '55000';
  end if;

  if exists (
    select 1 from claims
    where id = draft_claim
      and review_status = 'approved'
  ) or exists (
    select 1 from sources
    where id in (draft_source, orphan_source)
      and review_status = 'approved'
  ) then
    raise exception 'refusing to delete an approved row. Nothing was deleted.'
      using errcode = '55000';
  end if;

  if exists (
    select 1 from events
    where claim_id = draft_claim
       or source_id in (draft_source, orphan_source)
  ) then
    raise exception 'an event still cites a draft URL row. Nothing was deleted.'
      using errcode = '55000';
  end if;

  if exists (
    select 1 from sources
    where supersedes_source_id in (draft_source, orphan_source)
  ) then
    raise exception 'another source still cites a draft URL row. Nothing was deleted.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from claim_sources cs
    join claims c on c.id = cs.claim_id
    where cs.source_id in (draft_source, orphan_source)
      and c.review_status = 'approved'
  ) then
    raise exception 'an approved claim still cites a draft URL row. Nothing was deleted.'
      using errcode = '55000';
  end if;

  -- Suggestions keep ids without a foreign key. Drop the ones that point at
  -- the rows about to be deleted so they do not name a missing source.
  delete from maintenance_suggestions
  where source_id in (draft_source, orphan_source)
     or claim_id = draft_claim;

  delete from confirmed_relation_suggestions
  where claim_id = draft_claim;

  delete from claim_sources cs
  using claims c
  where cs.claim_id = c.id
    and cs.source_id in (draft_source, orphan_source)
    and c.review_status in ('draft', 'needs_review');

  delete from claim_sources
  where claim_id = draft_claim
    and exists (
      select 1 from claims
      where id = draft_claim
        and review_status in ('draft', 'needs_review')
    );

  delete from claims
  where id = draft_claim
    and review_status in ('draft', 'needs_review');

  update draft_hits
  set source_id = null
  where source_id in (draft_source, orphan_source);

  delete from source_language_pages
  where source_id in (draft_source, orphan_source);

  delete from sources
  where id in (draft_source, orphan_source)
    and review_status in ('draft', 'needs_review');

  if approved_claim_present and not exists (
    select 1 from claims
    where id = approved_claim
      and review_status = 'approved'
  ) then
    raise exception 'the confirmed ECB claim was removed.'
      using errcode = '55000';
  end if;

  if approved_source_present and not exists (
    select 1 from sources
    where id = approved_source
      and review_status = 'approved'
  ) then
    raise exception 'the confirmed ECB source was removed.'
      using errcode = '55000';
  end if;

  select string_agg(
    format('%s (%s)', grouped.url_normalized, grouped.ids),
    '; ' order by grouped.url_normalized
  )
  into duplicate_groups
  from (
    select
      s.url_normalized,
      string_agg(s.id::text, ', ' order by s.id) as ids
    from sources s
    where s.review_status <> 'rejected'
    group by s.url_normalized
    having count(*) > 1
  ) grouped;

  if duplicate_groups is not null then
    raise exception
      'other non-rejected sources still share a url_normalized: %. The index was not created.',
      duplicate_groups
      using errcode = '23505';
  end if;
end
$$;

drop index if exists public.sources_open_url_normalized_uidx;
drop index if exists public.sources_approved_url_normalized_uidx;

create unique index sources_url_normalized_active_uidx
  on sources (url_normalized)
  where review_status <> 'rejected';

drop function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text
);

create function public.admin_insert_draft(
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
  p_publication_date text default null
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

  from_id := public.resolve_draft_entity(clean_from, clean_from_kind);
  to_id := public.resolve_draft_entity(clean_to, clean_to_kind);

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
  text, text, text, legal_state, text, text, text, text, text, text, text
) is
  'Inserts one draft source and one draft claim. Refuses a url_normalized that already has a non-rejected source. Stores the publisher on the source, and a publication date when one was extracted. Reuses one non-rejected entity when the normalized party name matches exactly one entity, and stores a different spelling as an alias. Does not change that entity name, kind, or description. Does not set rights_class, review_status, or last_verified_at. Does not approve and does not update an existing claim.';

revoke all on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text, text
) from public;

grant execute on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text, text
) to authenticated;

revoke all on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text, text
) from anon, ingest, reviewer;

grant insert (publisher, publication_date) on public.sources to authenticated;
