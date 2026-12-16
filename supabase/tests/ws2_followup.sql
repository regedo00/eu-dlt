-- Proves the Workstream 2 follow-ups on the local database.
-- An entity merge can repoint an old claim version. Every other edit of that
-- version is still refused. A superseded draft and a version waiting for
-- review get a clear message. Bulk accept skips a suggestion for an old
-- version and still fails the batch when an id is not open. A second run of
-- the migration changes nothing. Rolls back its own rows. Does not connect
-- to the hosted project.

\set ON_ERROR_STOP on

begin;

-- 3A: a claim cannot be approved while either entity is still a draft.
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

insert into admin_users (user_id, role)
values ('f2727272-7272-4272-8272-727272727272', 'admin');

select set_config('request.jwt.claim.sub', 'f2727272-7272-4272-8272-727272727272', true);

insert into entities (id, kind, name) values
  ('f2000000-0000-4000-8000-00000000000a', 'National authority', 'Ws2f Authority'),
  ('f2000000-0000-4000-8000-00000000000b', 'Market platform', 'Ws2f Kept'),
  ('f2000000-0000-4000-8000-0000000000b2', 'Market platform', 'Ws2f Drop');

insert into sources (id, url, url_normalized, title, content_hash, rights_class, publication_date) values
  ('f2b00000-0000-4000-8000-000000000001', 'https://example.test/ws2f-s1', 'https://example.test/ws2f-s1',
   'WS2F S1', repeat('a', 64), 'link_only', '2024-05-14'),
  ('f2b00000-0000-4000-8000-000000000002', 'https://example.test/ws2f-s2', 'https://example.test/ws2f-s2',
   'WS2F S2', repeat('b', 64), 'summary_ok', '2024-06-01');

select promote_source(id)
from sources
where id in ('f2b00000-0000-4000-8000-000000000001', 'f2b00000-0000-4000-8000-000000000002');

-- v1 A -> Drop, and v1 Drop -> A. Both approved. Drop is the entity a merge will remove.
insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body, relationship_date
) values
  (
    'f2c00000-0000-4000-8000-000000000001',
    'ws2f-to',
    1,
    'f2000000-0000-4000-8000-00000000000a',
    'f2000000-0000-4000-8000-0000000000b2',
    'authorised',
    'in_force',
    'Ws2f Authority authorised Ws2f Drop. The abstract is not a quotation.',
    '2024-05-14'
  ),
  (
    'f2c00000-0000-4000-8000-000000000002',
    'ws2f-from',
    1,
    'f2000000-0000-4000-8000-0000000000b2',
    'f2000000-0000-4000-8000-00000000000a',
    'reports on',
    'in_force',
    'Ws2f Drop reports Ws2f Authority. The abstract is not a quotation.',
    '2024-06-01'
  );

insert into claim_sources (claim_id, source_id, quote_or_locator) values
  ('f2c00000-0000-4000-8000-000000000001', 'f2b00000-0000-4000-8000-000000000001', 'Paragraph 1'),
  ('f2c00000-0000-4000-8000-000000000002', 'f2b00000-0000-4000-8000-000000000002', 'Paragraph 2');

select pg_temp.approve_claim_entities('f2c00000-0000-4000-8000-000000000001');
select pg_temp.approve_claim_entities('f2c00000-0000-4000-8000-000000000002');
select promote_claim('f2c00000-0000-4000-8000-000000000001');
select promote_claim('f2c00000-0000-4000-8000-000000000002');

create function pg_temp.make_draft(p_n int, p_from uuid, p_to uuid)
returns uuid
language plpgsql
as $$
declare
  sid uuid;
  cid uuid;
