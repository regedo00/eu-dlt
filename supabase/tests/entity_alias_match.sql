-- Proves the rules-only entity match.
-- Rolls back its own rows. Does not connect to the hosted project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/entity_alias_match.sql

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

select pg_temp.assert_true(
  public.normalize_entity_name('DLT Pilot Regime')
    = public.normalize_entity_name('DLT Pilot Regime (Reg. EU 2022/858)')
  and public.normalize_entity_name('DLT Pilot Regime')
    = public.normalize_entity_name('DLT Pilot Regime (CELEX:32022R0858)')
  and public.normalize_entity_name('DLT Pilot Regime')
    = public.normalize_entity_name('DLT Pilot Regime (32022R0858)')
  and public.normalize_entity_name('DLT Pilot Regime')
    = public.normalize_entity_name('DLT Pilot Regime (eli/reg/2022/858)')
  and public.normalize_entity_name('DLT Pilot Regime')
    = public.normalize_entity_name('dlt-pilot regime')
  and public.normalize_entity_name('CSDR')
    = public.normalize_entity_name('CSDR (Reg. 909/2014)')
  and public.normalize_entity_name('MiCA')
    = public.normalize_entity_name('MiCA (Reg. 2023/1114)')
  and public.normalize_entity_name('European Commission')
    <> public.normalize_entity_name('European Commission (DG FISMA)')
  and public.normalize_entity_name('BaFin')
    <> public.normalize_entity_name('BaFin (DE)')
  and public.normalize_entity_name('Seturion')
    <> public.normalize_entity_name('Seturion (Boerse Stuttgart)')
  and public.normalize_entity_name('DLT Pilot Regime')
    <> public.normalize_entity_name('DLT Pilot Regime Advisory Group')
  and public.normalize_entity_name('Something')
    <> public.normalize_entity_name('Something (Art. 8)')
  and public.normalize_entity_name('Master Regulation COM(2025) 943')
    = 'master regulation com 2025 943',
  'a citation parenthetical folds away and any other parenthetical stays'
);

select pg_temp.assert_true(
  (select name from entities where short_id = 'DLTPR')
    = 'DLT Pilot Regime (Reg. EU 2022/858)'
  and (select kind from entities where short_id = 'DLTPR') = 'Regulation'
  and not exists (
    select 1
    from entities
    where short_id is not null
    group by public.normalize_entity_name(name)
    having count(*) > 1
  ),
  'the sheet entity keeps the long DLT Pilot Regime name'
);

-- DLT Pilot Regime reuses the sheet row and records the short spelling.
select pg_temp.assert_true(
  public.resolve_draft_entity('DLT Pilot Regime', 'Other kind')
    = (select id from entities where short_id = 'DLTPR'),
  'DLT Pilot Regime resolves to the sheet entity'
);

select pg_temp.assert_true(
  (select name from entities where short_id = 'DLTPR')
    = 'DLT Pilot Regime (Reg. EU 2022/858)'
  and (select kind from entities where short_id = 'DLTPR') = 'Regulation'
  and (select description from entities where short_id = 'DLTPR')
    = 'Temporary sandbox for DLT market infrastructures (DLT MTF, DLT SS, DLT TSS). Applies since 23 Mar 2023.'
  and (select review_status from entities where short_id = 'DLTPR') = 'draft'
  and (
    select count(*)
    from entity_aliases a
    join entities e on e.id = a.entity_id
    where e.short_id = 'DLTPR'
      and a.alias = 'DLT Pilot Regime'
  ) = 1
  and (
    select count(*)
    from entities e
    where e.review_status <> 'rejected'
      and public.normalize_entity_name(e.name) = public.normalize_entity_name('DLT Pilot Regime')
  ) = 1,
  'the short spelling is an alias and the sheet row is unchanged'
);

select pg_temp.assert_true(
  public.resolve_draft_entity('DLT Pilot Regime (CELEX:32022R0858)', 'Regulation')
    = (select id from entities where short_id = 'DLTPR')
  and (
    select count(*)
    from entity_aliases a
    join entities e on e.id = a.entity_id
    where e.short_id = 'DLTPR'
  ) = 1,
  'a second citation spelling reuses the entity without a second alias'
);

-- A department in parentheses is not a citation.
select pg_temp.assert_true(
  public.resolve_draft_entity('European Commission', 'EU institution')
    <> (select id from entities where short_id = 'EC')
  and (select name from entities where short_id = 'EC') = 'DG FISMA'
  and exists (
    select 1
    from entity_aliases a
    join entities e on e.id = a.entity_id
    where e.short_id = 'EC'
      and a.alias = 'European Commission (DG FISMA)'
  ),
  'DG FISMA keeps the long name as an alias and does not absorb European Commission'
);

