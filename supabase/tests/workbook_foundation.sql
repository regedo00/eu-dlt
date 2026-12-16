-- Proves the directed edge and the workbook load.
-- The rows are drafts. A second run of the load does not duplicate them.
-- This script rolls back its own changes. It does not connect to the hosted project.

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
  exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'claims'
      and column_name = 'from_entity_id'
  )
  and exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'claims'
      and column_name = 'to_entity_id'
  )
  and not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'claims'
      and column_name in ('entity_id', 'other_entity_id')
  )
  and exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'entities'
      and column_name in ('short_id', 'description')
    having count(*) = 2
  )
  and exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sources'
      and column_name in (
        'short_id', 'publication_date', 'source_type', 'topic',
        'jurisdiction', 'relevance', 'key_point', 'publisher'
      )
    having count(*) = 8
  )
  and not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sources'
      and column_name = 'category'
  ),
  'claims use from_entity_id and to_entity_id, and the workbook columns exist'
);

select pg_temp.assert_true(
  (select count(*) from entities where short_id is not null) = 47
  and (select count(*) from sources where short_id is not null) = 68
  and (select count(*) from claims where claim_key like 'workbook:%') = 57
  and (select count(*) from claim_sources cs
       join claims c on c.id = cs.claim_id
       where c.claim_key like 'workbook:%') = 64,
  'the workbook load stored every entity, source, edge, and supporting source'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from claims
    where claim_key like 'workbook:%'
      and (
        review_status is distinct from 'draft'
        or legal_state is not null
        or last_verified_at is not null
        or body is not null
      )
  )
  and not exists (
    select 1
    from sources
    where short_id like 'S%'
      and (
        review_status is distinct from 'draft'
        or rights_class is not null
        or last_verified_at is not null
      )
  )
  and not exists (
    select 1
    from claims_current
    where claim_key like 'workbook:%'
  )
  and not exists (
    select 1
    from map_claims
    where claim_key like 'workbook:%'
  ),
  'imported drafts stay out of claims_current and the public map'
);

select pg_temp.assert_true(
  (select url from sources where short_id = 'S1')
    = 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858'
  and not exists (
    select 1
    from sources
    where url_normalized like '%/eli/reg/2022/858/oj/eng'
  )
  and (select url from sources where short_id = 'S15')
    = 'https://ec.europa.eu/commission/presscorner/detail/en/speech_25_2931'
  and (select url from sources where short_id = 'S46')
    = 'https://group.boerse-stuttgart.com/media/vbngt2t5/260915-mr-rebranding-seturionx.pdf'
  and (select publisher from sources where short_id = 'S1') = 'EUR-Lex'
  and (select publication_date from sources where short_id = 'S19') = '2026-02'
  and (select publication_date from sources where short_id = 'S2') is null
  and (select source_type from sources where short_id = 'S7') = 'Supervisory register'
  and (select relevance from sources where short_id = 'S1') = 'Core'
  and (select kind from entities where short_id = 'DLTPR') = 'Regulation'
  and (select description from entities where short_id = 'PONTES')
    = 'Bridge between market DLT platforms and TARGET; live since 21 Sep 2026, 24/7 by 2028.',
  'S1 is the English CELEX page, http rows are https, and sheet fields are stored as written'
);

select pg_temp.assert_true(
  exists (
    select 1
    from claims c
    join entities f on f.id = c.from_entity_id
    join entities t on t.id = c.to_entity_id
    where f.short_id = 'BAFIN'
      and t.short_id = 'X21'
      and c.relation_label = 'authorised (DLT TSS)'
      and c.relationship_date = '2024-12-03'
      and c.legal_state is null
  )
  and exists (
    select 1
    from claims c
    join entities f on f.id = c.from_entity_id
    join entities t on t.id = c.to_entity_id
    where f.short_id = 'D7'
      and t.short_id = 'PONTES'
      and c.relation_label = 'cash leg via'
      and c.relationship_date = '2026-11'
  )
  and not exists (
    select 1
    from claim_sources cs
    join sources s on s.id = cs.source_id
    where s.short_id = 'S2'
  ),
  'sheet relation text is kept, and a source with no relationship has no edge'
);

select pg_temp.expect_sqlstate(
  format(
    'select promote_claim(%L)',
    (select id from claims where claim_key = 'workbook:BAFIN>X21:authorised (DLT TSS):2024-12-03')
  ),
  '55000',
  'an imported draft is not approved'
);

select pg_temp.assert_true(
  not exists (select 1 from claims_current where claim_key like 'workbook:%'),
  'a refused approval leaves the imported draft out of claims_current'
);

-- A second run must not add rows. An approved row may receive a null
-- publisher or relationship date, and must keep its gate and its text.
set session_replication_role = replica;

update sources
set review_status = 'approved',
    rights_class = 'link_only',
    content_hash = repeat('ab', 32),
    last_verified_at = timestamptz '2026-01-01 00:00:00+00',
    publisher = null
where short_id = 'S68';

update claims
set review_status = 'approved',
    legal_state = 'guidance',
    body = 'Approved text stays.',
    last_verified_at = timestamptz '2026-01-02 00:00:00+00',
    relationship_date = null
where claim_key = 'workbook:D7>PONTES:cash leg via:2026-11';

set session_replication_role = origin;

\ir ../migrations/20261119210000_workbook_load.sql

select pg_temp.assert_true(
  (select count(*) from entities where short_id is not null) = 47
  and (select count(*) from sources where short_id is not null) = 68
  and (select count(*) from claims where claim_key like 'workbook:%') = 57
  and (select count(*) from claim_sources cs
       join claims c on c.id = cs.claim_id
       where c.claim_key like 'workbook:%') = 64
  and (select count(*) from entities where short_id = 'DLTPR') = 1
  and (select count(*) from sources where short_id = 'S1') = 1
  and (select count(*) from claims where relation_label = 'cash leg via') = 1,
  'running the workbook load again does not duplicate entities, sources, or edges'
);

select pg_temp.assert_true(
  (select publisher from sources where short_id = 'S68') = 'EBSI'
  and (select review_status from sources where short_id = 'S68') = 'approved'
  and (select rights_class from sources where short_id = 'S68') = 'link_only'
  and (select last_verified_at from sources where short_id = 'S68')
    = timestamptz '2026-01-01 00:00:00+00'
  and (select body from claims where claim_key = 'workbook:D7>PONTES:cash leg via:2026-11')
    = 'Approved text stays.'
  and (select legal_state from claims where claim_key = 'workbook:D7>PONTES:cash leg via:2026-11')
    = 'guidance'
  and (select review_status from claims where claim_key = 'workbook:D7>PONTES:cash leg via:2026-11')
    = 'approved'
  and (select last_verified_at from claims where claim_key = 'workbook:D7>PONTES:cash leg via:2026-11')
    = timestamptz '2026-01-02 00:00:00+00'
  and (select relationship_date from claims where claim_key = 'workbook:D7>PONTES:cash leg via:2026-11')
    = '2026-11'
  and not exists (
    select 1 from claims_current
    where claim_key = 'workbook:D7>PONTES:cash leg via:2026-11'
  ),
  'a second run fills an empty publisher and date without changing an approved gate or claim text'
);

rollback;