begin
  insert into sources (url, url_normalized, title, content_hash, rights_class, publication_date)
  values (
    'https://example.test/ws2f-draft-' || p_n,
    'https://example.test/ws2f-draft-' || p_n,
    'WS2F draft ' || p_n,
    md5('ws2f-' || p_n::text) || md5('ws2f-' || p_n::text),
    'summary_ok',
    '2024-07-01'
  )
  returning id into sid;

  insert into claims (claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
  values (
    'ws2f-draft-' || p_n,
    1,
    p_from,
    p_to,
    'cites ' || p_n,
    'guidance',
    'Draft ' || p_n || ' text. The abstract is not a quotation.'
  )
  returning id into cid;

  insert into claim_sources (claim_id, source_id, quote_or_locator)
  values (cid, sid, 'Page ' || p_n);
  return cid;
end;
$$;

select pg_temp.make_draft(1, 'f2000000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-0000000000b2');
select pg_temp.make_draft(2, 'f2000000-0000-4000-8000-0000000000b2', 'f2000000-0000-4000-8000-00000000000a');
select pg_temp.make_draft(3, 'f2000000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-0000000000b2');
select pg_temp.make_draft(4, 'f2000000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-0000000000b2');

set role authenticated;

select admin_attach_draft_source(
  (select id from claims where claim_key = 'ws2f-draft-1'),
  'f2c00000-0000-4000-8000-000000000001'
);

select admin_attach_draft_source(
  (select id from claims where claim_key = 'ws2f-draft-2'),
  'f2c00000-0000-4000-8000-000000000002'
);

-- A newer approved version: the old message stays.
select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2f-draft-3'),
    'f2c00000-0000-4000-8000-000000000001'
  ),
  '55000',
  'The existing claim is not the current version.',
  'a newer approved version is not current'
);

reset role;

-- A draft that another claim already supersedes.
insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body, supersedes_claim_id
)
select
  'f2c00000-0000-4000-8000-000000000004',
  'ws2f-superseder',
  1,
  'f2000000-0000-4000-8000-00000000000a',
  'f2000000-0000-4000-8000-00000000000b',
  'cites',
  'guidance',
  'This row points at a draft. The abstract is not a quotation.',
  id
from claims
where claim_key = 'ws2f-draft-4';

set role authenticated;

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2f-draft-4'),
    (select id from claims where claim_key = 'ws2f-to' and version = 2)
  ),
  '55000',
  'Another claim is a newer version of this draft',
  'a superseded draft is refused with a clear message'
);

reset role;


select pg_temp.assert_true(
  exists (select 1 from claims where claim_key = 'ws2f-draft-4'),
  'the refused attach leaves the superseded draft in place'
);


-- A newer draft, made by the reviewer, blocks attach with the waiting message.
insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body, relationship_date
) values (
  'f2c00000-0000-4000-8000-000000000003',
  'ws2f-wait',
  1,
  'f2000000-0000-4000-8000-00000000000a',
  'f2000000-0000-4000-8000-00000000000b',
  'supervises',
  'in_force',
  'Ws2f Authority supervises Ws2f Kept. The abstract is not a quotation.',
  '2024-05-14'
);

insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('f2c00000-0000-4000-8000-000000000003', 'f2b00000-0000-4000-8000-000000000001', 'Paragraph 3');

select pg_temp.approve_claim_entities('f2c00000-0000-4000-8000-000000000003');
select promote_claim('f2c00000-0000-4000-8000-000000000003');

set role reviewer;
select new_claim_version('f2c00000-0000-4000-8000-000000000003');
reset role;

select pg_temp.make_draft(5, 'f2000000-0000-4000-8000-00000000000a', 'f2000000-0000-4000-8000-00000000000b');

set role authenticated;

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2f-draft-5'),
    'f2c00000-0000-4000-8000-000000000003'
  ),
  '55000',
  'A newer version of this claim is waiting for review',
  'a newer draft version is waiting for review'
);

reset role;


-- Merge Drop into Kept. Both versions of both claims must move, and nothing else on them may change.
create temp table ws2f_before as
select
  id, claim_key, review_status, body, relation_label, legal_state,
  relationship_date, published_at, adopted_at, applicable_from, observed_at,
  last_verified_at, version, supersedes_claim_id
from claims
where claim_key in ('ws2f-to', 'ws2f-from');

-- The claims above were approved only after Ws2f Drop was approved.
-- This proof still drops a draft that approved claims already use.
set local session_replication_role = replica;
update entities
set review_status = 'draft', last_verified_at = null
where id = 'f2000000-0000-4000-8000-0000000000b2';
set local session_replication_role = origin;

set role authenticated;

select public.record_maintenance_suggestion(
  'merge',
  'f2000000-0000-4000-8000-0000000000b2',
  'f2000000-0000-4000-8000-00000000000b',
  null,
  null,
  null,
  'Ws2f Drop',
  'Same platform under another name.',
  'test-model'
) as merge_id \gset

select public.accept_maintenance_suggestion(:'merge_id');

reset role;

