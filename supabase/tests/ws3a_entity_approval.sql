-- Proves entity approval (Workstream 3, PR 3A) on an already-migrated database.
-- Inserts fixture rows only, then rolls them back. Does not connect to the
-- hosted project and does not apply anything there.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/ws3a_entity_approval.sql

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

-- The two data steps, taken from the migration so the test runs that SQL.
-- psql reads the file. The database container in CI cannot see the runner's /tmp.
create temp table ws3a_step (name text primary key, body text);
\! python3 -c 'from pathlib import Path; t=Path("supabase/migrations/20261126090000_ws3a_entity_approval.sql").read_text(); g=lambda m: (lambda d: t[d:t.find("$$;", d)+3])(t.find("do $$", t.find(m))); parts=["insert into pg_temp.ws3a_step (name, body) values ("+repr(n)+", $stepbody$"+g(m)+"$stepbody$);" for n, m in (("jurisdiction", "-- Jurisdiction standard."), ("approve47", "-- Approve the 47"))]; Path("/tmp/ws3a_steps.sql").write_text("\n".join(parts)+"\n")'
\ir /tmp/ws3a_steps.sql

insert into admin_users (user_id, role)
values ('3a111111-1111-4111-8111-111111111111', 'admin');

select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);

-- Guards, grants, and the two changed functions.
select pg_temp.assert_true(
  (
    select count(*)
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'entities'
      and not t.tgisinternal
  ) = 4
  and (
    select count(*)
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('sources', 'claims', 'claim_sources', 'entities')
      and not t.tgisinternal
  ) = 14
  and (
    select t.tgenabled
    from pg_trigger t
    where t.tgname = 'entities_review_guard'
  ) = 'O'
  and (
    select t.tgenabled
    from pg_trigger t
    where t.tgname = 'entities_review_log'
  ) = 'O',
  'entities has the review guard and the log, and the four tables have 14 triggers'
);

select pg_temp.assert_true(
  position('assert_entity_approvable' in pg_get_functiondef('public.guard_reviewed_row()'::regprocedure)) > 0
  and position('admin_reject_claim' in pg_get_functiondef('public.guard_reviewed_row()'::regprocedure)) > 0
  and position('body_ai_suggested' in pg_get_functiondef('public.assert_claim_approvable(uuid,legal_state,text)'::regprocedure)) > 0
  and position('on every linked source' in pg_get_functiondef('public.assert_claim_approvable(uuid,legal_state,text)'::regprocedure)) > 0
  and position('Approve both entities before approving the claim' in pg_get_functiondef('public.assert_claim_approvable(uuid,legal_state,text)'::regprocedure)) > 0
  and position('map_claim_rows' in pg_get_functiondef('public.guard_reviewed_row()'::regprocedure)) = 0,
  'the guard gained the entity check, the claim check is last, and the map reader is untouched'
);

select pg_temp.assert_true(
  not has_function_privilege('public', 'public.assert_entity_approvable(text,text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.assert_entity_approvable(text,text,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.assert_entity_approvable(text,text,text,text)', 'execute')
  and not has_function_privilege('ingest', 'public.assert_entity_approvable(text,text,text,text)', 'execute')
  and not has_function_privilege('reviewer', 'public.assert_entity_approvable(text,text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_promote_entity(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.admin_promote_entities(uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.admin_reject_entity(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.admin_update_draft_entity(uuid,text,text,text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.log_entity_review()', 'execute')
  and has_function_privilege('authenticated', 'public.admin_promote_entity(uuid)', 'execute')
  and not has_table_privilege('anon', 'public.entity_review_log', 'insert')
  and not has_table_privilege('authenticated', 'public.entity_review_log', 'insert')
  and not has_table_privilege('authenticated', 'public.entity_review_log', 'update')
  and not has_table_privilege('authenticated', 'public.entity_review_log', 'delete')
  and not has_table_privilege('ingest', 'public.entity_review_log', 'insert')
  and not has_table_privilege('reviewer', 'public.entity_review_log', 'insert')
  and has_table_privilege('authenticated', 'public.entity_review_log', 'select'),
  'anon cannot execute the new functions, and no app role can write the log'
);

