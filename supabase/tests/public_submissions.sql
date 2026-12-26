-- Proves public_submissions against an already-migrated database. Inserts
-- fixture rows only, then rolls them back. Does not connect to the hosted
-- project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/public_submissions.sql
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

-- Privileges.
select pg_temp.assert_true(
  not has_table_privilege('anon', 'public.public_submissions',
    'select, insert, update, delete, truncate, references, trigger')
  and not has_any_column_privilege('anon', 'public.public_submissions', 'select, insert, update, references'),
  'anon has no privilege on public_submissions or any of its columns'
);

select pg_temp.assert_true(
  (select relrowsecurity from pg_class where oid = 'public.public_submissions'::regclass),
  'row level security is on'
);

select pg_temp.assert_true(
  not has_table_privilege('authenticated', 'public.public_submissions', 'select, insert, update, delete, truncate')
  and has_column_privilege('authenticated', 'public.public_submissions', 'note', 'select')
  and not has_column_privilege('authenticated', 'public.public_submissions', 'ip_hash', 'select')
  and has_column_privilege('authenticated', 'public.public_submissions', 'status', 'update')
  and not has_column_privilege('authenticated', 'public.public_submissions', 'note', 'update')
  and not has_any_column_privilege('authenticated', 'public.public_submissions', 'insert'),
  'authenticated reads every column but ip_hash and updates only the review columns'
);

select pg_temp.assert_true(
  has_function_privilege('service_role',
    'public.submit_public_submission(text, text, uuid, text, text, text, text)', 'execute')
  and not has_function_privilege('anon',
    'public.submit_public_submission(text, text, uuid, text, text, text, text)', 'execute')
  and not has_function_privilege('authenticated',
    'public.submit_public_submission(text, text, uuid, text, text, text, text)', 'execute')
  and has_function_privilege('service_role', 'public.purge_handled_submissions()', 'execute')
  and not has_function_privilege('anon', 'public.purge_handled_submissions()', 'execute')
  and not has_function_privilege('authenticated', 'public.purge_handled_submissions()', 'execute')
  and not has_function_privilege('anon', 'public.guard_claim_flag_has_claim()', 'execute')
  and not has_function_privilege('authenticated', 'public.guard_claim_flag_has_claim()', 'execute'),
  'only service_role can submit or purge, and the trigger function is not callable'
);

select pg_temp.assert_true(
  has_table_privilege('service_role', 'public.public_submissions', 'insert')
  and not has_table_privilege('service_role', 'public.public_submissions', 'update, delete, truncate'),
  'service_role inserts and does not change or delete a submission'
);

set role anon;

select pg_temp.expect_error($$select * from public.public_submissions$$,
  '42501', 'permission denied', 'anon cannot select');
select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, source_url, ip_hash)
    values ('source_suggestion', 'https://www.example.org/a', repeat('a', 64))$$,
  '42501', 'permission denied', 'anon cannot insert');
select pg_temp.expect_error($$update public.public_submissions set status = 'reviewed'$$,
  '42501', 'permission denied', 'anon cannot update');
select pg_temp.expect_error($$delete from public.public_submissions$$,
  '42501', 'permission denied', 'anon cannot delete');
select pg_temp.expect_error(
  $$select * from public.submit_public_submission(
      'source_suggestion', 'https://www.example.org/a', null, null, null, null, repeat('a', 64))$$,
  '42501', 'permission denied', 'anon cannot call the submit function');

reset role;

-- A claim to flag.
insert into admin_users (user_id, role) values
  ('11111111-1111-4111-8111-111111111111', 'admin');
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set role authenticated;
select admin_insert_draft(
  'https://www.consob.it/web/area-pubblica/submission-probe',
  null, 'submission probe', 'proposal',
  'CONSOB published a note.', 'Bollettino',
  'CONSOB', 'National authority', 'DLT Pilot Regime', 'Regulation'
);
reset role;