select pg_temp.assert_true(
  not exists (select 1 from entities where id = 'f2000000-0000-4000-8000-0000000000b2')
  and exists (
    select 1 from entity_aliases
    where entity_id = 'f2000000-0000-4000-8000-00000000000b'
      and alias = 'Ws2f Drop'
  )
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'claims_history_guard') = 'O',
  'the merge drops the duplicate, stores its name, and leaves both guards on'
);

select pg_temp.assert_true(
  (select count(*) from claims c
   join ws2f_before b on b.id = c.id
   where c.review_status is distinct from b.review_status
      or c.body is distinct from b.body
      or c.relation_label is distinct from b.relation_label
      or c.legal_state is distinct from b.legal_state
      or c.relationship_date is distinct from b.relationship_date
      or c.published_at is distinct from b.published_at
      or c.adopted_at is distinct from b.adopted_at
      or c.applicable_from is distinct from b.applicable_from
      or c.observed_at is distinct from b.observed_at
      or c.last_verified_at is distinct from b.last_verified_at
      or c.version is distinct from b.version
      or c.supersedes_claim_id is distinct from b.supersedes_claim_id) = 0
  and (select review_status from claims where id = 'f2c00000-0000-4000-8000-000000000001') = 'approved'
  and (select version from claims where id = 'f2c00000-0000-4000-8000-000000000001') = 1
  and (select supersedes_claim_id from claims where id = 'f2c00000-0000-4000-8000-000000000001') is null
  and (select from_entity_id from claims where claim_key = 'ws2f-to' and version = 1)
      = 'f2000000-0000-4000-8000-00000000000a'
  and (select to_entity_id from claims where claim_key = 'ws2f-to' and version = 1)
      = 'f2000000-0000-4000-8000-00000000000b'
  and (select to_entity_id from claims where claim_key = 'ws2f-to' and version = 2)
      = 'f2000000-0000-4000-8000-00000000000b'
  and (select from_entity_id from claims where claim_key = 'ws2f-from' and version = 1)
      = 'f2000000-0000-4000-8000-00000000000b'
  and (select from_entity_id from claims where claim_key = 'ws2f-from' and version = 2)
      = 'f2000000-0000-4000-8000-00000000000b'
  and (select to_entity_id from claims where claim_key = 'ws2f-from' and version = 1)
      = 'f2000000-0000-4000-8000-00000000000a',
  'both versions now cite the survivor, and the old version keeps its text, dates, and version'
);

select pg_temp.assert_true(
  (select count(*) from claims_current where claim_key = 'ws2f-to') = 1
  and (select version from claims_current where claim_key = 'ws2f-to') = 2
  and (select count(*) from claims_current where claim_key = 'ws2f-from') = 1
  and (select version from claims_current where claim_key = 'ws2f-from') = 2
  and (select count(*) from map_claims where claim_key = 'ws2f-to') = 1
  and (select from_entity_id from map_claims where claim_key = 'ws2f-to')
      = 'f2000000-0000-4000-8000-00000000000a'
  and (select to_entity_id from map_claims where claim_key = 'ws2f-to')
      = 'f2000000-0000-4000-8000-00000000000b'
  and (select from_entity_name from map_claims where claim_key = 'ws2f-to') = 'Ws2f Authority'
  and (select to_entity_name from map_claims where claim_key = 'ws2f-to') = 'Ws2f Kept',
  'claims_current and the map show only the new version, Authority to Kept'
);


-- Every other edit of the old version is still blocked. The review guard is
-- off only here, so the history guard is the check under test.
alter table public.claims disable trigger claims_review_guard;

