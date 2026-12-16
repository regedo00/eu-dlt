-- Proves maintenance suggestions.
-- Rolls back its own rows. Does not connect to the hosted project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/maintenance_suggestions.sql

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

insert into admin_users (user_id, role)
values ('11111111-1111-4111-8111-111111111111', 'super_admin');

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);

select pg_temp.assert_true(
  (select kind from entities where short_id = 'LB') = 'National authority'
  and (select name from entities where short_id = 'LB') = 'Bank of Lithuania'
  and (select review_status from entities where short_id = 'LB') = 'draft'
  and (select name from entities where short_id = 'CNB') = 'Czech National Bank'
  and (select name from entities where short_id = 'EC') = 'DG FISMA',
  'the sheet rows used by the suggestion tests are still drafts'
);

create temp table kind_claim_gate on commit drop as
select id, review_status, legal_state, body, last_verified_at, relation_label,
       from_entity_id, to_entity_id
from claims;

create temp table kind_source_gate on commit drop as
select id, review_status, rights_class, last_verified_at
from sources;

insert into entities (id, kind, name)
values
  ('a1111111-1111-4111-8111-111111111111', 'National authority', 'CNB'),
  ('a2222222-2222-4222-8222-222222222222', 'Market platform', 'Dismiss Bank'),
  ('a3333333-3333-4333-8333-333333333333', 'EU institution', 'European Commission'),
  ('a7777777-7777-4777-8777-777777777777', 'Market platform', 'Relation From');

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values (
  'a4444444-4444-4444-8444-444444444444',
  'maintenance-merge',
  1,
  'a1111111-1111-4111-8111-111111111111',
  (select id from entities where short_id = 'PONTES'),
  'cites',
  'guidance',
  'Draft text.'
);

insert into events (id, entity_id, event_type, review_status)
values (
  'a5555555-5555-4555-8555-555555555555',
  'a1111111-1111-4111-8111-111111111111',
  'authorisation',
  'draft'
);

set session_replication_role = replica;

update claims
set review_status = 'approved',
    legal_state = 'in_force',
    body = 'Approved body stays.',
    last_verified_at = timestamptz '2026-03-01 00:00:00+00'
where id = 'a4444444-4444-4444-8444-444444444444';

set session_replication_role = origin;

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values (
  'a6666666-6666-4666-8666-666666666666',
  'maintenance-relation',
  1,
  'a7777777-7777-4777-8777-777777777777',
  (select id from entities where short_id = 'PONTES'),
  'This deal is an example of a minibond.',
  'guidance',
  'Draft relation text.'
);

insert into sources (id, url, url_normalized, title)
values (
  'a8888888-8888-4888-8888-888888888888',
  'https://www.lb.lt/en/maintenance-suggestion',
  public.normalize_source_url('https://www.lb.lt/en/maintenance-suggestion'),
  'Bank of Lithuania news'
);

set role authenticated;

select pg_temp.assert_true(
  public.record_maintenance_suggestion(
    'kind',
    (select id from entities where short_id = 'LB'),
    null,
    null,
    null,
    null,
    'Central bank',
    'National central bank.',
    'reflection/beam-free'
  ) is not null,
  'the first run inserts a kind suggestion'
);

select pg_temp.assert_true(
  public.record_maintenance_suggestion(
    'kind',
    (select id from entities where short_id = 'LB'),
    null,
    null,
    null,
    null,
    'Central bank',
    'National central bank.',
    'reflection/beam-free'
  ) is null
  and (
    select count(*)
    from public.list_maintenance_suggestions()
    where job = 'kind'
      and entity_id = (select id from entities where short_id = 'LB')
  ) = 1,
  'a second run does not insert another open suggestion'
);

select public.accept_maintenance_suggestion(
  (
    select id
    from public.list_maintenance_suggestions()
    where job = 'kind'
      and entity_id = (select id from entities where short_id = 'LB')
  )
);

reset role;

select pg_temp.assert_true(
  (select kind from entities where short_id = 'LB') = 'Central bank'
  and (select name from entities where short_id = 'LB') = 'Bank of Lithuania'
  and (select review_status from entities where short_id = 'LB') = 'draft'
  and (select description from entities where short_id = 'LB')
    = 'Authorised Axiology DLT TSS.'
  and (
    select status
    from maintenance_suggestions
    where entity_id = (select id from entities where short_id = 'LB')
      and job = 'kind'
  ) = 'accepted'
  and not exists (
    select 1
    from kind_claim_gate g
    join claims c on c.id = g.id
    where c.review_status is distinct from g.review_status
       or c.legal_state is distinct from g.legal_state
       or c.body is distinct from g.body
       or c.last_verified_at is distinct from g.last_verified_at
       or c.relation_label is distinct from g.relation_label
       or c.from_entity_id is distinct from g.from_entity_id
       or c.to_entity_id is distinct from g.to_entity_id
  )
  and not exists (
    select 1
    from kind_source_gate g
    join sources s on s.id = g.id
    where s.review_status is distinct from g.review_status
       or s.rights_class is distinct from g.rights_class
       or s.last_verified_at is distinct from g.last_verified_at
  )
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O',
  'accept kind changes only the kind'
);