insert into entities (id, kind, name, jurisdiction, description, short_id) values
  ('a3a30000-0000-4000-8000-000000000001', 'Market platform', 'Ws3a Complete', 'EU', 'A venue that settles tokenised instruments.', 'WS3ACOMPLETE'),
  ('a3a30000-0000-4000-8000-000000000002', 'Market platform', 'Ws3a No Description', 'EU', null, null),
  ('a3a30000-0000-4000-8000-000000000004', 'Jurisdiction', 'Ws3a GB', 'GB', 'A jurisdiction row.', null),
  ('a3a30000-0000-4000-8000-000000000005', 'Jurisdiction', 'Ws3a Global', 'Global', 'A jurisdiction row.', null),
  ('a3a30000-0000-4000-8000-000000000006', 'Issuer', 'Ws3a Draft Edit', 'EU', 'An issuer used in the draft editor.', null),
  ('a3a30000-0000-4000-8000-000000000007', 'Issuer', 'Taken Name Entity', 'EU', 'The name and short ID already belong here.', 'TAKENID'),
  ('a3a30000-0000-4000-8000-000000000008', 'National authority', 'Ws3a Left', 'EU', 'The authority on the claim.', 'WS3ALEFT'),
  ('a3a30000-0000-4000-8000-000000000009', 'Regulation', 'Ws3a Right', 'EU', 'The regime on the claim.', 'WS3ARIGHT'),
  ('a3a30000-0000-4000-8000-000000000010', 'Market platform', 'Ws3a Batch Good', 'EU', 'A venue in the mixed batch.', null),
  ('a3a30000-0000-4000-8000-000000000011', 'Market platform', 'Ws3a Batch Bad', 'EU', null, null),
  ('a3a30000-0000-4000-8000-00000000000a', 'Market platform', 'Widget Survivor Bureau', 'EU', 'The survivor of a merge.', 'WS3ASURV'),
  ('a3a30000-0000-4000-8000-00000000000b', 'Market platform', 'Widget Draft Office', 'EU', 'The draft that a merge drops.', null),
  ('a3a30000-0000-4000-8000-00000000000c', 'Issuer', 'Ws3a Approved Drop', 'EU', 'An approved entity that cannot be dropped.', 'WS3ADROP'),
  ('a3a30000-0000-4000-8000-00000000000d', 'Market platform', 'North Ledger', 'EU', 'An approved venue ingest must not rewrite.', 'WS3ALEDGER'),
  ('a3a30000-0000-4000-8000-00000000000e', 'Topic', 'Ws3a Reject Free', 'EU', null, null);

select pg_temp.assert_true(
  exists (
    select 1 from entity_review_log
    where entity_id = 'a3a30000-0000-4000-8000-000000000001'
      and action = 'created'
  ),
  'inserting an entity writes a created log row'
);

select pg_temp.expect_error(
  $$insert into entities (id, kind, name, jurisdiction, description, review_status)
    values ('a3a30000-0000-4000-8000-0000000000f1', 'Topic', 'Ws3a Inserted Approved', 'EU', 'Already approved.', 'approved')$$,
  '55000',
  'rows are not inserted as approved',
  'an entity cannot be inserted as approved'
);

set role anon;

select pg_temp.expect_error(
  $$select admin_promote_entity('a3a30000-0000-4000-8000-000000000001')$$,
  '42501',
  'permission denied',
  'anon cannot execute admin_promote_entity'
);

reset role;
select set_config('request.jwt.claim.sub', '3a222222-2222-4222-8222-222222222222', true);
set role authenticated;

select pg_temp.expect_error(
  $$select admin_promote_entity('a3a30000-0000-4000-8000-000000000001')$$,
  '42501',
  'admin role required',
  'a signed-in user who is not an admin cannot approve an entity'
);

select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);

select pg_temp.expect_error(
  $$select admin_promote_entity('a3a30000-0000-4000-8000-000000000002')$$,
  '55000',
  'Add a short description (up to 400 characters) before approving this entity.',
  'approval fails when the description is missing'
);

reset role;

select pg_temp.expect_error(
  $$insert into entities (id, kind, name, jurisdiction, description)
    values (
      'a3a30000-0000-4000-8000-000000000003',
      'Market platform',
      'Ws3a Long Description',
      'EU',
      repeat('a', 401)
    )$$,
  '23514',
  'entities_description_length',
  'a description of 401 characters cannot be stored'
);

set role authenticated;

select pg_temp.expect_error(
  $$select admin_promote_entity('a3a30000-0000-4000-8000-000000000004')$$,
  '55000',
  'Use UK, not GB.',
  'approval fails when the jurisdiction is GB'
);

select pg_temp.expect_error(
  $$select admin_promote_entity('a3a30000-0000-4000-8000-000000000005')$$,
  '55000',
  'Use International, not Global.',
  'approval fails when the jurisdiction is Global'
);

select pg_temp.expect_error(
  $$select assert_entity_approvable('policy package', 'Ws3a Kind', 'EU', 'A description of the entity.')$$,
  '42501',
  'permission denied',
  'authenticated cannot call assert_entity_approvable directly'
);

reset role;

