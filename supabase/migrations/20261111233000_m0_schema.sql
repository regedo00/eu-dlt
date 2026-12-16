-- M0 schema for DLT Finance.
--
-- Stop rule (claims_current): a claim is visible only when review_status is
-- approved, legal_state, last_verified_at, and body are set, at least one
-- claim_sources row has a quote_or_locator, and every linked source is
-- approved with content_hash, last_verified_at, and a publishable rights_class
-- (link_only, summary_ok, short_quote). A null rights_class, legal_state, or
-- last_verified_at keeps the claim out. rights_class do_not_use also keeps it
-- out. claim_key values that start with fixture- are excluded.
--
-- An approved source, claim, or event is not updated. A correction is a new
-- claim version. The ingest role cannot set approved or rejected, cannot
-- update a row that is not a draft, and cannot stamp last_verified_at.
--
-- This migration does not insert sample edges and does not connect to the
-- hosted project. No password or service-role key belongs in this file.

create type legal_state as enum (
  'proposal',
  'adopted',
  'in_force',
  'applicable',
  'repealed',
  'guidance'
);

create type review_status as enum (
  'draft',
  'needs_review',
  'approved',
  'rejected'
);

comment on type legal_state is
  'One state per claim. in_force and applicable stay distinct. Null on a draft is allowed; null cannot be approved.';

comment on type review_status is
  'draft and needs_review are open. approved rows are not updated in place. rejected rows stay stored and stay out of claims_current.';

-- rights_class is text, not an enum: null means missing, and a missing class
-- cannot be approved. The check is an operational gate, not a licensing policy.

create table sources (
  id uuid primary key default gen_random_uuid(),
  url text not null,
  url_normalized text not null,
  title text,
  publisher text,
  celex text,
  procedure_number text,
  delibera_id text,
  content_hash text,
  rights_class text,
  retrieved_at timestamptz,
  last_verified_at timestamptz,
  supersedes_source_id uuid references sources (id) on delete restrict,
  review_status review_status not null default 'draft',
  created_at timestamptz not null default now(),
  constraint sources_url_not_blank check (length(btrim(url)) > 0),
  constraint sources_url_normalized_not_blank check (length(btrim(url_normalized)) > 0),
  constraint sources_celex_not_blank check (celex is null or length(btrim(celex)) > 0),
  constraint sources_procedure_number_not_blank check (
    procedure_number is null or length(btrim(procedure_number)) > 0
  ),
  constraint sources_delibera_id_not_blank check (
    delibera_id is null or length(btrim(delibera_id)) > 0
  ),
  constraint sources_content_hash_not_blank check (
    content_hash is null or length(btrim(content_hash)) > 0
  ),
  constraint sources_rights_class_check check (
    rights_class is null
    or rights_class in ('link_only', 'summary_ok', 'short_quote', 'do_not_use')
  )
);

comment on table sources is
  'Primary document or page. rights_class and content_hash stay null until a person and a fetch supply them.';

comment on column sources.rights_class is
  'Null until a person sets it. One of link_only, summary_ok, short_quote, do_not_use.';

comment on column sources.content_hash is
  'sha256 of fetched bytes. Null until a fetch succeeds.';

comment on column sources.url_normalized is
  'Lowercase scheme and host, fragment and trailing slash dropped, query string kept.';

create table entities (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  name text not null,
  jurisdiction text,
  external_ids jsonb not null default '{}',
  review_status review_status not null default 'draft',
  created_at timestamptz not null default now(),
  constraint entities_kind_not_blank check (length(btrim(kind)) > 0),
  constraint entities_name_not_blank check (length(btrim(name)) > 0),
  constraint entities_external_ids_object check (jsonb_typeof(external_ids) = 'object')
);

comment on table entities is
  'Actor or object. kind is open text, not an enum. external_ids holds keys such as draft_node_id.';

