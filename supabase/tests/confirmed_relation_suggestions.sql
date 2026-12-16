-- Proves relation suggestions on approved claims.
-- Rolls back its own rows. Does not connect to the hosted project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/confirmed_relation_suggestions.sql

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

insert into entities (id, kind, name)
values
  ('c1111111-1111-4111-8111-111111111111', 'Market platform', 'Suggestion From'),
  ('c2222222-2222-4222-8222-222222222222', 'Issuer', 'Suggestion To');

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values
  (
    'c4444444-4444-4444-8444-444444444444',
    'confirmed-suggestion',
    1,
    'c1111111-1111-4111-8111-111111111111',
    'c2222222-2222-4222-8222-222222222222',
    'This deal is an example of a minibond.',
    'guidance',
    'Approved body stays.'
  ),
  (
    'c5555555-5555-4555-8555-555555555555',
    'confirmed-suggestion-draft',
    1,
    'c1111111-1111-4111-8111-111111111111',
    'c2222222-2222-4222-8222-222222222222',
    'cites',
    'guidance',
    'Still a draft.'
  ),
  (
    'c7777777-7777-4777-8777-777777777777',
    'confirmed-suggestion-two',
    1,
    'c1111111-1111-4111-8111-111111111111',
    'c2222222-2222-4222-8222-222222222222',
    'cites',
    'in_force',
    'Second body stays.'
  ),
  (
    'c8888888-8888-4888-8888-888888888888',
    'confirmed-suggestion-three',
    1,
    'c1111111-1111-4111-8111-111111111111',
    'c2222222-2222-4222-8222-222222222222',
    'mentions',
    'adopted',
    'Third body stays.'
  );

insert into sources (
  id, url, url_normalized, title, publisher, jurisdiction, source_type, rights_class, content_hash
)
values (
  'c6666666-6666-4666-8666-666666666666',
  'https://example.test/confirmed-suggestion',
  'https://example.test/confirmed-suggestion',
  'A confirmed source',
  'Example Publisher',
  'EU',
  'Regulation',
  'link_only',
  'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
);

insert into claim_sources (claim_id, source_id, quote_or_locator)
values (
  'c4444444-4444-4444-8444-444444444444',
  'c6666666-6666-4666-8666-666666666666',
  'article 1'
);

set session_replication_role = replica;

update claims
set review_status = 'approved',
    legal_state = 'in_force',
    body = 'Approved body stays.',
    last_verified_at = timestamptz '2026-03-01 00:00:00+00'
where id = 'c4444444-4444-4444-8444-444444444444';

update claims
set review_status = 'approved',
    last_verified_at = timestamptz '2026-04-01 00:00:00+00'
where id = 'c7777777-7777-4777-8777-777777777777';

update claims
set review_status = 'approved',
    last_verified_at = timestamptz '2026-05-01 00:00:00+00'
where id = 'c8888888-8888-4888-8888-888888888888';

update sources
set review_status = 'approved',
    last_verified_at = timestamptz '2026-03-01 00:00:00+00'
where id = 'c6666666-6666-4666-8666-666666666666';

set session_replication_role = origin;

create temp table claim_count_gate on commit drop as
select count(*)::bigint as n from claims;

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set role authenticated;

select pg_temp.assert_true(
  public.record_confirmed_relation_suggestion(
    'c4444444-4444-4444-8444-444444444444',
    '  settles   cash ',
    'The label is a sentence.',
    'reflection/beam-free'
  ) is not null,
  'the first run inserts a relation suggestion'
);

