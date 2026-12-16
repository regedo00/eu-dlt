-- Proves themes, the public theme read, and the description check.
-- Rolls back its own rows. Does not connect to the hosted project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/ws3c_entity_themes.sql

\set ON_ERROR_STOP on

begin;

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

create function pg_temp.approve_claim_entities(p_claim_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.entities e
  set description = coalesce(nullif(btrim(e.description), ''), 'A fixture entity.')
  where e.id in (
    select c.from_entity_id from public.claims c where c.id = p_claim_id
    union
    select c.to_entity_id from public.claims c where c.id = p_claim_id
  )
    and e.review_status in ('draft', 'needs_review');

  update public.entities
  set review_status = 'approved'
  where id in (
    select c.from_entity_id from public.claims c where c.id = p_claim_id
    union
    select c.to_entity_id from public.claims c where c.id = p_claim_id
  )
    and review_status in ('draft', 'needs_review');
end;
$$;

insert into admin_users (user_id, role)
values ('c3c11111-1111-4111-8111-111111111111', 'super_admin');

select set_config('request.jwt.claim.sub', 'c3c11111-1111-4111-8111-111111111111', true);
select set_config('dlt.entity_review_note', '', true);

-- Fresh database: none of the 55 listed ids exist, so the tag step did nothing.
select pg_temp.assert_true(
  console.seed_ws3c_entity_themes() = 0
  and (select count(*) from entity_themes) = 0,
  'seed does nothing when none of the listed entities exist'
);

create extension if not exists dblink;

select dblink_connect('lock_setup', 'dbname=dlt_finance user=postgres');
select dblink_exec('lock_setup', $$
  do $cleanup$
  begin
    delete from public.entity_review_log
    where entity_id = 'c3c10000-0000-4000-8000-000000000010';
    delete from public.entities
    where id = 'c3c10000-0000-4000-8000-000000000010';
    delete from public.admin_users
    where user_id = 'c3c11111-1111-4111-8111-111111111112';
  end
  $cleanup$
$$);
select dblink_exec('lock_setup', $$
  insert into public.admin_users (user_id, role)
  values ('c3c11111-1111-4111-8111-111111111112', 'super_admin')
$$);
select dblink_exec('lock_setup', $$
  insert into public.entities (id, kind, name, jurisdiction, description)
  values (
    'c3c10000-0000-4000-8000-000000000010',
    'Market platform',
    'Ws3c Lock Desk',
    'EU',
    'A lock fixture.'
  )
$$);
select dblink_disconnect('lock_setup');

select dblink_connect('lock_a', 'dbname=dlt_finance user=postgres');
select dblink_exec('lock_a', 'begin');
select * from dblink('lock_a', $$
  select set_config('request.jwt.claim.sub', 'c3c11111-1111-4111-8111-111111111112', false)
$$) as t(v text);
select * from dblink('lock_a', $$
  select public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000010',
    array['pilot-regime','mica','misp','csdr','mifid','settlement-finality']
  )
$$) as t(themes text[]);

select dblink_connect('lock_b', 'dbname=dlt_finance user=postgres');
select dblink_send_query('lock_b', $$
  select public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000010',
    array['trading','settlement','custody','interoperability','tokenised-bonds','collateral']
  )
  from (
    select set_config('request.jwt.claim.sub', 'c3c11111-1111-4111-8111-111111111112', false)
  ) cfg
$$);
select pg_sleep(0.5);
select dblink_is_busy('lock_b') as b_waited \gset
select pg_temp.assert_true(
  :'b_waited' = '1',
  'the second save waits while the first save holds the entity'
);

select dblink_exec('lock_a', 'commit');
select dblink_disconnect('lock_a');

do $$
declare
  tries integer := 0;
begin
  while dblink_is_busy('lock_b') <> 0 and tries < 50 loop
    perform pg_sleep(0.1);
    tries := tries + 1;
  end loop;
  if dblink_is_busy('lock_b') <> 0 then
    raise exception 'session B did not finish after session A committed';
  end if;
end
$$;

select themes as lock_b_themes
from dblink_get_result('lock_b') as t(themes text[]) \gset
select dblink_disconnect('lock_b');

select pg_temp.assert_true(
  :'lock_b_themes' = '{trading,settlement,custody,interoperability,tokenised-bonds,collateral}'
  and (
    select count(*) from entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000010'
  ) = 6
  and (
    select array_agg(theme_slug order by theme_slug)
    from entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000010'
  ) = array['collateral','custody','interoperability','settlement','tokenised-bonds','trading']::text[],
  'the second save finishes with that entity''s six themes and no duplicate-key error'
);

select dblink_connect('lock_setup', 'dbname=dlt_finance user=postgres');
select dblink_exec('lock_setup', $$
  do $cleanup$
  begin
    delete from public.entity_review_log
    where entity_id = 'c3c10000-0000-4000-8000-000000000010';
    delete from public.entities
    where id = 'c3c10000-0000-4000-8000-000000000010';
    delete from public.admin_users
    where user_id = 'c3c11111-1111-4111-8111-111111111112';
  end
  $cleanup$
$$);
select dblink_disconnect('lock_setup');

select pg_temp.assert_true(
  (select count(*) from theme_groups) = 4
  and (select count(*) from themes where active) = 24
  and (select count(*) from themes) = 24
  and (
    select array_agg(t.slug order by g.sort_order, t.sort_order)
    from themes t
    join theme_groups g on g.slug = t.group_slug
  ) = array[
    'pilot-regime', 'mica', 'misp', 'csdr', 'mifid', 'settlement-finality', 'emir',
    'licensing', 'sandbox', 'siu',
    'trading', 'settlement', 'custody', 'interoperability', 'eu-blockchain-infrastructure',
    'wholesale-cb-money', 'tokenised-bonds', 'tokenised-instruments', 'stablecoins', 'crypto-assets',
    'collateral', 'primary-issuance', 'standards', 'cross-border'
  ]::text[],
  'the catalog is 4 groups and 24 active themes in appendix order'
);

