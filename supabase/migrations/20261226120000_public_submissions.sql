-- Public source suggestions and claim flags.
--
-- A reader sends a form to POST /api/submissions. The Next.js route validates
-- it and calls public.submit_public_submission with the server-only secret
-- key, so the database sees service_role. anon has no privilege on this table
-- and cannot execute the function. A console admin reads the queue and marks
-- a row reviewed or dismissed under row level security.
--
-- Nothing here changes a claim, a source, or a grant on another object. A
-- submission is untrusted text and never becomes a claim on its own.
--
-- This file does not connect to the hosted project. Apply it as the database
-- owner. Until it is applied, the route answers 503.

-- The hosted project has service_role. A plain Postgres (CI) does not, and the
-- grants below are what the gate test proves.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end
$$;

create table public.public_submissions (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  status text not null default 'pending',
  source_url text,
  claim_id uuid references public.claims (id) on delete set null,
  entity_hint text,
  note text,
  page_path text,
  ip_hash text not null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  constraint public_submissions_kind_check
    check (kind in ('source_suggestion', 'claim_flag')),
  constraint public_submissions_status_check
    check (status in ('pending', 'reviewed', 'dismissed')),
  constraint public_submissions_source_url_check
    check (source_url is null or (source_url ~ '^https://[^[:space:]]+$' and char_length(source_url) <= 2000)),
  constraint public_submissions_source_suggestion_check
    check (kind <> 'source_suggestion' or (source_url is not null and claim_id is null)),
  constraint public_submissions_claim_flag_note_check
    check (kind <> 'claim_flag' or (note is not null and btrim(note) <> '')),
  constraint public_submissions_entity_hint_check
    check (char_length(entity_hint) <= 200),
  constraint public_submissions_note_check
    check (char_length(note) <= 1000),
  constraint public_submissions_page_path_check
    check (char_length(page_path) <= 300),
  constraint public_submissions_ip_hash_check
    check (ip_hash ~ '^[0-9a-f]{64}$'),
  constraint public_submissions_review_check
    check (
      (status = 'pending' and reviewed_at is null and reviewed_by is null)
      or (status <> 'pending' and reviewed_at is not null and reviewed_by is not null)
    )
);

comment on table public.public_submissions is
  'Source suggestions and claim flags sent by readers. Untrusted text. Only service_role inserts, through submit_public_submission. A console admin reads rows and sets the status.';

comment on column public.public_submissions.claim_id is
  'The flagged claim. Required when a claim_flag is inserted (trigger). Null after that claim is deleted.';

comment on column public.public_submissions.ip_hash is
  'Salted SHA-256 of the client IP, for the rate limit. Never a raw IP. Not granted to authenticated.';

create index public_submissions_status_created_at_idx
  on public.public_submissions (status, created_at desc);

create index public_submissions_ip_hash_created_at_idx
  on public.public_submissions (ip_hash, created_at desc);

-- For the cap across all readers.
create index public_submissions_created_at_idx
  on public.public_submissions (created_at desc);

create index public_submissions_claim_id_idx
  on public.public_submissions (claim_id)
  where claim_id is not null;

-- A table check would also run when ON DELETE SET NULL clears claim_id, and
-- would block the delete of a flagged claim. So the rule runs on insert only.
create function public.guard_claim_flag_has_claim()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.kind = 'claim_flag' and new.claim_id is null then
    raise exception 'a claim flag needs a claim_id'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

comment on function public.guard_claim_flag_has_claim() is
  'Trigger function for public_submissions_claim_flag_guard. Not callable by the API roles. The trigger fires without EXECUTE.';

revoke all on function public.guard_claim_flag_has_claim() from public, anon, authenticated, service_role;

create trigger public_submissions_claim_flag_guard
  before insert on public.public_submissions
  for each row execute function public.guard_claim_flag_has_claim();

-- Not forced, like the other tables. service_role has BYPASSRLS.
alter table public.public_submissions enable row level security;

revoke all on table public.public_submissions from public, anon, authenticated, service_role;

grant select, insert on table public.public_submissions to service_role;

-- Every column but ip_hash.
grant select (
  id, kind, status, source_url, claim_id, entity_hint, note, page_path, created_at, reviewed_at, reviewed_by
) on table public.public_submissions to authenticated;