create table claims (
  id uuid primary key default gen_random_uuid(),
  claim_key text not null,
  version int not null,
  entity_id uuid references entities (id) on delete restrict,
  other_entity_id uuid references entities (id) on delete restrict,
  relation_label text,
  legal_state legal_state,
  body text,
  published_at date,
  adopted_at date,
  applicable_from date,
  observed_at date,
  last_verified_at timestamptz,
  review_status review_status not null default 'draft',
  supersedes_claim_id uuid references claims (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint claims_key_not_blank check (length(btrim(claim_key)) > 0),
  constraint claims_version_positive check (version >= 1),
  unique (claim_key, version)
);

comment on table claims is
  'Versioned statement. legal_state is not the relation verb. Approved rows are corrected by new_claim_version.';

comment on column claims.relation_label is
  'Free-text verb. It does not determine legal_state.';

comment on column claims.legal_state is
  'Null on a draft is allowed. Null cannot be approved.';

comment on column claims.body is
  'Written by a person. Null until then. Agents do not write claim bodies.';

comment on column claims.last_verified_at is
  'Stamped by promotion with the transaction time. A draft date is not verification.';

create table claim_sources (
  claim_id uuid not null references claims (id) on delete restrict,
  source_id uuid not null references sources (id) on delete restrict,
  quote_or_locator text,
  primary key (claim_id, source_id)
);

comment on table claim_sources is
  'Provenance link. quote_or_locator is a pinpoint, not a paste of the document.';

comment on column claim_sources.quote_or_locator is
  'Article, heading, or register row. Null until a person has the page open.';

create table events (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid references entities (id) on delete restrict,
  other_entity_id uuid references entities (id) on delete restrict,
  event_type text not null,
  occurred_at date,
  claim_id uuid references claims (id) on delete restrict,
  source_id uuid references sources (id) on delete restrict,
  review_status review_status not null default 'draft',
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  constraint events_type_not_blank check (length(btrim(event_type)) > 0)
);

comment on table events is
  'Dated procedural step or authorisation. occurred_at stays null until a person sets the day.';

comment on column events.event_type is
  'Open text. Sample values include council_general_approach and authorisation.';

comment on column events.occurred_at is
  'Null until a person sets a day. Null cannot be approved.';

create table ingest_runs (
  id uuid primary key default gen_random_uuid(),
  query_name text not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  after_date date,
  exit_code int,
  warnings jsonb,
  result_count int,
  inserted_count int,
  deduped_count int,
  held_count int,
  dropped_count int,
  outcome text not null,
  error text,
  constraint ingest_runs_query_name_not_blank check (length(btrim(query_name)) > 0),
  constraint ingest_runs_outcome_check check (outcome in ('ok', 'empty', 'error')),
  constraint ingest_runs_finished_after_start check (
    finished_at is null or finished_at >= started_at
  ),
  constraint ingest_runs_result_count_nonnegative check (
    result_count is null or result_count >= 0
  ),
  constraint ingest_runs_inserted_count_nonnegative check (
    inserted_count is null or inserted_count >= 0
  ),
  constraint ingest_runs_deduped_count_nonnegative check (
    deduped_count is null or deduped_count >= 0
  ),
  constraint ingest_runs_held_count_nonnegative check (
    held_count is null or held_count >= 0
  ),
  constraint ingest_runs_dropped_count_nonnegative check (
    dropped_count is null or dropped_count >= 0
  )
);

comment on table ingest_runs is
  'One weekly search execution. Not a knowledge record. An empty outcome is not verification.';

create table draft_hits (
  id uuid primary key default gen_random_uuid(),
  ingest_run_id uuid references ingest_runs (id) on delete restrict,
  query_name text not null,
  title text,
  url text not null,
  publish_date date,
  disposition text not null,
  source_id uuid references sources (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint draft_hits_query_name_not_blank check (length(btrim(query_name)) > 0),
  constraint draft_hits_url_not_blank check (length(btrim(url)) > 0),
  constraint draft_hits_disposition_check check (
    disposition in ('inserted', 'deduped', 'held', 'dropped')
  )
);

comment on table draft_hits is
  'One search result and its disposition. publish_date stays here; it is not copied onto a claim.';

-- One approved row and one newer open draft may share a CELEX or a normalised
-- URL. Two open drafts (draft or needs_review) may not. Rejected rows are
-- outside these unique indexes.

create unique index sources_open_celex_uidx
  on sources (celex)
  where celex is not null
    and review_status in ('draft', 'needs_review');

create unique index sources_approved_celex_uidx
  on sources (celex)
  where celex is not null
    and review_status = 'approved';

create unique index sources_open_url_normalized_uidx
  on sources (url_normalized)
  where review_status in ('draft', 'needs_review');

create unique index sources_approved_url_normalized_uidx
  on sources (url_normalized)
  where review_status = 'approved';

create unique index sources_url_hash_active_uidx
  on sources (url_normalized, content_hash)
  where content_hash is not null
    and review_status <> 'rejected';

create index sources_supersedes_source_id_idx
  on sources (supersedes_source_id);

create index claims_entity_id_idx on claims (entity_id);
create index claims_other_entity_id_idx on claims (other_entity_id);
create index claims_supersedes_claim_id_idx on claims (supersedes_claim_id);
create index claim_sources_source_id_idx on claim_sources (source_id);
create index events_entity_id_idx on events (entity_id);
create index events_other_entity_id_idx on events (other_entity_id);
create index events_claim_id_idx on events (claim_id);
create index events_source_id_idx on events (source_id);
create index draft_hits_ingest_run_id_idx on draft_hits (ingest_run_id);
create index draft_hits_source_id_idx on draft_hits (source_id);

-- Promotion checks. Called by the promote functions and by the before-update
-- trigger, so a direct update cannot approve a row the function would refuse.

create function assert_source_approvable(p_rights_class text, p_content_hash text)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if p_rights_class is null
     or p_rights_class not in ('link_only', 'summary_ok', 'short_quote', 'do_not_use') then
    raise exception 'promote_source requires a rights_class'
      using errcode = '55000';
  end if;

  if p_content_hash is null or nullif(btrim(p_content_hash), '') is null then
    raise exception 'promote_source requires content_hash'
      using errcode = '55000';
  end if;
end;
$$;

create function assert_claim_approvable(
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
      and cs.quote_or_locator is not null
      and nullif(btrim(cs.quote_or_locator), '') is not null
  ) then
    raise exception 'promote_claim requires a non-empty quote_or_locator'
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
end;
$$;

create function assert_event_approvable(p_occurred_at date, p_source_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  src sources;
begin
  if p_occurred_at is null then
    raise exception 'promote_event requires occurred_at'
      using errcode = '55000';
  end if;

  if p_source_id is null then
    raise exception 'promote_event requires a linked source'
      using errcode = '55000';
  end if;

  select * into src
  from sources
  where id = p_source_id;

  if not found
     or src.review_status is distinct from 'approved'
     or src.content_hash is null
     or nullif(btrim(src.content_hash), '') is null
     or src.last_verified_at is null
     or src.rights_class is null
     or src.rights_class not in ('link_only', 'summary_ok', 'short_quote') then
    raise exception 'promote_event requires a linked approved source with content_hash, last_verified_at, and a publishable rights_class'
      using errcode = '55000';
  end if;
end;
$$;

-- security invoker on purpose: current_user must be the writer, so the ingest
-- checks see the ingest role. Promotion through a security-definer function
-- runs this trigger as the function owner, which is not ingest.

create function guard_reviewed_row()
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
      if tg_op = 'INSERT' and new.body is not null then
        raise exception 'ingest cannot set body'
          using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and new.body is distinct from old.body then
        raise exception 'ingest cannot set body'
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

    -- Transaction time, never a date copied from the draft.
    new.last_verified_at := transaction_timestamp();
  end if;

  return new;
end;
$$;

create function guard_ingest_entity()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if current_user = 'ingest' then
    if tg_op = 'UPDATE' and old.review_status is distinct from 'draft' then
      raise exception 'ingest can update a row only while its review_status is draft'
        using errcode = '42501';
    end if;

    if new.review_status is distinct from 'draft' then
      raise exception 'ingest cannot set review_status to %', new.review_status
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

create function guard_claim_sources()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  claim_status review_status;
begin
  if tg_op = 'DELETE' or tg_op = 'UPDATE' then
    select c.review_status into claim_status
    from claims c
    where c.id = old.claim_id;

    if claim_status = 'approved' then
      raise exception 'claim_sources of an approved claim are not changed'
        using errcode = '55000';
    end if;
  end if;

  if tg_op = 'INSERT' or tg_op = 'UPDATE' then
    select c.review_status into claim_status
    from claims c
    where c.id = new.claim_id;

    if claim_status = 'approved' then
      raise exception 'claim_sources of an approved claim are not changed'
        using errcode = '55000';
    end if;

    if current_user = 'ingest' and new.quote_or_locator is not null then
      raise exception 'ingest cannot set quote_or_locator'
        using errcode = '42501';
    end if;

    return new;
  end if;

  return old;
end;
$$;

create trigger sources_review_guard
  before insert or update or delete on sources
  for each row execute function guard_reviewed_row();

create trigger claims_review_guard
  before insert or update or delete on claims
  for each row execute function guard_reviewed_row();

create trigger events_review_guard
  before insert or update or delete on events
  for each row execute function guard_reviewed_row();

create trigger entities_ingest_guard
  before insert or update on entities
  for each row execute function guard_ingest_entity();

create trigger claim_sources_guard
  before insert or update or delete on claim_sources
  for each row execute function guard_claim_sources();

create function promote_source(source_id uuid)
returns sources
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec sources;
begin
  select * into rec
  from sources
  where id = promote_source.source_id
  for update;

  if not found then
    raise exception 'source % not found', promote_source.source_id
      using errcode = 'P0002';
  end if;

  if rec.review_status not in ('draft', 'needs_review') then
    raise exception 'promote_source requires review_status draft or needs_review'
      using errcode = '55000';
  end if;

  perform assert_source_approvable(rec.rights_class, rec.content_hash);

  update sources
  set review_status = 'approved',
      last_verified_at = transaction_timestamp()
  where id = rec.id
  returning * into rec;

  return rec;
end;
$$;

comment on function promote_source(uuid) is
  'Approves a draft or needs_review source and stamps last_verified_at with the transaction time. Requires a rights_class and a content_hash.';

create function promote_claim(claim_id uuid)
returns claims
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec claims;
begin
  select * into rec
  from claims
  where id = promote_claim.claim_id
  for update;

  if not found then
    raise exception 'claim % not found', promote_claim.claim_id
      using errcode = 'P0002';
  end if;

  if rec.review_status not in ('draft', 'needs_review') then
    raise exception 'promote_claim requires review_status draft or needs_review'
      using errcode = '55000';
  end if;

  perform 1
  from claim_sources cs
  join sources s on s.id = cs.source_id
  where cs.claim_id = rec.id
  order by s.id
  for update of s;

  perform assert_claim_approvable(rec.id, rec.legal_state, rec.body);

  update claims
  set review_status = 'approved',
      last_verified_at = transaction_timestamp()
  where id = rec.id
  returning * into rec;

  return rec;
end;
$$;

comment on function promote_claim(uuid) is
  'Approves a draft or needs_review claim and stamps last_verified_at with the transaction time. Does not copy published_at, adopted_at, applicable_from, or observed_at into last_verified_at.';

create function promote_event(event_id uuid)
returns events
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec events;
begin
  select * into rec
  from events
  where id = promote_event.event_id
  for update;

  if not found then
    raise exception 'event % not found', promote_event.event_id
      using errcode = 'P0002';
  end if;

  if rec.review_status not in ('draft', 'needs_review') then
    raise exception 'promote_event requires review_status draft or needs_review'
      using errcode = '55000';
  end if;

  if rec.source_id is not null then
    perform 1
    from sources
    where id = rec.source_id
    for update;
  end if;

  perform assert_event_approvable(rec.occurred_at, rec.source_id);

  update events
  set review_status = 'approved',
      last_verified_at = transaction_timestamp()
  where id = rec.id
  returning * into rec;

  return rec;
end;
$$;

comment on function promote_event(uuid) is
  'Approves a draft or needs_review event and stamps last_verified_at with the transaction time. Requires occurred_at and a linked approved source with a publishable rights_class and a hash.';

create function new_claim_version(claim_id uuid)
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
    entity_id,
    other_entity_id,
    relation_label,
    legal_state,
    body,
    published_at,
    adopted_at,
    applicable_from,
    observed_at,
    last_verified_at,
    review_status,
    supersedes_claim_id
  ) values (
    rec.claim_key,
    next_version,
    rec.entity_id,
    rec.other_entity_id,
    rec.relation_label,
    rec.legal_state,
    rec.body,
    rec.published_at,
    rec.adopted_at,
    rec.applicable_from,
    rec.observed_at,
    null,
    'draft',
    rec.id
  )
  returning * into created;

  return created;
end;
$$;

comment on function new_claim_version(uuid) is
  'Inserts the next draft version of an approved claim. Copies the body for a person to edit. Leaves the approved row unchanged and last_verified_at null.';

-- Latest approved version, per claim_key, that still passes the stop rule.
create view claims_current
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

comment on view claims_current is
  'Read path for later milestones. Excludes drafts, missing legal_state, missing last_verified_at, missing body, missing locators, sources that are not publishable, and claim_key values that start with fixture-. Keeps only the latest passing version of each claim_key.';

-- Roles have no password and cannot log in. Keys are minted outside this repo.
-- The service role is not created or granted here.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ingest') then
    create role ingest nologin noinherit;
  end if;

  if not exists (select 1 from pg_roles where rolname = 'reviewer') then
    create role reviewer nologin noinherit;
  end if;
end
$$;

comment on role ingest is
  'Draft ingest. Inserts and updates drafts only. Cannot approve, reject, delete, or update an approved row. No password in the repo.';

comment on role reviewer is
  'Human review. Sets rights_class, body, locators, and dates, then calls the promote and new_claim_version functions.';

-- PostgREST switches into these roles only when authenticator cannot inherit
-- them. An inheriting authenticator would expose ingest on every request.
do $$
begin
  if exists (
    select 1
    from pg_roles
    where rolname = 'authenticator'
      and not rolinherit
  ) then
    grant ingest to authenticator;
    grant reviewer to authenticator;
  end if;
end
$$;

revoke all on function
  assert_source_approvable(text, text),
  assert_claim_approvable(uuid, legal_state, text),
  assert_event_approvable(date, uuid),
  guard_reviewed_row(),
  guard_ingest_entity(),
  guard_claim_sources(),
  promote_source(uuid),
  promote_claim(uuid),
  promote_event(uuid),
  new_claim_version(uuid)
from public;

grant execute on function
  assert_source_approvable(text, text),
  assert_claim_approvable(uuid, legal_state, text),
  assert_event_approvable(date, uuid)
to reviewer;

grant execute on function
  promote_source(uuid),
  promote_claim(uuid),
  promote_event(uuid),
  new_claim_version(uuid)
to reviewer;

grant usage on schema public to ingest, reviewer;

grant select on
  sources,
  entities,
  claims,
  claim_sources,
  events,
  ingest_runs,
  draft_hits
to ingest;

grant insert (
  id,
  url,
  url_normalized,
  title,
  publisher,
  celex,
  procedure_number,
  delibera_id,
  content_hash,
  retrieved_at,
  supersedes_source_id
), update (
  url,
  url_normalized,
  title,
  publisher,
  celex,
  procedure_number,
  delibera_id,
  content_hash,
  retrieved_at,
  supersedes_source_id
) on sources to ingest;

grant insert (
  id,
  kind,
  name,
  jurisdiction,
  external_ids
), update (
  kind,
  name,
  jurisdiction,
  external_ids
) on entities to ingest;

grant insert (
  id,
  claim_key,
  version,
  entity_id,
  other_entity_id,
  relation_label,
  legal_state,
  published_at,
  adopted_at,
  applicable_from,
  observed_at,
  supersedes_claim_id
), update (
  claim_key,
  version,
  entity_id,
  other_entity_id,
  relation_label,
  legal_state,
  published_at,
  adopted_at,
  applicable_from,
  observed_at,
  supersedes_claim_id
) on claims to ingest;

grant insert (claim_id, source_id) on claim_sources to ingest;

grant insert (
  id,
  entity_id,
  other_entity_id,
  event_type,
  claim_id,
  source_id
), update (
  entity_id,
  other_entity_id,
  event_type,
  claim_id,
  source_id
) on events to ingest;

grant select, insert, update on ingest_runs to ingest;
grant select, insert on draft_hits to ingest;

grant select, insert, update on
  sources,
  entities,
  claims,
  events,
  claim_sources
to reviewer;

grant delete on claim_sources to reviewer;
grant select on ingest_runs, draft_hits, claims_current to reviewer;

alter table sources enable row level security;
alter table entities enable row level security;
alter table claims enable row level security;
alter table claim_sources enable row level security;
alter table events enable row level security;
alter table ingest_runs enable row level security;
alter table draft_hits enable row level security;

-- USING (true) so an update of an approved row reaches the trigger and fails
-- out loud. WITH CHECK keeps an ingest write on a draft.

create policy sources_ingest_select on sources
  for select to ingest using (true);
create policy sources_ingest_insert on sources
  for insert to ingest
  with check (
    review_status = 'draft'
    and last_verified_at is null
    and rights_class is null
  );
create policy sources_ingest_update on sources
  for update to ingest
  using (true)
  with check (review_status = 'draft' and last_verified_at is null);

create policy sources_reviewer_select on sources
  for select to reviewer using (true);
create policy sources_reviewer_insert on sources
  for insert to reviewer with check (true);
create policy sources_reviewer_update on sources
  for update to reviewer using (true) with check (true);

create policy entities_ingest_select on entities
  for select to ingest using (true);
create policy entities_ingest_insert on entities
  for insert to ingest with check (review_status = 'draft');
create policy entities_ingest_update on entities
  for update to ingest using (true) with check (review_status = 'draft');

create policy entities_reviewer_select on entities
  for select to reviewer using (true);
create policy entities_reviewer_insert on entities
  for insert to reviewer with check (true);
create policy entities_reviewer_update on entities
  for update to reviewer using (true) with check (true);

create policy claims_ingest_select on claims
  for select to ingest using (true);
create policy claims_ingest_insert on claims
  for insert to ingest
  with check (
    review_status = 'draft'
    and last_verified_at is null
    and body is null
  );
create policy claims_ingest_update on claims
  for update to ingest
  using (true)
  with check (review_status = 'draft' and last_verified_at is null);

create policy claims_reviewer_select on claims
  for select to reviewer using (true);
create policy claims_reviewer_insert on claims
  for insert to reviewer with check (true);
create policy claims_reviewer_update on claims
  for update to reviewer using (true) with check (true);

create policy claim_sources_ingest_select on claim_sources
  for select to ingest using (true);
create policy claim_sources_ingest_insert on claim_sources
  for insert to ingest
  with check (
    quote_or_locator is null
    and exists (
      select 1
      from claims c
      where c.id = claim_id
        and c.review_status = 'draft'
    )
  );

create policy claim_sources_reviewer_select on claim_sources
  for select to reviewer using (true);
create policy claim_sources_reviewer_insert on claim_sources
  for insert to reviewer with check (true);
create policy claim_sources_reviewer_update on claim_sources
  for update to reviewer using (true) with check (true);
create policy claim_sources_reviewer_delete on claim_sources
  for delete to reviewer using (true);

create policy events_ingest_select on events
  for select to ingest using (true);
create policy events_ingest_insert on events
  for insert to ingest
  with check (
    review_status = 'draft'
    and last_verified_at is null
    and occurred_at is null
  );
create policy events_ingest_update on events
  for update to ingest
  using (true)
  with check (
    review_status = 'draft'
    and last_verified_at is null
    and occurred_at is null
  );

create policy events_reviewer_select on events
  for select to reviewer using (true);
create policy events_reviewer_insert on events
  for insert to reviewer with check (true);
create policy events_reviewer_update on events
  for update to reviewer using (true) with check (true);

create policy ingest_runs_ingest_select on ingest_runs
  for select to ingest using (true);
create policy ingest_runs_ingest_insert on ingest_runs
  for insert to ingest with check (true);
create policy ingest_runs_ingest_update on ingest_runs
  for update to ingest using (true) with check (true);
create policy ingest_runs_reviewer_select on ingest_runs
  for select to reviewer using (true);

create policy draft_hits_ingest_select on draft_hits
  for select to ingest using (true);
create policy draft_hits_ingest_insert on draft_hits
  for insert to ingest with check (true);
create policy draft_hits_reviewer_select on draft_hits
  for select to reviewer using (true);

-- anon and authenticated have no grants. The platform's default privileges
-- may have granted them on create; take those grants back. service_role is
-- left as the platform defined it and is not an ingest key.

do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format(
        'revoke all on table sources, entities, claims, claim_sources, events, ingest_runs, draft_hits from %I',
        role_name
      );
      execute format('revoke all on table claims_current from %I', role_name);
      execute format(
        'revoke all on function
           assert_source_approvable(text, text),
           assert_claim_approvable(uuid, legal_state, text),
           assert_event_approvable(date, uuid),
           guard_reviewed_row(),
           guard_ingest_entity(),
           guard_claim_sources(),
           promote_source(uuid),
           promote_claim(uuid),
           promote_event(uuid),
           new_claim_version(uuid)
         from %I',
        role_name
      );
    end if;
  end loop;
end
$$;

revoke all on table
  sources,
  entities,
  claims,
  claim_sources,
  events,
  ingest_runs,
  draft_hits
from public;

revoke all on table claims_current from public;
