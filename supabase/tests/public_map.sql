-- Proves the public map read against an already-migrated database.
-- Inserts fixture rows only, then rolls them back. Does not approve a draft
-- that fails the stop rule, does not load sample edges, and does not connect
-- to the hosted project.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/public_map.sql
--
-- The database password does not belong in this file. The script expects an
-- empty claims table so the final check can show that nothing remained.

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
  to_regclass('public.map_claims') is not null,
  'map_claims exists'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from pg_class
    where oid = 'public.map_claims'::regclass
      and coalesce(reloptions, array[]::text[]) @> array['security_invoker=true']
  ),
  'map_claims does not run as the caller'
);

select pg_temp.assert_true(
  position('claims_current' in pg_get_functiondef('reader.map_claim_rows()'::regprocedure)) > 0
  and position('map_claim_rows' in pg_get_viewdef('public.map_claims'::regclass, true)) > 0
  and (select prosecdef from pg_proc where oid = 'reader.map_claim_rows()'::regprocedure),
  'map_claims reads claims_current through the owner function'
);

select pg_temp.assert_true(
  has_table_privilege('anon', 'public.map_claims', 'select')
  and has_table_privilege('authenticated', 'public.map_claims', 'select')
  and not has_table_privilege('anon', 'public.map_claims', 'insert')
  and not has_table_privilege('anon', 'public.map_claims', 'update')
  and not has_table_privilege('anon', 'public.map_claims', 'delete')
  and not has_table_privilege('authenticated', 'public.map_claims', 'insert')
  and not has_table_privilege('authenticated', 'public.map_claims', 'update')
  and not has_table_privilege('authenticated', 'public.map_claims', 'delete')
  and not has_table_privilege('public', 'public.map_claims', 'insert')
  and not has_table_privilege('public', 'public.map_claims', 'update')
  and not has_table_privilege('public', 'public.map_claims', 'delete'),
  'anon and authenticated can select the map and cannot write it'
);

select pg_temp.assert_true(
  has_table_privilege('anon', 'public.map_entity_themes', 'select')
  and has_table_privilege('authenticated', 'public.map_entity_themes', 'select')
  and not has_table_privilege('anon', 'public.map_entity_themes', 'insert')
  and not has_table_privilege('anon', 'public.map_entity_themes', 'update')
  and not has_table_privilege('anon', 'public.map_entity_themes', 'delete')
  and not has_table_privilege('authenticated', 'public.map_entity_themes', 'insert')
  and not has_table_privilege('authenticated', 'public.map_entity_themes', 'update')
  and not has_table_privilege('authenticated', 'public.map_entity_themes', 'delete')
  and not has_table_privilege('anon', 'public.themes', 'select')
  and not has_table_privilege('anon', 'public.entity_themes', 'select')
  and not has_table_privilege('anon', 'public.theme_groups', 'select'),
  'anon and authenticated can select map themes and anon cannot read the theme tables'
);

select pg_temp.assert_true(
  not has_table_privilege('anon', 'public.claims', 'select')
  and not has_table_privilege('anon', 'public.sources', 'select')
  and not has_table_privilege('anon', 'public.entities', 'select')
  and not has_table_privilege('anon', 'public.claim_sources', 'select')
  and not has_table_privilege('anon', 'public.claims_current', 'select')
  and not has_table_privilege('anon', 'public.events', 'select')
  and not has_table_privilege('authenticated', 'public.claims_current', 'select')
  and not has_function_privilege('anon', 'public.promote_claim(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.promote_claim(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.admin_promote_claim(uuid)', 'execute')
  and has_function_privilege('anon', 'reader.map_claim_rows()', 'execute')
  and has_function_privilege('authenticated', 'reader.map_claim_rows()', 'execute'),
  'the map grant does not open claims_current, the base tables, or approval'
);

insert into entities (kind, name)
values
  ('Regulation', 'DLT Pilot Regime'),
  ('Eurosystem project', 'Pontes'),
  ('Issuer', 'North issuer'),
  ('Market platform', 'South venue');

insert into sources (url, url_normalized, title, publisher, content_hash, rights_class)
values (
  'https://example.test/map-source',
  'https://example.test/map-source',
  'Map source',
  'Example',
  repeat('a', 64),
  null
);

insert into claims (
  claim_key,
  version,
  from_entity_id,
  to_entity_id,
  relation_label,
  legal_state,
  body
)
select
  'draft-reference',
  1,
  (select id from entities where name = 'DLT Pilot Regime' order by created_at desc limit 1),
  (select id from entities where name = 'Pontes' order by created_at desc limit 1),
  'includes',
  'proposal',
  'This draft must stay off the map.';

