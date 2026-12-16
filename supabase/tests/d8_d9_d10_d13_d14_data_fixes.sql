-- Proves D8 (#57), D9 (#59), D10 (#60), D13 (#82), and D14 (#83) on the
-- local database. Rolls back its own rows. Does not connect to the hosted
-- project. The migration drops apply_pr_a_data_fixes() after the data pass.
-- The second block rebuilds it, loads rows shaped like the hosted ones as
-- fixtures, and calls it.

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

select pg_temp.assert_true(
  to_regprocedure('public.apply_pr_a_data_fixes()') is null
  and not has_table_privilege('ingest', 'public.entity_console_edits', 'select')
  and not has_table_privilege('authenticated', 'public.entity_console_edits', 'select')
  and has_function_privilege('ingest', 'public.entity_console_edited(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.entity_console_edited(uuid)', 'execute'),
  'the data pass is dropped, and only ingest reads the console-edit mark'
);


-- D14: the match key drops a trailing code only for an acronym of the same
-- entity.

select pg_temp.assert_true(
  public.entity_match_key('European Central Bank (ECB)') = 'european central bank'
  and public.entity_match_key('European Securities and Markets Authority (ESMA)')
    = 'european securities and markets authority'
  and public.entity_match_key('market integration and supervision package (MISP)')
    = 'market integration and supervision package'
  and public.entity_match_key('European Parliament (ECON)') = 'european parliament econ'
  and public.entity_match_key('BaFin (DE)') = 'bafin de'
  and public.entity_match_key('ACPR (FR)') = 'acpr fr'
  and public.entity_match_key('Bank (of Lithuania)') = 'bank of lithuania'
  and public.entity_match_key('Regulation (EU) 2022/858')
    = public.normalize_entity_name('Regulation (EU) 2022/858'),
  'the match key drops ECB, ESMA, MISP, and keeps ECON, DE, FR'
);

-- The hosted ECB row carries these aliases. The workbook does not.
insert into entity_aliases (entity_id, alias)
select e.id, spelling.alias
from entities e
cross join (values ('European Central Bank (ECB)'), ('ECB')) as spelling(alias)
where e.name = 'ECB / Eurosystem'
  and not exists (
    select 1 from entity_aliases a
    where public.normalize_entity_name(a.alias) = public.normalize_entity_name(spelling.alias)
  );

insert into entities (id, kind, name, jurisdiction)
values ('d1400000-0000-4000-8000-000000000001', 'Jurisdiction', 'United Kingdom of Great Britain and Northern Ireland', 'GB');
insert into entity_aliases (entity_id, alias)
values
  ('d1400000-0000-4000-8000-000000000001', 'United Kingdom of Great Britain and Northern Ireland (UK)'),
  ('d1400000-0000-4000-8000-000000000001', 'UK');

select pg_temp.assert_true(
  public.entity_spelling_match_key(
    'United Kingdom of Great Britain and Northern Ireland (UK)',
    'd1400000-0000-4000-8000-000000000001'
  ) = 'united kingdom of great britain and northern ireland'
  and public.entity_spelling_match_key(
    'BaFin (DE)',
    (select id from entities where name = 'BaFin (DE)')
  ) = 'bafin de',
  'a stored code is dropped when it is an alias of the same entity, and kept otherwise'
);

insert into admin_users (user_id, role) values
  ('d1400000-0000-4000-8000-0000000000aa', 'admin');

select set_config('request.jwt.claim.sub', 'd1400000-0000-4000-8000-0000000000aa', true);
set role authenticated;

select pg_temp.assert_true(
  (select m.name from public.admin_match_entity('European Central Bank') m) = 'ECB / Eurosystem'
  and (select count(*) from public.admin_match_entity('European Parliament')) = 0
  and (select m.name from public.admin_match_entity('European Parliament (ECON)') m)
    = 'European Parliament (ECON)'
  and (select m.name from public.admin_match_entity('BaFin') m) = 'BaFin (DE)'
  and (select m.name from public.admin_match_entity('BaFin (DE)') m) = 'BaFin (DE)',
  'the hot-article lookup: ECB yes, European Parliament no, BaFin through its alias'
);

reset role;

select pg_temp.assert_true(
  public.resolve_draft_entity('European Central Bank', 'Central bank')
    = (select id from entities where name = 'ECB / Eurosystem'),
  '"European Central Bank" still resolves to ECB / Eurosystem'
);

create temp table d14_parliament as
select public.resolve_draft_entity('European Parliament', 'EU institution') as id;

select pg_temp.assert_true(
  (select id from d14_parliament)
    is distinct from (select id from entities where name = 'European Parliament (ECON)')
  and (select name from entities where id = (select id from d14_parliament)) = 'European Parliament'
  and not exists (
    select 1 from entity_aliases a
    join entities e on e.id = a.entity_id
    where e.name = 'European Parliament (ECON)'
  ),
  '"European Parliament" is a new entity, not an alias of European Parliament (ECON)'
);

-- Intended: DE, FR, and ES are country qualifiers, not aliases or acronyms,
-- so the match key keeps them. The migration stores the plain names as
-- aliases instead, so "BaFin", "ACPR", and "CNMV" resolve to the existing
-- entities through the alias and no duplicate is created.
select pg_temp.assert_true(
  (
    select array_agg(e.name || '=' || a.alias order by a.alias)
    from entity_aliases a
    join entities e on e.id = a.entity_id
    where a.alias in ('BaFin', 'ACPR', 'CNMV')
  ) = array['ACPR (FR)=ACPR', 'BaFin (DE)=BaFin', 'CNMV (ES)=CNMV'],
  'the migration stored BaFin, ACPR, and CNMV as aliases of the bracketed rows'
);

create temp table d14_authorities as
select
  (select count(*) from entities) as entity_count,
  (select count(*) from entity_aliases) as alias_count;

create temp table d14_resolved as
select
  public.resolve_draft_entity('BaFin', 'National authority') as bafin,
  public.resolve_draft_entity('acpr', 'National authority') as acpr,
  public.resolve_draft_entity(' CNMV ', 'National authority') as cnmv,
  public.resolve_draft_entity('BaFin (DE)', 'National authority') as bafin_full;

select pg_temp.assert_true(
  r.bafin = (select id from entities where name = 'BaFin (DE)')
  and r.bafin_full = r.bafin
  and r.acpr = (select id from entities where name = 'ACPR (FR)')
  and r.cnmv = (select id from entities where name = 'CNMV (ES)')
  and (select count(*) from entities) = (select entity_count from d14_authorities)
  and (select count(*) from entity_aliases) = (select alias_count from d14_authorities)
  and not exists (
    select 1 from entities
    where public.normalize_entity_name(name) in ('bafin', 'acpr', 'cnmv')
  ),
  'plain BaFin, ACPR, and CNMV resolve to the existing entities and create no duplicate'
)
from d14_resolved r;


-- D9: an entity an admin edited in the console keeps its edits when ingest
-- runs.

insert into entities (id, kind, name, description)
values
  ('d9000000-0000-4000-8000-000000000001', 'Market platform', 'D9 Console Target', 'Before.'),
  ('d9000000-0000-4000-8000-000000000002', 'Issuer', 'D9 Ingest Target', 'Before.');

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values (
  'd9000000-0000-4000-8000-000000000003',
  'd9-console-edit',
  1,
  'd9000000-0000-4000-8000-000000000002',
  'd9000000-0000-4000-8000-000000000001',
  'issued on',
  'guidance',
  'Draft body.'
);

set session_replication_role = replica;
update claims
set review_status = 'approved',
    legal_state = 'in_force',
    last_verified_at = timestamptz '2026-03-01 00:00:00+00'
where id = 'd9000000-0000-4000-8000-000000000003';
set session_replication_role = origin;

update entities set description = 'Owner write.'
where id = 'd9000000-0000-4000-8000-000000000002';

select pg_temp.assert_true(
  not exists (
    select 1 from entity_console_edits
    where entity_id = 'd9000000-0000-4000-8000-000000000002'
  ),
  'a write outside the console is not marked'
);

set role authenticated;

select public.admin_edit_confirmed(
  p_target => 'entity',
  p_id => 'd9000000-0000-4000-8000-000000000001',
  p_name => 'D9 Console Renamed',
  p_kind => 'Market platform',
  p_description => 'Edited in the console.'
);

select pg_temp.expect_sqlstate(
  $$select * from public.entity_console_edits$$,
  '42501',
  'the console cannot read the mark table directly'
);

reset role;

select pg_temp.assert_true(
  m.edited_by = 'd1400000-0000-4000-8000-0000000000aa'
  and m.edited_at is not null,
  'the console edit is marked with the admin'
)
from entity_console_edits m
where m.entity_id = 'd9000000-0000-4000-8000-000000000001';

set role ingest;

update entities
set name = 'D9 Ingest Overwrite',
    kind = 'Issuer',
    description = 'Overwritten by ingest.',
    jurisdiction = 'XX'
where id = 'd9000000-0000-4000-8000-000000000001';

update entities
set description = 'Updated by ingest.'
where id = 'd9000000-0000-4000-8000-000000000002';

select pg_temp.expect_sqlstate(
  $$select * from public.entity_console_edits$$,
  '42501',
  'ingest cannot read or clear the mark table'
);

reset role;

select pg_temp.assert_true(
  e.name = 'D9 Console Renamed'
  and e.kind = 'Market platform'
  and e.description = 'Edited in the console.'
  and e.jurisdiction is null
  and e.review_status = 'draft',
  'the console-edited entity keeps its edits after an ingest run'
)
from entities e
where e.id = 'd9000000-0000-4000-8000-000000000001';

select pg_temp.assert_true(
  (select description from entities where id = 'd9000000-0000-4000-8000-000000000002')
    = 'Updated by ingest.',
  'ingest still updates a draft entity nobody edited in the console'
);

set session_replication_role = replica;
delete from claims where id = 'd9000000-0000-4000-8000-000000000003';
set session_replication_role = origin;
delete from entities where id = 'd9000000-0000-4000-8000-000000000001';

select pg_temp.assert_true(
  not exists (
    select 1 from entity_console_edits
    where entity_id = 'd9000000-0000-4000-8000-000000000001'
  ),
  'deleting the entity removes its mark'
);

rollback;


-- The data pass on rows shaped like the hosted ones.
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

create function pg_temp.expect_error(p_sql text, p_like text, p_label text)
returns void
language plpgsql
as $$
begin
  execute p_sql;
  raise exception '%: expected an error but the statement succeeded', p_label;
exception
  when others then
    if sqlerrm like '%expected an error%' then
      raise;
    end if;
    if sqlerrm not like p_like then
      raise exception '%: wrong error: %', p_label, sqlerrm;
    end if;
end;
$$;

\! sed -n '/^create or replace function public.apply_pr_a_data_fixes()$/,/^\$apply\$;$/p' supabase/migrations/20261124150000_d8_d9_d10_d13_d14_data_fixes.sql > /tmp/apply_pr_a_data_fixes.sql
\i /tmp/apply_pr_a_data_fixes.sql

select pg_temp.assert_true(
  to_regprocedure('public.apply_pr_a_data_fixes()') is not null,
  'the proof rebuilt apply_pr_a_data_fixes()'
);

-- D8 fixtures: two English sources and their German pages, stored before
-- the normaliser lowercased query keys.
insert into sources (id, url, url_normalized, title, rights_class, content_hash)
values
  (
    'd8000000-0000-4000-8000-000000000001',
    'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en',
    public.normalize_source_url('https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en'),
    'EU seeks nominations for a stakeholder group on tokenisation standards',
    'link_only',
    repeat('a', 64)
  ),
  (
    'd8000000-0000-4000-8000-000000000002',
    'https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en',
    public.normalize_source_url('https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en'),
    'Sixth meeting of the Joint EU-UK Financial Regulatory Forum',
    'link_only',
    repeat('b', 64)
  );

insert into source_language_pages (id, source_id, language_code, url, url_normalized)
values
  (
    'd8000000-0000-4000-8000-000000000011',
    'd8000000-0000-4000-8000-000000000001',
    'de',
    'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de',
    'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de'
  ),
  (
    'd8000000-0000-4000-8000-000000000012',
    'd8000000-0000-4000-8000-000000000002',
    'de',
    'https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en?prefLang=de',
    'https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en?prefLang=de'
  );

-- Before the fix the guard misses the German page.
do $$
begin
  insert into sources (url, url_normalized)
  values (
    'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de',
    public.normalize_source_url('https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de')
  );
  raise exception 'stale guard let it through';
exception
  when others then
    if sqlerrm <> 'stale guard let it through' then
      raise exception 'the fixture should show the stale guard, got: %', sqlerrm;
    end if;
end
$$;

-- D10 fixtures: an approved source with a short_id and two approved claims
-- whose locator is the retired "S16".
insert into entities (id, kind, name, jurisdiction)
values
  ('d1000000-0000-4000-8000-000000000001', 'Regulation', 'D10 Master Regulation', 'EU'),
  ('d1000000-0000-4000-8000-000000000002', 'Regulation', 'D10 CSDR', 'EU'),
  ('d1000000-0000-4000-8000-000000000003', 'Regulation', 'D10 MiFID', 'EU');

insert into sources (id, url, url_normalized, title, rights_class, content_hash, short_id)
values (
  'd1000000-0000-4000-8000-000000000010',
  'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943&d10=1',
  public.normalize_source_url('https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943&d10=1'),
  'Proposal for a Regulation COM(2025) 943',
  'link_only',
  repeat('c', 64),
  'S990'
);

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values
  (
    'd1000000-0000-4000-8000-000000000021', 'd10-csdr', 1,
    'd1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002',
    'amends', 'proposal', 'The proposal amends CSDR.'
  ),
  (
    'd1000000-0000-4000-8000-000000000022', 'd10-mifid', 1,
    'd1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000003',
    'amends', 'proposal', 'The proposal amends MiFID II.'
  );

insert into claim_sources (claim_id, source_id, quote_or_locator)
values
  ('d1000000-0000-4000-8000-000000000021', 'd1000000-0000-4000-8000-000000000010', 'S16'),
  ('d1000000-0000-4000-8000-000000000022', 'd1000000-0000-4000-8000-000000000010', 'S16');

set session_replication_role = replica;
update sources
set review_status = 'approved',
    last_verified_at = timestamptz '2026-03-01 00:00:00+00'
where id = 'd1000000-0000-4000-8000-000000000010';
update claims
set review_status = 'approved',
    last_verified_at = timestamptz '2026-03-01 00:00:00+00'
where id in ('d1000000-0000-4000-8000-000000000021', 'd1000000-0000-4000-8000-000000000022');
set session_replication_role = origin;

-- D13 fixtures: the two hosted Topic rows. The workbook already has
-- Clearstream D7 with no jurisdiction.
insert into entities (id, kind, name)
values
  ('d1300000-0000-4000-8000-000000000001', 'Topic', 'financial instruments'),
  ('d1300000-0000-4000-8000-000000000002', 'Topic', 'Tokenization of Financial Assets');

-- D14 fixture: production has the three authorities without these aliases.
delete from entity_aliases where alias in ('BaFin', 'ACPR', 'CNMV');

select pg_temp.assert_true(
  (select count(*) from entities where jurisdiction is null) = 3
  and (select count(*) from claim_sources where quote_or_locator = 'S16') = 2
  and (
    select count(*) from source_language_pages
    where url_normalized is distinct from public.normalize_source_url(url)
  ) = 2,
  'the fixture matches the hosted counts: 2 stale pages, 2 S16 locators, 3 empty jurisdictions'
);

create temp table pr_a_claim_gate as
select id, review_status, legal_state, body, relation_label, last_verified_at from claims;

select public.apply_pr_a_data_fixes();

select pg_temp.assert_true(
  (
    select array_agg(url_normalized order by id)
    from source_language_pages
    where id in ('d8000000-0000-4000-8000-000000000011', 'd8000000-0000-4000-8000-000000000012')
  ) = array[
    'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?preflang=de',
    'https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en?preflang=de'
  ]
  and not exists (select 1 from source_language_pages where url_normalized like '%prefLang%')
  and (select url from source_language_pages where id = 'd8000000-0000-4000-8000-000000000011')
    like '%?prefLang=de',
  'D8: url_normalized is re-normalised, and url keeps the published address'
);

select pg_temp.expect_error(
  $$insert into sources (url, url_normalized)
    values (
      'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de',
      public.normalize_source_url('https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de')
    )$$,
  'a source URL cannot also be a language page URL',
  'D8: a ?prefLang=de URL is caught by the language-page guard'
);

select pg_temp.assert_true(
  (
    select array_agg(quote_or_locator order by claim_id)
    from claim_sources
    where claim_id in ('d1000000-0000-4000-8000-000000000021', 'd1000000-0000-4000-8000-000000000022')
  ) = array['S990', 'S990']
  and not exists (select 1 from claim_sources where quote_or_locator = 'S16')
  and (select t.tgenabled from pg_trigger t where t.tgname = 'claim_sources_guard') = 'O'
  and not exists (
    select 1
    from pr_a_claim_gate g
    join claims c on c.id = g.id
    where (c.review_status, c.legal_state, c.body, c.relation_label, c.last_verified_at)
      is distinct from (g.review_status, g.legal_state, g.body, g.relation_label, g.last_verified_at)
  ),
  'D10: both locators carry the cited short_id, the guard is back on, and no claim column moved'
);

select pg_temp.assert_true(
  (select jurisdiction from entities where name = 'Clearstream D7') = 'DE / LU'
  and (select jurisdiction from entities where name = 'financial instruments') = 'EU'
  and (select jurisdiction from entities where name = 'Tokenization of Financial Assets') = 'International'
  and not exists (select 1 from entities where jurisdiction is null),
  'D13: the three entities have a jurisdiction and none is left empty'
);

select pg_temp.assert_true(
  (
    select array_agg(e.name || '=' || a.alias order by a.alias)
    from entity_aliases a
    join entities e on e.id = a.entity_id
    where a.alias in ('BaFin', 'ACPR', 'CNMV')
  ) = array['ACPR (FR)=ACPR', 'BaFin (DE)=BaFin', 'CNMV (ES)=CNMV']
  and (select review_status from entities where name = 'BaFin (DE)') = 'draft',
  'D14: the three plain names are aliases of the bracketed rows, and the entities are unchanged'
);

create temp table pr_a_after as
select
  (select count(*) from entities) as entity_count,
  (select string_agg(url_normalized, ',' order by id) from source_language_pages) as pages,
  (select string_agg(quote_or_locator, ',' order by claim_id, source_id) from claim_sources) as locators,
  (select string_agg(coalesce(jurisdiction, '-'), ',' order by id) from entities) as jurisdictions,
  (select count(*) from entity_aliases) as alias_count;

select public.apply_pr_a_data_fixes();

select pg_temp.assert_true(
  a.entity_count = (select count(*) from entities)
  and a.pages = (select string_agg(url_normalized, ',' order by id) from source_language_pages)
  and a.locators = (select string_agg(quote_or_locator, ',' order by claim_id, source_id) from claim_sources)
  and a.jurisdictions = (select string_agg(coalesce(jurisdiction, '-'), ',' order by id) from entities)
  and a.alias_count = (select count(*) from entity_aliases),
  'a second run changes nothing'
)
from pr_a_after a;

-- A count other than the hosted one stops the run, and its writes roll back.
select pg_temp.expect_error(
  $$
  update source_language_pages
  set url_normalized = url
  where id = 'd8000000-0000-4000-8000-000000000011';
  select public.apply_pr_a_data_fixes();
  $$,
  'D8: expected 2 language pages to re-normalise, found 1',
  'D8 stops on 1 stale page'
);

select pg_temp.expect_error(
  $$
  alter table claim_sources disable trigger claim_sources_guard;
  update claim_sources set quote_or_locator = 'S16'
  where source_id = 'd1000000-0000-4000-8000-000000000010';
  alter table claim_sources enable trigger claim_sources_guard;
  insert into claims (id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
  values ('d1000000-0000-4000-8000-000000000023', 'd10-third', 1,
    'd1000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000003',
    'cites', 'proposal', 'A third row.');
  insert into claim_sources (claim_id, source_id, quote_or_locator)
  values ('d1000000-0000-4000-8000-000000000023', 'd1000000-0000-4000-8000-000000000010', 'S16');
  select public.apply_pr_a_data_fixes();
  $$,
  'D10: expected 2 claim_sources rows with the locator S16, found 3',
  'D10 stops on 3 rows'
);

select pg_temp.expect_error(
  $$
  insert into entities (kind, name) values ('Topic', 'D13 fourth empty jurisdiction');
  select public.apply_pr_a_data_fixes();
  $$,
  'D13: expected 3 entities with no jurisdiction, found 1',
  'D13 stops on a count other than 3'
);

select pg_temp.expect_error(
  $$
  delete from entity_aliases where alias = 'ACPR';
  insert into entity_aliases (entity_id, alias)
  select id, 'ACPR' from entities where name = 'ESMA';
  select public.apply_pr_a_data_fixes();
  $$,
  'D14: BaFin, ACPR, or CNMV already names or is an alias of another entity',
  'D14 stops when a plain name belongs to another entity'
);

select pg_temp.assert_true(
  not exists (select 1 from claim_sources where quote_or_locator = 'S16')
  and not exists (select 1 from entities where jurisdiction is null)
  and (select e.name from entity_aliases a join entities e on e.id = a.entity_id where a.alias = 'ACPR') = 'ACPR (FR)'
  and (select t.tgenabled from pg_trigger t where t.tgname = 'claim_sources_guard') = 'O',
  'a failed run rolls its writes back and leaves the guard on'
);

drop function public.apply_pr_a_data_fixes();

rollback;