select pg_temp.expect_error(
  $$select assert_entity_approvable('policy package', 'Ws3a Kind', 'EU', 'A description of the entity.')$$,
  '55000',
  'an entity kind must be one of the 14 canonical kinds',
  'a non-canonical kind is not approvable'
);

savepoint bad_kind;
alter table entities drop constraint entities_kind_canonical;
insert into entities (id, kind, name, jurisdiction, description)
values ('a3a30000-0000-4000-8000-0000000000f2', 'policy package', 'Ws3a Alias Kind', 'EU', 'A description of the entity.');
set role authenticated;
select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);
select pg_temp.expect_error(
  $$select admin_promote_entity('a3a30000-0000-4000-8000-0000000000f2')$$,
  '55000',
  'an entity kind must be one of the 14 canonical kinds',
  'promoting a stored non-canonical kind fails'
);
rollback to savepoint bad_kind;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);

select admin_promote_entity('a3a30000-0000-4000-8000-000000000001');

select pg_temp.assert_true(
  review_status = 'approved'
  and last_verified_at is not null
  and description = 'A venue that settles tokenised instruments.',
  'admin_promote_entity approves a complete draft and stamps last_verified_at'
)
from entities
where id = 'a3a30000-0000-4000-8000-000000000001';

select pg_temp.assert_true(
  exists (
    select 1 from entity_review_log
    where entity_id = 'a3a30000-0000-4000-8000-000000000001'
      and action = 'approved'
      and actor = '3a111111-1111-4111-8111-111111111111'
      and actor_role = 'authenticated'
  ),
  'approving an entity writes an approved log row for the admin'
);

select pg_temp.expect_error(
  $$select * from admin_promote_entities(null::uuid[])$$,
  '55000',
  'At most 100 entities can be approved at once.',
  'a null batch is refused'
);

select pg_temp.expect_error(
  $$select * from admin_promote_entities(array(select gen_random_uuid() from generate_series(1, 101)))$$,
  '55000',
  'At most 100 entities can be approved at once.',
  'a batch of 101 is refused'
);

create temp table ws3a_batch as
select * from admin_promote_entities(array[
  'a3a30000-0000-4000-8000-000000000010',
  'a3a30000-0000-4000-8000-000000000011',
  'a3a30000-0000-4000-8000-0000000000ff'
]::uuid[]);

select pg_temp.assert_true(
  (select count(*) from ws3a_batch) = 3
  and (select approved from ws3a_batch where entity_id = 'a3a30000-0000-4000-8000-000000000010')
  and not (select approved from ws3a_batch where entity_id = 'a3a30000-0000-4000-8000-000000000011')
  and (select problem from ws3a_batch where entity_id = 'a3a30000-0000-4000-8000-000000000011')
    like '%Add a short description%'
  and not (select approved from ws3a_batch where entity_id = 'a3a30000-0000-4000-8000-0000000000ff')
  and (select review_status from entities where id = 'a3a30000-0000-4000-8000-000000000010') = 'approved'
  and (select review_status from entities where id = 'a3a30000-0000-4000-8000-000000000011') = 'draft',
  'a mixed batch returns one row per id and one failure does not undo the others'
);

-- Claim gate. The source is approved. The entities stay draft until the gate is proven.
reset role;
insert into sources (id, url, url_normalized, title, content_hash, rights_class, publication_date) values
  ('b3a30000-0000-4000-8000-000000000001', 'https://example.test/ws3a-source', 'https://example.test/ws3a-source',
   'WS3A source', repeat('a', 64), 'link_only', '2026-11-24'),
  ('b3a30000-0000-4000-8000-000000000002', 'https://example.test/ws3a-attach', 'https://example.test/ws3a-attach',
   'WS3A attach', repeat('b', 64), 'summary_ok', '2026-11-24');

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body, relationship_date
) values (
  'c3a30000-0000-4000-8000-000000000001',
  'ws3a-claim',
  1,
  'a3a30000-0000-4000-8000-000000000008',
  'a3a30000-0000-4000-8000-000000000009',
  'supervises',
  'in_force',
  'Ws3a Left supervises Ws3a Right. The abstract is not a quotation.',
  '2026-11-24'
);

insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('c3a30000-0000-4000-8000-000000000001', 'b3a30000-0000-4000-8000-000000000001', 'Paragraph 1');

-- The test calls promote_claim as the signed-in admin. The grant is rolled back.
grant execute on function public.promote_claim(uuid) to authenticated;

set role authenticated;
select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);

select admin_promote_source('b3a30000-0000-4000-8000-000000000001');

select pg_temp.expect_error(
  $$select promote_claim('c3a30000-0000-4000-8000-000000000001')$$,
  '55000',
  'Approve both entities before approving the claim: Ws3a Left, Ws3a Right.',
  'promote_claim refuses a claim whose entities are drafts'
);

