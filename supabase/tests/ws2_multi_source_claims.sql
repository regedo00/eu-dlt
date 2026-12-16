-- Proves Workstream 2, part A on the local database: an open draft's source
-- can be added to an approved claim about the same two entities. That makes
-- version 2 of the claim with the old and the new source, approves it, keeps
-- version 1 as history, and removes the draft. Each guard of
-- admin_attach_draft_source raises, approve needs a locator on every link,
-- and a second run of the migration changes nothing. Rolls back its own
-- rows. Does not connect to the hosted project.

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

-- Fails unless p_sql raises p_state with a message containing p_text.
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
  and has_function_privilege('authenticated', p.oid, 'execute')
  and not has_function_privilege('anon', p.oid, 'execute'),
  'admin_attach_draft_source is security definer, callable by authenticated, not by anon'
)
from pg_proc p
where p.oid = 'public.admin_attach_draft_source(uuid, uuid)'::regprocedure;


-- Fixture: three entities, two approved dated sources, one approved claim
-- A -> B citing the first source.

insert into entities (id, kind, name) values
  ('a2a2a2a2-0000-4000-8000-00000000000a', 'National authority', 'WS2 A'),
  ('a2a2a2a2-0000-4000-8000-00000000000b', 'Market platform', 'WS2 B'),
  ('a2a2a2a2-0000-4000-8000-00000000000c', 'Issuer', 'WS2 C');

insert into sources (id, url, url_normalized, title, content_hash, rights_class, publication_date) values
  ('b2b2b2b2-0000-4000-8000-000000000001', 'https://example.test/ws2-s1', 'https://example.test/ws2-s1',
   'WS2 S1', repeat('1', 64), 'link_only', '2026-10-09'),
  ('b2b2b2b2-0000-4000-8000-000000000002', 'https://example.test/ws2-s2', 'https://example.test/ws2-s2',
   'WS2 S2', repeat('2', 64), 'summary_ok', '2026-10-05');

select promote_source(id) from sources where url in ('https://example.test/ws2-s1', 'https://example.test/ws2-s2');

