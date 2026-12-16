-- Workstream 3, PR 3A: entity approval.
--
-- Adds last_verified_at on entities, an append-only entity_review_log, and
-- a review guard. A claim cannot be approved while either entity is still
-- unapproved. Draft entities are edited and approved from the console.
--
-- Data, and only on the rows that exist:
-- - one entity jurisdiction GB to UK, and three source jurisdictions
--   Global to International
-- - the 47 complete entities in the id list below, approved
-- On a fresh database both steps do nothing. Running this file twice
-- changes nothing.
--
-- reviewer's table-level grant on entities covers last_verified_at, the
-- same way body_ai_suggested was covered in #92. No new grant is given to
-- authenticated, ingest, or anon.
--
-- This file does not connect to the hosted project.


alter table public.entities
  add column if not exists last_verified_at timestamptz;

comment on column public.entities.last_verified_at is
  'Set by guard_reviewed_row when an entity is approved.';


create table if not exists public.entity_review_log (
  id bigint generated always as identity primary key,
  entity_id uuid not null,
  action text not null check (action in ('created', 'edited', 'approved', 'rejected', 'deleted', 'themes')),
  changes jsonb not null default '{}',
  actor uuid,
  actor_role text,
  note text,
  at timestamptz not null default transaction_timestamp()
);

comment on table public.entity_review_log is
  'Append-only who/when log for an entity. No foreign key: a merge deletes the dropped draft and this log keeps that id. actor is auth.uid(), null for a migration or ingest.';

comment on column public.entity_review_log.changes is
  'Old and new values of the changed fields among name, kind, jurisdiction, description, short_id, and review_status.';

comment on column public.entity_review_log.actor_role is
  'coalesce of the role setting and current_user. A migration stores the migration role. Ingest stores ingest.';

comment on column public.entity_review_log.note is
  'From the dlt.entity_review_note setting, when a migration sets one.';

create index if not exists entity_review_log_entity_at_idx
  on public.entity_review_log (entity_id, at);

alter table public.entity_review_log enable row level security;

revoke all on table public.entity_review_log from public, anon, authenticated, ingest, reviewer;
grant select on table public.entity_review_log to authenticated;

drop policy if exists entity_review_log_admin_select on public.entity_review_log;
create policy entity_review_log_admin_select on public.entity_review_log
  for select to authenticated
  using (console.is_console_admin());

comment on policy entity_review_log_admin_select on public.entity_review_log is
  'A console admin can read the log. Nobody inserts, updates, or deletes it from an app role. The trigger writes it.';


create or replace function public.log_entity_review()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  logged_action text;
  logged_changes jsonb := '{}'::jsonb;
begin
  if tg_op = 'UPDATE'
     and old.name is not distinct from new.name
     and old.kind is not distinct from new.kind
     and old.jurisdiction is not distinct from new.jurisdiction
     and old.description is not distinct from new.description
     and old.short_id is not distinct from new.short_id
     and old.review_status is not distinct from new.review_status
  then
    return new;
  end if;

  if tg_op = 'INSERT' then
    logged_action := 'created';
    logged_changes := jsonb_build_object(
      'name', jsonb_build_object('old', null, 'new', new.name),
      'kind', jsonb_build_object('old', null, 'new', new.kind),
      'jurisdiction', jsonb_build_object('old', null, 'new', new.jurisdiction),
      'description', jsonb_build_object('old', null, 'new', new.description),
      'short_id', jsonb_build_object('old', null, 'new', new.short_id),
      'review_status', jsonb_build_object('old', null, 'new', new.review_status)
    );
  elsif tg_op = 'DELETE' then
    logged_action := 'deleted';
    logged_changes := jsonb_build_object(
      'name', jsonb_build_object('old', old.name, 'new', null),
      'kind', jsonb_build_object('old', old.kind, 'new', null),
      'jurisdiction', jsonb_build_object('old', old.jurisdiction, 'new', null),
      'description', jsonb_build_object('old', old.description, 'new', null),
      'short_id', jsonb_build_object('old', old.short_id, 'new', null),
      'review_status', jsonb_build_object('old', old.review_status, 'new', null)
    );
  else
    if new.review_status is distinct from old.review_status and new.review_status = 'approved' then
      logged_action := 'approved';
    elsif new.review_status is distinct from old.review_status and new.review_status = 'rejected' then
      logged_action := 'rejected';
    else
      logged_action := 'edited';
    end if;

    if old.name is distinct from new.name then
      logged_changes := logged_changes || jsonb_build_object(
        'name', jsonb_build_object('old', old.name, 'new', new.name)
      );
    end if;
    if old.kind is distinct from new.kind then
      logged_changes := logged_changes || jsonb_build_object(
        'kind', jsonb_build_object('old', old.kind, 'new', new.kind)
      );
    end if;
    if old.jurisdiction is distinct from new.jurisdiction then
      logged_changes := logged_changes || jsonb_build_object(
        'jurisdiction', jsonb_build_object('old', old.jurisdiction, 'new', new.jurisdiction)
      );
    end if;
    if old.description is distinct from new.description then
      logged_changes := logged_changes || jsonb_build_object(
        'description', jsonb_build_object('old', old.description, 'new', new.description)
      );
    end if;
    if old.short_id is distinct from new.short_id then
      logged_changes := logged_changes || jsonb_build_object(
        'short_id', jsonb_build_object('old', old.short_id, 'new', new.short_id)
      );
    end if;
    if old.review_status is distinct from new.review_status then
      logged_changes := logged_changes || jsonb_build_object(
        'review_status', jsonb_build_object('old', old.review_status, 'new', new.review_status)
      );
    end if;
  end if;

  insert into public.entity_review_log (entity_id, action, changes, actor, actor_role, note)
  values (
    case when tg_op = 'DELETE' then old.id else new.id end,
    logged_action,
    logged_changes,
    auth.uid(),
    coalesce(nullif(current_setting('role', true), 'none'), current_user),
    nullif(current_setting('dlt.entity_review_note', true), '')
  );

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