set role authenticated;

select pg_temp.assert_true(
  public.record_maintenance_suggestion(
    'merge',
    'a1111111-1111-4111-8111-111111111111',
    (select id from entities where short_id = 'CNB'),
    null,
    null,
    null,
    'CNB',
    'Same bank under the short name.',
    'reflection/beam-free'
  ) is not null,
  'a merge suggestion is stored'
);

select public.accept_maintenance_suggestion(
  (
    select id
    from public.list_maintenance_suggestions()
    where job = 'merge'
      and entity_id = 'a1111111-1111-4111-8111-111111111111'
  )
);

reset role;

select pg_temp.assert_true(
  not exists (select 1 from entities where id = 'a1111111-1111-4111-8111-111111111111')
  and (select name from entities where short_id = 'CNB') = 'Czech National Bank'
  and (select kind from entities where short_id = 'CNB') = 'National authority'
  and (select review_status from entities where short_id = 'CNB') = 'draft'
  and exists (
    select 1
    from entity_aliases
    where entity_id = (select id from entities where short_id = 'CNB')
      and alias = 'CNB'
  )
  and (
    select from_entity_id
    from claims
    where id = 'a4444444-4444-4444-8444-444444444444'
  ) = (select id from entities where short_id = 'CNB')
  and (
    select to_entity_id
    from claims
    where id = 'a4444444-4444-4444-8444-444444444444'
  ) = (select id from entities where short_id = 'PONTES')
  and (
    select review_status
    from claims
    where id = 'a4444444-4444-4444-8444-444444444444'
  ) = 'approved'
  and (
    select legal_state
    from claims
    where id = 'a4444444-4444-4444-8444-444444444444'
  ) = 'in_force'
  and (
    select body
    from claims
    where id = 'a4444444-4444-4444-8444-444444444444'
  ) = 'Approved body stays.'
  and (
    select last_verified_at
    from claims
    where id = 'a4444444-4444-4444-8444-444444444444'
  ) = timestamptz '2026-03-01 00:00:00+00'
  and (
    select relation_label
    from claims
    where id = 'a4444444-4444-4444-8444-444444444444'
  ) = 'cites'
  and (
    select entity_id
    from events
    where id = 'a5555555-5555-4555-8555-555555555555'
  ) = (select id from entities where short_id = 'CNB')
  and (
    select review_status
    from events
    where id = 'a5555555-5555-4555-8555-555555555555'
  ) = 'draft'
  and (
    select count(*)
    from sources
    where id = 'a8888888-8888-4888-8888-888888888888'
  ) = 1
  and (
    select status
    from maintenance_suggestions
    where job = 'merge'
      and entity_id = 'a1111111-1111-4111-8111-111111111111'
  ) = 'accepted'
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O',
  'accept merge stores the alias, repoints the claim, and leaves the gate'
);

select pg_temp.expect_sqlstate(
  $$update claims
    set body = 'should not stick'
    where id = 'a4444444-4444-4444-8444-444444444444'$$,
  '55000',
  'claims_review_guard is enabled again after the repoint'
);

set role authenticated;

select pg_temp.assert_true(
  public.record_maintenance_suggestion(
    'kind',
    'a2222222-2222-4222-8222-222222222222',
    null,
    null,
    null,
    null,
    'Central bank',
    'Not applied.',
    'reflection/beam-free'
  ) is not null,
  'a dismissible kind suggestion is stored'
);

select public.dismiss_maintenance_suggestion(
  (
    select id
    from public.list_maintenance_suggestions()
    where entity_id = 'a2222222-2222-4222-8222-222222222222'
      and job = 'kind'
  )
);

reset role;

select pg_temp.assert_true(
  (select kind from entities where id = 'a2222222-2222-4222-8222-222222222222')
    = 'Market platform'
  and (select name from entities where id = 'a2222222-2222-4222-8222-222222222222')
    = 'Dismiss Bank'
  and (select review_status from entities where id = 'a2222222-2222-4222-8222-222222222222')
    = 'draft'
  and not exists (
    select 1 from entity_aliases
    where entity_id = 'a2222222-2222-4222-8222-222222222222'
  )
  and (
    select status
    from maintenance_suggestions
    where entity_id = 'a2222222-2222-4222-8222-222222222222'
  ) = 'dismissed',
  'dismiss leaves the entity and marks the suggestion dismissed'
);