select pg_temp.assert_true(
  (select count(*) from map_claims) = (
    select count(*)
    from claims_current c
    join entities e on e.id = c.from_entity_id
    join entities o on o.id = c.to_entity_id
    where e.review_status = 'approved'
      and o.review_status = 'approved'
  ),
  'while every live entity is approved, the map filter drops no claim'
);

select console.assert_live_entities_approved();

select pg_temp.assert_true(
  position('e.review_status = ''approved''' in pg_get_functiondef('reader.map_claim_rows()'::regprocedure)) > 0
  and position('o.review_status = ''approved''' in pg_get_functiondef('reader.map_claim_rows()'::regprocedure)) > 0,
  'map_claim_rows keeps a claim only when both entities are approved'
);

select pg_temp.expect_error(
  $$insert into themes (slug, group_slug, label) values ('Bad Slug', 'regulation', 'Bad slug')$$,
  '23514',
  'themes_slug_check',
  'a theme slug must be lowercase'
);

select pg_temp.expect_error(
  $$insert into themes (slug, group_slug, label) values ('a', 'regulation', 'Too short')$$,
  '23514',
  'themes_slug_check',
  'a one-character theme slug is refused'
);

select pg_temp.expect_error(
  $$insert into themes (slug, group_slug, label)
    values ('long-label', 'regulation', repeat('A', 61))$$,
  '23514',
  'themes_label_check',
  'a theme label over 60 characters is refused'
);

insert into themes (slug, group_slug, label) values ('same-label', 'regulation', 'Same Label');

select pg_temp.expect_error(
  $$insert into themes (slug, group_slug, label) values ('same-label-2', 'regulation', 'same label')$$,
  '23505',
  'themes_label_key',
  'theme labels are unique ignoring case'
);

select pg_temp.expect_error(
  $$insert into themes (slug, group_slug, label) values ('orphan-theme', 'missing-group', 'Orphan')$$,
  '23503',
  'themes_group_slug_fkey',
  'a theme needs a group that exists'
);

-- The unknown-theme foreign key is checked after the fixture entity exists.

select pg_temp.assert_true(
  not has_table_privilege('anon', 'public.theme_groups', 'select')
  and not has_table_privilege('anon', 'public.themes', 'insert, update, delete')
  and not has_table_privilege('authenticated', 'public.themes', 'insert, update, delete')
  and not has_table_privilege('authenticated', 'public.entity_themes', 'insert, update, delete')
  and not has_table_privilege('anon', 'public.entity_themes', 'select')
  and has_table_privilege('authenticated', 'public.themes', 'select')
  and not has_function_privilege('anon', 'public.admin_set_entity_themes(uuid, text[])', 'execute')
  and not has_function_privilege('anon', 'public.admin_add_theme(text, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_update_theme(text, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_set_theme_active(text, boolean)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_set_entity_themes(uuid, text[])', 'execute')
  and has_function_privilege('authenticated', 'public.admin_add_theme(text, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.guard_entity_theme()', 'execute')
  and not has_function_privilege('authenticated', 'public.guard_entity_theme()', 'execute')
  and not has_function_privilege('anon', 'public.merge_entity_theme()', 'execute')
  and not has_function_privilege('anon', 'public.log_entity_theme_change()', 'execute')
  and not has_function_privilege('anon', 'public.guard_theme()', 'execute')
  and not has_function_privilege('authenticated', 'public.guard_theme()', 'execute')
  and not has_function_privilege('anon', 'console.assert_live_entities_approved()', 'execute')
  and not has_function_privilege('authenticated', 'console.assert_live_entities_approved()', 'execute')
  and not has_function_privilege('ingest', 'console.seed_ws3c_entity_themes()', 'execute')
  and not has_function_privilege('reviewer', 'console.seed_ws3c_entity_themes()', 'execute')
  and not has_function_privilege('anon', 'console.seed_ws3c_entity_themes()', 'execute'),
  'anon cannot read or write the theme tables, and only an admin function is executable by authenticated'
);

set role anon;
select pg_temp.expect_error(
  'select count(*) from themes',
  '42501',
  'permission denied',
  'anon cannot select themes'
);
select pg_temp.expect_error(
  $$select public.admin_set_entity_themes('c3c10000-0000-4000-8000-000000000001', '{}')$$,
  '42501',
  'permission denied',
  'anon cannot call admin_set_entity_themes'
);
select pg_temp.expect_error(
  'select public.guard_entity_theme()',
  '42501',
  'permission denied',
  'anon cannot call a theme trigger function'
);
select pg_temp.expect_error(
  'select console.seed_ws3c_entity_themes()',
  '42501',
  'permission denied',
  'anon cannot call the theme seed'
);
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', 'c3c22222-2222-4222-8222-222222222222', true);
select pg_temp.assert_true(
  (select count(*) from themes) = 0
  and (select count(*) from theme_groups) = 0
  and (select count(*) from entity_themes) = 0,
  'an authenticated non-admin reads no theme rows'
);
select pg_temp.expect_error(
  $$select public.admin_set_entity_themes('c3c10000-0000-4000-8000-000000000001', '{}')$$,
  '42501',
  'admin role required',
  'a non-admin cannot set themes'
);
select pg_temp.expect_error(
  $$select public.admin_add_theme('regulation', 'ws3c-nope', 'Ws3c nope', null)$$,
  '42501',
  'admin role required',
  'a non-admin cannot add a theme'
);
select pg_temp.expect_error(
  $$select public.admin_update_theme('pilot-regime', 'Other', null, null)$$,
  '42501',
  'admin role required',
  'a non-admin cannot edit a theme'
);
select pg_temp.expect_error(
  $$select public.admin_set_theme_active('pilot-regime', false)$$,
  '42501',
  'admin role required',
  'a non-admin cannot turn a theme off'
);
reset role;

select set_config('request.jwt.claim.sub', 'c3c11111-1111-4111-8111-111111111111', true);

