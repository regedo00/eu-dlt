-- A claim is a directed edge.
--
-- from_entity_id and to_entity_id replace entity_id and other_entity_id.
-- Existing rows are copied across and the old columns are dropped. Claim
-- text, legal_state, review_status, and last_verified_at are not rewritten.
-- Both ends are required. A row that still has a null party stops this
-- migration instead of being given an invented entity.
--
-- Entities gain the sheet short id and a description. Sources gain the sheet
-- short id, publication date, source type, topic, jurisdiction, relevance,
-- and key point. Publisher stays its own column. Category is not stored.
-- The relationship date is claims.relationship_date. A year, a year-month,
-- or a full day is stored as written. A missing day is not invented.
-- legal_state is unchanged and stays null until a person sets it.
--
-- This file does not approve a row and does not connect to the hosted project.

alter table entities
  add column short_id text,
  add column description text,
  add constraint entities_short_id_not_blank check (
    short_id is null or length(btrim(short_id)) > 0
  ),
  add constraint entities_description_not_blank check (
    description is null or length(btrim(description)) > 0
  );

comment on column entities.short_id is
  'Stable short id, such as DLTPR. Not a connection count.';

comment on column entities.description is
  'What the entity is. Not a list of sources that mention it.';

comment on column entities.kind is
  'Open text. Workbook rows store the sheet Type: Regulation, Policy, EU institution, National authority, Central bank, Eurosystem project, DLT market infrastructure, Market platform, Issuer, Industry association, or EU digital infrastructure.';

create unique index entities_short_id_active_uidx
  on entities (short_id)
  where short_id is not null
    and review_status <> 'rejected';

alter table sources
  add column short_id text,
  add column publication_date text,
  add column source_type text,
  add column topic text,
  add column jurisdiction text,
  add column relevance text,
  add column key_point text,
  add constraint sources_short_id_not_blank check (
    short_id is null or length(btrim(short_id)) > 0
  ),
  add constraint sources_publication_date_check check (
    publication_date is null
    or publication_date ~ '^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$'
  ),
  add constraint sources_source_type_not_blank check (
    source_type is null or length(btrim(source_type)) > 0
  ),
  add constraint sources_topic_not_blank check (
    topic is null or length(btrim(topic)) > 0
  ),
  add constraint sources_jurisdiction_not_blank check (
    jurisdiction is null or length(btrim(jurisdiction)) > 0
  ),
  add constraint sources_relevance_check check (
    relevance is null or relevance in ('Core', 'High', 'Supporting')
  ),
  add constraint sources_key_point_not_blank check (
    key_point is null or length(btrim(key_point)) > 0
  );

comment on column sources.short_id is
  'Stable short id, such as S1.';

comment on column sources.publication_date is
  'Publication date as the source wrote it: a year, a year and month, or a full day. Null when the source is undated.';

comment on column sources.source_type is
  'The source type. Category is not a second column.';

comment on column sources.publisher is
  'Publisher named for the source. Empty until a person or an import supplies it. The console may fall back to the URL host only when this is empty.';

comment on column sources.relevance is
  'Core, High, or Supporting. Null until set.';

create unique index sources_short_id_active_uidx
  on sources (short_id)
  where short_id is not null
    and review_status <> 'rejected';

alter table claims
  add column from_entity_id uuid references entities (id) on delete restrict,
  add column to_entity_id uuid references entities (id) on delete restrict,
  add column relationship_date text,
  add constraint claims_relationship_date_check check (
    relationship_date is null
    or relationship_date ~ '^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$'
  );

comment on column claims.from_entity_id is
  'Start of the directed edge. Copied from entity_id. Required.';

comment on column claims.to_entity_id is
  'End of the directed edge. Copied from other_entity_id. Required.';

comment on column claims.relationship_date is
  'Date of the relationship, as written: a year, a year and month, or a full day. It is not legal_state and it is not last_verified_at.';

comment on column claims.relation_label is
  'The relationship text as written, including labels such as authorised (DLT TSS) and cash leg via. It does not determine legal_state.';