comment on function public.log_entity_review() is
  'Writes one entity_review_log row for a create, a change to name, kind, jurisdiction, description, short_id, or review_status, or a delete. Approval and rejection are their own actions. Keeps writing while admin_edit_confirmed disables guard_reviewed_row.';

revoke all on function public.log_entity_review() from public, anon, authenticated, ingest, reviewer;

drop trigger if exists entities_review_log on public.entities;
create trigger entities_review_log
  after insert or update or delete on public.entities
  for each row execute function public.log_entity_review();


create or replace function public.assert_entity_approvable(
  p_kind text,
  p_name text,
  p_jurisdiction text,
  p_description text
)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  token text;
begin
  if public.canonical_entity_kind(p_kind) is distinct from p_kind then
    raise exception 'an entity kind must be one of the 14 canonical kinds'
      using errcode = '55000';
  end if;

  if nullif(btrim(coalesce(p_name, '')), '') is null then
    raise exception 'an entity name is required'
      using errcode = '55000';
  end if;

  if p_jurisdiction is null or nullif(btrim(p_jurisdiction), '') is null then
    raise exception 'a jurisdiction is required'
      using errcode = '55000';
  end if;

  for token in
    select btrim(part)
    from regexp_split_to_table(p_jurisdiction, ' / ') as part
  loop
    if token = 'GB' then
      raise exception 'Use UK, not GB.'
        using errcode = '55000';
    end if;
    if token = 'Global' then
      raise exception 'Use International, not Global.'
        using errcode = '55000';
    end if;
  end loop;

  if p_description is null
     or length(btrim(p_description)) < 1
     or length(btrim(p_description)) > 400
  then
    raise exception 'Add a short description (up to 400 characters) before approving this entity.'
      using errcode = '55000';
  end if;
end;
$$;

comment on function public.assert_entity_approvable(text, text, text, text) is
  'Refuses entity approval unless the kind is canonical, the name and jurisdiction are set, the jurisdiction uses UK and International, and the description is 1 to 400 characters. A short ID is not required.';

revoke all on function public.assert_entity_approvable(text, text, text, text)
  from public, anon, authenticated, ingest, reviewer;


-- Same body as the directed-edge guard, plus the entities approval branch.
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
    elsif tg_table_name = 'entities' then
      perform assert_entity_approvable(new.kind, new.name, new.jurisdiction, new.description);
    else
      raise exception 'approval is not defined for %', tg_table_name
        using errcode = '55000';
    end if;

    new.last_verified_at := transaction_timestamp();
  end if;

  return new;
end;
$$;

drop trigger if exists entities_review_guard on public.entities;
create trigger entities_review_guard
  before insert or delete or update on public.entities
  for each row execute function public.guard_reviewed_row();


-- Jurisdiction standard. The four ids are draft in production. A fresh
-- database and a re-run update nothing. An approved target stops the file.
do $$
declare
  entity_count int;
  source_count int;