insert into entities (id, kind, name, jurisdiction, description)
values
  ('c3c10000-0000-4000-8000-000000000001', 'Market platform', 'Ws3c Draft Desk', 'EU', null),
  ('c3c10000-0000-4000-8000-000000000002', 'Market platform', 'Ws3c Approved Desk', 'EU', 'An approved desk.'),
  ('c3c10000-0000-4000-8000-000000000003', 'Issuer', 'Ws3c Approved Venue', 'EU', 'An approved venue.'),
  ('c3c10000-0000-4000-8000-000000000004', 'Market platform', 'Ws3c Rejected Desk', 'EU', 'A rejected desk.'),
  ('c3c10000-0000-4000-8000-000000000005', 'Market platform', 'Ws3c Deleted Desk', 'EU', 'A desk that goes away.'),
  ('c3c10000-0000-4000-8000-000000000006', 'Market platform', 'Ws3c Dropped Venue', 'EU', 'The venue that is dropped.'),
  ('c3c10000-0000-4000-8000-000000000007', 'Market platform', 'Ws3c Kept Venue', 'EU', 'The venue that is kept.'),
  ('c3c10000-0000-4000-8000-000000000008', 'Issuer', 'Ws3c Untagged Drop', 'EU', 'Dropped with no theme.'),
  ('c3c10000-0000-4000-8000-000000000009', 'Issuer', 'Ws3c Untagged Keep', 'EU', 'Kept with one theme.');

update entities
set review_status = 'rejected'
where id = 'c3c10000-0000-4000-8000-000000000004';

alter table entity_themes disable trigger entity_themes_guard;
select pg_temp.expect_error(
  $$insert into entity_themes (entity_id, theme_slug)
    values ('c3c10000-0000-4000-8000-000000000001', 'missing-theme')$$,
  '23503',
  'entity_themes_theme_slug_fkey',
  'a tag needs a theme that exists'
);
alter table entity_themes enable trigger entity_themes_guard;

do $$
begin
  begin
    insert into entity_themes (entity_id, theme_slug)
    values ('c3c10000-0000-4000-8000-000000000001', 'no-such-theme');
    raise exception 'a direct insert of an unknown theme succeeded';
  exception
    when others then
      if sqlerrm like '%a direct insert of an unknown theme succeeded%' then
        raise;
      end if;
      if sqlstate is distinct from '55000'
         or position('Unknown theme: no-such-theme.' in sqlerrm) = 0
         or position('NULL' in sqlerrm) > 0
      then
        raise exception 'unknown theme: expected 55000 "Unknown theme: no-such-theme." without NULL, got % (%)',
          sqlstate, sqlerrm;
      end if;
  end;
end
$$;

set role authenticated;

select pg_temp.assert_true(
  public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000001',
    array['custody', 'settlement', 'settlement']
  ) = array['settlement', 'custody']::text[],
  'setting themes dedupes the input and returns catalog order'
);

select pg_temp.assert_true(
  (
    select count(*) from entity_review_log
    where entity_id = 'c3c10000-0000-4000-8000-000000000001' and action = 'themes'
  ) = 2,
  'two new tags write two theme log rows'
);

select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000001',
  array['settlement', 'custody']
);

select pg_temp.assert_true(
  (
    select count(*) from entity_review_log
    where entity_id = 'c3c10000-0000-4000-8000-000000000001' and action = 'themes'
  ) = 2,
  'setting the same themes again writes no log row'
);

reset role;

update entity_themes
set entity_id = entity_id
where entity_id = 'c3c10000-0000-4000-8000-000000000001';

select pg_temp.assert_true(
  (
    select count(*) from entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000001'
  ) = 2
  and (
    select array_agg(theme_slug order by theme_slug)
    from entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000001'
  ) = array['custody', 'settlement']::text[]
  and (
    select count(*) from entity_review_log
    where entity_id = 'c3c10000-0000-4000-8000-000000000001' and action = 'themes'
  ) = 2,
  'updating a tag onto the same entity changes nothing'
);

set role authenticated;

select set_config('dlt.entity_review_note', 'Changed from the picker.', true);

select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000001',
  array['custody']
);

select pg_temp.assert_true(
  exists (
    select 1 from entity_review_log
    where entity_id = 'c3c10000-0000-4000-8000-000000000001'
      and action = 'themes'
      and actor = 'c3c11111-1111-4111-8111-111111111111'
      and note = 'Changed from the picker.'
      and changes = '{"theme":{"old":"settlement","new":null}}'::jsonb
  ),
  'removing a tag logs the theme, the admin, and the note'
);

select set_config('dlt.entity_review_note', '', true);

select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000001',
  '{}'::text[]
) as cleared \gset

select pg_temp.assert_true(
  :'cleared' = '{}'
  and not exists (
    select 1 from entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000001'
  ),
  'an empty array clears the themes'
);

select pg_temp.expect_error(
  $$select public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000001',
    array['pilot-regime','mica','misp','csdr','mifid','settlement-finality','emir']
  )$$,
  '55000',
  'Pick at most 6 themes.',
  'a seventh theme is refused'
);

select pg_temp.expect_error(
  $$select public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000001',
    array['not-a-theme']
  )$$,
  '55000',
  'Unknown theme: not-a-theme.',
  'an unknown theme is refused'
);

select pg_temp.expect_error(
  $$select public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000099',
    '{}'
  )$$,
  'P0002',
  'Entity not found.',
  'a missing entity is refused'
);

select pg_temp.expect_error(
  $$select public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000001',
    null
  )$$,
  '55000',
  'Use ''{}'' to clear themes.',
  'a null theme array is refused'
);

select pg_temp.expect_error(
  $$select public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000004',
    array['settlement']
  )$$,
  '55000',
  'A rejected entity cannot get themes.',
  'a rejected entity cannot get themes'
);

select public.admin_set_theme_active('emir', false);

select pg_temp.expect_error(
  $$select public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000001',
    array['emir']
  )$$,
  '55000',
  'The theme EMIR is turned off.',
  'a new tag on an inactive theme is refused'
);

select public.admin_set_theme_active('emir', true);

select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000001',
  array['settlement']
);

