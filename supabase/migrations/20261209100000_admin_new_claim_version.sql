-- Admin console: start a draft copy of a confirmed claim. Functions and grants
-- only. No row is written by this file itself.

create or replace function public.admin_new_claim_version(p_claim_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec public.claims;
  created public.claims;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select * into rec
  from public.claims
  where id = p_claim_id
  for update;

  if not found then
    raise exception 'The claim was not found.'
      using errcode = 'P0002';
  end if;

  if rec.review_status is distinct from 'approved' then
    raise exception 'Only a confirmed claim can get a new version.'
      using errcode = '55000';
  end if;

  perform 1
  from public.claims
  where claim_key = rec.claim_key
  order by id
  for update;

  if exists (
    select 1
    from public.claims other
    where other.claim_key = rec.claim_key
      and other.version > rec.version
      and other.review_status = 'approved'
  ) then
    raise exception 'This is an old version of the claim, kept as history. Start a new version from the current one.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from public.claims other
    where other.claim_key = rec.claim_key
      and other.version > rec.version
      and other.review_status <> 'rejected'
  ) then
    raise exception 'A new version of this claim is already open. Edit that draft instead.'
      using errcode = '55000';
  end if;

  created := public.new_claim_version(rec.id);

  insert into public.claim_sources (claim_id, source_id, quote_or_locator)
  select created.id, cs.source_id, cs.quote_or_locator
  from public.claim_sources cs
  where cs.claim_id = rec.id;

  return created.id;
end;
$$;

comment on function public.admin_new_claim_version(uuid) is
  'Starts a draft of the next version of an approved claim, copying its body, dates, entities, relation, and every source link. An admin or a super_admin may call it.';

revoke all on function public.admin_new_claim_version(uuid) from public, anon;
grant execute on function public.admin_new_claim_version(uuid) to authenticated;