begin
  if exists (
    select 1
    from public.entities
    where id = '9ec6399f-8f75-4bbe-9948-f9baac6b714d'
      and review_status = 'approved'
  ) or exists (
    select 1
    from public.sources
    where id in (
      'a7ebbce9-8627-4d72-b6fb-3bc1f1060336',
      '9f08de27-e474-415b-add0-b5fe1b428fea',
      'c772075f-a895-4eee-8cb9-0431c8184711'
    )
      and review_status = 'approved'
  ) then
    raise exception 'jurisdiction standard: one of the four rows is already approved'
      using errcode = '55000';
  end if;

  perform set_config(
    'dlt.entity_review_note',
    'Jurisdiction standard: UK not GB (Edoardo, 25 Nov 2026).',
    true
  );

  update public.entities
  set jurisdiction = regexp_replace(jurisdiction, '(^| / )GB( / |$)', '\1UK\2', 'g')
  where id = '9ec6399f-8f75-4bbe-9948-f9baac6b714d'
    and review_status in ('draft', 'needs_review')
    and jurisdiction ~ '(^| / )GB( / |$)';
  get diagnostics entity_count = row_count;

  update public.sources
  set jurisdiction = regexp_replace(jurisdiction, '(^| / )Global( / |$)', '\1International\2', 'g')
  where id in (
    'a7ebbce9-8627-4d72-b6fb-3bc1f1060336',
    '9f08de27-e474-415b-add0-b5fe1b428fea',
    'c772075f-a895-4eee-8cb9-0431c8184711'
  )
    and review_status in ('draft', 'needs_review')
    and jurisdiction ~ '(^| / )Global( / |$)';
  get diagnostics source_count = row_count;

  perform set_config('dlt.entity_review_note', '', true);

  if not (
    (entity_count = 0 and source_count = 0)
    or (entity_count = 1 and source_count = 3)
  ) then
    raise exception 'jurisdiction standard updated % entities and % sources', entity_count, source_count
      using errcode = '55000';
  end if;
end
$$;


create or replace function public.assert_claim_approvable(
  p_claim_id uuid,
  p_legal_state legal_state,
  p_body text
)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  unapproved_names text;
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

  select string_agg(pending.name, ', ' order by pending.ord)
  into unapproved_names
  from (
    select e.name, 1 as ord
    from claims c
    join entities e on e.id = c.from_entity_id
    where c.id = p_claim_id
      and e.review_status is distinct from 'approved'
    union all
    select e.name, 2
    from claims c
    join entities e on e.id = c.to_entity_id
    where c.id = p_claim_id
      and e.id is distinct from c.from_entity_id
      and e.review_status is distinct from 'approved'
  ) pending;

  if unapproved_names is not null then
    raise exception 'Approve both entities before approving the claim: %.', unapproved_names
      using errcode = '55000';
  end if;
end;
$$;