select public.admin_set_theme_active('settlement', false);

select pg_temp.assert_true(
  public.admin_set_entity_themes(
    'c3c10000-0000-4000-8000-000000000001',
    array['settlement', 'custody']
  ) = array['settlement', 'custody']::text[],
  'an inactive theme the entity already has can stay'
);

select public.admin_set_theme_active('settlement', true);

select public.admin_promote_entity('c3c10000-0000-4000-8000-000000000002');
select public.admin_promote_entity('c3c10000-0000-4000-8000-000000000003');

select last_verified_at as approved_verified
from entities
where id = 'c3c10000-0000-4000-8000-000000000002'
\gset

select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000002',
  array['pilot-regime']
);

select pg_temp.assert_true(
  name = 'Ws3c Approved Desk'
  and description = 'An approved desk.'
  and review_status = 'approved'
  and last_verified_at = :'approved_verified'
  and not exists (
    select 1 from entity_review_log
    where entity_id = entities.id and action = 'edited'
  )
  and exists (
    select 1 from entity_review_log
    where entity_id = entities.id
      and action = 'themes'
      and changes = '{"theme":{"old":null,"new":"pilot-regime"}}'::jsonb
  ),
  'tagging an approved entity does not change the entity row'
)
from entities
where id = 'c3c10000-0000-4000-8000-000000000002';

select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000005',
  array['custody']
);

reset role;

delete from entities where id = 'c3c10000-0000-4000-8000-000000000005';

select pg_temp.assert_true(
  not exists (select 1 from entities where id = 'c3c10000-0000-4000-8000-000000000005')
  and not exists (
    select 1 from entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000005'
  )
  and exists (
    select 1 from entity_review_log
    where entity_id = 'c3c10000-0000-4000-8000-000000000005'
      and action = 'themes'
      and changes = '{"theme":{"old":"custody","new":null}}'::jsonb
  ),
  'deleting a draft entity drops its tags and logs the removal'
);

set role authenticated;
select pg_temp.expect_error(
  $$insert into entity_review_log (entity_id, action)
    values ('c3c10000-0000-4000-8000-000000000001', 'themes')$$,
  '42501',
  'permission denied',
  'an admin cannot insert a theme log row by hand'
);

select (public.admin_add_theme(
  'use-cases',
  'ws3c-extra',
  'Ws3c extra',
  'A theme added from the console.'
)).slug as extra_slug \gset

select pg_temp.assert_true(
  :'extra_slug' = 'ws3c-extra'
  and exists (
    select 1 from themes
    where slug = 'ws3c-extra' and active and group_slug = 'use-cases'
  ),
  'an admin adds a theme without a migration'
);

select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000001',
  array['ws3c-extra']
);

select pg_temp.expect_error(
  $$select public.admin_add_theme('use-cases', 'ws3c-extra', 'Another extra', null)$$,
  '55000',
  'That theme already exists.',
  'a duplicate theme slug is refused'
);

select pg_temp.expect_error(
  $$select public.admin_add_theme('use-cases', 'ws3c-extra-2', 'Ws3c extra', null)$$,
  '55000',
  'That theme already exists.',
  'a duplicate theme label is refused'
);

select pg_temp.expect_error(
  $$select public.admin_add_theme('missing-group', 'ws3c-group', 'Ws3c group', null)$$,
  '55000',
  'Unknown group.',
  'a theme needs a known group'
);

select pg_temp.expect_error(
  $$select public.admin_add_theme('use-cases', 'ws3c-long', 'Ws3c long', repeat('a', 201))$$,
  '55000',
  'A theme description is at most 200 characters.',
  'a theme description over 200 characters is refused'
);

select (public.admin_update_theme('ws3c-extra', 'Ws3c extra renamed', '', 'regulation')).label
  as renamed_label \gset

select pg_temp.assert_true(
  :'renamed_label' = 'Ws3c extra renamed'
  and exists (
    select 1 from themes
    where slug = 'ws3c-extra'
      and label = 'Ws3c extra renamed'
      and description is null
      and group_slug = 'regulation'
  ),
  'updating a theme changes the label and can clear the description'
);

select pg_temp.expect_error(
  $$select public.admin_update_theme('missing-theme', 'Missing', null, null)$$,
  'P0002',
  'Theme not found.',
  'updating a missing theme is refused'
);

reset role;

select pg_temp.expect_error(
  $$update themes set slug = 'ws3c-renamed' where slug = 'ws3c-extra'$$,
  '55000',
  'A theme slug never changes. Add a new theme and turn this one off.',
  'a direct slug change is refused'
);

select pg_temp.expect_error(
  $$delete from themes where slug = 'ws3c-extra'$$,
  '55000',
  'Themes are turned off, not deleted.',
  'a theme is not deleted'
);

set role authenticated;

select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000006',
  array['settlement', 'custody']
);
select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000007',
  array['settlement']
);
select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000009',
  array['mica']
);

select public.record_maintenance_suggestion(
  'merge',
  'c3c10000-0000-4000-8000-000000000006',
  'c3c10000-0000-4000-8000-000000000007',
  null,
  null,
  null,
  'Ws3c Dropped Venue',
  'Same venue under another name.',
  'test-model'
) as merge_id \gset

select public.accept_maintenance_suggestion(:'merge_id');

select pg_temp.assert_true(
  not exists (select 1 from entities where id = 'c3c10000-0000-4000-8000-000000000006')
  and (
    select array_agg(theme_slug order by theme_slug)
    from entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000007'
  ) = array['custody', 'settlement']::text[]
  and (select tgenabled from pg_trigger where tgname = 'entities_review_guard') = 'O',
  'a merge keeps each theme once and leaves the guard enabled'
);

select public.record_maintenance_suggestion(
  'merge',
  'c3c10000-0000-4000-8000-000000000008',
  'c3c10000-0000-4000-8000-000000000009',
  null,
  null,
  null,
  'Ws3c Untagged Drop',
  'Same issuer under another name.',
  'test-model'
) as plain_merge_id \gset

select public.accept_maintenance_suggestion(:'plain_merge_id');