select pg_temp.expect_error(
  $$select admin_promote_claim('c3a30000-0000-4000-8000-000000000001')$$,
  '55000',
  'Approve both entities before approving the claim: Ws3a Left, Ws3a Right.',
  'admin_promote_claim refuses a claim whose entities are drafts'
);

reset role;
select pg_temp.expect_error(
  $$update claims set review_status = 'approved' where id = 'c3a30000-0000-4000-8000-000000000001'$$,
  '55000',
  'Approve both entities before approving the claim: Ws3a Left, Ws3a Right.',
  'the claims review guard refuses the same transition'
);
set role authenticated;
select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);

select admin_promote_entity('a3a30000-0000-4000-8000-000000000008');

select pg_temp.expect_error(
  $$select promote_claim('c3a30000-0000-4000-8000-000000000001')$$,
  '55000',
  'Approve both entities before approving the claim: Ws3a Right.',
  'one unapproved entity is still named'
);

select admin_promote_entity('a3a30000-0000-4000-8000-000000000009');
select promote_claim('c3a30000-0000-4000-8000-000000000001');

select pg_temp.assert_true(
  review_status = 'approved',
  'the claim is approved once both entities are approved'
)
from claims
where id = 'c3a30000-0000-4000-8000-000000000001';

select pg_temp.expect_error(
  $$select admin_reject_entity('a3a30000-0000-4000-8000-000000000008')$$,
  '55000',
  'Approved claims use this entity.',
  'an entity used by an approved claim cannot be rejected'
);

select admin_reject_entity('a3a30000-0000-4000-8000-00000000000e');

select pg_temp.assert_true(
  (select review_status from entities where id = 'a3a30000-0000-4000-8000-00000000000e') = 'rejected'
  and exists (
    select 1 from entity_review_log
    where entity_id = 'a3a30000-0000-4000-8000-00000000000e'
      and action = 'rejected'
      and actor = '3a111111-1111-4111-8111-111111111111'
  ),
  'a draft that no approved claim uses can be rejected, and the log records it'
);

-- Attach while the target was approved with the entities still draft.
reset role;
insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body, relationship_date
) values (
  'c3a30000-0000-4000-8000-000000000003',
  'ws3a-target',
  1,
  'a3a30000-0000-4000-8000-00000000000b',
  'a3a30000-0000-4000-8000-00000000000a',
  'cites',
  'guidance',
  'Widget Draft Office cites Widget Survivor Bureau. The abstract is not a quotation.',
  '2026-11-24'
);

insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('c3a30000-0000-4000-8000-000000000003', 'b3a30000-0000-4000-8000-000000000001', 'Paragraph 2');

set local session_replication_role = replica;
update claims
set review_status = 'approved', last_verified_at = transaction_timestamp()
where id = 'c3a30000-0000-4000-8000-000000000003';
set local session_replication_role = origin;

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body, relationship_date
) values (
  'c3a30000-0000-4000-8000-000000000002',
  'ws3a-attach-draft',
  1,
  'a3a30000-0000-4000-8000-00000000000b',
  'a3a30000-0000-4000-8000-00000000000a',
  'cites',
  'guidance',
  'A second source on the same pair. The abstract is not a quotation.',
  '2026-11-24'
);

insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('c3a30000-0000-4000-8000-000000000002', 'b3a30000-0000-4000-8000-000000000002', 'Paragraph 3');

set role authenticated;
select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);

select pg_temp.expect_error(
  $$select admin_attach_draft_source('c3a30000-0000-4000-8000-000000000002', 'c3a30000-0000-4000-8000-000000000003')$$,
  '55000',
  'Approve both entities before approving the claim: Widget Draft Office, Widget Survivor Bureau.',
  'attach refuses while either entity is a draft'
);

select admin_promote_entity('a3a30000-0000-4000-8000-00000000000a');
select admin_promote_entity('a3a30000-0000-4000-8000-00000000000b');

select admin_attach_draft_source(
  'c3a30000-0000-4000-8000-000000000002',
  'c3a30000-0000-4000-8000-000000000003'
);

select pg_temp.assert_true(
  exists (
    select 1 from claims
    where claim_key = 'ws3a-target' and version = 2 and review_status = 'approved'
  ),
  'attach succeeds once both entities are approved'
);

select admin_reject_claim('c3a30000-0000-4000-8000-000000000001');

select pg_temp.assert_true(
  review_status = 'rejected',
  'admin_reject_claim still rejects an approved claim'
)
from claims
where id = 'c3a30000-0000-4000-8000-000000000001';

-- Draft edit. The role setting must be authenticated even inside the definer.
reset role;
select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);