create temp table probe as select id from claims where relation_label = 'submission probe';
grant select on probe to service_role, authenticated;
select pg_temp.assert_true((select count(*) from probe) = 1, 'the fixture claim exists');

-- Checks, as the only role that inserts.
set role service_role;

select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, source_url, ip_hash)
    values ('spam', 'https://www.example.org/a', repeat('a', 64))$$,
  '23514', 'public_submissions_kind_check', 'an unknown kind is rejected');

select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, status, source_url, ip_hash)
    values ('source_suggestion', 'open', 'https://www.example.org/a', repeat('a', 64))$$,
  '23514', 'public_submissions', 'an unknown status is rejected');

select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, ip_hash) values ('source_suggestion', repeat('a', 64))$$,
  '23514', 'public_submissions_source_suggestion_check', 'a suggestion needs a source_url');

select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, source_url, claim_id, ip_hash)
    select 'source_suggestion', 'https://www.example.org/a', id, repeat('a', 64) from probe$$,
  '23514', 'public_submissions_source_suggestion_check', 'a suggestion has no claim_id');

select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, note, ip_hash)
    values ('claim_flag', 'The date is wrong.', repeat('a', 64))$$,
  '23514', 'needs a claim_id', 'a flag needs a claim_id');

select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, claim_id, ip_hash)
    select 'claim_flag', id, repeat('a', 64) from probe$$,
  '23514', 'public_submissions_claim_flag_note_check', 'a flag needs a note');

select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, claim_id, note, ip_hash)
    select 'claim_flag', id, '   ', repeat('a', 64) from probe$$,
  '23514', 'public_submissions_claim_flag_note_check', 'a blank note is not a note');

select pg_temp.expect_error(
  format(
    $$insert into public.public_submissions (kind, source_url, ip_hash)
      values ('source_suggestion', %L, repeat('a', 64))$$, bad),
  '23514', 'public_submissions_source_url_check', 'not an https URL: ' || bad)
from unnest(array[
  'http://www.example.org/a', 'javascript:alert(1)', 'data:text/html,x', 'www.example.org', 'https://',
  'https://www.example.org/a b', 'https://www.example.org/' || repeat('a', 2000)
]) as bad;

select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, claim_id, note, source_url, ip_hash)
    select 'claim_flag', id, 'See this.', 'http://www.example.org/a', repeat('a', 64) from probe$$,
  '23514', 'public_submissions_source_url_check', 'the optional URL of a flag is https too');

select pg_temp.expect_error(
  format(
    $$insert into public.public_submissions (kind, source_url, %I, ip_hash)
      values ('source_suggestion', 'https://www.example.org/a', repeat('x', %s), repeat('a', 64))$$,
    col, cap + 1),
  '23514', 'public_submissions_' || col || '_check', col || ' is capped')
from (values ('entity_hint', 200), ('note', 1000), ('page_path', 300)) as caps (col, cap);

select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, source_url, ip_hash)
    values ('source_suggestion', 'https://www.example.org/a', '203.0.113.7')$$,
  '23514', 'public_submissions_ip_hash_check', 'a raw IP is rejected');

select pg_temp.expect_error($$delete from public.public_submissions$$,
  '42501', 'permission denied', 'service_role cannot delete');

-- The hourly cap.
select pg_temp.assert_true(r.allowed and r.retry_after = 0, 'submission ' || n || ' of 5 is stored')
from generate_series(1, 5) n,
  lateral public.submit_public_submission(
    'source_suggestion', 'https://www.example.org/' || n, null, 'ESMA', null, '/about', repeat('b', 64)) r;

select pg_temp.assert_true(
  not allowed and retry_after between 3590 and 3600,
  'the sixth in an hour is refused, with the wait')
from public.submit_public_submission(
  'source_suggestion', 'https://www.example.org/6', null, null, null, null, repeat('b', 64));

select pg_temp.assert_true(
  (select count(*) from public.public_submissions where ip_hash = repeat('b', 64)) = 5,
  'a refused submission is not stored');

