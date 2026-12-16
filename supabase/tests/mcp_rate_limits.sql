-- Proves the MCP rate-limit migration against an already-migrated database.
-- Inserts fixture rows only, then rolls them back. Does not connect to the
-- hosted project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/mcp_rate_limits.sql
--
-- The database password does not belong in this file.

\set ON_ERROR_STOP on

begin;

create function pg_temp.assert_true(p_cond boolean, p_label text)
returns void
language plpgsql
as $$
begin
  if p_cond is not true then
    raise exception 'assertion failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.expect_sqlstate(p_sql text, p_state text, p_label text)
returns void
language plpgsql
as $$
begin
  execute p_sql;
  raise exception '%: expected sqlstate % but the statement succeeded', p_label, p_state;
exception
  when others then
    if sqlerrm like '%expected sqlstate%' then
      raise;
    end if;
    if sqlstate is distinct from p_state then
      raise exception '%: expected sqlstate %, got % (%). sql: %',
        p_label, p_state, sqlstate, sqlerrm, p_sql;
    end if;
end;
$$;

create function pg_temp.seconds_until(p_start timestamptz, p_span interval)
returns integer
language sql
stable
as $$
  select greatest(
    0,
    pg_catalog.ceil(
      pg_catalog.date_part('epoch', p_start + p_span - pg_catalog.now())::numeric
    )::integer
  );
$$;

select pg_temp.assert_true(
  (
    select c.relrowsecurity
    from pg_class c
    where c.oid = 'public.mcp_rate_limits'::regclass
  ),
  'mcp_rate_limits has row level security'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from pg_policy
    where polrelid = 'public.mcp_rate_limits'::regclass
  ),
  'mcp_rate_limits has no policies'
);

select pg_temp.assert_true(
  not has_table_privilege('anon', 'public.mcp_rate_limits', 'select')
  and not has_table_privilege('anon', 'public.mcp_rate_limits', 'insert')
  and not has_table_privilege('anon', 'public.mcp_rate_limits', 'update')
  and not has_table_privilege('anon', 'public.mcp_rate_limits', 'delete')
  and not has_table_privilege('authenticated', 'public.mcp_rate_limits', 'select')
  and not has_table_privilege('authenticated', 'public.mcp_rate_limits', 'insert')
  and not has_table_privilege('authenticated', 'public.mcp_rate_limits', 'update')
  and not has_table_privilege('authenticated', 'public.mcp_rate_limits', 'delete'),
  'anon and authenticated have no privileges on mcp_rate_limits'
);

select pg_temp.assert_true(
  has_function_privilege('anon', 'public.mcp_rate_hit(text, integer, integer, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.mcp_rate_hit(text, integer, integer, integer)', 'execute'),
  'anon can execute mcp_rate_hit and authenticated cannot'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = 'public.mcp_rate_hit(text, integer, integer, integer)'::regprocedure
      and a.grantee = 0
      and a.privilege_type = 'EXECUTE'
  ),
  'PUBLIC cannot execute mcp_rate_hit'
);

select pg_temp.assert_true(
  (
    select p.prosecdef
      and exists (
        select 1
        from unnest(p.proconfig) as cfg
        where cfg like 'search_path=%'
          and cfg not like '%pg_catalog%'
          and cfg not like '%public%'
      )
    from pg_proc p
    where p.oid = 'public.mcp_rate_hit(text, integer, integer, integer)'::regprocedure
  ),
  'mcp_rate_hit is security definer with an empty search_path'
);

set role anon;

select pg_temp.expect_sqlstate(
  $$select count(*) from public.mcp_rate_limits$$,
  '42501',
  'anon cannot select mcp_rate_limits'
);

create temp table rate_hits (
  label text primary key,
  allowed boolean not null,
  retry_after integer not null
);

insert into rate_hits (label, allowed, retry_after)
select 'minute-1', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-probe', 2, 50) as h;

insert into rate_hits (label, allowed, retry_after)
select 'minute-2', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-probe', 2, 50) as h;

insert into rate_hits (label, allowed, retry_after)
select 'minute-3', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-probe', 2, 50) as h;

insert into rate_hits (label, allowed, retry_after)
select 'day-1', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-day', 100, 1) as h;