select pg_temp.assert_true(
  not exists (select 1 from entities where id = 'c3c10000-0000-4000-8000-000000000008')
  and (
    select array_agg(theme_slug order by theme_slug)
    from entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000009'
  ) = array['mica']::text[]
  and (select tgenabled from pg_trigger where tgname = 'entities_review_guard') = 'O',
  'a merge of an entity with no tags leaves the survivor themes'
);

reset role;

insert into sources (
  id, url, url_normalized, title, publisher, content_hash, rights_class
)
values (
  'c3c20000-0000-4000-8000-000000000001',
  'https://example.test/ws3c-source',
  'https://example.test/ws3c-source',
  'Ws3c source',
  'Example',
  repeat('b', 64),
  null
);

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values (
  'c3c30000-0000-4000-8000-000000000001',
  'ws3c-map',
  1,
  'c3c10000-0000-4000-8000-000000000002',
  'c3c10000-0000-4000-8000-000000000003',
  'operates',
  'in_force',
  'The desk operates the venue.'
);

insert into claim_sources (claim_id, source_id)
values (
  'c3c30000-0000-4000-8000-000000000001',
  'c3c20000-0000-4000-8000-000000000001'
);

set role reviewer;

update sources
set rights_class = 'link_only',
    publication_date = '2026-11-27'
where id = 'c3c20000-0000-4000-8000-000000000001';

select promote_source('c3c20000-0000-4000-8000-000000000001');

update claim_sources
set quote_or_locator = 'Article 1'
where claim_id = 'c3c30000-0000-4000-8000-000000000001';

select pg_temp.approve_claim_entities('c3c30000-0000-4000-8000-000000000001');
select promote_claim('c3c30000-0000-4000-8000-000000000001');

reset role;

set role authenticated;
select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000002',
  array['pilot-regime', 'settlement']
);
select public.admin_set_entity_themes(
  'c3c10000-0000-4000-8000-000000000003',
  array['settlement']
);
reset role;

set role anon;
select pg_temp.assert_true(
  (
    select count(*) from map_entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000002'
  ) = 2
  and exists (
    select 1 from map_entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000003'
      and theme_slug = 'settlement'
  )
  and not exists (
    select 1 from map_entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000001'
  ),
  'anon reads themes on map nodes and not a tagged draft'
);
reset role;

select pg_temp.assert_true(
  (
    select string_agg(attname, ',' order by attnum)
    from pg_attribute
    where attrelid = 'public.map_entity_themes'::regclass
      and attnum > 0
      and not attisdropped
  ) = 'entity_id,theme_slug,theme_label,theme_description,theme_sort,group_slug,group_label,group_sort'
  and exists (
    select 1 from pg_class
    where oid = 'public.map_entity_themes'::regclass
      and reloptions @> array['security_barrier=true', 'security_invoker=false']
  ),
  'map_entity_themes has the public columns and the barrier options'
);

set role authenticated;
select public.admin_set_theme_active('settlement', false);
reset role;

set role anon;
select pg_temp.assert_true(
  not exists (select 1 from map_entity_themes where theme_slug = 'settlement')
  and exists (
    select 1 from map_entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000002'
      and theme_slug = 'pilot-regime'
  ),
  'an inactive theme stays on the entity and leaves the public map'
);
reset role;

select pg_temp.assert_true(
  exists (
    select 1 from entity_themes
    where entity_id = 'c3c10000-0000-4000-8000-000000000002'
      and theme_slug = 'settlement'
  ),
  'turning a theme off keeps the tag'
);

set role authenticated;
select public.admin_set_theme_active('settlement', true);
reset role;

set role anon;
select pg_temp.assert_true(
  exists (select 1 from map_entity_themes where theme_slug = 'settlement'),
  'turning a theme back on shows it on the map'
);
reset role;

alter table entities disable trigger entities_review_guard;
update entities
set review_status = 'draft'
where id = 'c3c10000-0000-4000-8000-000000000002';
alter table entities enable trigger entities_review_guard;

select pg_temp.expect_error(
  'select console.assert_live_entities_approved()',
  '55000',
  'Approve the remaining 1 entities on live claims before this migration (see /drafts/entities).',
  'a live claim with a draft entity stops the precondition'
);

select pg_temp.assert_true(
  not exists (
    select 1 from reader.map_claim_rows()
    where id = 'c3c30000-0000-4000-8000-000000000001'
  ),
  'the map drops a claim while one entity is a draft'
);

update entities
set review_status = 'approved'
where id = 'c3c10000-0000-4000-8000-000000000002';

select console.assert_live_entities_approved();

select pg_temp.assert_true(
  exists (
    select 1 from reader.map_claim_rows()
    where id = 'c3c30000-0000-4000-8000-000000000001'
  )
  and (select tgenabled from pg_trigger where tgname = 'entities_review_guard') = 'O',
  're-approving the entity puts the claim back on the map'
);

set role authenticated;

select pg_temp.expect_error(
  $$select public.admin_edit_confirmed(
    p_target => 'entity',
    p_id => 'c3c10000-0000-4000-8000-000000000002',
    p_name => 'Ws3c Approved Desk',
    p_kind => 'Market platform',
    p_description => ' '
  )$$,
  '23514',
  'entities_approved_description',
  'a blank description on an approved entity is refused'
);

select pg_temp.assert_true(
  (select tgenabled from pg_trigger where tgname = 'entities_review_guard') = 'O'
  and (select description from entities where id = 'c3c10000-0000-4000-8000-000000000002')
    = 'An approved desk.',
  'a refused blank description leaves the guard enabled'
);

select pg_temp.expect_error(
  $$select public.admin_edit_confirmed(
    p_target => 'entity',
    p_id => 'c3c10000-0000-4000-8000-000000000002',
    p_name => 'Ws3c Approved Desk',
    p_kind => 'Market platform',
    p_description => repeat('a', 401)
  )$$,
  '23514',
  'entities_description_length',
  '401 characters are refused'
);