insert into claims (id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
values (
  'c2c2c2c2-0000-4000-8000-000000000001',
  'ws2-target',
  1,
  'a2a2a2a2-0000-4000-8000-00000000000a',
  'a2a2a2a2-0000-4000-8000-00000000000b',
  'authorised',
  'in_force',
  'WS2 A authorised WS2 B. The abstract is not a quotation.'
);

insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('c2c2c2c2-0000-4000-8000-000000000001', 'b2b2b2b2-0000-4000-8000-000000000001', 'Paragraph 1');

select pg_temp.approve_claim_entities('c2c2c2c2-0000-4000-8000-000000000001');
select promote_claim('c2c2c2c2-0000-4000-8000-000000000001');

select pg_temp.assert_true(
  review_status = 'approved' and published_at = date '2026-10-09',
  'the target claim is approved and took its date from its source'
)
from claims
where id = 'c2c2c2c2-0000-4000-8000-000000000001';

-- Helper: one draft claim with one draft source. p_date may be null.
create function pg_temp.make_draft(
  p_n int,
  p_from uuid,
  p_to uuid,
  p_date text,
  p_status text default 'draft'
)
returns uuid
language plpgsql
as $$
declare
  sid uuid;
  cid uuid;
begin
  insert into sources (url, url_normalized, title, content_hash, rights_class, publication_date)
  values (
    'https://example.test/ws2-draft-' || p_n,
    'https://example.test/ws2-draft-' || p_n,
    'WS2 draft ' || p_n,
    md5(p_n::text) || md5(p_n::text),
    'summary_ok',
    p_date
  )
  returning id into sid;
  if p_status <> 'draft' then
    update sources set review_status = p_status::review_status where id = sid;
  end if;
  insert into claims (claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
  values (
    'ws2-draft-' || p_n,
    1,
    p_from,
    p_to,
    'reports on ' || p_n,
    'guidance',
    'Draft ' || p_n || ' text. The abstract is not a quotation.'
  )
  returning id into cid;
  insert into claim_sources (claim_id, source_id, quote_or_locator)
  values (cid, sid, 'Page ' || p_n);
  return cid;
end;
$$;

select pg_temp.make_draft(1, 'a2a2a2a2-0000-4000-8000-00000000000a', 'a2a2a2a2-0000-4000-8000-00000000000b', '2026-10-22');
select pg_temp.make_draft(2, 'a2a2a2a2-0000-4000-8000-00000000000a', 'a2a2a2a2-0000-4000-8000-00000000000c', '2026-10-22');
select pg_temp.make_draft(3, 'a2a2a2a2-0000-4000-8000-00000000000a', 'a2a2a2a2-0000-4000-8000-00000000000b', null);
select pg_temp.make_draft(4, 'a2a2a2a2-0000-4000-8000-00000000000a', 'a2a2a2a2-0000-4000-8000-00000000000b', '2026-10-22', 'rejected');
select pg_temp.make_draft(5, 'a2a2a2a2-0000-4000-8000-00000000000b', 'a2a2a2a2-0000-4000-8000-00000000000a', '2026-10-22');

-- Draft 6 cites S1, which the target already cites.
insert into claims (id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
values (
  'c2c2c2c2-0000-4000-8000-000000000006',
  'ws2-draft-6',
  1,
  'a2a2a2a2-0000-4000-8000-00000000000a',
  'a2a2a2a2-0000-4000-8000-00000000000b',
  'cites the same page',
  'guidance',
  'Draft 6 text. The abstract is not a quotation.'
);
insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('c2c2c2c2-0000-4000-8000-000000000006', 'b2b2b2b2-0000-4000-8000-000000000001', 'Paragraph 9');

-- Draft 7 has two sources.
select pg_temp.make_draft(7, 'a2a2a2a2-0000-4000-8000-00000000000a', 'a2a2a2a2-0000-4000-8000-00000000000b', '2026-10-22');
insert into claim_sources (claim_id, source_id, quote_or_locator)
select c.id, 'b2b2b2b2-0000-4000-8000-000000000002', 'Paragraph 7'
from claims c where c.claim_key = 'ws2-draft-7';

-- Draft 8 has a blank locator.
select pg_temp.make_draft(8, 'a2a2a2a2-0000-4000-8000-00000000000a', 'a2a2a2a2-0000-4000-8000-00000000000b', '2026-10-22');
update claim_sources set quote_or_locator = '  '
where claim_id = (select id from claims where claim_key = 'ws2-draft-8');

-- A second approved claim A -> B with an open draft version 2 above it.
insert into claims (id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
values (
  'c2c2c2c2-0000-4000-8000-000000000002',
  'ws2-old',
  1,
  'a2a2a2a2-0000-4000-8000-00000000000a',
  'a2a2a2a2-0000-4000-8000-00000000000b',
  'supervises',
  'in_force',
  'WS2 A supervises WS2 B. The abstract is not a quotation.'
);
insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('c2c2c2c2-0000-4000-8000-000000000002', 'b2b2b2b2-0000-4000-8000-000000000002', 'Paragraph 2');
select pg_temp.approve_claim_entities('c2c2c2c2-0000-4000-8000-000000000002');
select promote_claim('c2c2c2c2-0000-4000-8000-000000000002');
select new_claim_version('c2c2c2c2-0000-4000-8000-000000000002');

insert into admin_users (user_id, role) values
  ('72727272-7272-4272-8272-727272727272', 'admin');

create temp table ws2_counts_before as
select
  (select count(*) from claims) as claims,
  (select count(*) from claim_sources) as links,
  (select count(*) from sources where review_status = 'approved') as approved_sources;

grant select on ws2_counts_before to authenticated;


-- Guards. Each failed call rolls back to where it started.

select set_config('request.jwt.claim.sub', '79797979-7979-4979-8979-797979797979', true);
set role authenticated;

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-1'),
    'c2c2c2c2-0000-4000-8000-000000000001'
  ),
  '42501',
  'admin role required',
  'a signed-in user who is not an admin is refused'
);

reset role;
select set_config('request.jwt.claim.sub', '72727272-7272-4272-8272-727272727272', true);
set role authenticated;

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-2'),
    'c2c2c2c2-0000-4000-8000-000000000001'
  ),
  '55000',
  'not about the same two entities',
  'a draft about a different to-entity is refused'
);

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-5'),
    'c2c2c2c2-0000-4000-8000-000000000001'
  ),
  '55000',
  'not about the same two entities',
  'a draft about the same pair in the other direction is refused'
);

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-1'),
    'c2c2c2c2-0000-4000-8000-000000000002'
  ),
  '55000',
  'waiting for review',
  'a target with a newer draft version is refused'
);

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-1'),
    (select id from claims where claim_key = 'ws2-draft-2')
  ),
  '55000',
  'not approved',
  'a target that is not approved is refused'
);

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-3'),
    'c2c2c2c2-0000-4000-8000-000000000001'
  ),
  '55000',
  'The source has no publication date',
  'a new source with no publication date is refused'
);

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-4'),
    'c2c2c2c2-0000-4000-8000-000000000001'
  ),
  '55000',
  'rejected',
  'a rejected source is refused'
);

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    'c2c2c2c2-0000-4000-8000-000000000006',
    'c2c2c2c2-0000-4000-8000-000000000001'
  ),
  '55000',
  'already cites this source',
  'a source the target already cites is refused'
);

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-7'),
    'c2c2c2c2-0000-4000-8000-000000000001'
  ),
  '55000',
  'exactly one source',
  'a draft with two sources is refused'
);

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-8'),
    'c2c2c2c2-0000-4000-8000-000000000001'
  ),
  '55000',
  'Set the locator',
  'a draft with a blank locator is refused'
);

