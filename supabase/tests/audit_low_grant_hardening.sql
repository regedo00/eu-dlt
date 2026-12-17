-- Proves the audit low-finding grant hardening against an already-migrated
-- database. Inserts fixture rows only, then rolls them back. Does not connect
-- to the hosted project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/audit_low_grant_hardening.sql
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

create function pg_temp.expect_error(p_sql text, p_state text, p_text text, p_label text)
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
    if sqlstate is distinct from p_state or position(p_text in sqlerrm) = 0 then
      raise exception '%: expected sqlstate % with "%", got % (%). sql: %',
        p_label, p_state, p_text, sqlstate, sqlerrm, p_sql;
    end if;
end;
$$;

-- L4: the two trigger functions are not callable by the API roles.
select pg_temp.assert_true(
  not has_function_privilege('anon', 'public.guard_source_english_url()', 'execute'),
  'anon cannot execute guard_source_english_url'
);

select pg_temp.assert_true(
  not has_function_privilege('anon', 'public.guard_narrow_entity_merge()', 'execute')
  and not has_function_privilege('authenticated', 'public.guard_narrow_entity_merge()', 'execute'),
  'anon and authenticated cannot execute guard_narrow_entity_merge'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid in (
        'public.guard_source_english_url()'::regprocedure,
        'public.guard_narrow_entity_merge()'::regprocedure
      )
      and a.grantee = 0
      and a.privilege_type = 'EXECUTE'
  ),
  'PUBLIC cannot execute guard_source_english_url or guard_narrow_entity_merge'
);

select pg_temp.assert_true(
  has_function_privilege('ingest', 'public.guard_source_english_url()', 'execute')
  and has_function_privilege('reviewer', 'public.guard_source_english_url()', 'execute')
  and has_function_privilege('authenticated', 'public.guard_source_english_url()', 'execute'),
  'ingest, reviewer and authenticated keep EXECUTE on guard_source_english_url'
);

select pg_temp.assert_true(
  exists (
    select 1
    from pg_trigger
    where tgrelid = 'public.sources'::regclass
      and tgname = 'sources_english_url_guard'
      and tgfoid = 'public.guard_source_english_url()'::regprocedure
      and tgenabled <> 'D'
  )
  and exists (
    select 1
    from pg_trigger
    where tgrelid = 'public.maintenance_suggestions'::regclass
      and tgname = 'maintenance_suggestions_narrow_guard'
      and tgfoid = 'public.guard_narrow_entity_merge()'::regprocedure
      and tgenabled <> 'D'
  ),
  'both guard triggers still use their function and are enabled'
);

set role anon;

select pg_temp.expect_error(
  $$select public.guard_source_english_url()$$,
  '42501',
  'permission denied',
  'anon cannot call guard_source_english_url directly'
);

select pg_temp.expect_error(
  $$select public.guard_narrow_entity_merge()$$,
  '42501',
  'permission denied',
  'anon cannot call guard_narrow_entity_merge directly'
);

reset role;

set role authenticated;

select pg_temp.expect_error(
  $$select public.guard_narrow_entity_merge()$$,
  '42501',
  'permission denied',
  'authenticated cannot call guard_narrow_entity_merge directly'
);

reset role;

-- L4: the triggers still fire. Postgres does not check EXECUTE when a trigger
-- fires. reviewer writes sources and keeps its grant; here it loses EXECUTE
-- for this transaction only, to show the guard still runs without it.
revoke execute on function public.guard_source_english_url() from reviewer;

select pg_temp.assert_true(
  not has_function_privilege('reviewer', 'public.guard_source_english_url()', 'execute'),
  'reviewer has no EXECUTE on guard_source_english_url inside this transaction'
);

set role reviewer;

select pg_temp.expect_error(
  $$insert into sources (url, url_normalized, title)
    values (
      'https://www.ecb.europa.eu/press/pr/date/2026/html/audit-probe.de.html',
      'https://www.ecb.europa.eu/press/pr/date/2026/html/audit-probe.de.html',
      'German page'
    )$$,
  '55000',
  'a source URL must be the English page',
  'the English-URL guard still rejects a non-English URL for a role without EXECUTE'
);

insert into sources (url, url_normalized, title)
values (
  'https://www.ecb.europa.eu/press/pr/date/2026/html/audit-probe.en.html',
  'https://www.ecb.europa.eu/press/pr/date/2026/html/audit-probe.en.html',
  'English page'
);

reset role;

select pg_temp.assert_true(
  exists (
    select 1
    from sources
    where url_normalized = 'https://www.ecb.europa.eu/press/pr/date/2026/html/audit-probe.en.html'
  ),
  'an English source URL still goes through the guard'
);

-- Only the owner writes maintenance_suggestions, so the merge guard is
-- exercised as the owner.
insert into entities (id, kind, name) values
  ('ad1e0000-0000-4000-8000-000000000001', 'National authority', 'Audit Probe Authority'),
  ('ad1e0000-0000-4000-8000-000000000002', 'National authority', 'Audit Probe Authority Markets Division'),
  ('ad1e0000-0000-4000-8000-000000000003', 'Issuer', 'Audit Probe Alpha Bank'),
  ('ad1e0000-0000-4000-8000-000000000004', 'Issuer', 'Audit Probe Beta Exchange');

select pg_temp.expect_error(
  $$insert into maintenance_suggestions (job, entity_id, survivor_entity_id, proposed_value, reason, model_id)
    values (
      'merge',
      'ad1e0000-0000-4000-8000-000000000002',
      'ad1e0000-0000-4000-8000-000000000001',
      'Audit Probe Authority Markets Division',
      'Same body.',
      'audit-probe'
    )$$,
  '55000',
  'that merge is not allowed',
  'the narrow-merge guard still rejects a merge into a broader name'
);

insert into maintenance_suggestions (job, entity_id, survivor_entity_id, proposed_value, reason, model_id)
values (
  'merge',
  'ad1e0000-0000-4000-8000-000000000003',
  'ad1e0000-0000-4000-8000-000000000004',
  'Audit Probe Alpha Bank',
  'Same body.',
  'audit-probe'
);

select pg_temp.assert_true(
  exists (
    select 1
    from maintenance_suggestions
    where job = 'merge'
      and entity_id = 'ad1e0000-0000-4000-8000-000000000003'
      and survivor_entity_id = 'ad1e0000-0000-4000-8000-000000000004'
  ),
  'a merge between unrelated names still goes through the guard'
);

-- L8: anon has no privilege on any base table in public. CI builds the
-- database without the platform's default privileges, so here this catches an
-- explicit grant to anon or PUBLIC; on a database with those defaults it also
-- catches a table whose migration forgot the revoke.
select pg_temp.assert_true(
  t.table_count > 0 and t.exposed is null,
  'anon has no privilege on any base table in public; exposed: ' || coalesce(t.exposed, 'none')
)
from (
  select
    count(*) as table_count,
    string_agg(c.relname, ', ' order by c.relname) filter (
      where has_table_privilege(
        'anon',
        c.oid,
        'select, insert, update, delete, truncate, references, trigger'
      )
    ) as exposed
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p')
) t;

-- The public read path stays open.
select pg_temp.assert_true(
  has_table_privilege('anon', 'public.map_claims', 'select')
  and has_table_privilege('anon', 'public.map_entity_themes', 'select')
  and has_table_privilege('anon', 'public.public_entities', 'select')
  and has_table_privilege('anon', 'public.public_sources', 'select')
  and has_table_privilege('anon', 'public.public_timeline', 'select'),
  'anon can select the five public views'
);

rollback;