select pg_temp.assert_true(
  public.record_confirmed_relation_suggestion(
    'c4444444-4444-4444-8444-444444444444',
    'reports on',
    'A second guess.',
    'reflection/beam-free'
  ) is null
  and (
    select count(*)
    from public.list_confirmed_relation_suggestions()
    where claim_id = 'c4444444-4444-4444-8444-444444444444'
  ) = 1
  and (
    select proposed_value
    from public.list_confirmed_relation_suggestions()
    where claim_id = 'c4444444-4444-4444-8444-444444444444'
  ) = 'settles cash'
  and (
    select from_entity_name
    from public.list_confirmed_relation_suggestions()
    where claim_id = 'c4444444-4444-4444-8444-444444444444'
  ) = 'Suggestion From'
  and (
    select to_entity_name
    from public.list_confirmed_relation_suggestions()
    where claim_id = 'c4444444-4444-4444-8444-444444444444'
  ) = 'Suggestion To'
  and (
    select relation_label
    from public.list_confirmed_relation_suggestions()
    where claim_id = 'c4444444-4444-4444-8444-444444444444'
  ) = 'This deal is an example of a minibond.',
  'a second run does not insert another open suggestion'
);

select pg_temp.expect_sqlstate(
  $$select public.record_confirmed_relation_suggestion(
    'c5555555-5555-4555-8555-555555555555',
    'reports on',
    'Still a draft.',
    'reflection/beam-free'
  )$$,
  '55000',
  'a draft claim is not a confirmed suggestion'
);

select pg_temp.expect_sqlstate(
  $$select public.record_confirmed_relation_suggestion(
    'c4444444-4444-4444-8444-444444444444',
    'This deal is an example of a minibond.',
    'The label is a sentence.',
    'reflection/beam-free'
  )$$,
  '55000',
  'a sentence is not stored'
);

select pg_temp.expect_sqlstate(
  $$select public.record_confirmed_relation_suggestion(
    'c7777777-7777-4777-8777-777777777777',
    'leave',
    'No change.',
    'reflection/beam-free'
  )$$,
  '55000',
  'leave is not stored'
);

select pg_temp.expect_sqlstate(
  $$select public.record_confirmed_relation_suggestion(
    'c9999999-9999-4999-8999-999999999999',
    'reports on',
    'Missing claim.',
    'reflection/beam-free'
  )$$,
  'P0002',
  'a missing claim is not stored'
);

select pg_temp.expect_sqlstate(
  $$select public.record_confirmed_relation_suggestion(
    'c7777777-7777-4777-8777-777777777777',
    'cites',
    'Already the label.',
    'reflection/beam-free'
  )$$,
  '55000',
  'the current relation is not stored again'
);

reset role;

