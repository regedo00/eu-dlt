-- Reject an approved claim from the console.
--
-- admin_reject_claim sets review_status to rejected and changes nothing
-- else. The row stays. It leaves claims_current because that view keeps
-- only approved claims. An admin or a super_admin may call it.
-- authenticated has no update grant on review_status.
--
-- guard_reviewed_row still refuses every other change to an approved row.
-- The rejection is the one exception, and only while this function is
-- running. promote_source, promote_claim, admin_insert_draft,
-- admin_promote_source, admin_promote_claim, and the English URL guards
-- are not replaced.
--
-- This file does not connect to the hosted project.

create function public.admin_reject_claim(claim_id uuid)
returns claims
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec claims;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select * into rec
  from claims
  where id = admin_reject_claim.claim_id
  for update;

  if not found then
    raise exception 'claim % not found', admin_reject_claim.claim_id
      using errcode = 'P0002';
  end if;

  if rec.review_status is distinct from 'approved' then
    raise exception 'admin_reject_claim requires an approved claim'
      using errcode = '55000';
  end if;

  -- The review guard allows this update only while the setting is present
  -- and the function owner is the current user. It is cleared before return.
  perform set_config('dlt.admin_reject_claim', 'admin_reject_claim', true);

  update claims
  set review_status = 'rejected'
  where id = rec.id
  returning * into rec;

  perform set_config('dlt.admin_reject_claim', '', true);

  return rec;
end;
$$;

comment on function public.admin_reject_claim(uuid) is
  'Marks an approved claim rejected. Does not delete the row and does not change any other column. An admin or a super_admin may call it.';

-- Same body as the categorization guard, plus the rejection exception.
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
    -- Claim columns exist only on claims. A nested IF keeps this from
    -- reading them when the row is a source or an event.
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
         and old.entity_id is not distinct from new.entity_id
         and old.other_entity_id is not distinct from new.other_entity_id
         and old.relation_label is not distinct from new.relation_label
         and old.legal_state is not distinct from new.legal_state
         and old.body is not distinct from new.body
         and old.published_at is not distinct from new.published_at
         and old.adopted_at is not distinct from new.adopted_at
         and old.applicable_from is not distinct from new.applicable_from
         and old.observed_at is not distinct from new.observed_at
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
      -- Insert may set the draft body. A later update may not, so a re-run
      -- cannot overwrite a person's edit.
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

    -- Transaction time, never a date copied from the draft.
    new.last_verified_at := transaction_timestamp();
  end if;

  return new;
end;
$$;

comment on function public.guard_reviewed_row() is
  'Blocks in-place edits of an approved row. admin_reject_claim may set review_status from approved to rejected and must leave every other column.';

do $$
declare
  role_name text;
begin
  foreach role_name in array array['public', 'anon', 'authenticated', 'ingest', 'reviewer']
  loop
    if role_name = 'public' or exists (select 1 from pg_roles where rolname = role_name) then
      execute format(
        'revoke all on function public.admin_reject_claim(uuid) from %I',
        role_name
      );
    end if;
  end loop;
end
$$;

grant execute on function public.admin_reject_claim(uuid) to authenticated;

grant select (source_id, query_name, disposition, created_at)
  on public.draft_hits to authenticated;

create policy draft_hits_admin_select on public.draft_hits
  for select to authenticated
  using (console.is_console_admin());

comment on policy draft_hits_admin_select on public.draft_hits is
  'A console admin can read the weekly query that inserted a source. The console cannot write a hit.';
