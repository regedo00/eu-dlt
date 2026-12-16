-- Workstream 2 follow-ups. Functions only. No table, column, view, or trigger
-- is added or renamed. No row is written. Running this file twice changes
-- nothing.
--
-- - guard_claim_history still blocks an edit of an approved claim that has a
--   newer approved version. An entity merge may change from_entity_id and
--   to_entity_id and nothing else. Rejecting the old version is still
--   allowed, because that update sets review_status to rejected.
-- - admin_attach_draft_source says so when another claim already supersedes
--   the draft, and it says so when a newer version is waiting for review.
--   A newer approved version still uses the old "not the current version"
--   message. What counts as current is unchanged.
-- - accept_confirmed_relation_suggestions skips a suggestion whose claim is
--   an old version and leaves it open. Any other error still fails the batch.
--
-- accept_maintenance_suggestion, admin_edit_confirmed, guard_reviewed_row,
-- guard_claim_sources, assert_claim_approvable, claims_current, and
-- reader.map_claim_rows are not changed. The claims_history_guard trigger
-- is not dropped or recreated.
--
-- This file does not connect to the hosted project.


create or replace function public.guard_claim_history()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if old.review_status = 'approved'
     and new.review_status = 'approved'
     and exists (
       select 1
       from public.claims newer
       where newer.claim_key = old.claim_key
         and newer.version > old.version
         and newer.review_status = 'approved'
     )
  then
    -- An entity merge may point an old version at the surviving entity.
    -- Every other column must stay exactly as it was.
    if (to_jsonb(new) - array['from_entity_id', 'to_entity_id'])
       = (to_jsonb(old) - array['from_entity_id', 'to_entity_id'])
    then
      return new;
    end if;
    raise exception 'This is an old version of the claim, kept as history. Edit the current version.'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

comment on function public.guard_claim_history() is
  'An approved claim with a newer approved version of the same claim_key is not edited in place. An entity merge may change from_entity_id and to_entity_id and nothing else. Rejecting it is allowed.';

revoke all on function public.guard_claim_history() from public, anon, authenticated, ingest, reviewer;


