-- Proves admin_new_claim_version and that claims_current and map_claims stay
-- stable while a draft version is open. Rolls back its own rows.

\set ON_ERROR_STOP on

begin;

create function pg_temp.approve_claim_entities(p_claim_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.entities e
  set
    description = coalesce(nullif(btrim(e.description), ''), 'A fixture entity.'),
    jurisdiction = case
      when e.jurisdiction is null or btrim(e.jurisdiction) = '' then 'EU'
      else regexp_replace(
        regexp_replace(e.jurisdiction, '(^| / )GB( / |$)', '\1UK\2', 'g'),
        '(^| / )Global( / |$)',
        '\1International\2',
        'g'
      )
    end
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

select pg_temp.assert_true(
  p.prosecdef
  and p.proconfig::text like '%search_path=pg_catalog, public%'
  and has_function_privilege('authenticated', p.oid, 'execute')
  and not has_function_privilege('anon', p.oid, 'execute'),
  'admin_new_claim_version is security definer, fixed search_path, executable by authenticated, not by anon'
)
from pg_proc p
where p.oid = 'public.admin_new_claim_version(uuid)'::regprocedure;

insert into entities (id, kind, name, description, jurisdiction) values
  ('a1a1a1a1-0000-4000-8000-00000000000a', 'National authority', 'ANV Entity A', 'Fixture A.', 'EU'),
  ('a1a1a1a1-0000-4000-8000-00000000000b', 'Market platform', 'ANV Entity B', 'Fixture B.', 'EU');

update entities set review_status = 'approved'
where id in ('a1a1a1a1-0000-4000-8000-00000000000a', 'a1a1a1a1-0000-4000-8000-00000000000b');

insert into sources (id, url, url_normalized, title, content_hash, rights_class, publication_date) values
  ('b1b1b1b1-0000-4000-8000-000000000001', 'https://example.test/anv-s1', 'https://example.test/anv-s1',
   'ANV S1', repeat('a', 64), 'link_only', '2026-10-09'),
  ('b1b1b1b1-0000-4000-8000-000000000002', 'https://example.test/anv-s2', 'https://example.test/anv-s2',
   'ANV S2', repeat('b', 64), 'summary_ok', '2026-10-05');

select promote_source(id) from sources where url like 'https://example.test/anv-s%';

insert into claims (
  id,
  claim_key,
  version,
  from_entity_id,
  to_entity_id,
  relation_label,
  legal_state,
  body,
  published_at,
  adopted_at,
  applicable_from,
  observed_at,
  relationship_date
) values (
  'c1c1c1c1-0000-4000-8000-000000000001',
  'anv-main',
  1,
  'a1a1a1a1-0000-4000-8000-00000000000a',
  'a1a1a1a1-0000-4000-8000-00000000000b',
  'supervises',
  'in_force',
  'ANV A supervises ANV B. The abstract is not a quotation.',
  date '2024-01-15',
  date '2024-02-01',
  date '2024-03-01',
  date '2024-04-01',
  '2024-01'
);

insert into claim_sources (claim_id, source_id, quote_or_locator) values
  ('c1c1c1c1-0000-4000-8000-000000000001', 'b1b1b1b1-0000-4000-8000-000000000001', 'Paragraph 1'),
  ('c1c1c1c1-0000-4000-8000-000000000001', 'b1b1b1b1-0000-4000-8000-000000000002', 'Section 2');

select pg_temp.approve_claim_entities('c1c1c1c1-0000-4000-8000-000000000001');
select promote_claim('c1c1c1c1-0000-4000-8000-000000000001');

-- Extra claims for status guards (not approved).
insert into claims (id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body, review_status)
values
  ('c1c1c1c1-0000-4000-8000-0000000000a1', 'anv-draft-only', 1,
   'a1a1a1a1-0000-4000-8000-00000000000a', 'a1a1a1a1-0000-4000-8000-00000000000b',
   'drafts', 'guidance', 'Draft row.', 'draft'),
  ('c1c1c1c1-0000-4000-8000-0000000000b1', 'anv-needs-only', 1,
   'a1a1a1a1-0000-4000-8000-00000000000a', 'a1a1a1a1-0000-4000-8000-00000000000b',
   'reviews', 'guidance', 'Needs review row.', 'needs_review'),
  ('c1c1c1c1-0000-4000-8000-0000000000c1', 'anv-rejected-only', 1,
   'a1a1a1a1-0000-4000-8000-00000000000a', 'a1a1a1a1-0000-4000-8000-00000000000b',
   'rejects', 'guidance', 'Rejected row.', 'rejected');

insert into admin_users (user_id, role) values
  ('72727272-7272-4272-8272-727272727272', 'admin');

create temp table anv_guard_md5_before as
select p.proname, md5(p.prosrc) as body_md5
from pg_proc p
where p.oid in (
  'public.guard_reviewed_row()'::regprocedure,
  'public.guard_claim_history()'::regprocedure,
  'public.guard_claim_sources()'::regprocedure
);

create temp table anv_sources_hash_before as
select id, md5(to_jsonb(s)::text) as row_md5
from sources s
where id in (
  'b1b1b1b1-0000-4000-8000-000000000001',
  'b1b1b1b1-0000-4000-8000-000000000002'
);

create temp table anv_v1_md5_before as
select md5(to_jsonb(c)::text) as row_md5
from claims c
where id = 'c1c1c1c1-0000-4000-8000-000000000001';

grant select on
  anv_v1_md5_before,
  anv_sources_hash_before,
  anv_guard_md5_before
to authenticated;

create temp table anv_map_counts_before as
select
  (select count(*) from claims_current) as claims_current,
  (select count(*) from map_claims) as map_claims;
grant select on anv_map_counts_before to authenticated;

select set_config('request.jwt.claim.sub', '79797979-7979-4979-8979-797979797979', true);
set role authenticated;

select pg_temp.expect_error(
  $$select admin_new_claim_version('c1c1c1c1-0000-4000-8000-000000000001')$$,
  '42501',
  'admin role required',
  'a signed-in user who is not an admin is refused'
);

reset role;

select pg_temp.assert_true(
  not has_function_privilege('anon', 'public.admin_new_claim_version(uuid)', 'execute'),
  'anon cannot execute admin_new_claim_version'
);

select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

select pg_temp.expect_error(
  $$select admin_new_claim_version('11111111-1111-4111-8111-111111111111')$$,
  'P0002',
  'The claim was not found.',
  'an unknown id is refused'
);

select pg_temp.expect_error(
  $$select admin_new_claim_version('c1c1c1c1-0000-4000-8000-0000000000a1')$$,
  '55000',
  'Only a confirmed claim can get a new version.',
  'a draft claim is refused'
);

select pg_temp.expect_error(
  $$select admin_new_claim_version('c1c1c1c1-0000-4000-8000-0000000000b1')$$,
  '55000',
  'Only a confirmed claim can get a new version.',
  'a needs_review claim is refused'
);

select pg_temp.expect_error(
  $$select admin_new_claim_version('c1c1c1c1-0000-4000-8000-0000000000c1')$$,
  '55000',
  'Only a confirmed claim can get a new version.',
  'a rejected claim is refused'
);

select admin_new_claim_version('c1c1c1c1-0000-4000-8000-000000000001');

select pg_temp.assert_true(
  claim_key = 'anv-main'
  and version = 2
  and review_status = 'draft'
  and last_verified_at is null
  and supersedes_claim_id = 'c1c1c1c1-0000-4000-8000-000000000001'
  and body_ai_suggested is false
  and from_entity_id = 'a1a1a1a1-0000-4000-8000-00000000000a'
  and to_entity_id = 'a1a1a1a1-0000-4000-8000-00000000000b'
  and relation_label = 'supervises'
  and legal_state = 'in_force'
  and body = 'ANV A supervises ANV B. The abstract is not a quotation.'
  and published_at = date '2024-01-15'
  and adopted_at = date '2024-02-01'
  and applicable_from = date '2024-03-01'
  and observed_at = date '2024-04-01'
  and relationship_date = '2024-01',
  'happy path copies every field onto the draft version'
)
from claims
where claim_key = 'anv-main' and version = 2;

select pg_temp.assert_true(
  (select count(*) from claim_sources where claim_id = (
    select id from claims where claim_key = 'anv-main' and version = 2
  )) = 2
  and not exists (
    select 1
    from (
      select source_id, quote_or_locator from claim_sources where claim_id = 'c1c1c1c1-0000-4000-8000-000000000001'
      except
      select source_id, quote_or_locator from claim_sources where claim_id = (
        select id from claims where claim_key = 'anv-main' and version = 2
      )
    ) diff
  ),
  'v2 copies the same source links as v1'
);

select pg_temp.assert_true(
  (select row_md5 from anv_v1_md5_before)
    = (select md5(to_jsonb(c)::text) from claims c where id = 'c1c1c1c1-0000-4000-8000-000000000001'),
  'v1 row is unchanged after starting v2'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from anv_sources_hash_before b
    join sources s on s.id = b.id
    where md5(to_jsonb(s)::text) is distinct from b.row_md5
  ),
  'no source row changed'
);