set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.record_maintenance_suggestion(
      'merge',
      'a3333333-3333-4333-8333-333333333333',
      (select id from entities where short_id = 'EC'),
      null,
      null,
      null,
      'European Commission',
      'A directorate is not the parent.',
      'reflection/beam-free'
    )$$,
  '55000',
  'European Commission is not merged into the DG FISMA row'
);

select pg_temp.expect_sqlstate(
  $$select public.record_maintenance_suggestion(
      'merge',
      (select id from entities where short_id = 'EC'),
      'a3333333-3333-4333-8333-333333333333',
      null,
      null,
      null,
      'European Commission (DG FISMA)',
      'A directorate is not the parent.',
      'reflection/beam-free'
    )$$,
  '55000',
  'the DG FISMA row is not merged into European Commission'
);

select pg_temp.assert_true(
  public.record_maintenance_suggestion(
    'relation',
    null,
    null,
    'a6666666-6666-4666-8666-666666666666',
    null,
    null,
    'settles cash',
    'The label is a deal sentence.',
    'reflection/beam-free'
  ) is not null,
  'a relation suggestion is stored'
);

select public.accept_maintenance_suggestion(
  (
    select id
    from public.list_maintenance_suggestions()
    where claim_id = 'a6666666-6666-4666-8666-666666666666'
  )
);

select pg_temp.assert_true(
  public.record_maintenance_suggestion(
    'empty_field',
    null,
    null,
    null,
    'a8888888-8888-4888-8888-888888888888',
    'publisher',
    'Bank of Lithuania',
    'The title names the publisher.',
    'reflection/beam-free'
  ) is not null,
  'an empty-field suggestion is stored'
);

select public.accept_maintenance_suggestion(
  (
    select id
    from public.list_maintenance_suggestions()
    where source_id = 'a8888888-8888-4888-8888-888888888888'
      and field_name = 'publisher'
  )
);

select pg_temp.expect_sqlstate(
  $$select public.record_maintenance_suggestion(
      'empty_field',
      null,
      null,
      null,
      'a8888888-8888-4888-8888-888888888888',
      'title',
      'A second title',
      'The title is already set.',
      'reflection/beam-free'
    )$$,
  '55000',
  'a filled field is not suggested again'
);

reset role;

select pg_temp.assert_true(
  (select relation_label from claims where id = 'a6666666-6666-4666-8666-666666666666')
    = 'settles cash'
  and (select legal_state from claims where id = 'a6666666-6666-4666-8666-666666666666')
    = 'guidance'
  and (select review_status from claims where id = 'a6666666-6666-4666-8666-666666666666')
    = 'draft'
  and (select body from claims where id = 'a6666666-6666-4666-8666-666666666666')
    = 'Draft relation text.'
  and (select last_verified_at from claims where id = 'a6666666-6666-4666-8666-666666666666')
    is null
  and (select publisher from sources where id = 'a8888888-8888-4888-8888-888888888888')
    = 'Bank of Lithuania'
  and (select title from sources where id = 'a8888888-8888-4888-8888-888888888888')
    = 'Bank of Lithuania news'
  and (select review_status from sources where id = 'a8888888-8888-4888-8888-888888888888')
    = 'draft'
  and (select rights_class from sources where id = 'a8888888-8888-4888-8888-888888888888')
    is null
  and (select last_verified_at from sources where id = 'a8888888-8888-4888-8888-888888888888')
    is null
  and (select jurisdiction from sources where id = 'a8888888-8888-4888-8888-888888888888')
    is null
  and (select source_type from sources where id = 'a8888888-8888-4888-8888-888888888888')
    is null
  and (select name from entities where short_id = 'EC') = 'DG FISMA'
  and not exists (
    select 1
    from maintenance_suggestions
    where entity_id = 'a3333333-3333-4333-8333-333333333333'
       or survivor_entity_id = 'a3333333-3333-4333-8333-333333333333'
       or entity_id = (select id from entities where short_id = 'EC')
  )
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O',
  'relation and empty field change only their own column, and the directorate stays'
);