insert into claim_sources (claim_id, source_id, quote_or_locator)
select
  (select id from claims where claim_key = 'draft-reference'),
  (select id from sources where url = 'https://example.test/map-source'),
  'Article 1';

insert into claims (
  claim_key,
  version,
  from_entity_id,
  to_entity_id,
  relation_label,
  legal_state,
  body,
  published_at,
  applicable_from
)
select
  'map-passes',
  1,
  (select id from entities where name = 'North issuer' order by created_at desc limit 1),
  (select id from entities where name = 'South venue' order by created_at desc limit 1),
  'operates',
  'in_force',
  'The issuer operates the venue.',
  date '2024-01-01',
  date '2024-03-01';

insert into claim_sources (claim_id, source_id)
select
  (select id from claims where claim_key = 'map-passes'),
  (select id from sources where url = 'https://example.test/map-source');

insert into claims (
  claim_key,
  version,
  from_entity_id,
  to_entity_id,
  relation_label,
  legal_state,
  body
)
select
  'fixture-sample',
  1,
  (select id from entities where name = 'North issuer' order by created_at desc limit 1),
  (select id from entities where name = 'South venue' order by created_at desc limit 1),
  'records',
  'guidance',
  'A fixture key stays out.';

insert into claim_sources (claim_id, source_id, quote_or_locator)
select
  (select id from claims where claim_key = 'fixture-sample'),
  (select id from sources where url = 'https://example.test/map-source'),
  'Article 9';

set role reviewer;

update sources
set rights_class = 'link_only',
    publication_date = '2026-11-24'
where url = 'https://example.test/map-source';

select promote_source((select id from sources where url = 'https://example.test/map-source'));

update claim_sources
set quote_or_locator = 'Article 1'
where claim_id = (select id from claims where claim_key = 'map-passes');

select pg_temp.approve_claim_entities((select id from claims where claim_key = 'map-passes'));
select pg_temp.approve_claim_entities((select id from claims where claim_key = 'fixture-sample'));
select promote_claim((select id from claims where claim_key = 'map-passes'));
select promote_claim((select id from claims where claim_key = 'fixture-sample'));

reset role;

select pg_temp.assert_true(
  (select count(*) from claims_current where claim_key = 'map-passes') = 1
  and not exists (select 1 from claims_current where claim_key = 'draft-reference')
  and not exists (select 1 from claims_current where claim_key = 'fixture-sample'),
  'claims_current still drops the draft and the fixture key'
);

select pg_temp.assert_true(
  (select count(*) from map_claims where claim_key = 'map-passes') = 1
  and not exists (select 1 from map_claims where from_entity_name = 'DLT Pilot Regime')
  and not exists (select 1 from map_claims where to_entity_name = 'Pontes')
  and not exists (select 1 from map_claims where claim_key = 'fixture-sample')
  and not exists (select 1 from map_claims where claim_key = 'draft-reference'),
  'map_claims keeps the approved claim and drops the draft names'
);

set role anon;

select pg_temp.assert_true(
  (select from_entity_name from map_claims where claim_key = 'map-passes') = 'North issuer'
  and (select to_entity_name from map_claims where claim_key = 'map-passes') = 'South venue'
  and not exists (
    select 1 from map_claims
    where from_entity_name = 'DLT Pilot Regime' or to_entity_name = 'Pontes'
  ),
  'anon reads the approved map row and not the draft reference names'
);

select pg_temp.expect_sqlstate(
  'select count(*) from claims',
  '42501',
  'anon cannot read claims'
);

select pg_temp.expect_sqlstate(
  'select count(*) from claims_current',
  '42501',
  'anon cannot read claims_current'
);

select pg_temp.expect_sqlstate(
  'select count(*) from sources',
  '42501',
  'anon cannot read sources'
);

reset role;

set role authenticated;

select pg_temp.assert_true(
  (select count(*) from claims) = 0,
  'a non-admin session does not read claims through the base table'
);

select pg_temp.assert_true(
  (select count(*) from map_claims where claim_key = 'map-passes') = 1
  and not exists (select 1 from map_claims where claim_key = 'draft-reference'),
  'a non-admin session can read the approved map row'
);

reset role;

rollback;

do $$
declare
  n bigint;
begin
  select count(*) into n from claims where claim_key not like 'workbook:%';
  if n <> 0 then
    raise exception 'fixture claims remained: %', n;
  end if;
  select count(*) into n from sources where short_id is null;
  if n <> 0 then
    raise exception 'fixture sources remained: %', n;
  end if;
  select count(*) into n from entities where short_id is null;
  if n <> 0 then
    raise exception 'fixture entities remained: %', n;
  end if;
end
$$;
