-- Proves D11 (#77) and D12 (#78) on the local database.
-- Rolls back its own rows. Does not connect to the hosted project.
-- The migration drops apply_d11_d12_fix() after the data pass. The second
-- block rebuilds it, loads the hosted 23 Nov rows as fixtures, and calls it.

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


select pg_temp.assert_true(
  to_regprocedure('public.apply_d11_d12_fix()') is null
  and to_regprocedure('public.resolve_draft_entity(text, text, uuid)') is null
  and to_regprocedure('public.admin_insert_draft(text, text, text, legal_state, text, text, text, text, text, text, text)') is null
  and has_function_privilege('authenticated', 'public.admin_match_entity(text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_match_entity(text)', 'execute')
  and not has_function_privilege('ingest', 'public.admin_match_entity(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.next_source_short_id()', 'execute'),
  'the data pass is dropped, the old signatures are gone, and the new helpers are admin only'
);

select pg_temp.assert_true(
  public.entity_match_key('European Central Bank (ECB)') = 'european central bank'
  and public.entity_match_key('  european   CENTRAL bank ') = 'european central bank'
  and public.entity_match_key('ECB / Eurosystem') = 'ecb eurosystem'
  and public.entity_match_key('Regulation (EU) 2022/858') = public.normalize_entity_name('Regulation (EU) 2022/858')
  and public.entity_match_key('Bank (of Lithuania)') = 'bank of lithuania',
  'the match key trims, folds case and spaces, and drops only a trailing acronym'
);

-- The hosted ECB row carries the alias "European Central Bank (ECB)" from D1.
-- The workbook does not, so add it here.
insert into entity_aliases (entity_id, alias)
select e.id, 'European Central Bank (ECB)'
from entities e
where e.name = 'ECB / Eurosystem'
  and not exists (
    select 1 from entity_aliases a
    where public.normalize_entity_name(a.alias) = public.normalize_entity_name('European Central Bank (ECB)')
  );

insert into admin_users (user_id, role) values
  ('d1100000-0000-4000-8000-000000000001', 'admin');

select set_config('request.jwt.claim.sub', 'd1100000-0000-4000-8000-000000000001', true);
set role authenticated;

select pg_temp.assert_true(
  (select m.name from public.admin_match_entity('European Central Bank') m) = 'ECB / Eurosystem'
  and (select m.name from public.admin_match_entity(' european  central BANK ') m) = 'ECB / Eurosystem'
  and (select count(*) from public.admin_match_entity('Not An Entity Anywhere')) = 0,
  'the hot-article lookup proposes ECB / Eurosystem for "European Central Bank"'
);

select admin_insert_draft(
  'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261199~d11test.en.html',
  'ESMA welcomes the collateral change',
  'welcomes',
  'guidance',
  'ESMA commented on the collateral change. The abstract is not a quotation.',
  'Paragraph 1',
  'ESMA',
  'EU institution',
  'European Central Bank',
  'Central bank',
  '2026-11-23'
);

select pg_temp.assert_true(
  c.to_entity_id = (select id from entities where name = 'ECB / Eurosystem')
  and not exists (
    select 1 from entities where name = 'European Central Bank' and review_status <> 'rejected'
  ),
  'a draft whose subject is "European Central Bank" resolves to ECB / Eurosystem'
)
from claims c
where c.relation_label = 'welcomes';

reset role;

select pg_temp.assert_true(
  (select count(*) from entities where public.entity_match_key(name) = 'european central bank') = 0
  and exists (
    select 1 from entity_aliases a
    join entities e on e.id = a.entity_id
    where e.name = 'ECB / Eurosystem' and a.alias = 'European Central Bank'
  ),
  'no second ECB entity, and the plain spelling is stored as an alias'
);

set role authenticated;

select admin_insert_draft(
  'https://www.bundesbank.de/en/press/d11-test-new-entity',
  'Test house tokenises a bond',
  'tokenises',
  'guidance',
  'A test house tokenised a bond. The abstract is not a quotation.',
  'Page 2',
  'Testhaus Wertpapier GmbH',
  'Issuer',
  'Testanleihe 2031',
  'Topic',
  '2026-11',
  'DE',
  'EU'
);

select admin_insert_draft(
  'https://www.esma.europa.eu/press-news/d11-test-default-jurisdiction',
  'Joint body publishes a note',
  'publishes',
  'guidance',
  'A joint body published a note. The abstract is not a quotation.',
  'Section 3',
  'Joint Test Supervisory Committee',
  'EU institution',
  'Global Test Standards Forum',
  'International body'
);

reset role;

select pg_temp.assert_true(
  (select jurisdiction from entities where name = 'Testhaus Wertpapier GmbH') = 'DE'
  and (select jurisdiction from entities where name = 'Testanleihe 2031') = 'EU'
  and (select jurisdiction from entities where name = 'Joint Test Supervisory Committee') = 'EU'
  and (select jurisdiction from entities where name = 'Global Test Standards Forum') = 'International'
  and (select jurisdiction from entities where name = 'ESMA') = 'EU',
  'a new entity takes the form jurisdiction, or the D7 kind default'
);

set role authenticated;

update sources
set rights_class = 'summary_ok',
    content_hash = repeat('d', 64)
where url = 'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261199~d11test.en.html';

update sources
set rights_class = 'link_only',
    content_hash = repeat('e', 64)
where url = 'https://www.bundesbank.de/en/press/d11-test-new-entity';

select admin_promote_source(s.id)
from sources s
where s.url = 'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261199~d11test.en.html';

select admin_promote_source(s.id)
from sources s
where s.url = 'https://www.bundesbank.de/en/press/d11-test-new-entity';

select pg_temp.approve_claim_entities(c.id) from claims c where c.relation_label = 'welcomes';
select pg_temp.approve_claim_entities(c.id) from claims c where c.relation_label = 'tokenises';
select admin_promote_claim(c.id) from claims c where c.relation_label = 'welcomes';
select admin_promote_claim(c.id) from claims c where c.relation_label = 'tokenises';

reset role;

select pg_temp.assert_true(
  c.review_status = 'approved'
  and c.published_at = date '2026-11-23'
  and c.relationship_date is null
  and s.review_status = 'approved'
  and s.short_id ~ '^S[0-9]+$'
  and substring(s.short_id from 2)::int > (
    select max(substring(o.short_id from 2)::int)
    from sources o
    where o.short_id ~ '^S[0-9]+$' and o.id <> s.id and o.id <> s2.id
  )
  and c2.published_at is null
  and c2.relationship_date = '2026-11'
  and s2.short_id ~ '^S[0-9]+$'
  and substring(s2.short_id from 2)::int = substring(s.short_id from 2)::int + 1,
  'approving a hot-article draft gives the claim a date and the source the next short_id'
)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
cross join claims c2
join claim_sources cs2 on cs2.claim_id = c2.id
join sources s2 on s2.id = cs2.source_id
where c.relation_label = 'welcomes'
  and c2.relation_label = 'tokenises';

rollback;


-- The data pass on the hosted 23 Nov rows.
begin;

-- The rollback above dropped the temp helper.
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

\! sed -n '/^create or replace function public.apply_d11_d12_fix()$/,/^\$apply\$;$/p' supabase/migrations/20261124120000_d11_d12_entity_match_and_approve_defaults.sql > /tmp/apply_d11_d12_fix.sql
\i /tmp/apply_d11_d12_fix.sql

select pg_temp.assert_true(
  to_regprocedure('public.apply_d11_d12_fix()') is not null,
  'the proof rebuilt apply_d11_d12_fix()'
);

insert into entity_aliases (entity_id, alias)
select e.id, 'European Central Bank (ECB)'
from entities e
where e.name = 'ECB / Eurosystem'
  and not exists (
    select 1 from entity_aliases a
    where public.normalize_entity_name(a.alias) = public.normalize_entity_name('European Central Bank (ECB)')
  );

insert into entities (id, name, kind) values
  ('2adf7c07-dca7-4296-b0f0-50e72ebb7f3c', 'European Central Bank', 'Central bank'),
  ('8b89223b-b1d6-4d4a-bd67-ea24cf4f4927', 'DLT-based assets', 'Topic'),
  ('e35fb00a-aaf0-428b-a871-8f8af02af9f7', 'Eurosystem collateral framework', 'Policy'),
  ('12190eee-e555-435f-9483-29a5b5b29f8d', 'Eurosystem', 'EU institution');

insert into sources (id, url, url_normalized, title, publisher, publication_date, rights_class, content_hash)
values (
  'b180c410-575b-4c7c-855f-381162f98177',
  'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123~76b6f57b74.en.html',
  public.normalize_source_url('https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123~76b6f57b74.en.html'),
  'ECB expands acceptance of DLT-based assets as eligible Eurosystem collateral',
  'European Central Bank',
  '2026-11-23',
  'summary_ok',
  repeat('f', 64)
);

insert into claims (id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
values (
  'e1c9989c-b39e-4ded-a35f-3ead6c1e4de4',
  'manual-b180c410-575b-4c7c-855f-381162f98177',
  1,
  '2adf7c07-dca7-4296-b0f0-50e72ebb7f3c',
  '8b89223b-b1d6-4d4a-bd67-ea24cf4f4927',
  'accepts as eligible collateral for credit operations',
  'guidance',
  'The ECB accepts DLT-based assets as collateral. The abstract is not a quotation.'
);

insert into claim_sources (claim_id, source_id, quote_or_locator)
values ('e1c9989c-b39e-4ded-a35f-3ead6c1e4de4', 'b180c410-575b-4c7c-855f-381162f98177', 'Paragraph 1');

-- The hosted rows were approved before the approve defaults and the date
-- requirement existed.
alter table sources disable trigger sources_approve_defaults;
alter table claims disable trigger claims_approve_defaults;
alter table claims disable trigger claims_review_require_date;
select promote_source('b180c410-575b-4c7c-855f-381162f98177');
select pg_temp.approve_claim_entities('e1c9989c-b39e-4ded-a35f-3ead6c1e4de4');
select promote_claim('e1c9989c-b39e-4ded-a35f-3ead6c1e4de4');
alter table sources enable trigger sources_approve_defaults;
alter table claims enable trigger claims_approve_defaults;
alter table claims enable trigger claims_review_require_date;

select pg_temp.assert_true(
  (select short_id from sources where id = 'b180c410-575b-4c7c-855f-381162f98177') is null
  and (select published_at from claims where id = 'e1c9989c-b39e-4ded-a35f-3ead6c1e4de4') is null,
  'the fixture matches the hosted rows: approved, undated, no short_id'
);

create temp table d11_before as
select max(substring(short_id from 2)::int) as top from sources where short_id ~ '^S[0-9]+$';

-- The claim was approved only after both entities were approved.
-- The data fix still deletes the draft duplicate "European Central Bank".
set local session_replication_role = replica;
update entities
set review_status = 'draft', last_verified_at = null
where id = '2adf7c07-dca7-4296-b0f0-50e72ebb7f3c';
set local session_replication_role = origin;

select public.apply_d11_d12_fix();

select pg_temp.assert_true(
  c.from_entity_id = (select id from entities where name = 'ECB / Eurosystem')
  and c.to_entity_id = '8b89223b-b1d6-4d4a-bd67-ea24cf4f4927'
  and c.review_status = 'approved'
  and c.published_at = date '2026-11-23'
  and s.short_id = 'S' || ((select top from d11_before) + 1)
  and s.review_status = 'approved'
  and s.jurisdiction = 'EU'
  and (select jurisdiction from entities where name = 'DLT-based assets') = 'EU'
  and not exists (
    select 1 from entities
    where id in (
      '2adf7c07-dca7-4296-b0f0-50e72ebb7f3c',
      '12190eee-e555-435f-9483-29a5b5b29f8d',
      'e35fb00a-aaf0-428b-a871-8f8af02af9f7'
    )
  )
  and (
    select array_agg(a.alias order by a.alias)
    from entity_aliases a
    join entities e on e.id = a.entity_id
    where e.name = 'ECB / Eurosystem'
  ) @> array['European Central Bank', 'European Central Bank (ECB)', 'Eurosystem']
  and public.resolve_draft_entity('Eurosystem', 'EU institution')
    = (select id from entities where name = 'ECB / Eurosystem'),
  'the claim sits under ECB / Eurosystem with a date and a short_id, and the duplicates are gone'
)
from claims c
join sources s on s.id = 'b180c410-575b-4c7c-855f-381162f98177'
where c.id = 'e1c9989c-b39e-4ded-a35f-3ead6c1e4de4';

select pg_temp.assert_true(
  (select count(*) from pg_trigger t where t.tgname in ('claims_review_guard', 'sources_review_guard', 'claim_sources_guard') and t.tgenabled = 'O') = 3
  and not exists (
    select 1 from sources where review_status = 'approved' and short_id is null
  ),
  'the guards are enabled again and every approved source has a short_id'
);

create temp table d11_after as
select
  (select short_id from sources where id = 'b180c410-575b-4c7c-855f-381162f98177') as sid,
  (select count(*) from entities) as entity_count,
  (select count(*) from entity_aliases) as alias_count;

select public.apply_d11_d12_fix();

select pg_temp.assert_true(
  (select short_id from sources where id = 'b180c410-575b-4c7c-855f-381162f98177') = (select sid from d11_after)
  and (select count(*) from entities) = (select entity_count from d11_after)
  and (select count(*) from entity_aliases) = (select alias_count from d11_after),
  'a second run changes nothing'
);

-- The claim was approved only after this entity was approved.
-- The next statement edits it as a draft, which is what the fix used to see.
set local session_replication_role = replica;
update entities
set review_status = 'draft', last_verified_at = null
where name = 'DLT-based assets';
set local session_replication_role = origin;

do $$
begin
  update entities set name = 'DLT based assets (renamed)' where name = 'DLT-based assets';
  perform public.apply_d11_d12_fix();
  raise exception 'expected the fix to fail';
exception
  when others then
    if sqlerrm not like 'D11/D12: expected one entity named "DLT-based assets"%' then
      raise exception 'wrong failure: %', sqlerrm;
    end if;
end
$$;

select pg_temp.assert_true(
  exists (select 1 from entities where name = 'DLT-based assets'),
  'a missing row stops the fix and rolls its writes back'
);

drop function public.apply_d11_d12_fix();

rollback;