-- Two sheet entities that share a prefix stay two nodes.
select pg_temp.assert_true(
  (select id from entities where short_id = 'EBP')
    <> (select id from entities where short_id = 'SANDBOX')
  and public.normalize_entity_name((select name from entities where short_id = 'EBP'))
    <> public.normalize_entity_name((select name from entities where short_id = 'SANDBOX'))
  and public.resolve_draft_entity('European Blockchain', 'EU digital infrastructure')
    <> (select id from entities where short_id = 'EBP')
  and public.resolve_draft_entity('European Blockchain', 'EU digital infrastructure')
    <> (select id from entities where short_id = 'SANDBOX')
  and public.resolve_draft_entity('Clearstream', 'Market platform')
    <> (select id from entities where short_id = 'D7'),
  'a shared prefix stays a separate entity'
);

-- More than one exact hit is left separate.
insert into entities (kind, name)
values
  ('Regulation', 'Alpha Thing'),
  ('Regulation', 'Alpha Thing');

select public.resolve_draft_entity('Alpha Thing', 'Regulation');

select pg_temp.assert_true(
  (select count(*) from entities where name = 'Alpha Thing') = 3,
  'two existing Alpha Thing rows stay separate from a third'
);

-- Canonical choice, repoint, and the review guard.
insert into entities (id, kind, name, short_id, created_at)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Regulation', 'Gamma Rule', null, timestamptz '2020-01-01'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'Regulation', 'Gamma Rule (Reg. EU 2024/9)', 'GAMMA', timestamptz '2024-01-01');

insert into entities (id, kind, name, short_id, created_at)
values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'Regulation', 'Delta Rule (Reg. EU 2024/8)', 'DELTA', timestamptz '2020-01-01'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'Regulation', 'Delta Rule', null, timestamptz '2024-01-01');

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
values (
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
  'alias-delta',
  1,
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  (select id from entities where short_id = 'PONTES'),
  'cites',
  'guidance',
  'Draft text.'
);

insert into events (id, entity_id, event_type, review_status)
values (
  'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  'authorisation',
  'draft'
);

set session_replication_role = replica;

update claims
set review_status = 'approved',
    legal_state = 'in_force',
    body = 'Approved body stays.',
    last_verified_at = timestamptz '2026-03-01 00:00:00+00'
where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';

set session_replication_role = origin;

insert into entities (id, kind, name, short_id, created_at)
values
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'Regulation', 'Epsilon Rule', 'EPS1', timestamptz '2020-01-01'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'Regulation', 'Epsilon Rule (CELEX:32024R0001)', 'EPS2', timestamptz '2024-01-01');

