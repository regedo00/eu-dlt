-- Workstream 2, part A: one claim can cite more than one source.
--
-- Code:
-- - admin_attach_draft_source(draft, target) adds the one source of an open
--   draft claim to an approved claim about the same two entities. Approved
--   claim_sources rows cannot change (guard_claim_sources), so it makes a new
--   version of the target with new_claim_version, copies the target's links,
--   adds the draft's source, and approves the new version with promote_claim.
--   The target's wording, relation, legal state, and dates are kept; the
--   draft's own text is dropped. The old version stays approved as history.
--   claims_current and map_claims keep only the newest version per
--   claim_key, so the map shows one link for the pair, as before. The draft
--   claim and its link are then deleted; the source stays, now approved.
--   Open relation suggestions on the old version move to the new one, and
--   open maintenance suggestions on the removed draft are dismissed.
--   A target is current when no other claim with its claim_key has a higher
--   version that is not rejected. After a newer version is rejected, the
--   older one is back on the map and can take a source again.
-- - assert_claim_approvable now needs a non-empty quote_or_locator on every
--   link of a claim, not only on one. Everything else in it is unchanged.
-- - Trigger claims_history_guard: an approved claim with a newer approved
--   version is history. Its columns are not edited in place, also not
--   through admin_edit_confirmed or a relation suggestion. Rejecting it
--   (Delete) is still allowed. It fires before claims_review_guard, so
--   admin_edit_confirmed, which disables only the guard_reviewed_row
--   triggers, cannot skip it.
--
-- guard_claim_sources, guard_reviewed_row, claim_date_from_sources,
-- claims_current, and reader.map_claim_rows are not changed.
--
-- Data: no row is written. Running this file twice changes nothing.
--
-- This file does not connect to the hosted project.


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
end;
$$;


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
      and other.review_status <> 'rejected'
  ) then
    raise exception 'The existing claim is not the current version.'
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
  'Adds the one source of an open draft claim to an approved, current claim with the same from and to entities. Approves the source if it is open, makes a new version of the claim with every old link plus the new one, approves it, moves open relation suggestions to it, and deletes the draft claim. The old version stays approved as history. An admin or a super_admin may call it.';

revoke all on function public.admin_attach_draft_source(uuid, uuid) from public, anon;
grant execute on function public.admin_attach_draft_source(uuid, uuid) to authenticated;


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
    raise exception 'This is an old version of the claim, kept as history. Edit the current version.'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

comment on function public.guard_claim_history() is
  'An approved claim with a newer approved version of the same claim_key is not edited in place. Rejecting it is allowed.';

revoke all on function public.guard_claim_history() from public, anon, authenticated, ingest, reviewer;

drop trigger if exists claims_history_guard on public.claims;
create trigger claims_history_guard
  before update on public.claims
  for each row execute function public.guard_claim_history();