create or replace function public.admin_attach_draft_source(
  p_draft_claim_id uuid,
  p_target_claim_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  draft claims;
  target claims;
  link claim_sources;
  src sources;
  link_count int;
  created claims;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select * into draft
  from claims
  where id = p_draft_claim_id
  for update;

  if not found then
    raise exception 'The draft was not found.'
      using errcode = 'P0002';
  end if;

  if draft.review_status not in ('draft', 'needs_review') then
    raise exception 'This claim is not an open draft.'
      using errcode = '55000';
  end if;

  select count(*) into link_count
  from claim_sources
  where claim_id = draft.id;

  if link_count <> 1 then
    raise exception 'Only a draft with exactly one source can be added to another claim.'
      using errcode = '55000';
  end if;

  select * into link
  from claim_sources
  where claim_id = draft.id;

  if nullif(btrim(coalesce(link.quote_or_locator, '')), '') is null then
    raise exception 'Set the locator before adding this source to another claim.'
      using errcode = '55000';
  end if;

  if exists (select 1 from events e where e.claim_id = draft.id) then
    raise exception 'An event points at this draft. It cannot be added to another claim.'
      using errcode = '55000';
  end if;

  if exists (select 1 from claims other where other.supersedes_claim_id = draft.id) then
    raise exception 'Another claim is a newer version of this draft. It cannot be added to another claim.'
      using errcode = '55000';
  end if;

  select * into target
  from claims
  where id = p_target_claim_id
  for update;

  if not found then
    raise exception 'The existing claim was not found.'
      using errcode = 'P0002';
  end if;

  if target.review_status is distinct from 'approved' then
    raise exception 'The existing claim is not approved.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from claims other
    where other.claim_key = target.claim_key
      and other.version > target.version
      and other.review_status = 'approved'
  ) then
    raise exception 'The existing claim is not the current version.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from claims other
    where other.claim_key = target.claim_key
      and other.version > target.version
      and other.review_status <> 'rejected'
  ) then
    raise exception 'A newer version of this claim is waiting for review. Finish or delete it first.'
      using errcode = '55000';
  end if;

  if draft.from_entity_id is null
     or draft.to_entity_id is null
     or draft.from_entity_id is distinct from target.from_entity_id
     or draft.to_entity_id is distinct from target.to_entity_id
  then
    raise exception 'The draft and the existing claim are not about the same two entities in the same direction.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from claim_sources cs
    where cs.claim_id = target.id
      and cs.source_id = link.source_id
  ) then
    raise exception 'The existing claim already cites this source.'
      using errcode = '55000';
  end if;

  select * into src
  from sources
  where id = link.source_id
  for update;

  if src.review_status = 'rejected' then
    raise exception 'The source of this draft is rejected.'
      using errcode = '55000';
  end if;

  if src.review_status in ('draft', 'needs_review') then
    if src.rights_class is null
       or src.rights_class not in ('link_only', 'summary_ok', 'short_quote') then
      raise exception 'Set the source rights class to link_only, summary_ok, or short_quote first.'
        using errcode = '55000';
    end if;
    perform public.promote_source(src.id);
  end if;

  created := public.new_claim_version(target.id);

  insert into claim_sources (claim_id, source_id, quote_or_locator)
  select created.id, cs.source_id, cs.quote_or_locator
  from claim_sources cs
  where cs.claim_id = target.id;

  insert into claim_sources (claim_id, source_id, quote_or_locator)
  values (created.id, link.source_id, link.quote_or_locator);

  perform public.promote_claim(created.id);

  update public.confirmed_relation_suggestions
  set claim_id = created.id
  where claim_id = target.id
    and status = 'open';

  update public.maintenance_suggestions
  set status = 'dismissed'
  where claim_id = draft.id
    and status = 'open';

  delete from claim_sources
  where claim_id = draft.id;

  delete from claims
  where id = draft.id;

  return created.id;
end;
$$;

comment on function public.admin_attach_draft_source(uuid, uuid) is
  'Adds the one source of an open draft claim to an approved, current claim with the same from and to entities. Approves the source if it is open, makes a new version of the claim with every old link plus the new one, approves it, moves open relation suggestions to it, and deletes the draft claim. The old version stays approved as history. A draft that another claim already supersedes is refused. A newer approved version is not current. A newer draft or needs_review version is waiting for review. An admin or a super_admin may call it.';

revoke all on function public.admin_attach_draft_source(uuid, uuid) from public, anon;
grant execute on function public.admin_attach_draft_source(uuid, uuid) to authenticated;


create or replace function public.accept_confirmed_relation_suggestions(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  wanted uuid;
  wanted_ids uuid[];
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

  -- Read the ids first. Accept turns claims_review_guard off and on, and
  -- Postgres refuses that while a cursor in this function is still reading claims.
  select coalesce(array_agg(s.id order by s.created_at, s.id), '{}')
  into wanted_ids
  from public.confirmed_relation_suggestions s
  join public.claims c on c.id = s.claim_id
  where s.id in (select distinct item.id from unnest(p_ids) as item (id))
    and s.status = 'open' and s.job = 'relation'
    and not exists (
      select 1 from public.claims newer
      where newer.claim_key = c.claim_key
        and newer.version > c.version
        and newer.review_status = 'approved'
    );

  foreach wanted in array wanted_ids
  loop
    perform public.accept_confirmed_relation_suggestion(wanted);
    applied := applied + 1;
  end loop;

  return applied;
end;
$$;

comment on function public.accept_confirmed_relation_suggestions(uuid[]) is
  'Accepts each open relation suggestion whose claim is still the current approved version. A suggestion for an old version stays open. Any other error fails the whole batch. The caller chooses the ids in the current filter.';

revoke all on function public.accept_confirmed_relation_suggestions(uuid[])
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.accept_confirmed_relation_suggestions(uuid[]) to authenticated;
