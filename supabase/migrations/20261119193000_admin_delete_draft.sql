-- Delete a draft claim from the console.
--
-- admin_delete_draft removes one draft or needs_review claim, its
-- claim_sources rows, and a linked source when no claim still uses that
-- source and the source is still a draft. An approved claim is refused.
-- An approved source stays. Entities are not deleted, including an entity
-- another claim still uses.
--
-- A language page exists only for its source, so it is removed with that
-- source. A draft hit keeps its row and drops the source link, so the
-- weekly log stays. An event is not removed. If an event still points at
-- the claim, or at a source that would otherwise be removed, nothing is
-- deleted.
--
-- authenticated has no delete grant on claims, sources, or claim_sources.
-- public, anon, ingest, and reviewer cannot call this function. The
-- approval functions and guard_reviewed_row are not replaced.
--
-- This file does not connect to the hosted project.

create function public.admin_delete_draft(claim_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec claims;
  source_ids uuid[];
  sid uuid;
  source_status review_status;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select * into rec
  from claims
  where id = admin_delete_draft.claim_id
  for update;

  if not found then
    raise exception 'claim % not found', admin_delete_draft.claim_id
      using errcode = 'P0002';
  end if;

  if rec.review_status = 'approved' then
    raise exception 'an approved claim is not deleted'
      using errcode = '55000';
  end if;

  if rec.review_status not in ('draft', 'needs_review') then
    raise exception 'admin_delete_draft requires a draft claim'
      using errcode = '55000';
  end if;

  if exists (select 1 from events e where e.claim_id = rec.id) then
    raise exception 'admin_delete_draft does not remove an event'
      using errcode = '55000';
  end if;

  if exists (select 1 from claims other where other.supersedes_claim_id = rec.id) then
    raise exception 'admin_delete_draft does not remove a claim another claim cites'
      using errcode = '55000';
  end if;

  select coalesce(array_agg(cs.source_id order by cs.source_id), array[]::uuid[])
  into source_ids
  from claim_sources cs
  where cs.claim_id = rec.id;

  perform 1
  from sources
  where id = any(source_ids)
  order by id
  for update;

  delete from claim_sources
  where claim_sources.claim_id = rec.id;

  delete from claims
  where id = rec.id;

  foreach sid in array source_ids loop
    if exists (select 1 from claim_sources where source_id = sid) then
      continue;
    end if;

    select review_status into source_status
    from sources
    where id = sid
    for update;

    if not found or source_status not in ('draft', 'needs_review') then
      continue;
    end if;

    if exists (select 1 from events where source_id = sid) then
      raise exception 'admin_delete_draft does not remove an event'
        using errcode = '55000';
    end if;

    if exists (select 1 from sources where supersedes_source_id = sid) then
      raise exception 'admin_delete_draft does not remove a source another source cites'
        using errcode = '55000';
    end if;

    delete from source_language_pages
    where source_id = sid;

    update draft_hits
    set source_id = null
    where source_id = sid;

    delete from sources
    where id = sid
      and review_status in ('draft', 'needs_review');
  end loop;
end;
$$;

comment on function public.admin_delete_draft(uuid) is
  'Deletes one draft or needs_review claim, its claim_sources, and a linked draft source that no claim still uses. Does not delete an approved claim, an approved source, or any entity. An admin or a super_admin may call it.';

do $$
declare
  role_name text;
begin
  foreach role_name in array array['public', 'anon', 'authenticated', 'ingest', 'reviewer']
  loop
    if role_name = 'public' or exists (select 1 from pg_roles where rolname = role_name) then
      execute format(
        'revoke all on function public.admin_delete_draft(uuid) from %I',
        role_name
      );
    end if;
  end loop;
end
$$;

grant execute on function public.admin_delete_draft(uuid) to authenticated;