select public.admin_edit_confirmed(
  p_target => 'entity',
  p_id => 'c3c10000-0000-4000-8000-000000000002',
  p_name => 'Ws3c Approved Desk',
  p_kind => 'Market platform',
  p_description => repeat('a', 400)
);

select pg_temp.assert_true(
  (select description from entities where id = 'c3c10000-0000-4000-8000-000000000002')
    = repeat('a', 400),
  '400 characters are kept'
);

select pg_temp.expect_error(
  $$select public.admin_edit_confirmed(
    p_target => 'entity',
    p_id => 'c3c10000-0000-4000-8000-000000000002',
    p_name => 'Ws3c Approved Desk',
    p_kind => 'Market platform',
    p_description => E'\n\t '
  )$$,
  '23514',
  'entities_description_length',
  'spaces and line breaks count as a blank description'
);

select pg_temp.assert_true(
  (select description from entities where id = 'c3c10000-0000-4000-8000-000000000002')
    = repeat('a', 400)
  and (select tgenabled from pg_trigger where tgname = 'entities_review_guard') = 'O',
  'a blank description of spaces and line breaks leaves the approved text and the guard'
);

reset role;

alter table entities disable trigger entities_review_guard;
select pg_temp.expect_error(
  $$update entities set description = null
    where id = 'c3c10000-0000-4000-8000-000000000002'$$,
  '23514',
  'entities_approved_description',
  'clearing an approved description is refused even with the guard off'
);
alter table entities enable trigger entities_review_guard;

select pg_temp.assert_true(
  (select description from entities where id = 'c3c10000-0000-4000-8000-000000000001') is null
  and (select review_status from entities where id = 'c3c10000-0000-4000-8000-000000000001') = 'draft',
  'a draft may still have no description'
);

update entities
set description = null
where id = 'c3c10000-0000-4000-8000-000000000001';

-- 54 of the listed ids stops the seed. 55 tags them, and a second run adds nothing.
savepoint seed_rows;

insert into entities (id, kind, name)
values
  ('62f6f82e-5803-4885-b324-0167a1d8cf51', 'Topic', 'Ws3c seed 01'),
  ('29cbe7c0-3428-4974-b52f-c88386672171', 'Topic', 'Ws3c seed 02'),
  ('89e1ba59-14b3-4b8b-bda6-50ed16aba7db', 'Topic', 'Ws3c seed 03'),
  ('a6ad9c9d-7ab8-411f-aa60-2346325b8d62', 'Topic', 'Ws3c seed 04'),
  ('993c8c85-a3e8-4026-b859-ee948d73fc2a', 'Topic', 'Ws3c seed 05'),
  ('df7c433d-e543-442b-997e-a9e23e204fe6', 'Topic', 'Ws3c seed 06'),
  ('9ae2f951-2016-445c-be40-3dcaa8f3aaa6', 'Topic', 'Ws3c seed 07'),
  ('8fad88fb-47ee-47bc-8342-e71348e2ac29', 'Topic', 'Ws3c seed 08'),
  ('f9863dee-994a-43d0-bb5d-3477b302a455', 'Topic', 'Ws3c seed 09'),
  ('344a1618-0265-4596-b40f-f61ff6782d5c', 'Topic', 'Ws3c seed 10'),
  ('4edd692a-4d6c-4b6f-88fb-221cec459f4b', 'Topic', 'Ws3c seed 11'),
  ('60af1515-de14-4c87-b1dd-50f3682b02eb', 'Topic', 'Ws3c seed 12'),
  ('928ee1d6-a498-418d-8c6d-8c0cccdff454', 'Topic', 'Ws3c seed 13'),
  ('94f4b475-d776-42d3-ae5f-95c500e0eaac', 'Topic', 'Ws3c seed 14'),
  ('f7252b81-3154-4bc9-b139-af626a0bc9e1', 'Topic', 'Ws3c seed 15'),
  ('fab7526b-ed20-44b5-9c88-59f184a33207', 'Topic', 'Ws3c seed 16'),
  ('5fb0c473-d3a9-4ee8-9257-7c29e9c60af7', 'Topic', 'Ws3c seed 17'),
  ('065c63d3-4666-4736-9b5d-ecfd3f614ddf', 'Topic', 'Ws3c seed 18'),
  ('adb4187d-b189-454f-b808-ea7fe70f8442', 'Topic', 'Ws3c seed 19'),
  ('93a044a8-fc91-4917-9f5d-eff88a55c2b9', 'Topic', 'Ws3c seed 20'),
  ('cc6ce12f-792a-4ac7-bd86-29cc80ac2b1e', 'Topic', 'Ws3c seed 21'),
  ('2923c932-780d-45f9-aef4-6acb8af5cbce', 'Topic', 'Ws3c seed 22'),
  ('083f99f6-ad49-4555-89db-683ac685d353', 'Topic', 'Ws3c seed 23'),
  ('8b89223b-b1d6-4d4a-bd67-ea24cf4f4927', 'Topic', 'Ws3c seed 24'),
  ('d33459e1-5818-49e7-ba8b-89247877703b', 'Topic', 'Ws3c seed 25'),
  ('0ebee7ac-5623-40e8-a0e1-9d4a600e49ce', 'Topic', 'Ws3c seed 26'),
  ('d75eaa06-bafc-4f45-9555-2fe1e68c1067', 'Topic', 'Ws3c seed 27'),
  ('944958de-2d88-4923-9eb9-74ada92f235c', 'Topic', 'Ws3c seed 28'),
  ('b4216bac-0931-49bc-ba18-88db78afbc60', 'Topic', 'Ws3c seed 29'),
  ('414141ce-90e6-4dbe-972f-1e943a6d488f', 'Topic', 'Ws3c seed 30'),
  ('0cc737d8-90e4-40bc-ab62-2780a5cd0691', 'Topic', 'Ws3c seed 31'),
  ('bc086c9f-d9b5-492a-9e83-364e0a853473', 'Topic', 'Ws3c seed 32'),
  ('8d92daea-ea8a-4e41-8a22-3502bd524b43', 'Topic', 'Ws3c seed 33'),
  ('22fc1699-5f5e-45b9-8234-a07bbb318228', 'Topic', 'Ws3c seed 34'),
  ('7dffb416-b0b6-43e5-a84c-01fe20d9b7cb', 'Topic', 'Ws3c seed 35'),
  ('b67d0920-6f4b-47c7-bb7b-8840f5219c03', 'Topic', 'Ws3c seed 36'),
  ('c1403e17-a79b-496f-b8a2-b5f6f3caace3', 'Topic', 'Ws3c seed 37'),
  ('077d285c-ee50-4779-8f8f-3de5432f4346', 'Topic', 'Ws3c seed 38'),
  ('d9cb6001-4cd7-47ea-ab55-98f113a82238', 'Topic', 'Ws3c seed 39'),
  ('0cbb3587-4918-4b1c-ab30-aafa206db134', 'Topic', 'Ws3c seed 40'),
  ('197e1a52-7867-455f-a714-5d6da380d0cd', 'Topic', 'Ws3c seed 41'),
  ('ba01759e-9e7a-4cac-8184-97f81cb989c1', 'Topic', 'Ws3c seed 42'),
  ('ee478cf8-22c4-4143-b0a5-5d25421bedb2', 'Topic', 'Ws3c seed 43'),
  ('55ae51cd-81bd-497c-bd2e-c23dcb452199', 'Topic', 'Ws3c seed 44'),
  ('a29573bd-fc1d-448b-99c9-e9f46e63d9af', 'Topic', 'Ws3c seed 45'),
  ('76ad8488-eaaa-4a52-88f1-e5e9c27be9c0', 'Topic', 'Ws3c seed 46'),
  ('8e449258-81eb-400f-8f91-116a4e57e842', 'Topic', 'Ws3c seed 47'),
  ('3ba4d66e-83b7-4de5-8bf6-ef9142db0d86', 'Topic', 'Ws3c seed 48'),
  ('54cf7e80-4d52-4719-96d3-bf4dac226332', 'Topic', 'Ws3c seed 49'),
  ('d1ee1ac6-b60a-4ef0-9a68-71a59229fa72', 'Topic', 'Ws3c seed 50'),
  ('141d561b-c62e-4938-b7bf-a67596e84974', 'Topic', 'Ws3c seed 51'),
  ('cb3fa9bd-0584-4735-a8a7-118f3ff9aa91', 'Topic', 'Ws3c seed 52'),
  ('c77abce5-c762-4f4a-9d16-a0c5fbeb2bf0', 'Topic', 'Ws3c seed 53'),
  ('22093539-8df0-4a36-85e6-db00e135de03', 'Topic', 'Ws3c seed 54');