update claims
set from_entity_id = entity_id,
    to_entity_id = other_entity_id
where from_entity_id is distinct from entity_id
   or to_entity_id is distinct from other_entity_id;

do $$
begin
  if exists (
    select 1
    from claims
    where from_entity_id is null
       or to_entity_id is null
  ) then
    raise exception 'a claim needs both from_entity_id and to_entity_id'
      using errcode = '23502';
  end if;
end
$$;

alter table claims
  alter column from_entity_id set not null,
  alter column to_entity_id set not null;

create index claims_from_entity_id_idx on claims (from_entity_id);
create index claims_to_entity_id_idx on claims (to_entity_id);

-- Replace every function that names the old claim columns before those
-- columns are dropped. The body of an approved claim is still not rewritten.

create or replace function public.guard_reviewed_row()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    if old.review_status = 'approved' then
      raise exception 'approved rows are not deleted'
        using errcode = '55000';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.review_status = 'approved' then
    if tg_table_name = 'claims' then
      if new.review_status = 'rejected'
         and current_setting('dlt.admin_reject_claim', true) = 'admin_reject_claim'
         and current_user = (
           select pg_catalog.pg_get_userbyid(p.proowner)
           from pg_catalog.pg_proc p
           join pg_catalog.pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public'
             and p.proname = 'admin_reject_claim'
             and pg_catalog.pg_get_function_identity_arguments(p.oid) = 'claim_id uuid'
         )
         and old.id is not distinct from new.id
         and old.claim_key is not distinct from new.claim_key
         and old.version is not distinct from new.version
         and old.from_entity_id is not distinct from new.from_entity_id
         and old.to_entity_id is not distinct from new.to_entity_id
         and old.relation_label is not distinct from new.relation_label
         and old.legal_state is not distinct from new.legal_state
         and old.body is not distinct from new.body
         and old.published_at is not distinct from new.published_at
         and old.adopted_at is not distinct from new.adopted_at
         and old.applicable_from is not distinct from new.applicable_from
         and old.observed_at is not distinct from new.observed_at
         and old.relationship_date is not distinct from new.relationship_date
         and old.last_verified_at is not distinct from new.last_verified_at
         and old.supersedes_claim_id is not distinct from new.supersedes_claim_id
         and old.created_at is not distinct from new.created_at
      then
        return new;
      end if;
    end if;

    raise exception 'approved rows are not updated'
      using errcode = '55000';
  end if;

  if tg_op = 'INSERT' and new.review_status = 'approved' then
    raise exception 'rows are not inserted as approved'
      using errcode = '55000';
  end if;

  if current_user = 'ingest' then
    if tg_op = 'UPDATE' and old.review_status is distinct from 'draft' then
      raise exception 'ingest can update a row only while its review_status is draft'
        using errcode = '42501';
    end if;

    if new.review_status is distinct from 'draft' then
      raise exception 'ingest cannot set review_status to %', new.review_status
        using errcode = '42501';
    end if;

    if new.last_verified_at is not null
       and (tg_op = 'INSERT' or new.last_verified_at is distinct from old.last_verified_at) then
      raise exception 'ingest cannot set last_verified_at'
        using errcode = '42501';
    end if;

    if tg_table_name = 'sources' then
      if tg_op = 'INSERT' and new.rights_class is not null then
        raise exception 'ingest cannot set rights_class'
          using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and new.rights_class is distinct from old.rights_class then
        raise exception 'ingest cannot set rights_class'
          using errcode = '42501';
      end if;
    elsif tg_table_name = 'claims' then
      if tg_op = 'UPDATE' and new.body is distinct from old.body then
        raise exception 'ingest cannot change body'
          using errcode = '42501';
      end if;
    elsif tg_table_name = 'events' then
      if tg_op = 'INSERT' and new.occurred_at is not null then
        raise exception 'ingest cannot set occurred_at'
          using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and new.occurred_at is distinct from old.occurred_at then
        raise exception 'ingest cannot set occurred_at'
          using errcode = '42501';
      end if;
    end if;
  end if;

  if tg_op = 'UPDATE'
     and new.review_status = 'approved'
     and old.review_status is distinct from 'approved' then
    if old.review_status not in ('draft', 'needs_review') then
      raise exception 'approval requires review_status draft or needs_review'
        using errcode = '55000';
    end if;

    if tg_table_name = 'sources' then
      perform assert_source_approvable(new.rights_class, new.content_hash);
    elsif tg_table_name = 'claims' then
      perform assert_claim_approvable(new.id, new.legal_state, new.body);
    elsif tg_table_name = 'events' then
      perform assert_event_approvable(new.occurred_at, new.source_id);
    else
      raise exception 'approval is not defined for %', tg_table_name
        using errcode = '55000';
    end if;

    new.last_verified_at := transaction_timestamp();
  end if;

  return new;