select pg_temp.expect_error(
  $$select admin_update_draft_entity(
      'a3a30000-0000-4000-8000-000000000006',
      'Ws3a Draft Edit', 'Issuer', 'EU', 'An issuer used in the draft editor.', null)$$,
  '42501',
  'admin role required',
  'a draft edit requires the authenticated role, not only an admin jwt'
);

set role authenticated;

select pg_temp.expect_error(
  $$select admin_update_draft_entity(
      'a3a30000-0000-4000-8000-000000000001',
      'Ws3a Complete', 'Market platform', 'EU', 'A venue that settles tokenised instruments.', 'WS3ACOMPLETE')$$,
  '55000',
  'Approved entities are edited from Confirmed.',
  'a draft edit refuses an approved entity'
);

select pg_temp.expect_error(
  $$select admin_update_draft_entity(
      'a3a30000-0000-4000-8000-000000000006',
      'Taken Name Entity', 'Issuer', 'EU', 'An issuer used in the draft editor.', null)$$,
  '55000',
  'that name already belongs to another entity',
  'a draft edit refuses a duplicate name'
);

select pg_temp.expect_error(
  $$select admin_update_draft_entity(
      'a3a30000-0000-4000-8000-000000000006',
      'Ws3a Draft Edit', 'Issuer', 'EU', 'An issuer used in the draft editor.', 'TAKENID')$$,
  '55000',
  'That short ID is already used by Taken Name Entity.',
  'a draft edit refuses a short ID that another entity uses'
);

select admin_update_draft_entity(
  'a3a30000-0000-4000-8000-000000000006',
  'Ws3a Draft Edit',
  'Issuer',
  'EU / GB',
  'An issuer used in the draft editor.',
  'WS3AEDIT'
);

reset role;
select pg_temp.assert_true(
  jurisdiction = 'EU / UK'
  and short_id = 'WS3AEDIT'
  and (select edited_by from entity_console_edits where entity_id = 'a3a30000-0000-4000-8000-000000000006')
    = '3a111111-1111-4111-8111-111111111111'
  and exists (
    select 1 from entity_review_log
    where entity_id = 'a3a30000-0000-4000-8000-000000000006'
      and action = 'edited'
      and actor = '3a111111-1111-4111-8111-111111111111'
      and changes -> 'jurisdiction' ->> 'new' = 'EU / UK'
  ),
  'a draft edit rewrites GB to UK and writes the console mark and the log'
)
from entities
where id = 'a3a30000-0000-4000-8000-000000000006';

set role authenticated;
select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);

select admin_update_draft_entity(
  'a3a30000-0000-4000-8000-000000000004',
  'Ws3a GB',
  'Jurisdiction',
  'Global',
  'A jurisdiction row.',
  null
);

select pg_temp.assert_true(
  jurisdiction = 'International',
  'a draft edit rewrites Global to International'
)
from entities
where id = 'a3a30000-0000-4000-8000-000000000004';

-- Confirmed edit still lifts the guard, leaves the entity approved, and logs once.
select count(*) as edited_before
from entity_review_log
where entity_id = 'a3a30000-0000-4000-8000-000000000001'
  and action = 'edited'
\gset

select admin_edit_confirmed(
  p_target => 'entity',
  p_id => 'a3a30000-0000-4000-8000-000000000001',
  p_name => 'Ws3a Complete Venue',
  p_kind => 'Market platform',
  p_description => 'A venue that settles tokenised instruments.'
);

select pg_temp.assert_true(
  e.name = 'Ws3a Complete Venue'
  and e.review_status = 'approved'
  and (select t.tgenabled from pg_trigger t where t.tgname = 'entities_review_guard') = 'O'
  and (
    select count(*) from entity_review_log
    where entity_id = e.id and action = 'edited'
  ) = :edited_before + 1,
  'a confirmed edit changes an approved entity, leaves it approved, and writes one log row'
)
from entities e
where e.id = 'a3a30000-0000-4000-8000-000000000001';

reset role;

select pg_temp.expect_error(
  $$update entities set name = 'Ws3a Complete Renamed' where id = 'a3a30000-0000-4000-8000-000000000001'$$,
  '55000',
  'approved rows are not updated',
  'an approved entity cannot be updated directly'
);

select pg_temp.expect_error(
  $$delete from entities where id = 'a3a30000-0000-4000-8000-000000000001'$$,
  '55000',
  'approved rows are not deleted',
  'an approved entity cannot be deleted'
);

set role authenticated;
select pg_temp.expect_error(
  $$insert into entity_review_log (entity_id, action) values ('a3a30000-0000-4000-8000-000000000001', 'edited')$$,
  '42501',
  'permission denied',
  'an admin cannot insert a log row outside the trigger'
);
reset role;