select pg_temp.assert_true(
  not has_table_privilege('anon', 'public.maintenance_suggestions', 'select')
  and not has_table_privilege('anon', 'public.maintenance_suggestions', 'insert')
  and not has_table_privilege('anon', 'public.maintenance_suggestions', 'update')
  and not has_table_privilege('anon', 'public.maintenance_suggestions', 'delete')
  and not has_table_privilege('authenticated', 'public.maintenance_suggestions', 'select')
  and not has_table_privilege('authenticated', 'public.maintenance_suggestions', 'insert')
  and not has_table_privilege('authenticated', 'public.maintenance_suggestions', 'update')
  and not has_table_privilege('authenticated', 'public.maintenance_suggestions', 'delete')
  and not has_function_privilege(
    'anon',
    'public.record_maintenance_suggestion(text, uuid, uuid, uuid, uuid, text, text, text, text)',
    'execute'
  )
  and not has_function_privilege('anon', 'public.accept_maintenance_suggestion(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.accept_maintenance_suggestions(uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.dismiss_maintenance_suggestion(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.list_maintenance_suggestions()', 'execute')
  and has_function_privilege(
    'authenticated',
    'public.record_maintenance_suggestion(text, uuid, uuid, uuid, uuid, text, text, text, text)',
    'execute'
  )
  and not has_function_privilege(
    'anon',
    'public.maintenance_names_are_narrower(text, text)',
    'execute'
  )
  and not has_function_privilege(
    'authenticated',
    'public.maintenance_names_are_narrower(text, text)',
    'execute'
  ),
  'anon cannot read or write suggestions'
);

select set_config('request.jwt.claim.sub', '', true);
set role anon;

select pg_temp.expect_sqlstate(
  $$select public.list_maintenance_suggestions()$$,
  '42501',
  'anon cannot list suggestions'
);

reset role;

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.list_maintenance_suggestions()$$,
  '42501',
  'a non-admin cannot list suggestions'
);

select pg_temp.expect_sqlstate(
  $$select public.dismiss_maintenance_suggestion('a6666666-6666-4666-8666-666666666666')$$,
  '42501',
  'a non-admin cannot dismiss a suggestion'
);

reset role;

select public.record_entity_near_match(
  'a8888888-8888-4888-8888-888888888888',
  (select id from entities where short_id = 'LB'),
  'Lietuvos bankas',
  'The same central bank.'
);

select public.record_entity_near_match(
  'a8888888-8888-4888-8888-888888888888',
  null,
  'Mystery Desk',
  'The kind is not one of the 14.'
);

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set role authenticated;

select public.accept_maintenance_suggestion(
  (
    select id
    from public.list_maintenance_suggestions()
    where job = 'match'
      and proposed_value = 'Lietuvos bankas'
  )
);

select pg_temp.expect_sqlstate(
  $$select public.accept_maintenance_suggestion(
      (
        select id
        from public.list_maintenance_suggestions()
        where job = 'match'
          and proposed_value = 'Mystery Desk'
      )
    )$$,
  '55000',
  'a match with no survivor does not insert a chip'
);

reset role;

select pg_temp.assert_true(
  exists (
    select 1
    from entity_aliases a
    join entities e on e.id = a.entity_id
    where e.short_id = 'LB'
      and a.alias = 'Lietuvos bankas'
  )
  and not exists (select 1 from entities where name = 'Mystery Desk')
  and not exists (select 1 from entities where name = 'Lietuvos bankas')
  and (
    select status
    from maintenance_suggestions
    where proposed_value = 'Lietuvos bankas'
      and job = 'match'
  ) = 'accepted'
  and (
    select status
    from maintenance_suggestions
    where proposed_value = 'Mystery Desk'
      and job = 'match'
  ) = 'open',
  'accept match stores an alias and does not insert an unknown kind'
);

rollback;

do $$
declare
  n bigint;
begin
  if (select kind from entities where short_id = 'LB') <> 'National authority' then
    raise exception 'sheet kind changed';
  end if;
  if (select name from entities where short_id = 'EC') <> 'DG FISMA' then
    raise exception 'sheet directorate changed';
  end if;
  select count(*) into n from entities where short_id is not null;
  if n <> 47 then
    raise exception 'sheet entities changed: %', n;
  end if;
  select count(*) into n from entities where short_id is null;
  if n <> 0 then
    raise exception 'fixture entities remained: %', n;
  end if;
  select count(*) into n from entity_aliases;
  -- DG FISMA, plus BaFin, ACPR, and CNMV from the D14 migration.
  if n <> 4 then
    raise exception 'aliases remained: %', n;
  end if;
  select count(*) into n from maintenance_suggestions;
  if n <> 0 then
    raise exception 'suggestions remained: %', n;
  end if;
  if (select tgenabled from pg_trigger where tgname = 'claims_review_guard') <> 'O' then
    raise exception 'claims_review_guard was left disabled';
  end if;
end
$$;
