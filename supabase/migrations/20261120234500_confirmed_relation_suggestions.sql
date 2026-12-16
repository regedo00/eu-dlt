-- Relation suggestions for approved claims.
--
-- The model writes a suggestion. Accept is what changes the claim. Dismiss
-- leaves the claim and marks the suggestion dismissed. A model "leave" is
-- not stored. The only job is the relation label.
--
-- Accept writes relation_label on the live approved claim by calling
-- admin_edit_confirmed. That function tries the update, disables
-- guard_reviewed_row only when the guard raises "approved rows are not
-- updated", enables the trigger again, and checks protected columns.
-- review_status, legal_state, rights_class, and last_verified_at are not
-- written. Accept does not approve, reject, or delete.
--
-- Draft suggestions are unchanged. This file does not connect to the hosted
-- project.

create table public.confirmed_relation_suggestions (
  id uuid primary key default gen_random_uuid(),
  job text not null default 'relation',
  status text not null default 'open',
  claim_id uuid not null,
  proposed_value text not null,
  reason text not null,
  model_id text not null,
  created_at timestamptz not null default now(),
  constraint confirmed_relation_suggestions_job_check check (job = 'relation'),
  constraint confirmed_relation_suggestions_status_check check (
    status in ('open', 'accepted', 'dismissed')
  ),
  constraint confirmed_relation_suggestions_proposed_not_blank check (
    length(btrim(proposed_value)) > 0
    and length(proposed_value) <= 300
  ),
  constraint confirmed_relation_suggestions_reason_line check (
    length(btrim(reason)) > 0
    and length(reason) <= 200
    and position(E'\n' in reason) = 0
  ),
  constraint confirmed_relation_suggestions_model_not_blank check (
    length(btrim(model_id)) > 0
    and length(model_id) <= 200
  )
);

comment on table public.confirmed_relation_suggestions is
  'A proposed relation_label for an approved claim. Open rows are suggestions only. Accept writes the label. Dismiss leaves the claim. claim_id is not a foreign key because the suggestion keeps the id after a later reject.';

comment on column public.confirmed_relation_suggestions.job is
  'relation. Kind, merge, and empty_field are not stored here.';

comment on column public.confirmed_relation_suggestions.status is
  'open, accepted, or dismissed.';

comment on column public.confirmed_relation_suggestions.claim_id is
  'The approved claim whose relation_label is proposed.';

comment on column public.confirmed_relation_suggestions.proposed_value is
  'The relation label. Accept writes this value.';

comment on column public.confirmed_relation_suggestions.reason is
  'One short line.';

comment on column public.confirmed_relation_suggestions.model_id is
  'The model id the server sent. Not a value the model chose.';

create unique index confirmed_relation_suggestions_open_claim_uidx
  on public.confirmed_relation_suggestions (claim_id)
  where status = 'open';

create index confirmed_relation_suggestions_open_created_idx
  on public.confirmed_relation_suggestions (created_at)
  where status = 'open';

alter table public.confirmed_relation_suggestions enable row level security;

revoke all on table public.confirmed_relation_suggestions
  from public, anon, authenticated, ingest, reviewer;


create function public.record_confirmed_relation_suggestion(
  p_claim_id uuid,
  p_proposed_value text,
  p_reason text,
  p_model_id text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  clean_value text;
  clean_reason text;
  clean_model text;
  claim_status review_status;
  claim_relation text;
  existing_id uuid;
  new_id uuid;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  clean_value := regexp_replace(btrim(coalesce(p_proposed_value, '')), '[[:space:]]+', ' ', 'g');
  clean_reason := regexp_replace(btrim(coalesce(p_reason, '')), '[[:space:]]+', ' ', 'g');
  clean_model := btrim(coalesce(p_model_id, ''));

  if lower(clean_value) = 'leave'
     or clean_value = ''
     or length(clean_value) > 300
     or clean_reason = ''
     or length(clean_reason) > 200
     or position(E'\n' in clean_reason) > 0
     or clean_model = ''
     or length(clean_model) > 200
  then
    raise exception 'a suggestion must be a change'
      using errcode = '55000';
  end if;

  if public.maintenance_relation_problem(clean_value) is not null then
    raise exception 'a draft relation must be a short verb phrase for the document'
      using errcode = '55000';
  end if;

  if p_claim_id is null then
    raise exception 'a relation suggestion needs one claim'
      using errcode = '55000';
  end if;

  select c.review_status, c.relation_label
  into claim_status, claim_relation
  from public.claims c
  where c.id = p_claim_id;

  if claim_status is null then
    raise exception 'claim was not found'
      using errcode = 'P0002';
  end if;

  if claim_status is distinct from 'approved' then
    raise exception 'the row is not confirmed'
      using errcode = '55000';
  end if;

  if regexp_replace(btrim(coalesce(claim_relation, '')), '[[:space:]]+', ' ', 'g')
       = clean_value
  then
    raise exception 'the relation is already set'
      using errcode = '55000';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('dlt.confirmed_relation_suggestion.' || p_claim_id::text, 0)
  );

  select s.id
  into existing_id
  from public.confirmed_relation_suggestions s
  where s.status = 'open'
    and s.claim_id = p_claim_id
  for update;

  if existing_id is not null then
    return null;
  end if;

  begin
    insert into public.confirmed_relation_suggestions (
      job,
      status,
      claim_id,
      proposed_value,
      reason,
      model_id
    )
    values (
      'relation',
      'open',
      p_claim_id,
      clean_value,
      clean_reason,
      clean_model
    )
    returning id into new_id;
  exception
    when unique_violation then
      return null;
  end;

  return new_id;