-- Merge a draft into an approved survivor. The log keeps the dropped id.
-- Widget Draft Office was approved so the attach above could succeed.
insert into entities (id, kind, name, jurisdiction, description)
values (
  'a3a30000-0000-4000-8000-000000000012',
  'Market platform',
  'Widget Draft Annex',
  'EU',
  'A draft merged into an approved survivor.'
);

set role authenticated;
select set_config('request.jwt.claim.sub', '3a111111-1111-4111-8111-111111111111', true);

select public.record_maintenance_suggestion(
  'merge',
  'a3a30000-0000-4000-8000-000000000012',
  'a3a30000-0000-4000-8000-00000000000a',
  null,
  null,
  null,
  'Widget Draft Annex',
  'Same platform under another name.',
  'test-model'
) as merge_id \gset

select public.accept_maintenance_suggestion(:'merge_id');

select pg_temp.assert_true(
  not exists (select 1 from entities where id = 'a3a30000-0000-4000-8000-000000000012')
  and exists (select 1 from entities where id = 'a3a30000-0000-4000-8000-00000000000a' and review_status = 'approved')
  and exists (
    select 1 from entity_review_log
    where entity_id = 'a3a30000-0000-4000-8000-000000000012'
      and action = 'deleted'
  ),
  'a merge into an approved survivor drops the draft and the log keeps that id'
);

select admin_promote_entity('a3a30000-0000-4000-8000-00000000000c');

select pg_temp.expect_error(
  $$select public.record_maintenance_suggestion(
      'merge',
      'a3a30000-0000-4000-8000-00000000000c',
      'a3a30000-0000-4000-8000-00000000000a',
      null, null, null,
      'Ws3a Approved Drop',
      'Same platform under another name.',
      'test-model')$$,
  '55000',
  'an approved entity is not dropped',
  'a merge that drops an approved entity is refused'
);

select pg_temp.expect_error(
  $$select public.record_maintenance_suggestion(
      'kind',
      'a3a30000-0000-4000-8000-00000000000c',
      null, null, null, null,
      'Issuer',
      'A different kind.',
      'test-model')$$,
  '55000',
  'approved rows are not updated',
  'a kind suggestion on an approved entity is refused'
);

-- Ingest still inserts a draft, reuses an approved entity, and cannot update one.
select admin_promote_entity('a3a30000-0000-4000-8000-00000000000d');
reset role;
select set_config('request.jwt.claim.sub', '', true);
set role ingest;

select public.resolve_draft_entity('Fresh Ingest Venue', 'Market platform', null, 'EU') as ingest_id \gset

reset role;
select pg_temp.assert_true(
  review_status = 'draft'
  and exists (
    select 1 from entity_review_log
    where entity_id = entities.id
      and action = 'created'
      and actor is null
      and actor_role = 'ingest'
  ),
  'ingest still inserts a draft, and the log records ingest'
)
from entities
where id = :'ingest_id';

set role ingest;
select public.resolve_draft_entity('north ledger', 'Market platform', null, 'EU');

reset role;
select pg_temp.assert_true(
  name = 'North Ledger'
  and review_status = 'approved'
  and exists (
    select 1 from entity_aliases
    where entity_id = 'a3a30000-0000-4000-8000-00000000000d'
      and alias = 'north ledger'
  ),
  'ingest reuses an approved entity and adds an alias without updating it'
)
from entities
where id = 'a3a30000-0000-4000-8000-00000000000d';

set role ingest;
select pg_temp.expect_error(
  $$update entities set name = 'North Ledger Renamed' where id = 'a3a30000-0000-4000-8000-00000000000d'$$,
  '42501',
  'ingest can update a row only while its review_status is draft',
  'ingest cannot update an approved entity'
);

reset role;

-- Jurisdiction step, on copies of the four production ids.
reset role;
select set_config('request.jwt.claim.sub', '', true);
savepoint jurisdiction_rows;

insert into entities (id, kind, name, jurisdiction, description, review_status)
values (
  '9ec6399f-8f75-4bbe-9948-f9baac6b714d',
  'Jurisdiction',
  'United Kingdom of Great Britain and Northern Ireland',
  'GB',
  'A jurisdiction row.',
  'draft'
);

insert into sources (id, url, url_normalized, title, jurisdiction, review_status) values
  ('a7ebbce9-8627-4d72-b6fb-3bc1f1060336', 'https://example.test/ws3a-s61', 'https://example.test/ws3a-s61', 'S61', 'Global', 'draft'),
  ('9f08de27-e474-415b-add0-b5fe1b428fea', 'https://example.test/ws3a-s62', 'https://example.test/ws3a-s62', 'S62', 'Global', 'draft'),
  ('c772075f-a895-4eee-8cb9-0431c8184711', 'https://example.test/ws3a-s64', 'https://example.test/ws3a-s64', 'S64', 'Global', 'draft');