end;
$$;

create or replace function public.new_claim_version(claim_id uuid)
returns claims
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec claims;
  created claims;
  next_version int;
begin
  select * into rec
  from claims
  where id = new_claim_version.claim_id
  for update;

  if not found then
    raise exception 'claim % not found', new_claim_version.claim_id
      using errcode = 'P0002';
  end if;

  if rec.review_status is distinct from 'approved' then
    raise exception 'new_claim_version requires an approved claim'
      using errcode = '55000';
  end if;

  perform 1
  from claims
  where claim_key = rec.claim_key
  order by id
  for update;

  select coalesce(max(version), 0) + 1
  into next_version
  from claims
  where claim_key = rec.claim_key;

  insert into claims (
    claim_key,
    version,
    from_entity_id,
    to_entity_id,
    relation_label,
    legal_state,
    body,
    published_at,
    adopted_at,
    applicable_from,
    observed_at,
    relationship_date,
    last_verified_at,
    review_status,
    supersedes_claim_id
  ) values (
    rec.claim_key,
    next_version,
    rec.from_entity_id,
    rec.to_entity_id,
    rec.relation_label,
    rec.legal_state,
    rec.body,
    rec.published_at,
    rec.adopted_at,
    rec.applicable_from,
    rec.observed_at,
    rec.relationship_date,
    null,
    'draft',
    rec.id
  )
  returning * into created;

  return created;
end;
$$;

comment on function public.new_claim_version(uuid) is
  'Inserts the next draft version of an approved claim. Copies the body and the directed edge. Leaves the approved row unchanged and last_verified_at null.';

drop function if exists public.admin_insert_draft(text, text, text, legal_state, text, text, text, text, text, text);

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
  p_to_entity_kind text default null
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

  if clean_from is null
     or clean_to is null
     or clean_from_kind is null
     or clean_to_kind is null
     or lower(clean_from) = lower(clean_to)
     or length(clean_from) > 200
     or length(clean_to) > 200
     or length(clean_from_kind) > 80
     or length(clean_to_kind) > 80
  then
    raise exception 'a draft claim needs both parties'
      using errcode = '55000';
  end if;

  insert into sources (url, url_normalized, title)
  values (clean_url, public.normalize_source_url(clean_url), clean_title)
  returning id into new_source_id;

  select e.id into from_id
  from entities e
  where lower(regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g')) = lower(clean_from)
    and e.review_status <> 'rejected'
  order by case e.review_status
    when 'approved' then 0
    when 'needs_review' then 1
    when 'draft' then 2
    else 3
  end, e.created_at, e.id
  limit 1;

  if from_id is null then
    insert into entities (kind, name)
    values (clean_from_kind, clean_from)
    returning id into from_id;
  end if;

  select e.id into to_id
  from entities e
  where lower(regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g')) = lower(clean_to)
    and e.review_status <> 'rejected'
  order by case e.review_status
    when 'approved' then 0
    when 'needs_review' then 1
    when 'draft' then 2
    else 3
  end, e.created_at, e.id
  limit 1;

  if to_id is null then
    insert into entities (kind, name)
    values (clean_to_kind, clean_to)
    returning id into to_id;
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
  text, text, text, legal_state, text, text, text, text, text, text
) is
  'Inserts one draft source and one draft claim. Stores the parties on from_entity_id and to_entity_id and reuses an existing entity with the same name. Does not set rights_class, review_status, or last_verified_at. Does not approve and does not update an existing claim.';

revoke all on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text
) from public;