select pg_temp.assert_true(allowed, 'another reader is not affected')
from public.submit_public_submission(
  'claim_flag', null, (select id from probe), null, 'The date is wrong.', '/timeline', repeat('c', 64));

-- The daily cap: 20 rows, none in the last hour. The oldest is 23 hours old.
insert into public.public_submissions (kind, source_url, ip_hash, created_at)
select 'source_suggestion', 'https://www.example.org/d' || n, repeat('d', 64),
  clock_timestamp() - interval '23 hours' + n * interval '1 minute'
from generate_series(0, 19) n;

select pg_temp.assert_true(
  not allowed and retry_after between 3590 and 3600,
  'the 21st in 24 hours is refused until the oldest ages out')
from public.submit_public_submission(
  'source_suggestion', 'https://www.example.org/d21', null, null, null, null, repeat('d', 64));

-- Rows older than the window do not count.
insert into public.public_submissions (kind, source_url, ip_hash, created_at)
select 'source_suggestion', 'https://www.example.org/e' || n, repeat('e', 64), clock_timestamp() - interval '25 hours'
from generate_series(1, 25) n;

select pg_temp.assert_true(allowed, 'rows older than 24 hours do not count')
from public.submit_public_submission(
  'source_suggestion', 'https://www.example.org/e26', null, null, null, null, repeat('e', 64));

-- Retention. Only rows handled more than 90 days ago go. An old pending row
-- stays, and so does an old row that was handled recently.
insert into public.public_submissions
  (kind, status, source_url, ip_hash, created_at, reviewed_at, reviewed_by)
select 'source_suggestion', v.status, 'https://www.example.org/' || v.label, repeat('9', 64),
  now() - interval '200 days', now() - v.handled,
  case when v.handled is not null then '11111111-1111-4111-8111-111111111111'::uuid end
from (values
  ('old-pending', 'pending', null::interval),
  ('old-reviewed', 'reviewed', interval '91 days'),
  ('old-dismissed', 'dismissed', interval '91 days'),
  ('recent-reviewed', 'reviewed', interval '89 days'),
  ('recent-dismissed', 'dismissed', interval '89 days')
) as v (label, status, handled);

-- Find a seed whose next random() is under 1%, so this submission runs the
-- cleanup. This fails if the cleanup is refused and its error is swallowed.
do $$
begin
  for n in 1..10000 loop
    perform setseed(n / 10000.0);
    if random() < 0.01 then
      perform setseed(n / 10000.0);
      return;
    end if;
  end loop;
  raise exception 'no seed found';
end;
$$;

select pg_temp.assert_true(allowed, 'the submission that runs the cleanup is stored')
from public.submit_public_submission(
  'source_suggestion', 'https://www.example.org/cleanup', null, null, null, null, repeat('8', 64));

select pg_temp.assert_true(
  (select array_agg(replace(source_url, 'https://www.example.org/', '') order by source_url)
   from public.public_submissions where ip_hash = repeat('9', 64))
  = array['old-pending', 'recent-dismissed', 'recent-reviewed'],
  'the cleanup deletes only rows handled more than 90 days ago');

-- The cap for all readers: fill up to 199 rows in the last 24 hours, each
-- from another reader. The oldest is still the 23-hour-old row from above.
insert into public.public_submissions (kind, source_url, ip_hash, created_at)
select 'source_suggestion', 'https://www.example.org/g' || n, lpad(to_hex(n), 64, '0'),
  clock_timestamp() - interval '2 hours'
from generate_series(1, 199 - (
  select count(*) from public.public_submissions where created_at > clock_timestamp() - interval '24 hours'
)::integer) n;

select pg_temp.assert_true(allowed, 'the 200th from all readers is stored')
from public.submit_public_submission(
  'source_suggestion', 'https://www.example.org/g200', null, null, null, null, repeat('6', 64));

select pg_temp.assert_true(
  not allowed and retry_after between 3500 and 3600,
  'the 201st in 24 hours is refused for a new reader, until the oldest ages out')