end;
$$;

comment on function public.record_confirmed_relation_suggestion(uuid, text, text, text) is
  'Inserts one open relation suggestion for an approved claim. A second open suggestion for that claim is not inserted. Does not change the claim. Does not approve, reject, or delete.';

revoke all on function public.record_confirmed_relation_suggestion(uuid, text, text, text)
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.record_confirmed_relation_suggestion(uuid, text, text, text)
  to authenticated;


create function public.accept_confirmed_relation_suggestion(p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  sug public.confirmed_relation_suggestions%rowtype;
  clean_relation text;
  claim_status review_status;
  claim_relation text;
  before_claim public.claims%rowtype;
  after_claim public.claims%rowtype;
  updated_count integer;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select *
  into sug
  from public.confirmed_relation_suggestions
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

  if sug.job is distinct from 'relation' or sug.claim_id is null then
    raise exception 'a relation suggestion needs one claim'
      using errcode = '55000';
  end if;

  clean_relation := regexp_replace(btrim(sug.proposed_value), '[[:space:]]+', ' ', 'g');

  if public.maintenance_relation_problem(clean_relation) is not null then
    raise exception 'a draft relation must be a short verb phrase for the document'
      using errcode = '55000';
  end if;

  select *
  into before_claim
  from public.claims
  where id = sug.claim_id
  for update;

  if not found then
    raise exception 'claim was not found'
      using errcode = 'P0002';
  end if;

  claim_status := before_claim.review_status;
  claim_relation := before_claim.relation_label;

  if claim_status is distinct from 'approved' then
    raise exception 'the row is not confirmed'
      using errcode = '55000';
  end if;

  if regexp_replace(btrim(coalesce(claim_relation, '')), '[[:space:]]+', ' ', 'g')
       = clean_relation
  then
    raise exception 'the relation is already set'
      using errcode = '55000';
  end if;

  if to_regclass('pg_temp.confirmed_source_gate') is null then
    create temp table confirmed_source_gate (
      id uuid,
      review_status review_status,
      rights_class text,
      last_verified_at timestamptz
    ) on commit drop;
  end if;

  delete from confirmed_source_gate;

  insert into confirmed_source_gate (id, review_status, rights_class, last_verified_at)
  select s.id, s.review_status, s.rights_class, s.last_verified_at
  from public.sources s
  join public.claim_sources cs on cs.source_id = s.id
  where cs.claim_id = sug.claim_id;

  perform public.admin_edit_confirmed(
    p_target => 'claim',
    p_id => sug.claim_id,
    p_relation => clean_relation
  );

  before_claim.relation_label := clean_relation;

  select *
  into after_claim
  from public.claims
  where id = sug.claim_id;

  if after_claim is distinct from before_claim then
    raise exception 'the edit changed a protected column'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from confirmed_source_gate g
    join public.sources s on s.id = g.id
    where s.review_status is distinct from g.review_status
       or s.rights_class is distinct from g.rights_class
       or s.last_verified_at is distinct from g.last_verified_at
  ) or (
    select count(*)
    from public.claim_sources cs
    where cs.claim_id = sug.claim_id
  ) is distinct from (select count(*) from confirmed_source_gate) then
    raise exception 'the edit changed a protected column'
      using errcode = '55000';
  end if;

  if (select t.tgenabled from pg_catalog.pg_trigger t where t.tgname = 'claims_review_guard')
       is distinct from 'O'
     or (select t.tgenabled from pg_catalog.pg_trigger t where t.tgname = 'sources_review_guard')
       is distinct from 'O'
     or (select t.tgenabled from pg_catalog.pg_trigger t where t.tgname = 'events_review_guard')
       is distinct from 'O'
  then
    raise exception 'a review guard was not restored'
      using errcode = '55000';
  end if;

  update public.confirmed_relation_suggestions
  set status = 'accepted'
  where id = sug.id
    and status = 'open';

  get diagnostics updated_count = row_count;
  if updated_count <> 1 then
    raise exception 'suggestion is not open'
      using errcode = '55000';
  end if;