select set_config('request.jwt.claim.sub', 'c3c11111-1111-4111-8111-111111111111', true);

select pg_temp.expect_error(
  'select console.seed_ws3c_entity_themes()',
  '55000',
  'found 54',
  '54 of the listed ids stops the seed'
);

rollback to savepoint seed_rows;

insert into entities (id, kind, name)
values
  ('62f6f82e-5803-4885-b324-0167a1d8cf51', 'Topic', 'Ws3c seed 01'),
  ('29cbe7c0-3428-4974-b52f-c88386672171', 'Topic', 'Ws3c seed 02'),
  ('89e1ba59-14b3-4b8b-bda6-50ed16aba7db', 'Topic', 'Ws3c seed 03'),
  ('a6ad9c9d-7ab8-411f-aa60-2346325b8d62', 'Topic', 'Ws3c seed 04'),
  ('993c8c85-a3e8-4026-b859-ee948d73fc2a', 'Topic', 'Ws3c seed 05'),
  ('df7c433d-e543-442b-997e-a9e23e204fe6', 'Topic', 'Ws3c seed 06'),
  ('9ae2f951-2016-445c-be40-3dcaa8f3aaa6', 'Topic', 'Ws3c seed 07'),
  ('8fad88fb-47ee-47bc-8342-e71348e2ac29', 'Topic', 'Ws3c seed 08'),
  ('f9863dee-994a-43d0-bb5d-3477b302a455', 'Topic', 'Ws3c seed 09'),
  ('344a1618-0265-4596-b40f-f61ff6782d5c', 'Topic', 'Ws3c seed 10'),
  ('4edd692a-4d6c-4b6f-88fb-221cec459f4b', 'Topic', 'Ws3c seed 11'),
  ('60af1515-de14-4c87-b1dd-50f3682b02eb', 'Topic', 'Ws3c seed 12'),
  ('928ee1d6-a498-418d-8c6d-8c0cccdff454', 'Topic', 'Ws3c seed 13'),
  ('94f4b475-d776-42d3-ae5f-95c500e0eaac', 'Topic', 'Ws3c seed 14'),
  ('f7252b81-3154-4bc9-b139-af626a0bc9e1', 'Topic', 'Ws3c seed 15'),
  ('fab7526b-ed20-44b5-9c88-59f184a33207', 'Topic', 'Ws3c seed 16'),
  ('5fb0c473-d3a9-4ee8-9257-7c29e9c60af7', 'Topic', 'Ws3c seed 17'),
  ('065c63d3-4666-4736-9b5d-ecfd3f614ddf', 'Topic', 'Ws3c seed 18'),
  ('adb4187d-b189-454f-b808-ea7fe70f8442', 'Topic', 'Ws3c seed 19'),
  ('93a044a8-fc91-4917-9f5d-eff88a55c2b9', 'Topic', 'Ws3c seed 20'),
  ('cc6ce12f-792a-4ac7-bd86-29cc80ac2b1e', 'Topic', 'Ws3c seed 21'),
  ('2923c932-780d-45f9-aef4-6acb8af5cbce', 'Topic', 'Ws3c seed 22'),
  ('083f99f6-ad49-4555-89db-683ac685d353', 'Topic', 'Ws3c seed 23'),
  ('8b89223b-b1d6-4d4a-bd67-ea24cf4f4927', 'Topic', 'Ws3c seed 24'),
  ('d33459e1-5818-49e7-ba8b-89247877703b', 'Topic', 'Ws3c seed 25'),
  ('0ebee7ac-5623-40e8-a0e1-9d4a600e49ce', 'Topic', 'Ws3c seed 26'),
  ('d75eaa06-bafc-4f45-9555-2fe1e68c1067', 'Topic', 'Ws3c seed 27'),
  ('944958de-2d88-4923-9eb9-74ada92f235c', 'Topic', 'Ws3c seed 28'),
  ('b4216bac-0931-49bc-ba18-88db78afbc60', 'Topic', 'Ws3c seed 29'),
  ('414141ce-90e6-4dbe-972f-1e943a6d488f', 'Topic', 'Ws3c seed 30'),
  ('0cc737d8-90e4-40bc-ab62-2780a5cd0691', 'Topic', 'Ws3c seed 31'),
  ('bc086c9f-d9b5-492a-9e83-364e0a853473', 'Topic', 'Ws3c seed 32'),
  ('8d92daea-ea8a-4e41-8a22-3502bd524b43', 'Topic', 'Ws3c seed 33'),
  ('22fc1699-5f5e-45b9-8234-a07bbb318228', 'Topic', 'Ws3c seed 34'),
  ('7dffb416-b0b6-43e5-a84c-01fe20d9b7cb', 'Topic', 'Ws3c seed 35'),
  ('b67d0920-6f4b-47c7-bb7b-8840f5219c03', 'Topic', 'Ws3c seed 36'),
  ('c1403e17-a79b-496f-b8a2-b5f6f3caace3', 'Topic', 'Ws3c seed 37'),
  ('077d285c-ee50-4779-8f8f-3de5432f4346', 'Topic', 'Ws3c seed 38'),
  ('d9cb6001-4cd7-47ea-ab55-98f113a82238', 'Topic', 'Ws3c seed 39'),
  ('0cbb3587-4918-4b1c-ab30-aafa206db134', 'Topic', 'Ws3c seed 40'),
  ('197e1a52-7867-455f-a714-5d6da380d0cd', 'Topic', 'Ws3c seed 41'),
  ('ba01759e-9e7a-4cac-8184-97f81cb989c1', 'Topic', 'Ws3c seed 42'),
  ('ee478cf8-22c4-4143-b0a5-5d25421bedb2', 'Topic', 'Ws3c seed 43'),
  ('55ae51cd-81bd-497c-bd2e-c23dcb452199', 'Topic', 'Ws3c seed 44'),
  ('a29573bd-fc1d-448b-99c9-e9f46e63d9af', 'Topic', 'Ws3c seed 45'),
  ('76ad8488-eaaa-4a52-88f1-e5e9c27be9c0', 'Topic', 'Ws3c seed 46'),
  ('8e449258-81eb-400f-8f91-116a4e57e842', 'Topic', 'Ws3c seed 47'),
  ('3ba4d66e-83b7-4de5-8bf6-ef9142db0d86', 'Topic', 'Ws3c seed 48'),
  ('54cf7e80-4d52-4719-96d3-bf4dac226332', 'Topic', 'Ws3c seed 49'),
  ('d1ee1ac6-b60a-4ef0-9a68-71a59229fa72', 'Topic', 'Ws3c seed 50'),
  ('141d561b-c62e-4938-b7bf-a67596e84974', 'Topic', 'Ws3c seed 51'),
  ('cb3fa9bd-0584-4735-a8a7-118f3ff9aa91', 'Topic', 'Ws3c seed 52'),
  ('c77abce5-c762-4f4a-9d16-a0c5fbeb2bf0', 'Topic', 'Ws3c seed 53'),
  ('22093539-8df0-4a36-85e6-db00e135de03', 'Topic', 'Ws3c seed 54'),
  ('9ec6399f-8f75-4bbe-9948-f9baac6b714d', 'Topic', 'Ws3c seed 55');