reset role;

select pg_temp.assert_true(
  (select count(*) from claims) = b.claims
  and (select count(*) from claim_sources) = b.links
  and (select count(*) from sources where review_status = 'approved') = b.approved_sources
  and (select review_status from sources where url = 'https://example.test/ws2-draft-3') = 'draft',
  'refused calls leave every row as it was'
)
from ws2_counts_before b;


-- Happy path: draft 1 is added to the target. An open relation suggestion on
-- the target and an open maintenance suggestion on the draft exist first.

insert into confirmed_relation_suggestions (claim_id, proposed_value, reason, model_id)
values ('c2c2c2c2-0000-4000-8000-000000000001', 'licensed', 'Shorter verb.', 'test-model');

insert into maintenance_suggestions (job, claim_id, proposed_value, reason, model_id)
select 'relation', id, 'reports', 'Shorter verb.', 'test-model'
from claims where claim_key = 'ws2-draft-1';

set role authenticated;

select admin_attach_draft_source(
  (select id from claims where claim_key = 'ws2-draft-1'),
  'c2c2c2c2-0000-4000-8000-000000000001'
);

reset role;

select pg_temp.assert_true(
  v2.review_status = 'approved'
  and v2.version = 2
  and v2.supersedes_claim_id = v1.id
  and v2.last_verified_at is not null
  and v2.from_entity_id = v1.from_entity_id
  and v2.to_entity_id = v1.to_entity_id
  and v2.relation_label = v1.relation_label
  and v2.legal_state = v1.legal_state
  and v2.body = v1.body
  and v2.published_at = v1.published_at
  and v2.relationship_date is not distinct from v1.relationship_date
  and v1.review_status = 'approved',
  'version 2 is approved, supersedes version 1, keeps its wording and dates; version 1 stays approved'
)
from claims v1
join claims v2 on v2.claim_key = v1.claim_key and v2.version = 2
where v1.id = 'c2c2c2c2-0000-4000-8000-000000000001';