from public.submit_public_submission(
  'source_suggestion', 'https://www.example.org/g201', null, null, null, null, repeat('7', 64));

select pg_temp.assert_true(
  (select count(*) from public.public_submissions where ip_hash = repeat('7', 64)) = 0,
  'a submission over the cap for all readers is not stored');

reset role;

-- A signed-in user who is not an admin sees nothing and changes nothing.
select set_config('request.jwt.claim.sub', '99999999-9999-4999-8999-999999999999', true);
set role authenticated;

select pg_temp.assert_true((select count(id) from public.public_submissions) = 0, 'a non-admin sees no row');

with changed as (
  update public.public_submissions
  set status = 'dismissed', reviewed_at = now(), reviewed_by = '99999999-9999-4999-8999-999999999999'
  returning id
)
select pg_temp.assert_true((select count(*) from changed) = 0, 'a non-admin changes no row');

reset role;

-- An admin reads the queue and reviews a row in their own name.
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set role authenticated;

select pg_temp.assert_true((select count(id) from public.public_submissions) > 0, 'an admin sees the queue');

select pg_temp.expect_error($$select ip_hash from public.public_submissions$$,
  '42501', 'permission denied', 'an admin cannot read ip_hash');
select pg_temp.expect_error($$update public.public_submissions set note = 'edited'$$,
  '42501', 'permission denied', 'an admin cannot edit the text');
select pg_temp.expect_error($$delete from public.public_submissions$$,
  '42501', 'permission denied', 'an admin cannot delete a row');
select pg_temp.expect_error(
  $$insert into public.public_submissions (kind, source_url, ip_hash)
    values ('source_suggestion', 'https://www.example.org/a', repeat('a', 64))$$,
  '42501', 'permission denied', 'an admin cannot insert a row');
select pg_temp.expect_error(
  $$update public.public_submissions
    set status = 'reviewed', reviewed_at = now(), reviewed_by = '99999999-9999-4999-8999-999999999999'
    where kind = 'claim_flag'$$,
  '42501', 'row-level security', 'an admin cannot review in another name');

with changed as (
  update public.public_submissions
  set status = 'reviewed', reviewed_at = now(), reviewed_by = '11111111-1111-4111-8111-111111111111'
  where kind = 'claim_flag'
  returning status
)
select pg_temp.assert_true((select count(*) from changed) = 1, 'an admin marks a flag reviewed');

with changed as (
  update public.public_submissions
  set status = 'dismissed', reviewed_at = now(), reviewed_by = '11111111-1111-4111-8111-111111111111'
  where source_url = 'https://www.example.org/1'
  returning status
)
select pg_temp.assert_true((select count(*) from changed) = 1, 'an admin dismisses a suggestion');

-- A handled row is outside the update policy, so the update reaches no row.
with changed as (
  update public.public_submissions
  set status = case status when 'reviewed' then 'dismissed' else 'reviewed' end,
    reviewed_at = now(), reviewed_by = '11111111-1111-4111-8111-111111111111'
  where status in ('reviewed', 'dismissed')
  returning id
)
select pg_temp.assert_true((select count(*) from changed) = 0, 'a handled row cannot be updated again');

select pg_temp.assert_true(
  (select status from public.public_submissions where kind = 'claim_flag') = 'reviewed'
  and (select status from public.public_submissions where source_url = 'https://www.example.org/1') = 'dismissed',
  'handled rows keep their status');

reset role;

-- Deleting a flagged claim keeps the submission and clears the link.
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set role authenticated;
select admin_delete_draft(id) from probe;
reset role;

select pg_temp.assert_true(
  (select count(*) from claims where id = (select id from probe)) = 0,
  'the flagged claim is deleted');
select pg_temp.assert_true(
  (select count(*) from public.public_submissions
   where kind = 'claim_flag' and claim_id is null and note = 'The date is wrong.') = 1,
  'the flag stays, without its claim');

rollback;