select pg_temp.expect_error(
  $$update claims set relation_label = 'registers' where id = 'f2c00000-0000-4000-8000-000000000001'$$,
  '55000', 'old version of the claim', 'relation_label on an old version is refused'
);
select pg_temp.expect_error(
  $$update claims set body = 'A different body. The abstract is not a quotation.' where id = 'f2c00000-0000-4000-8000-000000000001'$$,
  '55000', 'old version of the claim', 'body on an old version is refused'
);
select pg_temp.expect_error(
  $$update claims set legal_state = 'guidance' where id = 'f2c00000-0000-4000-8000-000000000001'$$,
  '55000', 'old version of the claim', 'legal_state on an old version is refused'
);
select pg_temp.expect_error(
  $$update claims set relationship_date = '2020' where id = 'f2c00000-0000-4000-8000-000000000001'$$,
  '55000', 'old version of the claim', 'relationship_date on an old version is refused'
);
select pg_temp.expect_error(
  $$update claims set published_at = date '2020-01-01' where id = 'f2c00000-0000-4000-8000-000000000001'$$,
  '55000', 'old version of the claim', 'published_at on an old version is refused'
);
select pg_temp.expect_error(
  $$update claims set last_verified_at = timestamptz '2020-01-01 00:00:00+00' where id = 'f2c00000-0000-4000-8000-000000000001'$$,
  '55000', 'old version of the claim', 'last_verified_at on an old version is refused'
);
select pg_temp.expect_error(
  $$update claims set supersedes_claim_id = (select id from claims where claim_key = 'ws2f-to' and version = 2) where id = 'f2c00000-0000-4000-8000-000000000001'$$,
  '55000', 'old version of the claim', 'supersedes_claim_id on an old version is refused'
);
select pg_temp.expect_error(
  $$update claims set from_entity_id = 'f2000000-0000-4000-8000-00000000000b', body = 'Changed with the entity. The abstract is not a quotation.' where id = 'f2c00000-0000-4000-8000-000000000001'$$,
  '55000', 'old version of the claim', 'an entity change that also edits the body is refused'
);

alter table public.claims enable trigger claims_review_guard;

select pg_temp.assert_true(
  (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O'
  and (select relation_label from claims where id = 'f2c00000-0000-4000-8000-000000000001') = 'authorised'
  and (select body from claims where id = 'f2c00000-0000-4000-8000-000000000001')
      = 'Ws2f Authority authorised Ws2f Drop. The abstract is not a quotation.',
  'the refused edits changed nothing, and the review guard is back on'
);

set role authenticated;

select pg_temp.expect_error(
  $$select admin_edit_confirmed(p_target => 'claim', p_id => 'f2c00000-0000-4000-8000-000000000001', p_relation => 'registered')$$,
  '55000',
  'old version of the claim',
  'admin_edit_confirmed on an old version is refused'
);

select admin_reject_claim('f2c00000-0000-4000-8000-000000000001');

reset role;

select pg_temp.assert_true(
  (select review_status from claims where id = 'f2c00000-0000-4000-8000-000000000001') = 'rejected'
  and (select relation_label from claims where id = 'f2c00000-0000-4000-8000-000000000001') = 'authorised'
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O',
  'rejecting the old version still works and changes only its review status'
);


-- Bulk accept: one current suggestion, one for the old version.
insert into confirmed_relation_suggestions (id, claim_id, proposed_value, reason, model_id) values
  (
    'f2d00000-0000-4000-8000-000000000001',
    (select id from claims where claim_key = 'ws2f-from' and version = 2),
    'settles cash',
    'Current version.',
    'test-model'
  ),
  (
    'f2d00000-0000-4000-8000-000000000002',
    'f2c00000-0000-4000-8000-000000000002',
    'registers',
    'Old version.',
    'test-model'
  );

select pg_temp.assert_true(
  public.accept_confirmed_relation_suggestions(array[
    'f2d00000-0000-4000-8000-000000000001',
    'f2d00000-0000-4000-8000-000000000002'
  ]::uuid[]) = 1,
  'bulk accept returns 1 when one suggestion is for an old version'
);

select pg_temp.assert_true(
  (select status from confirmed_relation_suggestions where id = 'f2d00000-0000-4000-8000-000000000001') = 'accepted'
  and (select status from confirmed_relation_suggestions where id = 'f2d00000-0000-4000-8000-000000000002') = 'open'
  and (select relation_label from claims where claim_key = 'ws2f-from' and version = 2) = 'settles cash'
  and (select relation_label from claims where id = 'f2c00000-0000-4000-8000-000000000002') = 'reports on',
  'the current suggestion is accepted and the old one is left open, with its label unchanged'
);

select pg_temp.expect_error(
  $$select public.accept_confirmed_relation_suggestions(array[
      'f2d00000-0000-4000-8000-000000000001',
      'f2d00000-0000-4000-8000-000000000002'
    ]::uuid[])$$,
  '55000',
  'suggestion is not open',
  'a batch with a closed id still fails'
);

select pg_temp.assert_true(
  (select status from confirmed_relation_suggestions where id = 'f2d00000-0000-4000-8000-000000000002') = 'open'
  and (select relation_label from claims where id = 'f2c00000-0000-4000-8000-000000000002') = 'reports on',
  'the failed batch leaves the old suggestion open'
);


-- A second run writes no row and leaves the functions, grants, and triggers.
create temp table ws2f_rows_before as
select 'claims' as t, to_jsonb(c) as row from claims c
union all
select 'claim_sources', to_jsonb(cs) from claim_sources cs
union all
select 'sources', to_jsonb(s) from sources s
union all
select 'confirmed_relation_suggestions', to_jsonb(r) from confirmed_relation_suggestions r
union all
select 'maintenance_suggestions', to_jsonb(m) from maintenance_suggestions m;

create temp table ws2f_fns_before as
select p.oid::regprocedure::text as fn, pg_get_functiondef(p.oid) as def, p.proacl::text as acl
from pg_proc p
where p.oid in (
  'public.guard_claim_history()'::regprocedure,
  'public.admin_attach_draft_source(uuid, uuid)'::regprocedure,
  'public.accept_confirmed_relation_suggestions(uuid[])'::regprocedure,
  'public.accept_confirmed_relation_suggestion(uuid)'::regprocedure
);

\ir ../migrations/20261125090000_ws2_followup_history_guard.sql

create temp table ws2f_rows_after as
select 'claims' as t, to_jsonb(c) as row from claims c
union all
select 'claim_sources', to_jsonb(cs) from claim_sources cs
union all
select 'sources', to_jsonb(s) from sources s
union all
select 'confirmed_relation_suggestions', to_jsonb(r) from confirmed_relation_suggestions r
union all
select 'maintenance_suggestions', to_jsonb(m) from maintenance_suggestions m;

select pg_temp.assert_true(
  not exists (select * from ws2f_rows_before except all select * from ws2f_rows_after)
  and not exists (select * from ws2f_rows_after except all select * from ws2f_rows_before),
  'a second run of the migration writes no row'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from ws2f_fns_before b
    join pg_proc p on p.oid = b.fn::regprocedure
    where pg_get_functiondef(p.oid) is distinct from b.def
       or p.proacl::text is distinct from b.acl
  )
  and (select count(*) from ws2f_fns_before) = 4,
  'a second run leaves the four function definitions and their grants the same'
);

