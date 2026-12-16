-- Proves the security and hardening migration against an already-migrated
-- database. Inserts fixture rows only, then rolls them back. Does not connect
-- to the hosted project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/security_hardening.sql
--
-- The database password does not belong in this file.

\set ON_ERROR_STOP on

begin;

create schema if not exists auth;

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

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

-- S1: nobody outside the owner, ingest and reviewer can execute the guard.
select pg_temp.assert_true(
  not has_function_privilege('authenticated', 'public.guard_source_url_not_language()', 'execute')
  and not has_function_privilege('anon', 'public.guard_source_url_not_language()', 'execute')
  and not exists (
    select 1
    from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = 'public.guard_source_url_not_language()'::regprocedure
      and a.grantee = 0
      and a.privilege_type = 'EXECUTE'
  ),
  'authenticated, anon and PUBLIC cannot execute guard_source_url_not_language'
);

select pg_temp.assert_true(
  exists (
    select 1
    from pg_trigger
    where tgrelid = 'public.sources'::regclass
      and tgname = 'sources_language_url_guard'
      and tgfoid = 'public.guard_source_url_not_language()'::regprocedure
      and tgenabled <> 'D'
  ),
  'sources_language_url_guard still uses the guard and is enabled'
);

insert into admin_users (user_id, role) values
  ('33333333-3333-4333-8333-333333333333', 'admin');

insert into sources (id, url, url_normalized)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'https://www.esma.europa.eu/sites/default/files/hardening-parent.pdf',
  'https://www.esma.europa.eu/sites/default/files/hardening-parent.pdf'
);

insert into source_language_pages (source_id, language_code, url, url_normalized)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'fr',
  'https://www.esma.europa.eu/sites/default/files/hardening-copy.pdf',
  'https://www.esma.europa.eu/sites/default/files/hardening-copy.pdf'
);

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.guard_source_url_not_language()$$,
  '42501',
  'authenticated cannot call the guard directly'
);

-- The trigger still fires for authenticated, which no longer has EXECUTE.
-- Console admins insert sources directly through column grants and RLS.
select pg_temp.expect_sqlstate(
  $$insert into sources (url, url_normalized, title)
    values (
      'https://www.esma.europa.eu/sites/default/files/hardening-copy.pdf',
      'https://www.esma.europa.eu/sites/default/files/hardening-copy.pdf',
      'Language copy'
    )$$,
  '23505',
  'the language-page guard still rejects a language page URL for authenticated'
);

insert into sources (url, url_normalized, title)
values (
  'https://www.esma.europa.eu/sites/default/files/hardening-new.pdf',
  'https://www.esma.europa.eu/sites/default/files/hardening-new.pdf',
  'New source'
);

reset role;

select pg_temp.assert_true(
  exists (
    select 1
    from sources
    where url_normalized = 'https://www.esma.europa.eu/sites/default/files/hardening-new.pdf'
  ),
  'authenticated can still insert an ordinary draft source through the trigger'
);

set role anon;

select pg_temp.expect_sqlstate(
  $$select public.guard_source_url_not_language()$$,
  '42501',
  'anon cannot call the guard directly'
);

reset role;

-- S4: map_claims stays a documented security-definer view with SELECT only.
select pg_temp.assert_true(
  exists (
    select 1
    from pg_class
    where oid = 'public.map_claims'::regclass
      and reloptions @> array['security_barrier=true', 'security_invoker=false']
  ),
  'map_claims is a security barrier view that runs as its owner'
);

select pg_temp.assert_true(
  obj_description('public.map_claims'::regclass, 'pg_class') like '%Security definer on purpose%'
  and obj_description('public.map_claims'::regclass, 'pg_class') like '%SELECT only%',
  'map_claims carries the security-definer comment'
);

select pg_temp.assert_true(
  has_table_privilege('anon', 'public.map_claims', 'select')
  and has_table_privilege('authenticated', 'public.map_claims', 'select')
  and not has_table_privilege('anon', 'public.map_claims', 'insert, update, delete, truncate, references, trigger')
  and not has_table_privilege('authenticated', 'public.map_claims', 'insert, update, delete, truncate, references, trigger')
  and not has_table_privilege('anon', 'public.claims_current', 'select')
  and not has_table_privilege('anon', 'public.claims', 'select'),
  'anon and authenticated have SELECT only on map_claims and nothing on claims_current or claims'
);

select pg_temp.assert_true(
  exists (
    select 1
    from pg_class
    where oid = 'public.map_entity_themes'::regclass
      and reloptions @> array['security_barrier=true', 'security_invoker=false']
  ),
  'map_entity_themes is a security barrier view that runs as its owner'
);

select pg_temp.assert_true(
  obj_description('public.map_entity_themes'::regclass, 'pg_class') like '%Security definer on purpose%'
  and obj_description('public.map_entity_themes'::regclass, 'pg_class') like '%SELECT only%',
  'map_entity_themes carries the security-definer comment'
);

select pg_temp.assert_true(
  has_table_privilege('anon', 'public.map_entity_themes', 'select')
  and has_table_privilege('authenticated', 'public.map_entity_themes', 'select')
  and not has_table_privilege('anon', 'public.map_entity_themes', 'insert, update, delete, truncate, references, trigger')
  and not has_table_privilege('authenticated', 'public.map_entity_themes', 'insert, update, delete, truncate, references, trigger')
  and not has_table_privilege('anon', 'public.themes', 'select')
  and not has_table_privilege('anon', 'public.entity_themes', 'select'),
  'anon and authenticated have SELECT only on map_entity_themes and nothing on the theme tables'
);

rollback;

\echo 'security_hardening: all checks passed'