select pg_temp.assert_true(
  (select relation_label from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'This deal is an example of a minibond.'
  and (select review_status from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'approved'
  and (select legal_state from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'in_force'
  and (select last_verified_at from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = timestamptz '2026-03-01 00:00:00+00'
  and (select rights_class from sources where id = 'c6666666-6666-4666-8666-666666666666')
    = 'link_only'
  and (select count(*) from claims) = (select n from claim_count_gate)
  and (select count(*) from maintenance_suggestions) = 0,
  'recording a suggestion does not change the approved claim'
);

set role authenticated;

select public.accept_confirmed_relation_suggestion(
  (
    select id
    from public.list_confirmed_relation_suggestions()
    where claim_id = 'c4444444-4444-4444-8444-444444444444'
  )
);

reset role;

select pg_temp.assert_true(
  (select relation_label from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'settles cash'
  and (select review_status from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'approved'
  and (select legal_state from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'in_force'
  and (select body from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'Approved body stays.'
  and (select last_verified_at from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = timestamptz '2026-03-01 00:00:00+00'
  and (select from_entity_id from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'c1111111-1111-4111-8111-111111111111'
  and (select to_entity_id from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'c2222222-2222-4222-8222-222222222222'
  and (select review_status from claims where id = 'c5555555-5555-4555-8555-555555555555')
    = 'draft'
  and (select relation_label from claims where id = 'c5555555-5555-4555-8555-555555555555')
    = 'cites'
  and (select rights_class from sources where id = 'c6666666-6666-4666-8666-666666666666')
    = 'link_only'
  and (select review_status from sources where id = 'c6666666-6666-4666-8666-666666666666')
    = 'approved'
  and (select last_verified_at from sources where id = 'c6666666-6666-4666-8666-666666666666')
    = timestamptz '2026-03-01 00:00:00+00'
  and (select quote_or_locator from claim_sources where claim_id = 'c4444444-4444-4444-8444-444444444444')
    = 'article 1'
  and (select status from confirmed_relation_suggestions where claim_id = 'c4444444-4444-4444-8444-444444444444')
    = 'accepted'
  and (select name from entities where id = 'c1111111-1111-4111-8111-111111111111')
    = 'Suggestion From'
  and (select kind from entities where id = 'c1111111-1111-4111-8111-111111111111')
    = 'Market platform'
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'sources_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'events_review_guard') = 'O'
  and (select count(*) from public.list_confirmed_relation_suggestions()) = 0
  and (select count(*) from maintenance_suggestions) = 0,
  'accept writes the relation and leaves the protected columns'
);

select pg_temp.expect_sqlstate(
  $$update claims
    set relation_label = 'keeps a record of'
    where id = 'c4444444-4444-4444-8444-444444444444'$$,
  '55000',
  'claims_review_guard still blocks a normal relation update'
);

set role authenticated;

select pg_temp.assert_true(
  public.record_confirmed_relation_suggestion(
    'c7777777-7777-4777-8777-777777777777',
    'reports on',
    'A short verb.',
    'reflection/beam-free'
  ) is not null
  and public.record_confirmed_relation_suggestion(
    'c8888888-8888-4888-8888-888888888888',
    'authorises issuance',
    'A short verb.',
    'reflection/beam-free'
  ) is not null,
  'two more claims can each have one open suggestion'
);

select pg_temp.assert_true(
  public.accept_confirmed_relation_suggestions(
    array(
      select id
      from public.list_confirmed_relation_suggestions()
      order by claim_id
    )
  ) = 2,
  'accept all applies the current filter'
);

reset role;

select pg_temp.assert_true(
  (select relation_label from claims where id = 'c7777777-7777-4777-8777-777777777777')
    = 'reports on'
  and (select review_status from claims where id = 'c7777777-7777-4777-8777-777777777777')
    = 'approved'
  and (select legal_state from claims where id = 'c7777777-7777-4777-8777-777777777777')
    = 'in_force'
  and (select body from claims where id = 'c7777777-7777-4777-8777-777777777777')
    = 'Second body stays.'
  and (select last_verified_at from claims where id = 'c7777777-7777-4777-8777-777777777777')
    = timestamptz '2026-04-01 00:00:00+00'
  and (select relation_label from claims where id = 'c8888888-8888-4888-8888-888888888888')
    = 'authorises issuance'
  and (select review_status from claims where id = 'c8888888-8888-4888-8888-888888888888')
    = 'approved'
  and (select legal_state from claims where id = 'c8888888-8888-4888-8888-888888888888')
    = 'adopted'
  and (select last_verified_at from claims where id = 'c8888888-8888-4888-8888-888888888888')
    = timestamptz '2026-05-01 00:00:00+00'
  and (select relation_label from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'settles cash'
  and (select count(*) from claims where id in (
    'c4444444-4444-4444-8444-444444444444',
    'c5555555-5555-4555-8555-555555555555',
    'c7777777-7777-4777-8777-777777777777',
    'c8888888-8888-4888-8888-888888888888'
  )) = 4
  and (select count(*) from confirmed_relation_suggestions where status = 'accepted') = 3
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O',
  'accept all writes only the relation on each confirmed claim'
);

set role authenticated;

select pg_temp.assert_true(
  public.record_confirmed_relation_suggestion(
    'c4444444-4444-4444-8444-444444444444',
    'keeps a record of',
    'A later pass.',
    'reflection/beam-free'
  ) is not null,
  'an accepted claim can receive another suggestion'
);

reset role;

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
  $$select public.accept_confirmed_relation_suggestion(
    (
      select id
      from public.list_confirmed_relation_suggestions()
      where claim_id = 'c4444444-4444-4444-8444-444444444444'
    )
  )$$,
  '55000',
  'an accept that moves last_verified_at is refused'
);

reset role;

drop trigger touch_verified on claims;
drop function public.touch_verified_for_test();

select pg_temp.assert_true(
  (select relation_label from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'settles cash'
  and (select last_verified_at from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = timestamptz '2026-03-01 00:00:00+00'
  and (select review_status from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'approved'
  and (select status from confirmed_relation_suggestions
       where claim_id = 'c4444444-4444-4444-8444-444444444444'
         and proposed_value = 'keeps a record of') = 'open'
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O'
  and (select rights_class from sources where id = 'c6666666-6666-4666-8666-666666666666')
    = 'link_only',
  'a protected-column change is rolled back and the guard is enabled'
);

select public.dismiss_confirmed_relation_suggestion(
  (
    select id
    from public.confirmed_relation_suggestions
    where claim_id = 'c4444444-4444-4444-8444-444444444444'
      and status = 'open'
  )
);

select pg_temp.expect_sqlstate(
  $$select public.dismiss_confirmed_relation_suggestion(
    (
      select id
      from public.confirmed_relation_suggestions
      where claim_id = 'c4444444-4444-4444-8444-444444444444'
        and proposed_value = 'keeps a record of'
    )
  )$$,
  '55000',
  'a dismissed suggestion is not dismissed again'
);

select pg_temp.expect_sqlstate(
  $$select public.accept_confirmed_relation_suggestion(
    'ca999999-9999-4999-8999-999999999999'
  )$$,
  'P0002',
  'a missing suggestion is not accepted'
);

reset role;

select pg_temp.assert_true(
  (select relation_label from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'settles cash'
  and (select status from confirmed_relation_suggestions
       where proposed_value = 'keeps a record of') = 'dismissed'
  and (select count(*) from public.list_confirmed_relation_suggestions()) = 0,
  'dismiss leaves the claim and hides the suggestion'
);

update confirmed_relation_suggestions
set proposed_value = 'This deal is an example.'
where claim_id = 'c4444444-4444-4444-8444-444444444444'
  and status = 'dismissed';

update confirmed_relation_suggestions
set status = 'open'
where claim_id = 'c4444444-4444-4444-8444-444444444444'
  and proposed_value = 'This deal is an example.';

set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.accept_confirmed_relation_suggestion(
    (
      select id
      from public.list_confirmed_relation_suggestions()
      where claim_id = 'c4444444-4444-4444-8444-444444444444'
    )
  )$$,
  '55000',
  'accept still requires a short verb phrase'
);

reset role;

select pg_temp.assert_true(
  (select relation_label from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'settles cash'
  and (select status from confirmed_relation_suggestions
       where proposed_value = 'This deal is an example.') = 'open',
  'a refused phrase does not change the claim or the suggestion'
);

do $$
declare
  bad text;
begin
  foreach bad in array array['kind', 'merge', 'empty_field'] loop
    begin
      insert into confirmed_relation_suggestions (
        job, claim_id, proposed_value, reason, model_id
      )
      values (
        bad,
        'c5555555-5555-4555-8555-555555555555',
        'settles cash',
        'Not this pass.',
        'reflection/beam-free'
      );
      raise exception '% was stored', bad;
    exception
      when check_violation then
        null;
    end;
  end loop;
end
$$;

set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.record_maintenance_suggestion(
    'relation',
    null,
    null,
    'c4444444-4444-4444-8444-444444444444',
    null,
    null,
    'reports on',
    'Draft path stays closed.',
    'reflection/beam-free'
  )$$,
  '55000',
  'a draft suggestion still refuses an approved claim'
);

reset role;

select pg_temp.assert_true(
  (select count(*) from maintenance_suggestions) = 0
  and (select count(*) from confirmed_relation_suggestions where job <> 'relation') = 0
  and (select kind from entities where id = 'c1111111-1111-4111-8111-111111111111')
    = 'Market platform'
  and (select review_status from entities where id = 'c1111111-1111-4111-8111-111111111111')
    = 'draft',
  'draft suggestions are unchanged and kind is not stored'
);

select pg_temp.assert_true(
  has_function_privilege(
    'authenticated',
    'public.record_confirmed_relation_suggestion(uuid, text, text, text)',
    'execute'
  )
  and has_function_privilege(
    'authenticated',
    'public.accept_confirmed_relation_suggestion(uuid)',
    'execute'
  )
  and has_function_privilege(
    'authenticated',
    'public.accept_confirmed_relation_suggestions(uuid[])',
    'execute'
  )
  and has_function_privilege(
    'authenticated',
    'public.dismiss_confirmed_relation_suggestion(uuid)',
    'execute'
  )
  and has_function_privilege(
    'authenticated',
    'public.list_confirmed_relation_suggestions()',
    'execute'
  )
  and not has_function_privilege(
    'anon',
    'public.record_confirmed_relation_suggestion(uuid, text, text, text)',
    'execute'
  )
  and not has_function_privilege(
    'anon',
    'public.accept_confirmed_relation_suggestion(uuid)',
    'execute'
  )
  and not has_function_privilege(
    'anon',
    'public.accept_confirmed_relation_suggestions(uuid[])',
    'execute'
  )
  and not has_function_privilege(
    'anon',
    'public.dismiss_confirmed_relation_suggestion(uuid)',
    'execute'
  )
  and not has_function_privilege(
    'anon',
    'public.list_confirmed_relation_suggestions()',
    'execute'
  )
  and not has_function_privilege(
    'ingest',
    'public.accept_confirmed_relation_suggestion(uuid)',
    'execute'
  )
  and not has_function_privilege(
    'reviewer',
    'public.accept_confirmed_relation_suggestion(uuid)',
    'execute'
  )
  and not has_table_privilege('anon', 'public.confirmed_relation_suggestions', 'select')
  and not has_table_privilege('authenticated', 'public.confirmed_relation_suggestions', 'select')
  and not has_table_privilege('authenticated', 'public.confirmed_relation_suggestions', 'insert')
  and not has_table_privilege('authenticated', 'public.confirmed_relation_suggestions', 'update')
  and not has_table_privilege('authenticated', 'public.confirmed_relation_suggestions', 'delete'),
  'only authenticated can execute the confirmed suggestion functions'
);

select set_config('request.jwt.claim.sub', '', true);
set role anon;

select pg_temp.expect_sqlstate(
  $$select public.list_confirmed_relation_suggestions()$$,
  '42501',
  'anon cannot list confirmed suggestions'
);

reset role;

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.list_confirmed_relation_suggestions()$$,
  '42501',
  'a non-admin cannot list confirmed suggestions'
);

select pg_temp.expect_sqlstate(
  $$select public.accept_confirmed_relation_suggestion(
    'ca999999-9999-4999-8999-999999999999'
  )$$,
  '42501',
  'a non-admin cannot accept a confirmed suggestion'
);

reset role;

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);

select pg_temp.assert_true(
  public.accept_confirmed_relation_suggestions('{}'::uuid[]) = 0
  and (select relation_label from claims where id = 'c4444444-4444-4444-8444-444444444444')
    = 'settles cash',
  'an empty accept-all writes nothing'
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
  if exists (select 1 from entities where id = 'c1111111-1111-4111-8111-111111111111') then
    raise exception 'fixture entity remained';
  end if;
  if exists (select 1 from confirmed_relation_suggestions) then
    raise exception 'fixture suggestions remained';
  end if;
  if exists (select 1 from pg_proc where proname = 'touch_verified_for_test') then
    raise exception 'test trigger function remained';
  end if;
end
$$;