end;
$$;

comment on function public.accept_confirmed_relation_suggestion(uuid) is
  'Applies one open relation suggestion. Writes relation_label through admin_edit_confirmed, which disables guard_reviewed_row only when that guard refuses the write, then enables it again and checks protected columns. Does not change review_status, legal_state, rights_class, or last_verified_at. Does not approve, reject, or delete.';

revoke all on function public.accept_confirmed_relation_suggestion(uuid)
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.accept_confirmed_relation_suggestion(uuid) to authenticated;


create function public.accept_confirmed_relation_suggestions(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  wanted uuid;
  applied integer := 0;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;

  if exists (
    select 1
    from unnest(p_ids) as item (id)
    where item.id is null
       or not exists (
         select 1
         from public.confirmed_relation_suggestions s
         where s.id = item.id
           and s.status = 'open'
           and s.job = 'relation'
       )
  ) then
    raise exception 'suggestion is not open'
      using errcode = '55000';
  end if;

  for wanted in
    select s.id
    from public.confirmed_relation_suggestions s
    where s.id in (select distinct item.id from unnest(p_ids) as item (id))
      and s.status = 'open'
      and s.job = 'relation'
    order by s.created_at, s.id
  loop
    perform public.accept_confirmed_relation_suggestion(wanted);
    applied := applied + 1;
  end loop;

  return applied;
end;
$$;

comment on function public.accept_confirmed_relation_suggestions(uuid[]) is
  'Accepts each open relation suggestion in the list, in one transaction. The caller chooses the ids in the current filter.';

revoke all on function public.accept_confirmed_relation_suggestions(uuid[])
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.accept_confirmed_relation_suggestions(uuid[]) to authenticated;


create function public.dismiss_confirmed_relation_suggestion(p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  updated_count integer;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  update public.confirmed_relation_suggestions
  set status = 'dismissed'
  where id = p_id
    and status = 'open';

  get diagnostics updated_count = row_count;
  if updated_count <> 1 then
    raise exception 'suggestion is not open'
      using errcode = '55000';
  end if;
end;
$$;

comment on function public.dismiss_confirmed_relation_suggestion(uuid) is
  'Marks one open relation suggestion dismissed. Does not change the claim.';

revoke all on function public.dismiss_confirmed_relation_suggestion(uuid)
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.dismiss_confirmed_relation_suggestion(uuid) to authenticated;


create function public.list_confirmed_relation_suggestions()
returns table (
  id uuid,
  job text,
  status text,
  claim_id uuid,
  proposed_value text,
  reason text,
  model_id text,
  created_at timestamptz,
  relation_label text,
  from_entity_name text,
  to_entity_name text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  return query
  select
    s.id,
    s.job,
    s.status,
    s.claim_id,
    s.proposed_value,
    s.reason,
    s.model_id,
    s.created_at,
    c.relation_label,
    from_entity.name,
    to_entity.name
  from public.confirmed_relation_suggestions s
  left join public.claims c on c.id = s.claim_id
  left join public.entities from_entity on from_entity.id = c.from_entity_id
  left join public.entities to_entity on to_entity.id = c.to_entity_id
  where s.status = 'open'
    and s.job = 'relation'
  order by s.created_at, s.id;
end;
$$;

comment on function public.list_confirmed_relation_suggestions() is
  'Open relation suggestions for a console admin, with the claim parties used on the row.';

revoke all on function public.list_confirmed_relation_suggestions()
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.list_confirmed_relation_suggestions() to authenticated;