insert into rate_hits (label, allowed, retry_after)
select 'day-2', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-day', 100, 1) as h;

insert into rate_hits (label, allowed, retry_after)
select 'both-1', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-both', 1, 1) as h;

insert into rate_hits (label, allowed, retry_after)
select 'both-2', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-both', 1, 1) as h;

insert into rate_hits (label, allowed, retry_after)
select 'cost-3', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-cost', 3, 50, 3) as h;

insert into rate_hits (label, allowed, retry_after)
select 'cost-4', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-cost', 3, 50, 1) as h;

insert into rate_hits (label, allowed, retry_after)
select 'bad-cost', h.allowed, h.retry_after
from public.mcp_rate_hit('rate-limit-bad-cost', 5, 50, 101) as h;

select pg_temp.assert_true(
  (select allowed and retry_after = 0 from rate_hits where label = 'minute-1')
  and (select allowed and retry_after = 0 from rate_hits where label = 'minute-2'),
  'calls within the minute limit are allowed'
);

select pg_temp.assert_true(
  (select allowed = false and retry_after > 0 from rate_hits where label = 'minute-3'),
  'the call past the minute limit is denied with retry_after > 0'
);

select pg_temp.assert_true(
  (select allowed and retry_after = 0 from rate_hits where label = 'day-1')
  and (select allowed = false and retry_after > 0 from rate_hits where label = 'day-2'),
  'the call past the day limit is denied with retry_after > 0'
);

select pg_temp.assert_true(
  (select allowed and retry_after = 0 from rate_hits where label = 'both-1')
  and (select allowed = false and retry_after > 0 from rate_hits where label = 'both-2'),
  'the second call is over both limits and is denied'
);

select pg_temp.assert_true(
  (select allowed and retry_after = 0 from rate_hits where label = 'cost-3')
  and (select allowed = false and retry_after > 0 from rate_hits where label = 'cost-4'),
  'a cost of 3 uses three of the minute limit'
);

select pg_temp.assert_true(
  (select allowed = false and retry_after = 60 from rate_hits where label = 'bad-cost'),
  'a cost above 100 is rejected'
);

reset role;

select pg_temp.assert_true(
  (select count(*) = 2
   from public.mcp_rate_limits
   where ip_hash in ('rate-limit-probe:m', 'rate-limit-probe:d')),
  'minute and day windows use distinct keys'
);

select pg_temp.assert_true(
  (select count = 3
   from public.mcp_rate_limits
   where ip_hash = 'rate-limit-probe:m'),
  'the denied minute call is still counted'
);

select pg_temp.assert_true(
  (select count = 4
   from public.mcp_rate_limits
   where ip_hash = 'rate-limit-cost:m'),
  'the batch cost and the following hit are both stored'
);

select pg_temp.assert_true(
  not exists (
    select 1 from public.mcp_rate_limits where ip_hash = 'rate-limit-bad-cost:m'
  ),
  'a rejected cost does not write a row'
);

select pg_temp.assert_true(
  (
    select h.retry_after = pg_temp.seconds_until(r.window_start, interval '1 minute')
    from rate_hits h
    join public.mcp_rate_limits r on r.ip_hash = 'rate-limit-probe:m'
    where h.label = 'minute-3'
  ),
  'minute retry_after is the seconds until that window ends'
);

select pg_temp.assert_true(
  (
    select h.retry_after = pg_temp.seconds_until(r.window_start, interval '1 day')
    from rate_hits h
    join public.mcp_rate_limits r on r.ip_hash = 'rate-limit-day:d'
    where h.label = 'day-2'
  ),
  'day retry_after is the seconds until that window ends'
);

select pg_temp.assert_true(
  (
    select h.retry_after = greatest(
      pg_temp.seconds_until(minute_row.window_start, interval '1 minute'),
      pg_temp.seconds_until(day_row.window_start, interval '1 day')
    )
    from rate_hits h
    join public.mcp_rate_limits minute_row on minute_row.ip_hash = 'rate-limit-both:m'
    join public.mcp_rate_limits day_row on day_row.ip_hash = 'rate-limit-both:d'
    where h.label = 'both-2'
  ),
  'when both windows are exceeded, retry_after is the larger of the two'
);

rollback;