select pg_temp.assert_true(
  array(
    select s.url || ' ' || cs.quote_or_locator
    from claim_sources cs
    join claims c on c.id = cs.claim_id
    join sources s on s.id = cs.source_id
    where c.claim_key = 'ws2-target' and c.version = 2
    order by s.url
  ) = array['https://example.test/ws2-draft-1 Page 1', 'https://example.test/ws2-s1 Paragraph 1']
  and array(
    select s.url
    from claim_sources cs
    join sources s on s.id = cs.source_id
    where cs.claim_id = 'c2c2c2c2-0000-4000-8000-000000000001'
  ) = array['https://example.test/ws2-s1'],
  'version 2 cites the old source and the new one with their locators; version 1 keeps its one link'
);

select pg_temp.assert_true(
  not exists (select 1 from claims where claim_key = 'ws2-draft-1')
  and s.review_status = 'approved'
  and s.last_verified_at is not null
  and s.publication_date = '2026-10-22',
  'the draft claim is gone and its source is approved and kept'
)
from sources s
where s.url = 'https://example.test/ws2-draft-1';

select pg_temp.assert_true(
  (select count(*) from claims_current where claim_key = 'ws2-target') = 1
  and (select version from claims_current where claim_key = 'ws2-target') = 2,
  'claims_current returns version 2 only'
);

select pg_temp.assert_true(
  (select count(*) from map_claims where claim_key = 'ws2-target') = 1
  and not exists (
    select 1 from map_claims
    where claim_key = 'ws2-target'
      and jsonb_array_length(sources) <> 2
  ),
  'the map has one row for the claim, and it carries both sources'
);

-- Version 2 is now current: version 1 cannot take another source.
select pg_temp.make_draft(10, 'a2a2a2a2-0000-4000-8000-00000000000a', 'a2a2a2a2-0000-4000-8000-00000000000b', '2026-11');

set role authenticated;

select pg_temp.expect_error(
  format(
    'select admin_attach_draft_source(%L, %L)',
    (select id from claims where claim_key = 'ws2-draft-10'),
    'c2c2c2c2-0000-4000-8000-000000000001'
  ),
  '55000',
  'not the current version',
  'after the attach, version 1 is no longer current'
);

reset role;

select pg_temp.expect_error(
  $$delete from claim_sources where claim_id = 'c2c2c2c2-0000-4000-8000-000000000001'$$,
  '55000',
  'claim_sources of an approved claim are not changed',
  'links of an approved claim are still locked'
);


-- Suggestions follow the current version, and history is not edited.

select pg_temp.assert_true(
  (select count(*) from confirmed_relation_suggestions
   where claim_id = 'c2c2c2c2-0000-4000-8000-000000000001' and status = 'open') = 0
  and (select count(*) from confirmed_relation_suggestions s
       join claims c on c.id = s.claim_id
       where c.claim_key = 'ws2-target' and c.version = 2 and s.status = 'open') = 1
  and (select status from maintenance_suggestions where proposed_value = 'reports' and reason = 'Shorter verb.') = 'dismissed',
  'the open relation suggestion moved to version 2, and the removed draft''s suggestion is dismissed'
);

-- A stale suggestion written for version 1 after the attach.
insert into confirmed_relation_suggestions (claim_id, proposed_value, reason, model_id)
values ('c2c2c2c2-0000-4000-8000-000000000001', 'registered', 'Stale.', 'test-model');

-- The suggestion functions check the admin through auth.uid(); the lookups
-- below read the suggestion table, which authenticated cannot select.
select pg_temp.expect_error(
  format(
    'select accept_confirmed_relation_suggestion(%L)',
    (select id from confirmed_relation_suggestions where reason = 'Stale.')
  ),
  '55000',
  'old version of the claim',
  'a stale suggestion for version 1 cannot edit the history row'
);

set role authenticated;

select pg_temp.expect_error(
  $$select admin_edit_confirmed(p_target => 'claim', p_id => 'c2c2c2c2-0000-4000-8000-000000000001', p_relation => 'registered')$$,
  '55000',
  'old version of the claim',
  'a direct confirmed edit of version 1 is refused'
);