insert into claims (claim_key, version, from_entity_id, to_entity_id, relation_label)
values
  ('alias-eps-a', 1, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', (select id from entities where short_id = 'PONTES'), 'cites'),
  ('alias-eps-b', 1, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', (select id from entities where short_id = 'ESMA'), 'cites');

insert into entities (id, kind, name, created_at)
values
  ('ffffffff-ffff-4fff-8fff-fffffffffff1', 'Issuer', 'Zeta Office', timestamptz '2020-01-01'),
  ('ffffffff-ffff-4fff-8fff-fffffffffff2', 'Issuer', 'Zeta Office (eli/reg/2024/7)', timestamptz '2024-01-01');

insert into entities (kind, name)
values
  ('Topic', 'Trio Name'),
  ('Topic', 'Trio Name'),
  ('Topic', 'Trio Name');

select pg_temp.assert_true(
  public.merge_normalized_entity_pairs() = 4,
  'the merge keeps four pairs and leaves the trio'
);

select pg_temp.assert_true(
  not exists (select 1 from entities where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1')
  and (select short_id from entities where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2') = 'GAMMA'
  and (select name from entities where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2')
    = 'Gamma Rule (Reg. EU 2024/9)'
  and exists (
    select 1 from entity_aliases
    where entity_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
      and alias = 'Gamma Rule'
  ),
  'a short_id beats a row with none, and the dropped name is an alias'
);

select pg_temp.assert_true(
  not exists (select 1 from entities where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2')
  and (select from_entity_id from claims where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1')
    = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
  and (select to_entity_id from claims where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1')
    = (select id from entities where short_id = 'PONTES')
  and (select review_status from claims where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1') = 'approved'
  and (select legal_state from claims where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1') = 'in_force'
  and (select body from claims where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1') = 'Approved body stays.'
  and (select last_verified_at from claims where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1')
    = timestamptz '2026-03-01 00:00:00+00'
  and (select entity_id from events where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1')
    = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
  and (select review_status from events where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1') = 'draft'
  and exists (
    select 1 from entity_aliases
    where entity_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
      and alias = 'Delta Rule'
  ),
  'an approved claim is repointed without a change to its gate or its text'
);

select pg_temp.expect_sqlstate(
  $$update claims
    set body = 'should not stick'
    where id = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'$$,
  '55000',
  'claims_review_guard is enabled again after the repoint'
);

select pg_temp.assert_true(
  not exists (select 1 from entities where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1')
  and (select short_id from entities where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2') = 'EPS2'
  and (select count(*) from claims where from_entity_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2') = 2,
  'when both rows have a short_id, the one with more claims survives'
);

select pg_temp.assert_true(
  exists (select 1 from entities where id = 'ffffffff-ffff-4fff-8fff-fffffffffff1')
  and not exists (select 1 from entities where id = 'ffffffff-ffff-4fff-8fff-fffffffffff2')
  and exists (
    select 1 from entity_aliases
    where entity_id = 'ffffffff-ffff-4fff-8fff-fffffffffff1'
      and alias = 'Zeta Office (eli/reg/2024/7)'
  ),
  'with no short_id and no claims, the oldest row survives'
);

select pg_temp.assert_true(
  (select count(*) from entities where name = 'Trio Name') = 3
  and public.merge_normalized_entity_pairs() = 0,
  'a second merge does nothing, and three matches stay apart'
);

-- admin_insert_draft reuses by the normalized name and records the alias.
insert into admin_users (user_id, role)
values ('11111111-1111-4111-8111-111111111111', 'super_admin');

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set role authenticated;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/alias-match.pdf',
  'Alias match',
  'reports on',
  'guidance',
  'ESMA described the pilot. The abstract is not a quotation.',
  '1 Executive Summary',
  'ESMA',
  'EU institution',
  'Widget Regime',
  'Regulation'
);

reset role;

select pg_temp.assert_true(
  c.review_status = 'draft'
  and c.legal_state = 'guidance'
  and c.last_verified_at is null
  and c.body = 'ESMA described the pilot. The abstract is not a quotation.'
  and e.short_id = 'ESMA'
  and e.name = 'ESMA'
  and o.name = 'Widget Regime'
  and o.review_status = 'draft'
  and not exists (select 1 from entity_aliases where entity_id = e.id),
  'an exact name reuses the sheet entity and does not invent an alias'
)
from claims c
join entities e on e.id = c.from_entity_id
join entities o on o.id = c.to_entity_id
where c.relation_label = 'reports on'
  and c.claim_key like 'manual-%';

set role authenticated;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/alias-match-2.pdf',
  'Alias match two',
  'reports on',
  'guidance',
  'The note describes the widget regime. It stays a draft.',
  'Article 2',
  'ESMA',
  'EU institution',
  'Widget Regime (Reg. EU 2024/1)',
  'Other kind'
);

reset role;

select pg_temp.assert_true(
  o.id = (
    select id from entities where name = 'Widget Regime'
  )
  and o.name = 'Widget Regime'
  and o.kind = 'Regulation'
  and o.review_status = 'draft'
  and exists (
    select 1 from entity_aliases a
    where a.entity_id = o.id
      and a.alias = 'Widget Regime (Reg. EU 2024/1)'
  )
  and c.review_status = 'draft'
  and c.last_verified_at is null
  and c.legal_state = 'guidance'
  and (select count(*) from entities where name = 'Widget Regime') = 1,
  'admin_insert_draft reuses the entity and records the citation spelling'
)
from claims c
join entities o on o.id = c.to_entity_id
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
where s.url = 'https://www.esma.europa.eu/sites/default/files/alias-match-2.pdf';

-- Grants. anon and authenticated have no write on the alias table.
select pg_temp.assert_true(
  not has_table_privilege('anon', 'public.entity_aliases', 'insert')
  and not has_table_privilege('anon', 'public.entity_aliases', 'update')
  and not has_table_privilege('anon', 'public.entity_aliases', 'delete')
  and not has_table_privilege('anon', 'public.entity_aliases', 'select')
  and not has_table_privilege('authenticated', 'public.entity_aliases', 'insert')
  and not has_table_privilege('authenticated', 'public.entity_aliases', 'update')
  and not has_table_privilege('authenticated', 'public.entity_aliases', 'delete')
  and not has_table_privilege('authenticated', 'public.entity_aliases', 'select')
  and has_table_privilege('ingest', 'public.entity_aliases', 'select')
  and not has_table_privilege('ingest', 'public.entity_aliases', 'insert')
  and not has_table_privilege('ingest', 'public.entity_aliases', 'update')
  and not has_table_privilege('ingest', 'public.entity_aliases', 'delete')
  and not has_function_privilege('anon', 'public.resolve_draft_entity(text, text, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_insert_draft(text, text, text, legal_state, text, text, text, text, text, text, text, text, text)', 'execute')
  and not has_function_privilege('ingest', 'public.admin_insert_draft(text, text, text, legal_state, text, text, text, text, text, text, text, text, text)', 'execute')
  and has_function_privilege('ingest', 'public.resolve_draft_entity(text, text, uuid, text)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_insert_draft(text, text, text, legal_state, text, text, text, text, text, text, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.merge_normalized_entity_pairs()', 'execute')
  and not has_function_privilege('authenticated', 'public.merge_normalized_entity_pairs()', 'execute')
  and not has_function_privilege('ingest', 'public.merge_normalized_entity_pairs()', 'execute')
  and (
    select count(*)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'admin_insert_draft'
  ) = 1
  and not (
    select p.prosecdef
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'admin_insert_draft'
  ),
  'alias writes stay inside the definer, and admin_insert_draft stays an invoker'
);

select pg_temp.assert_true(
  position('entity_aliases' in pg_get_viewdef('public.map_claims'::regclass)) = 0
  and position('entity_aliases' in pg_get_viewdef('public.claims_current'::regclass)) = 0
  and position('from_entity_name' in pg_get_viewdef('public.map_claims'::regclass)) > 0
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O',
  'the map and claims_current ignore aliases, and the review guard is enabled'
);

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
set role authenticated;

select pg_temp.expect_sqlstate(
  $$select public.resolve_draft_entity('Stranger', 'Kind')$$,
  '42501',
  'a non-admin cannot resolve an entity'
);

reset role;

set role anon;

select pg_temp.expect_sqlstate(
  $$select public.resolve_draft_entity('Stranger', 'Kind')$$,
  '42501',
  'anon cannot resolve an entity'
);

reset role;

set role ingest;

select public.resolve_draft_entity(
  'Ingest Regime (Reg. EU 2024/3)',
  'Regulation',
  '99999999-9999-4999-8999-999999999999'
);

select public.resolve_draft_entity('Ingest Regime', 'Other kind');

select pg_temp.assert_true(
  exists (
  select 1 from entity_aliases
  where entity_id = '99999999-9999-4999-8999-999999999999'
    and alias = 'Ingest Regime'
  ),
  'ingest can select from entity_aliases for categorization'
);

select pg_temp.expect_sqlstate(
  $$insert into entity_aliases (entity_id, alias) values ('99999999-9999-4999-8999-999999999999', 'blocked')$$,
  '42501',
  'ingest cannot insert into entity_aliases'
);

select pg_temp.expect_sqlstate(
  $$update entity_aliases set alias = 'blocked' where entity_id = '99999999-9999-4999-8999-999999999999'$$,
  '42501',
  'ingest cannot update entity_aliases'
);

select pg_temp.expect_sqlstate(
  $$delete from entity_aliases where entity_id = '99999999-9999-4999-8999-999999999999'$$,
  '42501',
  'ingest cannot delete from entity_aliases'
);

reset role;

select pg_temp.assert_true(
  (select count(*) from entities where id = '99999999-9999-4999-8999-999999999999') = 1
  and (select name from entities where id = '99999999-9999-4999-8999-999999999999')
    = 'Ingest Regime (Reg. EU 2024/3)'
  and (select kind from entities where id = '99999999-9999-4999-8999-999999999999') = 'Regulation'
  and (select review_status from entities where id = '99999999-9999-4999-8999-999999999999') = 'draft'
  and exists (
    select 1 from entity_aliases
    where entity_id = '99999999-9999-4999-8999-999999999999'
      and alias = 'Ingest Regime'
  ),
  'ingest reuses the entity it just inserted and records the short alias'
);

rollback;

do $$
declare
  n bigint;
begin
  select count(*) into n from entities where short_id is not null;
  if n <> 47 then
    raise exception 'sheet entities changed: %', n;
  end if;
  select count(*) into n from entity_aliases;
  -- DG FISMA, plus BaFin, ACPR, and CNMV from the D14 migration.
  if n <> 4 then
    raise exception 'aliases remained: %', n;
  end if;
  select count(*) into n from entities where short_id is null;
  if n <> 0 then
    raise exception 'fixture entities remained: %', n;
  end if;
end
$$;
