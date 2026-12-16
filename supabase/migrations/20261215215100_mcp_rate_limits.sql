-- Per-IP counters for the public MCP endpoint.
--
-- The edge function calls public.mcp_rate_hit with the anon key. It never
-- receives a service-role key. The function is security definer, writes only
-- this table, and returns only allowed and retry_after. anon can execute it
-- and cannot read the table. A caller who already has the public anon key can
-- pass made-up hashes and fill rows; the cleanup below keeps those rows for
-- at most two days.
--
-- This file does not change a claim, a source, or a grant on any other
-- object, and it does not connect to the hosted project. Apply it as the
-- database owner before deploying the function. Until it is applied, the
-- function's limiter fails open.

create table if not exists public.mcp_rate_limits (
  ip_hash text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (ip_hash, window_start)
);

comment on table public.mcp_rate_limits is
  'MCP rate-limit counters. ip_hash is a salted hash plus a window suffix (:m minute, :d day), never a raw IP. No policy: anon and authenticated have no privileges, and the security-definer function is the only writer.';

-- A UTC day boundary is also a UTC minute boundary, so the two windows would
-- share (ip_hash, window_start) at 00:00:00Z. The window kind is stored in
-- the key as a suffix on ip_hash (:m or :d). The suffixes cannot collide with
-- each other, and a SHA-256 hex hash has no colon.
create index if not exists mcp_rate_limits_window_start_idx
  on public.mcp_rate_limits (window_start);

-- Not forced. The definer owner bypasses row level security and can write.
-- Forcing it would reject the insert, and the edge function would fail open.
alter table public.mcp_rate_limits enable row level security;

revoke all on table public.mcp_rate_limits from public, anon, authenticated;

-- Drop the 3-argument form so a re-apply replaces it with the cost argument.
drop function if exists public.mcp_rate_hit(text, integer, integer);

create or replace function public.mcp_rate_hit(
  p_ip_hash text,
  p_limit_minute integer,
  p_limit_day integer,
  p_cost integer default 1
)
returns table (allowed boolean, retry_after integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.now();
  -- UTC minute. This is date_trunc('minute', now()) when TimeZone is UTC,
  -- written out so a different session TimeZone cannot shift the window.
  v_minute_start timestamptz := pg_catalog.date_trunc('minute', v_now at time zone 'UTC') at time zone 'UTC';
  -- UTC midnight. This is date_trunc('day', now() at time zone 'UTC')::timestamptz
  -- when TimeZone is UTC.
  v_day_start timestamptz := pg_catalog.date_trunc('day', v_now at time zone 'UTC') at time zone 'UTC';
  v_minute_count integer;
  v_day_count integer;
  v_minute_over boolean;
  v_day_over boolean;
  v_retry integer := 0;
  v_minute_retry integer;
  v_day_retry integer;
  v_cost integer := coalesce(p_cost, 1);
begin
  if v_cost < 1 or v_cost > 100 then
    return query select false, 60;
    return;
  end if;

  if p_ip_hash is null
     or pg_catalog.char_length(p_ip_hash) < 1
     or pg_catalog.char_length(p_ip_hash) > 128
     or p_limit_minute is null
     or p_limit_day is null
     or p_limit_minute < 1
     or p_limit_day < 1
  then
    return query select false, 60;
    return;
  end if;

  insert into public.mcp_rate_limits as bucket (ip_hash, window_start, count)
  values (p_ip_hash || ':m', v_minute_start, v_cost)
  on conflict (ip_hash, window_start)
  do update set count = bucket.count + v_cost
  returning bucket.count into v_minute_count;

  insert into public.mcp_rate_limits as bucket (ip_hash, window_start, count)
  values (p_ip_hash || ':d', v_day_start, v_cost)
  on conflict (ip_hash, window_start)
  do update set count = bucket.count + v_cost
  returning bucket.count into v_day_count;

  if v_minute_count is null or v_day_count is null then
    return query select false, 60;
    return;
  end if;

  -- About one call in a hundred deletes windows older than two days, which
  -- bounds a client that inserts made-up hashes. The delete is isolated: a
  -- failure here does not roll back the hit and does not raise to the caller.
  -- Manual cleanup:
  --   delete from public.mcp_rate_limits
  --   where window_start < now() - interval '2 days';
  if pg_catalog.random() < 0.01 then
    begin
      delete from public.mcp_rate_limits
      where window_start < v_now - interval '2 days';
    exception
      when others then
        null;
    end;
  end if;

  v_minute_over := v_minute_count > p_limit_minute;
  v_day_over := v_day_count > p_limit_day;
  -- greatest() is parser syntax, not a pg_catalog function, so it stays unqualified.
  v_minute_retry := greatest(
    0,
    pg_catalog.ceil(
      pg_catalog.date_part('epoch', v_minute_start + interval '1 minute' - v_now)::numeric
    )::integer
  );
  v_day_retry := greatest(
    0,
    pg_catalog.ceil(
      pg_catalog.date_part('epoch', v_day_start + interval '1 day' - v_now)::numeric
    )::integer
  );

  if v_minute_over and v_day_over then
    v_retry := greatest(v_minute_retry, v_day_retry);
  elsif v_minute_over then
    v_retry := v_minute_retry;
  elsif v_day_over then
    v_retry := v_day_retry;
  end if;

  return query select not (v_minute_over or v_day_over), v_retry;
end;
$$;

comment on function public.mcp_rate_hit(text, integer, integer, integer) is
  'Counts p_cost MCP messages (default 1, at most 100) in the current UTC minute and UTC day. allowed is false when either count is over its limit. retry_after is the seconds until that window ends, or the larger of the two when both are over, else 0. security definer, search_path empty, touches only mcp_rate_limits. Execute is granted to anon because the edge function uses the anon key; anon cannot select the table.';

revoke all on function public.mcp_rate_hit(text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.mcp_rate_hit(text, integer, integer, integer) to anon;