select pg_temp.expect_error(
  $$select admin_new_claim_version('c1c1c1c1-0000-4000-8000-000000000001')$$,
  '55000',
  'already open',
  'a second call on v1 is refused while v2 is open'
);

reset role;
update claims set review_status = 'needs_review'
where claim_key = 'anv-main' and version = 2;
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

select pg_temp.expect_error(
  $$select admin_new_claim_version('c1c1c1c1-0000-4000-8000-000000000001')$$,
  '55000',
  'already open',
  'needs_review v2 also blocks another new version'
);

reset role;
update claims set review_status = 'draft'
where claim_key = 'anv-main' and version = 2;
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

reset role;
select pg_temp.assert_true(
  (select count(*) from claims_current where claim_key = 'anv-main') = 1
  and (select id from claims_current where claim_key = 'anv-main')
    = 'c1c1c1c1-0000-4000-8000-000000000001',
  'claims_current still returns v1 while v2 is an open draft'
);

select pg_temp.assert_true(
  (select claims_current from anv_map_counts_before) = (select count(*) from claims_current)
  and (select map_claims from anv_map_counts_before) = (select count(*) from map_claims),
  'claims_current and map_claims counts are unchanged with open draft v2'
);
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

reset role;
insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body, review_status
) values (
  'd1d1d1d1-0000-4000-8000-000000000001',
  'anv-attach-draft',
  1,
  'a1a1a1a1-0000-4000-8000-00000000000a',
  'a1a1a1a1-0000-4000-8000-00000000000b',
  'cites',
  'guidance',
  'Attach draft with one source.',
  'draft'
);
insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('d1d1d1d1-0000-4000-8000-000000000001', 'b1b1b1b1-0000-4000-8000-000000000002', 'Paragraph 9');
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    'd1d1d1d1-0000-4000-8000-000000000001',
    'c1c1c1c1-0000-4000-8000-000000000001'
  ),
  '55000',
  'waiting for review',
  'admin_attach_draft_source on v1 is refused while v2 is open'
);