grant update (status, reviewed_at, reviewed_by) on table public.public_submissions to authenticated;

create policy public_submissions_admin_select on public.public_submissions
  for select to authenticated
  using (console.is_console_admin());

-- Pending rows only, so a handled row cannot be changed again.
create policy public_submissions_admin_update on public.public_submissions
  for update to authenticated
  using (console.is_console_admin() and status = 'pending')
  with check (
    console.is_console_admin()
    and status in ('reviewed', 'dismissed')
    and reviewed_by = auth.uid()
  );

-- service_role has no DELETE on the table. This is the one delete it can run:
-- fixed rule, no arguments, and never a pending row.
create function public.purge_handled_submissions()
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  delete from public.public_submissions
  where status in ('reviewed', 'dismissed')
    and reviewed_at < now() - interval '90 days';
$$;

comment on function public.purge_handled_submissions() is
  'Deletes submissions that were reviewed or dismissed more than 90 days ago. Never deletes a pending row. security definer because service_role has no DELETE. Only service_role can execute it.';

revoke all on function public.purge_handled_submissions() from public, anon, authenticated;
grant execute on function public.purge_handled_submissions() to service_role;

-- The counts and the insert share one transaction. One lock per ip_hash, then
-- one lock for all readers, always in that order. Requests sent at the same
-- moment cannot all read a count under a cap.
create function public.submit_public_submission(
  p_kind text,
  p_source_url text,
  p_claim_id uuid,
  p_entity_hint text,
  p_note text,
  p_page_path text,
  p_ip_hash text
)
returns table (allowed boolean, retry_after integer)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  c_hour_limit constant integer := 5;
  c_day_limit constant integer := 20;
  c_global_day_limit constant integer := 200;
  v_now timestamptz;
  v_hour_slot timestamptz;
  v_day_slot timestamptz;
  v_global_slot timestamptz;
  v_free_at timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('public_submissions:' || p_ip_hash, 0));
  v_now := clock_timestamp();

  -- The row that must age out before one more fits. Null when under the cap.
  select s.created_at into v_hour_slot
  from public.public_submissions s
  where s.ip_hash = p_ip_hash and s.created_at > v_now - interval '1 hour'
  order by s.created_at desc
  offset c_hour_limit - 1 limit 1;

  select s.created_at into v_day_slot
  from public.public_submissions s
  where s.ip_hash = p_ip_hash and s.created_at > v_now - interval '24 hours'
  order by s.created_at desc
  offset c_day_limit - 1 limit 1;

  v_free_at := greatest(v_hour_slot + interval '1 hour', v_day_slot + interval '24 hours');
  if v_free_at is not null then
    return query select false, greatest(1, ceil(extract(epoch from v_free_at - v_now))::integer);
    return;
  end if;

  -- A bot that changes its IP passes the caps above, so all readers together
  -- have one too. The clock is read again because the lock may have waited.
  perform pg_advisory_xact_lock(hashtextextended('public_submissions', 0));
  v_now := clock_timestamp();

  select s.created_at into v_global_slot
  from public.public_submissions s
  where s.created_at > v_now - interval '24 hours'
  order by s.created_at desc
  offset c_global_day_limit - 1 limit 1;

  if v_global_slot is not null then
    return query select false,
      greatest(1, ceil(extract(epoch from v_global_slot + interval '24 hours' - v_now))::integer);
    return;
  end if;

  insert into public.public_submissions
    (kind, source_url, claim_id, entity_hint, note, page_path, ip_hash, created_at)
  values
    (p_kind, p_source_url, p_claim_id, p_entity_hint, p_note, p_page_path, p_ip_hash, v_now);

  -- About 1% of stored submissions also clear old handled rows. A failure
  -- here must not lose the submission.
  if random() < 0.01 then
    begin
      perform public.purge_handled_submissions();
    exception
      when others then
        null;
    end;
  end if;

  return query select true, 0;
end;
$$;

comment on function public.submit_public_submission(text, text, uuid, text, text, text, text) is
  'Stores one submission unless this ip_hash already has 5 in the last hour or 20 in the last 24 hours, or all readers together have 200 in the last 24 hours. retry_after is the seconds until one more fits. Only service_role can execute it.';

revoke all on function public.submit_public_submission(text, text, uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.submit_public_submission(text, text, uuid, text, text, text, text)
  to service_role;