grant execute on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text
) to authenticated;

revoke all on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text
) from anon, ingest, reviewer;


-- claims_current was created as select c.*, so it depends on the old columns.
drop view if exists public.map_claims;
drop function if exists reader.map_claim_rows();
drop view public.claims_current;

alter table claims
  drop column entity_id,
  drop column other_entity_id;

create view public.claims_current
with (security_invoker = true, security_barrier = true) as
select distinct on (c.claim_key) c.*
from claims c
where c.review_status = 'approved'
  and c.legal_state is not null
  and c.last_verified_at is not null
  and c.body is not null
  and nullif(btrim(c.body), '') is not null
  and not starts_with(c.claim_key, 'fixture-')
  and exists (
    select 1
    from claim_sources cs
    where cs.claim_id = c.id
      and cs.quote_or_locator is not null
      and nullif(btrim(cs.quote_or_locator), '') is not null
  )
  and not exists (
    select 1
    from claim_sources cs
    left join sources s on s.id = cs.source_id
    where cs.claim_id = c.id
      and (
        s.id is null
        or s.review_status is distinct from 'approved'
        or s.content_hash is null
        or nullif(btrim(s.content_hash), '') is null
        or s.last_verified_at is null
        or s.rights_class is null
        or s.rights_class not in ('link_only', 'summary_ok', 'short_quote')
      )
  )
order by c.claim_key, c.version desc;

comment on view public.claims_current is
  'Read path for the public map. Excludes drafts, missing legal_state, missing last_verified_at, missing body, missing locators, sources that are not publishable, and claim_key values that start with fixture-. Keeps only the latest passing version of each claim_key.';

grant select on public.claims_current to reviewer;
revoke all on table public.claims_current from public;
revoke all on table public.claims_current from anon, authenticated;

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
  to_entity_id uuid,
  to_entity_short_id text,
  to_entity_kind text,
  to_entity_name text,
  to_entity_description text,
  to_entity_jurisdiction text,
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
    o.id,
    o.short_id,
    o.kind,
    o.name,
    o.description,
    o.jurisdiction,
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
  'Reads claims_current as the function owner. Returns only rows that already qualify, with from_entity_id and to_entity_id. anon and authenticated can execute it so they can select map_claims. It does not write.';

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
  to_entity_id,
  to_entity_short_id,
  to_entity_kind,
  to_entity_name,
  to_entity_description,
  to_entity_jurisdiction,
  sources
from reader.map_claim_rows();

comment on view public.map_claims is
  'Public read of claims that already qualify for claims_current. The edge is from_entity_id to to_entity_id. anon and authenticated may select. They may not write, and they still cannot select the base tables or claims_current.';

revoke all on table public.map_claims from public;
revoke all on table public.map_claims from anon, authenticated;
grant select on table public.map_claims to anon, authenticated;

comment on table claims is
  'Versioned directed edge. from_entity_id and to_entity_id are required. legal_state is not the relation. Approved rows are corrected by new_claim_version. Imported drafts keep a null legal_state and stay out of claims_current.';

grant insert (short_id, description),
      update (short_id, description)
  on entities to ingest;

grant insert (
  short_id,
  publication_date,
  source_type,
  topic,
  jurisdiction,
  relevance,
  key_point
), update (
  short_id,
  publication_date,
  source_type,
  topic,
  jurisdiction,
  relevance,
  key_point
) on sources to ingest;

grant insert (from_entity_id, to_entity_id, relationship_date),
      update (from_entity_id, to_entity_id, relationship_date)
  on claims to ingest;

grant insert (from_entity_id, to_entity_id) on claims to authenticated;