create or replace function public.admin_update_draft_entity(
  p_id uuid,
  p_name text,
  p_kind text,
  p_jurisdiction text,
  p_description text,
  p_short_id text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  before_entity public.entities%rowtype;
  clean_name text;
  clean_kind text;
  clean_jurisdiction text;
  clean_description text;
  clean_short text;
  norm_key text;
  other_name text;
  updated_count integer := 0;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  if current_setting('role', true) is distinct from 'authenticated' then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select *
  into before_entity
  from public.entities
  where id = p_id
  for update;

  if not found then
    raise exception 'entity was not found'
      using errcode = 'P0002';
  end if;

  if before_entity.review_status = 'approved' then
    raise exception 'Approved entities are edited from Confirmed.'
      using errcode = '55000';
  end if;

  if before_entity.review_status not in ('draft', 'needs_review') then
    raise exception 'Only a draft entity can be edited here.'
      using errcode = '55000';
  end if;

  clean_name := regexp_replace(btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g');
  clean_kind := regexp_replace(btrim(coalesce(p_kind, '')), '[[:space:]]+', ' ', 'g');
  clean_description := nullif(
    regexp_replace(btrim(coalesce(p_description, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_jurisdiction := nullif(btrim(coalesce(p_jurisdiction, '')), '');
  if clean_jurisdiction is not null then
    clean_jurisdiction := regexp_replace(clean_jurisdiction, '[[:space:]]+', ' ', 'g');
    clean_jurisdiction := regexp_replace(clean_jurisdiction, '(^| / )GB( / |$)', '\1UK\2', 'g');
    clean_jurisdiction := regexp_replace(clean_jurisdiction, '(^| / )Global( / |$)', '\1International\2', 'g');
  end if;
  clean_short := nullif(btrim(coalesce(p_short_id, '')), '');

  if clean_name = '' then
    raise exception 'an entity name is required'
      using errcode = '55000';
  end if;

  if length(clean_name) > 200 then
    raise exception 'an entity name is too long'
      using errcode = '55000';
  end if;

  if lower(clean_name) in (
       'untitled', 'unknown', 'n/a', 'na', 'none', 'null', 'example', 'tbd',
       'entity', 'publisher', 'subject'
     )
     or right(clean_name, 1) in ('.', '!', '?')
     or cardinality(regexp_split_to_array(clean_name, ' ')) > 12
  then
    raise exception 'an entity name is required'
      using errcode = '55000';
  end if;

  norm_key := public.normalize_entity_name(clean_name);
  if norm_key is null or norm_key = '' then
    raise exception 'an entity name is required'
      using errcode = '55000';
  end if;

  if public.canonical_entity_kind(clean_kind) is distinct from clean_kind then
    raise exception 'an entity kind must be one of the 14 canonical kinds'
      using errcode = '55000';
  end if;

  if clean_jurisdiction is not null and length(clean_jurisdiction) > 80 then
    raise exception 'a jurisdiction is at most 80 characters'
      using errcode = '55000';
  end if;

  if clean_description is not null and length(clean_description) > 400 then
    raise exception 'A description is at most 400 characters.'
      using errcode = '55000';
  end if;

  if clean_short is not null and clean_short !~ '^[A-Z0-9][A-Z0-9_]{1,23}$' then
    raise exception 'A short ID is 2 to 24 characters: A-Z, 0-9, and underscore.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from public.entities e
    where e.id <> p_id
      and e.review_status <> 'rejected'
      and public.normalize_entity_name(e.name) = norm_key
  ) or exists (
    select 1
    from public.entity_aliases a
    join public.entities e on e.id = a.entity_id
    where e.id <> p_id
      and e.review_status <> 'rejected'
      and public.normalize_entity_name(a.alias) = norm_key
  ) then
    raise exception 'that name already belongs to another entity'
      using errcode = '55000';
  end if;

  if clean_short is not null then
    select e.name
    into other_name
    from public.entities e
    where e.id <> p_id
      and e.review_status <> 'rejected'
      and e.short_id = clean_short;

    if other_name is not null then
      raise exception 'That short ID is already used by %.', other_name
        using errcode = '55000';
    end if;
  end if;

  update public.entities
  set name = clean_name,
      kind = clean_kind,
      jurisdiction = clean_jurisdiction,
      description = clean_description,
      short_id = clean_short
  where id = p_id
    and review_status in ('draft', 'needs_review');

  get diagnostics updated_count = row_count;
  if updated_count <> 1 then
    raise exception 'Only a draft entity can be edited here.'
      using errcode = '55000';
  end if;
end;
$$;

comment on function public.admin_update_draft_entity(uuid, text, text, text, text, text) is
  'Edits a draft or needs_review entity. Rewrites GB to UK and Global to International. The caller must be a signed-in console admin, so the console-edit mark and the review log record them.';

revoke all on function public.admin_update_draft_entity(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.admin_update_draft_entity(uuid, text, text, text, text, text) to authenticated;


create or replace function public.admin_promote_entity(p_id uuid)
returns public.entities
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec public.entities;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select *
  into rec
  from public.entities
  where id = p_id
  for update;

  if not found then
    raise exception 'entity was not found'
      using errcode = 'P0002';
  end if;

  if rec.review_status not in ('draft', 'needs_review') then
    raise exception 'Only a draft or needs_review entity can be approved.'
      using errcode = '55000';
  end if;

  update public.entities
  set review_status = 'approved'
  where id = p_id
    and review_status in ('draft', 'needs_review')
  returning * into rec;

  return rec;
end;
$$;

comment on function public.admin_promote_entity(uuid) is
  'Approves one draft or needs_review entity. The review guard checks the row and stamps last_verified_at.';

revoke all on function public.admin_promote_entity(uuid) from public, anon;
grant execute on function public.admin_promote_entity(uuid) to authenticated;


create or replace function public.admin_promote_entities(p_ids uuid[])
returns table (entity_id uuid, approved boolean, problem text)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  one uuid;
  rec public.entities;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  if p_ids is null or cardinality(p_ids) > 100 then
    raise exception 'At most 100 entities can be approved at once.'
      using errcode = '55000';
  end if;

  foreach one in array p_ids loop
    begin
      rec := public.admin_promote_entity(one);
      entity_id := rec.id;
      approved := true;
      problem := null;
      return next;
    exception
      when others then
        entity_id := one;
        approved := false;
        problem := sqlerrm;
        return next;
    end;
  end loop;
end;
$$;

comment on function public.admin_promote_entities(uuid[]) is
  'Approves each listed entity in its own sub-block. One bad row does not stop the others. At most 100 ids.';

revoke all on function public.admin_promote_entities(uuid[]) from public, anon;
grant execute on function public.admin_promote_entities(uuid[]) to authenticated;


create or replace function public.admin_reject_entity(p_id uuid)
returns public.entities
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec public.entities;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select *
  into rec
  from public.entities
  where id = p_id
  for update;

  if not found then
    raise exception 'entity was not found'
      using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.claims c
    where c.review_status = 'approved'
      and (c.from_entity_id = p_id or c.to_entity_id = p_id)
  ) then
    raise exception 'Approved claims use this entity.'
      using errcode = '55000';
  end if;

  if rec.review_status not in ('draft', 'needs_review') then
    raise exception 'Only a draft or needs_review entity can be rejected.'
      using errcode = '55000';
  end if;

  update public.entities
  set review_status = 'rejected'
  where id = p_id
    and review_status in ('draft', 'needs_review')
  returning * into rec;

  return rec;
end;
$$;

comment on function public.admin_reject_entity(uuid) is
  'Rejects a draft or needs_review entity. Refused while an approved claim uses it.';

revoke all on function public.admin_reject_entity(uuid) from public, anon;
grant execute on function public.admin_reject_entity(uuid) to authenticated;


-- Approve the 47 complete entities, by id. Zero of these ids on a fresh
-- database: do nothing. All 47, including a re-run: they end approved.
do $$
declare
  ids uuid[] := array[
    '4edd692a-4d6c-4b6f-88fb-221cec459f4b',  -- BDI Banca d'Italia
    '60af1515-de14-4c87-b1dd-50f3682b02eb',  -- LB Bank of Lithuania
    '928ee1d6-a498-418d-8c6d-8c0cccdff454',  -- BDF Banque de France
    '93a044a8-fc91-4917-9f5d-eff88a55c2b9',  -- CNB Czech National Bank
    'cc6ce12f-792a-4ac7-bd86-29cc80ac2b1e',  -- BUBA Deutsche Bundesbank
    '0ebee7ac-5623-40e8-a0e1-9d4a600e49ce',  -- ECB ECB / Eurosystem
    '62f6f82e-5803-4885-b324-0167a1d8cf51',  -- X21 21X AG - 21X DLT-TSS
    '29cbe7c0-3428-4974-b52f-c88386672171',  -- X360 360X AG - DLT MTF
    '8fad88fb-47ee-47bc-8342-e71348e2ac29',  -- AXIO Axiology DLT TSS
    '065c63d3-4666-4736-9b5d-ecfd3f614ddf',  -- CSDP CSD Prague - DLT Register
    '197e1a52-7867-455f-a714-5d6da380d0cd',  -- LISE LISE DLT TSS
    '141d561b-c62e-4938-b7bf-a67596e84974',  -- SECZ Securitize Europe DLT TSS
    'c77abce5-c762-4f4a-9d16-a0c5fbeb2bf0',  -- SETUR Seturion (Boerse Stuttgart)
    'd33459e1-5818-49e7-ba8b-89247877703b',  -- EBSI EBSI / Europeum-EDIC
    '414141ce-90e6-4dbe-972f-1e943a6d488f',  -- EBP European Blockchain Partnership
    '0cc737d8-90e4-40bc-ab62-2780a5cd0691',  -- SANDBOX European Blockchain Sandbox
    '5fb0c473-d3a9-4ee8-9257-7c29e9c60af7',  -- COUNCIL Council of the EU
    '2923c932-780d-45f9-aef4-6acb8af5cbce',  -- EC DG FISMA
    '944958de-2d88-4923-9eb9-74ada92f235c',  -- ESMA ESMA
    '22fc1699-5f5e-45b9-8234-a07bbb318228',  -- EP European Parliament (ECON)
    'df7c433d-e543-442b-997e-a9e23e204fe6',  -- APPIA Appia
    'c1403e17-a79b-496f-b8a2-b5f6f3caace3',  -- TRIALS24 Eurosystem DLT trials 2024
    '3ba4d66e-83b7-4de5-8bf6-ef9142db0d86',  -- PONTES Pontes
    'a6ad9c9d-7ab8-411f-aa60-2346325b8d62',  -- AFME AFME
    '9ae2f951-2016-445c-be40-3dcaa8f3aaa6',  -- ASSOG Assogestioni
    'd75eaa06-bafc-4f45-9555-2fe1e68c1067',  -- EFAMA EFAMA
    'd9cb6001-4cd7-47ea-ab55-98f113a82238',  -- GBBC GBBC
    '94f4b475-d776-42d3-ae5f-95c500e0eaac',  -- CDC Caisse des Depots
    '8d92daea-ea8a-4e41-8a22-3502bd524b43',  -- EIB European Investment Bank
    '7dffb416-b0b6-43e5-a84c-01fe20d9b7cb',  -- ESM European Stability Mechanism
    'ba01759e-9e7a-4cac-8184-97f81cb989c1',  -- LUX Luxembourg Treasury
    '54cf7e80-4d52-4719-96d3-bf4dac226332',  -- SLO Republic of Slovenia
    'f7252b81-3154-4bc9-b139-af626a0bc9e1',  -- D7 Clearstream D7
    'b4216bac-0931-49bc-ba18-88db78afbc60',  -- DFMI Euroclear D-FMI
    '89e1ba59-14b3-4b8b-bda6-50ed16aba7db',  -- ACPR ACPR (FR)
    '993c8c85-a3e8-4026-b859-ee948d73fc2a',  -- AMF_CONSOB AMF & Consob
    '344a1618-0265-4596-b40f-f61ff6782d5c',  -- BAFIN BaFin (DE)
    'fab7526b-ed20-44b5-9c88-59f184a33207',  -- CNMV CNMV (ES)
    'd1ee1ac6-b60a-4ef0-9a68-71a59229fa72',  -- SIU Savings & Investments Union
    'adb4187d-b189-454f-b808-ea7fe70f8442',  -- CSDR CSDR (Reg. 909/2014)
    '083f99f6-ad49-4555-89db-683ac685d353',  -- DLTPR DLT Pilot Regime (Reg. EU 2022/858)
    'ee478cf8-22c4-4143-b0a5-5d25421bedb2',  -- MISP Market Integration & Supervision Package
    '55ae51cd-81bd-497c-bd2e-c23dcb452199',  -- MASTER_DIR Master Directive COM(2025) 942
    'a29573bd-fc1d-448b-99c9-e9f46e63d9af',  -- MASTER_REG Master Regulation COM(2025) 943
    '76ad8488-eaaa-4a52-88f1-e5e9c27be9c0',  -- MICA MiCA (Reg. 2023/1114)
    '8e449258-81eb-400f-8f91-116a4e57e842',  -- MIFID MiFID II / MiFIR
    'cb3fa9bd-0584-4735-a8a7-118f3ff9aa91'   -- SFR Settlement Finality Regulation COM(2025) 941
  ]::uuid[];
  found int;
  pending text;
begin
  if cardinality(ids) <> 47 then
    raise exception 'the entity approval list must contain 47 ids'
      using errcode = '55000';
  end if;

  select count(*)
  into found
  from public.entities e
  where e.id = any(ids);

  if found = 0 then
    return;
  end if;

  if found <> 47 then
    raise exception 'entity approval expected 0 or 47 of the listed ids, found %: %',
      found,
      (
        select string_agg(e.id::text, ', ' order by e.id::text)
        from public.entities e
        where e.id = any(ids)
      )
      using errcode = '55000';
  end if;

  perform set_config(
    'dlt.entity_review_note',
    'Approved in migration ws3a by Edoardo''s decision of 25 Nov 2026: already public on approved claims, complete (description + short ID). Supersedes D9 (#59/PR #85) for these 47 only.',
    true
  );

  update public.entities
  set review_status = 'approved'
  where id = any(ids)
    and review_status in ('draft', 'needs_review');

  perform set_config('dlt.entity_review_note', '', true);

  select string_agg(wanted.id::text, ', ' order by wanted.id::text)
  into pending
  from unnest(ids) as wanted(id)
  where not exists (
    select 1
    from public.entities e
    where e.id = wanted.id
      and e.review_status = 'approved'
  );

  if pending is not null then
    raise exception 'entity approval left these ids unapproved: %', pending
      using errcode = '55000';
  end if;
end
$$;