select admin_delete_draft(id)
from claims
where claim_key = 'anv-main' and version = 2;

select pg_temp.assert_true(
  not exists (select 1 from claims where claim_key = 'anv-main' and version = 2),
  'admin_delete_draft removes the open draft'
);

reset role;
select pg_temp.assert_true(
  (select id from claims_current where claim_key = 'anv-main')
    = 'c1c1c1c1-0000-4000-8000-000000000001',
  'after delete draft, v1 is current again'
);
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

select admin_new_claim_version('c1c1c1c1-0000-4000-8000-000000000001');

reset role;
update claims
set body = 'ANV A supervises ANV B. Revised abstract for version 2.'
where claim_key = 'anv-main' and version = 2;

select pg_temp.approve_claim_entities(id)
from claims
where claim_key = 'anv-main' and version = 2;
select promote_claim(id)
from claims
where claim_key = 'anv-main' and version = 2;
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

reset role;
select pg_temp.assert_true(
  (select id from claims_current where claim_key = 'anv-main')
    = (select id from claims where claim_key = 'anv-main' and version = 2),
  'claims_current returns v2 only after promote'
);

select pg_temp.assert_true(
  (select claims_current from anv_map_counts_before) = (select count(*) from claims_current)
  and (select map_claims from anv_map_counts_before) = (select count(*) from map_claims),
  'counts of claims_current and map_claims stay the same after promote'
);

