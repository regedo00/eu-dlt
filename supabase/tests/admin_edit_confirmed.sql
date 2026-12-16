-- Proves a console edit of an approved entity, claim, or source.
-- Rolls back its own rows. Does not connect to the hosted project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_edit_confirmed.sql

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

insert into admin_users (user_id, role)
values ('11111111-1111-4111-8111-111111111111', 'super_admin');

insert into entities (id, kind, name, description)
values
  ('b1111111-1111-4111-8111-111111111111', 'Market platform', 'Edit From', 'Old description.'),
  ('b2222222-2222-4222-8222-222222222222', 'Issuer', 'Edit To', 'Subject.'),
  ('b3333333-3333-4333-8333-333333333333', 'National authority', 'Edit Bank', 'Already named.');

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values (
  'b4444444-4444-4444-8444-444444444444',
  'confirmed-edit',
  1,
  'b1111111-1111-4111-8111-111111111111',
  'b2222222-2222-4222-8222-222222222222',
  'cites',
  'guidance',
  'Draft body stays.'
);

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values (
  'b5555555-5555-4555-8555-555555555555',
  'confirmed-edit-draft',
  1,
  'b1111111-1111-4111-8111-111111111111',
  'b2222222-2222-4222-8222-222222222222',
  'cites',
  'guidance',
  'Still a draft.'
);

insert into sources (
  id, url, url_normalized, title, publisher, jurisdiction, source_type, rights_class, content_hash
)
values (
  'b6666666-6666-4666-8666-666666666666',
  'https://example.test/confirmed-edit',
  'https://example.test/confirmed-edit',
  'Old title',
  'Old publisher',
  'IT',
  'News',
  'link_only',
  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
);

set session_replication_role = replica;

update entities
set review_status = 'approved'
where id in (
  'b1111111-1111-4111-8111-111111111111',
  'b2222222-2222-4222-8222-222222222222',
  'b3333333-3333-4333-8333-333333333333'
);

update claims
set review_status = 'approved',
    legal_state = 'in_force',
    body = 'Approved body stays.',
    last_verified_at = timestamptz '2026-03-01 00:00:00+00'
where id = 'b4444444-4444-4444-8444-444444444444';

update sources
set review_status = 'approved',
    last_verified_at = timestamptz '2026-03-01 00:00:00+00'
where id = 'b6666666-6666-4666-8666-666666666666';

set session_replication_role = origin;

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set role authenticated;

select public.admin_edit_confirmed(
  p_target => 'entity',
  p_id => 'b1111111-1111-4111-8111-111111111111',
  p_name => 'Edit From Authority',
  p_kind => 'National authority',
  p_description => 'A national body.'
);

select public.admin_edit_confirmed(
  p_target => 'claim',
  p_id => 'b4444444-4444-4444-8444-444444444444',
  p_relation => 'reports on'
);

select public.admin_edit_confirmed(
  p_target => 'source',
  p_id => 'b6666666-6666-4666-8666-666666666666',
  p_publisher => 'Example Publisher',
  p_title => 'A confirmed source',
  p_jurisdiction => 'EU',
  p_source_type => 'Regulation'
);

reset role;