do $run$
begin
  execute (select body from ws3a_step where name = 'jurisdiction');
end
$run$;

select pg_temp.assert_true(
  (select jurisdiction from entities where id = '9ec6399f-8f75-4bbe-9948-f9baac6b714d') = 'UK'
  and (select count(*) from sources where id in (
    'a7ebbce9-8627-4d72-b6fb-3bc1f1060336',
    '9f08de27-e474-415b-add0-b5fe1b428fea',
    'c772075f-a895-4eee-8cb9-0431c8184711'
  ) and jurisdiction = 'International') = 3
  and (
    select count(*) from entity_review_log
    where entity_id = '9ec6399f-8f75-4bbe-9948-f9baac6b714d'
      and action = 'edited'
      and note = 'Jurisdiction standard: UK not GB (Edoardo, 25 Nov 2026).'
      and actor is null
  ) = 1
  and not exists (
    select 1 from entity_console_edits
    where entity_id = '9ec6399f-8f75-4bbe-9948-f9baac6b714d'
  ),
  'the jurisdiction step rewrites one entity and three sources and logs the note'
);

do $run$
begin
  execute (select body from ws3a_step where name = 'jurisdiction');
end
$run$;

select pg_temp.assert_true(
  (
    select count(*) from entity_review_log
    where entity_id = '9ec6399f-8f75-4bbe-9948-f9baac6b714d'
      and action = 'edited'
      and note = 'Jurisdiction standard: UK not GB (Edoardo, 25 Nov 2026).'
  ) = 1,
  'a second jurisdiction step updates nothing'
);

savepoint jurisdiction_approved;
set local session_replication_role = replica;
update entities
set review_status = 'approved'
where id = '9ec6399f-8f75-4bbe-9948-f9baac6b714d';
set local session_replication_role = origin;

select pg_temp.expect_error(
  (select body from ws3a_step where name = 'jurisdiction'),
  '55000',
  'jurisdiction standard: one of the four rows is already approved',
  'an approved jurisdiction target stops the step'
);

rollback to savepoint jurisdiction_approved;
rollback to savepoint jurisdiction_rows;

-- The 47 ids. Zero present is a no-op. Forty-seven complete rows are approved.
-- Forty-six raises.
do $run$
begin
  execute (select body from ws3a_step where name = 'approve47');
end
$run$;

select pg_temp.assert_true(
  not exists (
    select 1 from entity_review_log
    where note like 'Approved in migration ws3a%'
  ),
  'with none of the 47 ids present, the approval step does nothing'
);

insert into entities (id, kind, name, jurisdiction, description, short_id)
select
  id,
  'Market platform',
  'WS3A listed ' || n,
  'EU',
  'A complete fixture entity on the approval list.',
  'W3A' || lpad(n::text, 2, '0')
from unnest(array[
  '4edd692a-4d6c-4b6f-88fb-221cec459f4b',
  '60af1515-de14-4c87-b1dd-50f3682b02eb',
  '928ee1d6-a498-418d-8c6d-8c0cccdff454',
  '93a044a8-fc91-4917-9f5d-eff88a55c2b9',
  'cc6ce12f-792a-4ac7-bd86-29cc80ac2b1e',
  '0ebee7ac-5623-40e8-a0e1-9d4a600e49ce',
  '62f6f82e-5803-4885-b324-0167a1d8cf51',
  '29cbe7c0-3428-4974-b52f-c88386672171',
  '8fad88fb-47ee-47bc-8342-e71348e2ac29',
  '065c63d3-4666-4736-9b5d-ecfd3f614ddf',
  '197e1a52-7867-455f-a714-5d6da380d0cd',
  '141d561b-c62e-4938-b7bf-a67596e84974',
  'c77abce5-c762-4f4a-9d16-a0c5fbeb2bf0',
  'd33459e1-5818-49e7-ba8b-89247877703b',
  '414141ce-90e6-4dbe-972f-1e943a6d488f',
  '0cc737d8-90e4-40bc-ab62-2780a5cd0691',
  '5fb0c473-d3a9-4ee8-9257-7c29e9c60af7',
  '2923c932-780d-45f9-aef4-6acb8af5cbce',
  '944958de-2d88-4923-9eb9-74ada92f235c',
  '22fc1699-5f5e-45b9-8234-a07bbb318228',
  'df7c433d-e543-442b-997e-a9e23e204fe6',
  'c1403e17-a79b-496f-b8a2-b5f6f3caace3',
  '3ba4d66e-83b7-4de5-8bf6-ef9142db0d86',
  'a6ad9c9d-7ab8-411f-aa60-2346325b8d62',
  '9ae2f951-2016-445c-be40-3dcaa8f3aaa6',
  'd75eaa06-bafc-4f45-9555-2fe1e68c1067',
  'd9cb6001-4cd7-47ea-ab55-98f113a82238',
  '94f4b475-d776-42d3-ae5f-95c500e0eaac',
  '8d92daea-ea8a-4e41-8a22-3502bd524b43',
  '7dffb416-b0b6-43e5-a84c-01fe20d9b7cb',
  'ba01759e-9e7a-4cac-8184-97f81cb989c1',
  '54cf7e80-4d52-4719-96d3-bf4dac226332',
  'f7252b81-3154-4bc9-b139-af626a0bc9e1',
  'b4216bac-0931-49bc-ba18-88db78afbc60',
  '89e1ba59-14b3-4b8b-bda6-50ed16aba7db',
  '993c8c85-a3e8-4026-b859-ee948d73fc2a',
  '344a1618-0265-4596-b40f-f61ff6782d5c',
  'fab7526b-ed20-44b5-9c88-59f184a33207',
  'd1ee1ac6-b60a-4ef0-9a68-71a59229fa72',
  'adb4187d-b189-454f-b808-ea7fe70f8442',
  '083f99f6-ad49-4555-89db-683ac685d353',
  'ee478cf8-22c4-4143-b0a5-5d25421bedb2',
  '55ae51cd-81bd-497c-bd2e-c23dcb452199',
  'a29573bd-fc1d-448b-99c9-e9f46e63d9af',
  '76ad8488-eaaa-4a52-88f1-e5e9c27be9c0',
  '8e449258-81eb-400f-8f91-116a4e57e842',
  'cb3fa9bd-0584-4735-a8a7-118f3ff9aa91'
]::uuid[]) with ordinality as listed(id, n);