reset role;

select s.id as v2_suggestion_id
from confirmed_relation_suggestions s
join claims c on c.id = s.claim_id
where c.claim_key = 'ws2-target' and c.version = 2 and s.status = 'open' \gset

select accept_confirmed_relation_suggestion(:'v2_suggestion_id');

select pg_temp.assert_true(
  (select relation_label from claims where id = 'c2c2c2c2-0000-4000-8000-000000000001') = 'authorised'
  and (select relation_label from claims where claim_key = 'ws2-target' and version = 2) = 'licensed'
  and (select status from confirmed_relation_suggestions where reason = 'Stale.') = 'open'
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O',
  'version 1 kept its relation, the suggestion on version 2 was applied, and the review guard is back on'
);

select pg_temp.assert_true(
  (select count(*) from pg_trigger t
   where t.tgrelid = 'public.claims'::regclass
     and t.tgname = 'claims_history_guard'
     and t.tgenabled = 'O') = 1
  and not has_function_privilege('authenticated', 'public.guard_claim_history()', 'execute'),
  'the history trigger is on, and the console cannot call its function'
);


-- Delete the newer version: version 1 is back on the map, can take a source
-- again, and can then be deleted too.

set role authenticated;

select id as v2_id from claims where claim_key = 'ws2-target' and version = 2 \gset
select admin_reject_claim(:'v2_id');

reset role;

select pg_temp.assert_true(
  (select id from claims_current where claim_key = 'ws2-target') = 'c2c2c2c2-0000-4000-8000-000000000001'
  and (select jsonb_array_length(sources) from map_claims where claim_key = 'ws2-target') = 1,
  'after version 2 is rejected, version 1 is current again with its one source'
);

set role authenticated;

select admin_edit_confirmed(p_target => 'claim', p_id => 'c2c2c2c2-0000-4000-8000-000000000001', p_relation => 'authorises');

select admin_attach_draft_source(
  (select id from claims where claim_key = 'ws2-draft-10'),
  'c2c2c2c2-0000-4000-8000-000000000001'
);

reset role;

select pg_temp.assert_true(
  v3.version = 3
  and v3.review_status = 'approved'
  and v3.supersedes_claim_id = 'c2c2c2c2-0000-4000-8000-000000000001'
  and (select count(*) from claim_sources where claim_id = v3.id) = 2
  and (select id from claims_current where claim_key = 'ws2-target') = v3.id,
  'version 1, current again, takes a new source as version 3'
)
from claims v3
where v3.claim_key = 'ws2-target' and v3.version = 3;

set role authenticated;

select id as v3_id from claims where claim_key = 'ws2-target' and version = 3 \gset
select admin_reject_claim(:'v3_id');
select admin_reject_claim('c2c2c2c2-0000-4000-8000-000000000001');

reset role;

select pg_temp.assert_true(
  not exists (select 1 from claims_current where claim_key = 'ws2-target')
  and not exists (select 1 from map_claims where claim_key = 'ws2-target')
  and (select count(*) from claims where claim_key = 'ws2-target' and review_status = 'rejected') = 3,
  'deleting the remaining version takes the claim off the map; all three rows stay as history'
);


-- Approve needs a locator on every link.