select pg_temp.assert_true(
  (select name from entities where id = 'b1111111-1111-4111-8111-111111111111')
    = 'Edit From Authority'
  and (select kind from entities where id = 'b1111111-1111-4111-8111-111111111111')
    = 'National authority'
  and (select description from entities where id = 'b1111111-1111-4111-8111-111111111111')
    = 'A national body.'
  and (select review_status from entities where id = 'b1111111-1111-4111-8111-111111111111')
    = 'approved'
  and (select name from entities where id = 'b2222222-2222-4222-8222-222222222222') = 'Edit To'
  and (select review_status from entities where id = 'b3333333-3333-4333-8333-333333333333')
    = 'approved'
  and (select relation_label from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'reports on'
  and (select review_status from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'approved'
  and (select legal_state from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'in_force'
  and (select body from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'Approved body stays.'
  and (select last_verified_at from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = timestamptz '2026-03-01 00:00:00+00'
  and (select from_entity_id from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'b1111111-1111-4111-8111-111111111111'
  and (select to_entity_id from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'b2222222-2222-4222-8222-222222222222'
  and (select publisher from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = 'Example Publisher'
  and (select title from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = 'A confirmed source'
  and (select jurisdiction from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = 'EU'
  and (select source_type from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = 'Regulation'
  and (select review_status from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = 'approved'
  and (select rights_class from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = 'link_only'
  and (select last_verified_at from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = timestamptz '2026-03-01 00:00:00+00'
  and (select url from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = 'https://example.test/confirmed-edit'
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'sources_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'events_review_guard') = 'O'
  and (select count(*) from maintenance_suggestions) = 0,
  'an approved edit changes only the named columns and leaves the guards on'
);

select pg_temp.expect_sqlstate(
  $$update claims
    set relation_label = 'keeps a record of'
    where id = 'b4444444-4444-4444-8444-444444444444'$$,
  '55000',
  'claims_review_guard still blocks a normal relation update'
);

select pg_temp.expect_sqlstate(
  $$update sources
    set publisher = 'Someone else'
    where id = 'b6666666-6666-4666-8666-666666666666'$$,
  '55000',
  'sources_review_guard still blocks a normal publisher update'
);

set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.admin_edit_confirmed(
    p_target => 'claim',
    p_id => 'b4444444-4444-4444-8444-444444444444',
    p_relation => 'This deal is an example of a minibond.'
  )$$,
  '55000',
  'a confirmed relation still has to be a short verb phrase'
);

select pg_temp.expect_sqlstate(
  $$select public.admin_edit_confirmed(
    p_target => 'claim',
    p_id => 'b5555555-5555-4555-8555-555555555555',
    p_relation => 'reports on'
  )$$,
  '55000',
  'a draft claim is not edited by the confirmed function'
);

select pg_temp.expect_sqlstate(
  $$select public.admin_edit_confirmed(
    p_target => 'entity',
    p_id => 'b1111111-1111-4111-8111-111111111111',
    p_name => 'Edit Bank',
    p_kind => 'National authority',
    p_description => 'A national body.'
  )$$,
  '55000',
  'an entity name that already belongs to another entity is refused'
);

select pg_temp.expect_sqlstate(
  $$select public.admin_edit_confirmed(
    p_target => 'source',
    p_id => 'b6666666-6666-4666-8666-666666666666',
    p_publisher => 'Example Publisher',
    p_title => 'Untitled',
    p_jurisdiction => 'EU',
    p_source_type => 'Regulation'
  )$$,
  '55000',
  'a confirmed source title still has to be a document title'
);

reset role;

select pg_temp.assert_true(
  (select relation_label from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'reports on'
  and (select legal_state from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'in_force'
  and (select last_verified_at from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = timestamptz '2026-03-01 00:00:00+00'
  and (select review_status from claims where id = 'b5555555-5555-4555-8555-555555555555')
    = 'draft'
  and (select relation_label from claims where id = 'b5555555-5555-4555-8555-555555555555')
    = 'cites'
  and (select name from entities where id = 'b1111111-1111-4111-8111-111111111111')
    = 'Edit From Authority'
  and (select title from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = 'A confirmed source'
  and (select rights_class from sources where id = 'b6666666-6666-4666-8666-666666666666')
    = 'link_only'
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'sources_review_guard') = 'O',
  'a refused edit leaves the approved row and the guards unchanged'
);

create function public.touch_verified_for_test()
returns trigger
language plpgsql
as $$
begin
  new.last_verified_at := timestamptz '2099-01-01 00:00:00+00';
  return new;
end;
$$;

create trigger touch_verified
  before update on claims
  for each row execute function public.touch_verified_for_test();

set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.admin_edit_confirmed(
    p_target => 'claim',
    p_id => 'b4444444-4444-4444-8444-444444444444',
    p_relation => 'keeps a record of'
  )$$,
  '55000',
  'an edit that moves last_verified_at is refused'
);

reset role;

drop trigger touch_verified on claims;
drop function public.touch_verified_for_test();

select pg_temp.assert_true(
  (select relation_label from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'reports on'
  and (select last_verified_at from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = timestamptz '2026-03-01 00:00:00+00'
  and (select review_status from claims where id = 'b4444444-4444-4444-8444-444444444444')
    = 'approved'
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O',
  'a protected-column change is rolled back and the guard is enabled'
);

select pg_temp.assert_true(
  has_function_privilege(
    'authenticated',
    'public.admin_edit_confirmed(text, uuid, text, text, text, text, text, text, text, text)',
    'execute'
  )
  and not has_function_privilege(
    'anon',
    'public.admin_edit_confirmed(text, uuid, text, text, text, text, text, text, text, text)',
    'execute'
  )
  and not has_function_privilege(
    'ingest',
    'public.admin_edit_confirmed(text, uuid, text, text, text, text, text, text, text, text)',
    'execute'
  )
  and not has_function_privilege(
    'reviewer',
    'public.admin_edit_confirmed(text, uuid, text, text, text, text, text, text, text, text)',
    'execute'
  ),
  'only authenticated can execute the confirmed edit'
);

select set_config('request.jwt.claim.sub', '', true);
set role anon;

select pg_temp.expect_sqlstate(
  $$select public.admin_edit_confirmed(
    p_target => 'claim',
    p_id => 'b4444444-4444-4444-8444-444444444444',
    p_relation => 'reports on'
  )$$,
  '42501',
  'anon cannot edit a confirmed claim'
);

reset role;

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.admin_edit_confirmed(
    p_target => 'claim',
    p_id => 'b4444444-4444-4444-8444-444444444444',
    p_relation => 'reports on'
  )$$,
  '42501',
  'a non-admin cannot edit a confirmed claim'
);

reset role;

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);

select pg_temp.expect_sqlstate(
  $$select public.admin_edit_confirmed(
    p_target => 'entity',
    p_id => 'b1111111-1111-4111-8111-111111111111',
    p_name => 'Edit From Authority',
    p_kind => 'National authority',
    p_description => null
  )$$,
  '23514',
  'a blank description on an approved entity is refused'
);

select pg_temp.assert_true(
  (select description from entities where id = 'b1111111-1111-4111-8111-111111111111')
    = 'A national body.'
  and (select review_status from entities where id = 'b1111111-1111-4111-8111-111111111111')
    = 'approved'
  and (select kind from entities where id = 'b1111111-1111-4111-8111-111111111111')
    = 'National authority'
  and (select tgenabled from pg_trigger where tgname = 'entities_review_guard') = 'O',
  'a refused blank description leaves the approved entity and its guard'
);

insert into entities (id, kind, name, description)
values
  ('b7777777-7777-4777-8777-777777777777', 'Issuer', 'Map Party', 'On a confirmed claim.'),
  ('b8888888-8888-4888-8888-888888888888', 'Issuer', 'Off Map', 'Not on a confirmed claim.');

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values (
  'b9999999-9999-4999-8999-999999999999',
  'confirmed-map-party',
  1,
  'b7777777-7777-4777-8777-777777777777',
  'b2222222-2222-4222-8222-222222222222',
  'cites',
  'guidance',
  'Map party body.'
);

set session_replication_role = replica;

update claims
set review_status = 'approved',
    legal_state = 'in_force',
    body = 'Map party body.',
    last_verified_at = timestamptz '2026-04-01 00:00:00+00'
where id = 'b9999999-9999-4999-8999-999999999999';

set session_replication_role = origin;

select public.admin_edit_confirmed(
  p_target => 'entity',
  p_id => 'b7777777-7777-4777-8777-777777777777',
  p_name => 'Map Party Renamed',
  p_kind => 'Issuer',
  p_description => 'Still a draft.'
);

select pg_temp.assert_true(
  (select name from entities where id = 'b7777777-7777-4777-8777-777777777777')
    = 'Map Party Renamed'
  and (select description from entities where id = 'b7777777-7777-4777-8777-777777777777')
    = 'Still a draft.'
  and (select review_status from entities where id = 'b7777777-7777-4777-8777-777777777777')
    = 'draft'
  and (select kind from entities where id = 'b7777777-7777-4777-8777-777777777777')
    = 'Issuer'
  and (select review_status from claims where id = 'b9999999-9999-4999-8999-999999999999')
    = 'approved'
  and (select legal_state from claims where id = 'b9999999-9999-4999-8999-999999999999')
    = 'in_force'
  and (select body from claims where id = 'b9999999-9999-4999-8999-999999999999')
    = 'Map party body.'
  and (select last_verified_at from claims where id = 'b9999999-9999-4999-8999-999999999999')
    = timestamptz '2026-04-01 00:00:00+00'
  and (select relation_label from claims where id = 'b9999999-9999-4999-8999-999999999999')
    = 'cites'
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'sources_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'events_review_guard') = 'O',
  'a draft entity on an approved claim is renamed and its review status stays draft'
);

select pg_temp.expect_sqlstate(
  $$select public.admin_edit_confirmed(
    p_target => 'entity',
    p_id => 'b8888888-8888-4888-8888-888888888888',
    p_name => 'Off Map Renamed',
    p_kind => 'Issuer',
    p_description => 'Nope.'
  )$$,
  '55000',
  'a draft entity that is not on an approved claim is not edited'
);

select pg_temp.assert_true(
  (select name from entities where id = 'b8888888-8888-4888-8888-888888888888') = 'Off Map'
  and (select review_status from entities where id = 'b8888888-8888-4888-8888-888888888888')
    = 'draft',
  'a refused draft entity edit leaves the row unchanged'
);

rollback;

do $$
begin
  if (select tgenabled from pg_trigger where tgname = 'claims_review_guard') <> 'O' then
    raise exception 'claims_review_guard was left disabled';
  end if;
  if (select tgenabled from pg_trigger where tgname = 'sources_review_guard') <> 'O' then
    raise exception 'sources_review_guard was left disabled';
  end if;
  if exists (select 1 from entities where id = 'b1111111-1111-4111-8111-111111111111') then
    raise exception 'fixture entity remained';
  end if;
  if exists (select 1 from pg_proc where proname = 'touch_verified_for_test') then
    raise exception 'test trigger function remained';
  end if;
end
$$;