do $run$
begin
  execute (select body from ws3a_step where name = 'approve47');
end
$run$;

select pg_temp.assert_true(
  (select count(*) from entities where id = any(array[
    '4edd692a-4d6c-4b6f-88fb-221cec459f4b',
    'cb3fa9bd-0584-4735-a8a7-118f3ff9aa91'
  ]::uuid[]) and review_status = 'approved') = 2
  and (
    select count(*)
    from entities e
    where e.name like 'WS3A listed %'
      and e.review_status = 'approved'
      and e.last_verified_at is not null
  ) = 47
  and (
    select count(*) from entity_review_log
    where action = 'approved'
      and actor is null
      and note = 'Approved in migration ws3a by Edoardo''s decision of 25 Nov 2026: already public on approved claims, complete (description + short ID). Supersedes D9 (#59/PR #85) for these 47 only.'
  ) = 47,
  'the 47 complete rows are approved and the log records the decision'
);

do $run$
begin
  execute (select body from ws3a_step where name = 'approve47');
end
$run$;

select pg_temp.assert_true(
  (
    select count(*) from entity_review_log
    where action = 'approved'
      and note like 'Approved in migration ws3a%'
  ) = 47,
  'a second approval of the 47 changes nothing'
);

savepoint forty_six;
set local session_replication_role = replica;
delete from entities where id = 'cb3fa9bd-0584-4735-a8a7-118f3ff9aa91';
set local session_replication_role = origin;

select pg_temp.expect_error(
  (select body from ws3a_step where name = 'approve47'),
  '55000',
  'entity approval expected 0 or 47 of the listed ids, found 46',
  '46 of the listed ids stops the approval step'
);

rollback to savepoint forty_six;

-- Running the migration twice does not change the map or the reader.
create temp table ws3a_map_before as
select
  (select count(*) from public.map_claims) as claim_rows,
  (
    select count(*) from (
      select from_entity_id as id from public.map_claims
      union
      select to_entity_id from public.map_claims
    ) ids
  ) as entity_rows,
  pg_get_functiondef('reader.map_claim_rows()'::regprocedure) as reader_def;

\ir ../migrations/20261126090000_ws3a_entity_approval.sql
\ir ../migrations/20261126090000_ws3a_entity_approval.sql

select pg_temp.assert_true(
  (select count(*) from public.map_claims) = (select claim_rows from ws3a_map_before)
  and (
    select count(*) from (
      select from_entity_id as id from public.map_claims
      union
      select to_entity_id from public.map_claims
    ) ids
  ) = (select entity_rows from ws3a_map_before)
  and pg_get_functiondef('reader.map_claim_rows()'::regprocedure)
    = (select reader_def from ws3a_map_before)
  and (
    select count(*) from entity_review_log
    where action = 'approved' and note like 'Approved in migration ws3a%'
  ) = 47,
  'running the migration twice leaves the map and the 47 log rows unchanged'
);

rollback;