insert into claims (id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
values (
  'c2c2c2c2-0000-4000-8000-000000000009',
  'ws2-blank-locator',
  1,
  'a2a2a2a2-0000-4000-8000-00000000000a',
  'a2a2a2a2-0000-4000-8000-00000000000c',
  'cites two pages',
  'guidance',
  'The second link has no locator. The abstract is not a quotation.'
);
insert into claim_sources (claim_id, source_id, quote_or_locator) values
  ('c2c2c2c2-0000-4000-8000-000000000009', 'b2b2b2b2-0000-4000-8000-000000000001', 'Paragraph 1'),
  ('c2c2c2c2-0000-4000-8000-000000000009', 'b2b2b2b2-0000-4000-8000-000000000002', ' ');

select pg_temp.expect_error(
  $$select promote_claim('c2c2c2c2-0000-4000-8000-000000000009')$$,
  '55000',
  'promote_claim requires a non-empty quote_or_locator on every linked source',
  'approve fails when one of two links has a blank locator'
);

update claim_sources set quote_or_locator = null
where claim_id = 'c2c2c2c2-0000-4000-8000-000000000009'
  and source_id = 'b2b2b2b2-0000-4000-8000-000000000002';

select pg_temp.expect_error(
  $$update claims set review_status = 'approved' where id = 'c2c2c2c2-0000-4000-8000-000000000009'$$,
  '55000',
  'non-empty quote_or_locator on every linked source',
  'a direct update cannot skip the per-link locator check'
);

update claim_sources set quote_or_locator = 'Paragraph 4'
where claim_id = 'c2c2c2c2-0000-4000-8000-000000000009'
  and source_id = 'b2b2b2b2-0000-4000-8000-000000000002';

select pg_temp.approve_claim_entities('c2c2c2c2-0000-4000-8000-000000000009');
select promote_claim('c2c2c2c2-0000-4000-8000-000000000009');

select pg_temp.assert_true(
  review_status = 'approved' and published_at = date '2026-10-05',
  'with both locators set, the two-source claim approves and takes the earliest full-day date'
)
from claims
where id = 'c2c2c2c2-0000-4000-8000-000000000009';


-- A second run of the migration changes nothing.

create temp table ws2_rows_before as
select 'claims' as t, to_jsonb(c) as row from claims c
union all
select 'claim_sources', to_jsonb(cs) from claim_sources cs
union all
select 'sources', to_jsonb(s) from sources s;

create temp table ws2_fns_before as
select p.oid::regprocedure::text as fn, pg_get_functiondef(p.oid) as def, p.proacl::text as acl
from pg_proc p
where p.oid in (
  'public.admin_attach_draft_source(uuid, uuid)'::regprocedure,
  'public.assert_claim_approvable(uuid, legal_state, text)'::regprocedure,
  'public.guard_claim_history()'::regprocedure
);

\ir ../migrations/20261124230000_ws2_multi_source_claims.sql
-- That file puts the earlier function bodies back. The follow-up restored
-- attach and the history guard. Part B then replaced assert_claim_approvable,
-- so re-apply both before comparing.
\ir ../migrations/20261125090000_ws2_followup_history_guard.sql
\ir ../migrations/20261125150000_ws2_part_b_multi_claim_drafts.sql
-- Part B restores assert_claim_approvable without the entity check.
-- Re-apply 3A so the snapshot, taken after every migration, matches again.
\ir ../migrations/20261126090000_ws3a_entity_approval.sql

create temp table ws2_rows_after as
select 'claims' as t, to_jsonb(c) as row from claims c
union all
select 'claim_sources', to_jsonb(cs) from claim_sources cs
union all
select 'sources', to_jsonb(s) from sources s;

select pg_temp.assert_true(
  not exists (select * from ws2_rows_before except all select * from ws2_rows_after)
  and not exists (select * from ws2_rows_after except all select * from ws2_rows_before),
  'a second run of the migration writes no row'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from ws2_fns_before b
    join pg_proc p on p.oid = b.fn::regprocedure
    where pg_get_functiondef(p.oid) is distinct from b.def
       or p.proacl::text is distinct from b.acl
  )
  and (select count(*) from ws2_fns_before) = 3
  and (select count(*) from pg_trigger where tgname = 'claims_history_guard') = 1,
  're-running the migration, the follow-up, and part B leaves the functions, their grants, and the one history trigger the same'
);

select pg_temp.assert_true(
  (
    select count(*) from pg_trigger
    where tgname in ('claim_sources_guard', 'claims_review_guard', 'claims_review_require_date',
                     'claims_approve_defaults', 'sources_review_guard', 'sources_review_require_date')
      and tgenabled = 'O'
  ) = 6,
  'the six review and date triggers are still enabled'
);

rollback;