select pg_temp.assert_true(
  (
    select count(*)
    from pg_trigger
    where tgname in (
      'claim_sources_guard', 'claims_approve_defaults', 'claims_history_guard',
      'claims_review_guard', 'claims_review_require_date',
      'sources_review_guard', 'sources_review_require_date'
    )
    and tgenabled = 'O'
  ) = 7
  and (
    select count(*)
    from pg_trigger
    where tgrelid = 'public.claims'::regclass
      and not tgisinternal
  ) = 4,
  'the seven named triggers are still enabled, and claims has no new trigger'
);

select pg_temp.assert_true(
  p.prosecdef
  and p.proconfig::text like '%search_path=pg_catalog, public%'
  and has_function_privilege('authenticated', p.oid, 'execute')
  and not has_function_privilege('anon', p.oid, 'execute'),
  'attach and bulk accept stay security definer for authenticated only'
)
from pg_proc p
where p.proname in ('admin_attach_draft_source', 'accept_confirmed_relation_suggestions')
  and p.pronamespace = 'public'::regnamespace;

select pg_temp.assert_true(
  (select count(*) from pg_proc p
   where p.proname in ('admin_attach_draft_source', 'accept_confirmed_relation_suggestions')
     and p.pronamespace = 'public'::regnamespace) = 2,
  'the privilege check covered both functions'
);

select pg_temp.assert_true(
  p.prosecdef
  and p.proconfig::text like '%search_path=pg_catalog, public%'
  and not has_function_privilege('authenticated', p.oid, 'execute')
  and not has_function_privilege('anon', p.oid, 'execute'),
  'the history guard stays security definer and is not granted to authenticated or anon'
)
from pg_proc p
where p.oid = 'public.guard_claim_history()'::regprocedure;

select pg_temp.assert_true(
  pg_get_functiondef('public.guard_claim_history()'::regprocedure) like '%from_entity_id%to_entity_id%'
  and pg_get_functiondef('public.admin_attach_draft_source(uuid,uuid)'::regprocedure) like '%newer version of this draft%'
  and pg_get_functiondef('public.admin_attach_draft_source(uuid,uuid)'::regprocedure) like '%waiting for review%'
  and pg_get_functiondef('public.accept_confirmed_relation_suggestions(uuid[])'::regprocedure) like '%newer.review_status = ''approved''%',
  'the three function bodies contain the new rules'
);

rollback;