select pg_temp.assert_true(
  (select body from map_claims where claim_key = 'anv-main')
    = 'ANV A supervises ANV B. Revised abstract for version 2.',
  'map_claims shows v2 body once'
);
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

select pg_temp.assert_true(
  (select review_status from claims where id = 'c1c1c1c1-0000-4000-8000-000000000001') = 'approved',
  'v1 stays approved as history'
);

reset role;
select pg_temp.expect_error(
  format(
    'update claims set body = %L where id = %L',
    'edited in place',
    'c1c1c1c1-0000-4000-8000-000000000001'
  ),
  '55000',
  'Edit the current version',
  'guard_claim_history blocks editing v1 after v2 is approved'
);
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

select pg_temp.expect_error(
  $$select admin_new_claim_version('c1c1c1c1-0000-4000-8000-000000000001')$$,
  '55000',
  'Start a new version from the current one',
  'starting from v1 after v2 is approved is refused'
);

select admin_new_claim_version(id)
from claims
where claim_key = 'anv-main' and version = 2;

select pg_temp.assert_true(
  exists (select 1 from claims where claim_key = 'anv-main' and version = 3 and review_status = 'draft'),
  'admin_new_claim_version on the current approved v2 starts v3'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from pg_trigger t
    where t.tgrelid in ('public.claims'::regclass, 'public.claim_sources'::regclass, 'public.sources'::regclass)
      and not t.tgisinternal
      and t.tgenabled is distinct from 'O'
  ),
  'every user trigger on claims, claim_sources, and sources stays enabled'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from anv_guard_md5_before b
    join pg_proc p on p.proname = b.proname
    where p.oid in (
      'public.guard_reviewed_row()'::regprocedure,
      'public.guard_claim_history()'::regprocedure,
      'public.guard_claim_sources()'::regprocedure
    )
    and md5(p.prosrc) is distinct from b.body_md5
  ),
  'guard_reviewed_row, guard_claim_history, and guard_claim_sources are unchanged'
);

-- Rejected higher version does not block a new draft on another claim_key row.
reset role;
insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
) values (
  'c1c1c1c1-0000-4000-8000-000000000099',
  'anv-reject-skip',
  1,
  'a1a1a1a1-0000-4000-8000-00000000000a',
  'a1a1a1a1-0000-4000-8000-00000000000b',
  'lists',
  'guidance',
  'Reject skip fixture.'
);
insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('c1c1c1c1-0000-4000-8000-000000000099', 'b1b1b1b1-0000-4000-8000-000000000001', 'Paragraph 1');
select pg_temp.approve_claim_entities('c1c1c1c1-0000-4000-8000-000000000099');
select promote_claim('c1c1c1c1-0000-4000-8000-000000000099');
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;
select admin_new_claim_version('c1c1c1c1-0000-4000-8000-000000000099');
reset role;
update claims set review_status = 'rejected'
where claim_key = 'anv-reject-skip' and version = 2;
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;
select admin_new_claim_version('c1c1c1c1-0000-4000-8000-000000000099');
select pg_temp.assert_true(
  (select max(version) from claims where claim_key = 'anv-reject-skip' and review_status = 'draft') = 3,
  'a rejected higher version does not block; the next draft is max(version)+1'
);

reset role;

\ir ../migrations/20261209100000_admin_new_claim_version.sql

select pg_temp.assert_true(
  pg_get_functiondef('public.admin_new_claim_version(uuid)'::regprocedure) like '%admin_new_claim_version%',
  'a second run of the migration reapplies the function without error'
);

rollback;