select set_config(
  'dlt.entity_review_note',
  '',
  true
);

select console.seed_ws3c_entity_themes() as seeded \gset

select pg_temp.assert_true(
  :seeded = 130
  and (select count(*) from entity_themes et
       join entities e on e.id = et.entity_id
       where e.name like 'Ws3c seed %') = 130
  and (
    select count(*) from entity_review_log
    where action = 'themes'
      and actor = 'c3c11111-1111-4111-8111-111111111111'
      and note = 'Tagged in migration ws3c from Tony''s list, refreshed 27 Nov 2026 against production; Edoardo can change any tag in the console.'
      and entity_id in (select id from entities where name like 'Ws3c seed %')
  ) = 130
  and (
    select count(*) from entity_themes
    where created_by is null
      and entity_id in (select id from entities where name like 'Ws3c seed %')
  ) = 130,
  'all 55 listed entities get 130 tags and 130 log rows'
);

select console.seed_ws3c_entity_themes() as seeded_again \gset

select pg_temp.assert_true(
  :seeded_again = 0
  and (
    select count(*) from entity_themes et
    join entities e on e.id = et.entity_id
    where e.name like 'Ws3c seed %'
  ) = 130,
  'running the seed again inserts nothing'
);

select pg_temp.assert_true(
  (select count(*) from pg_trigger
    where not tgisinternal
      and tgrelid = 'public.entities'::regclass) = 4
  and (select count(*) from pg_trigger
    where not tgisinternal
      and tgrelid = 'public.entity_themes'::regclass
      and tgenabled = 'O') = 3
  and (select count(*) from pg_trigger
    where not tgisinternal
      and tgrelid = 'public.themes'::regclass
      and tgenabled = 'O') = 1
  and not exists (
    select 1 from pg_trigger
    where tgname in (
      'claim_sources_guard',
      'claims_approve_defaults',
      'claims_history_guard',
      'claims_review_guard',
      'claims_review_require_date',
      'sources_review_guard',
      'sources_review_require_date',
      'entities_review_guard'
    )
      and tgenabled is distinct from 'O'
  ),
  'the review guards stay enabled and the theme triggers are enabled'
);

rollback;
