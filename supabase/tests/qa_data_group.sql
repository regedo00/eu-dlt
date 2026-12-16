-- Proves the QA data-group migration on the local database.
-- Rolls back its own rows. Does not connect to the hosted project.
-- The two-row S16 path and the collision failure live here, not in the
-- migration. The migration drops apply_qa_data_group() after the data pass.
-- This file rebuilds that function and calls it on the local workbook,
-- which still has one draft S16 with claims. Production does not run this file.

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

select pg_temp.assert_true(
  (select name from entities where short_id = 'EC') = 'DG FISMA'
  and exists (
    select 1
    from entity_aliases a
    join entities e on e.id = a.entity_id
    where e.short_id = 'EC'
      and a.alias = 'European Commission (DG FISMA)'
  )
  and public.resolve_draft_entity('European Commission', 'EU institution')
    <> (select id from entities where short_id = 'EC')
  and not exists (
    select 1
    from claims
    where relation_label = 'part of'
      and from_entity_id = (select id from entities where short_id = 'EC')
  ),
  'DG FISMA is renamed, keeps its alias, and is not part of a new Commission edge'
);

select pg_temp.assert_true(
  public.resolve_draft_entity(
    'European Securities and Markets Authority (ESMA)',
    'EU institution'
  ) = (select id from entities where short_id = 'ESMA')
  and (select kind from entities where short_id = 'LB') = 'National authority'
  and (select kind from entities where short_id = 'BDF') = 'Central bank'
  and (select kind from entities where short_id = 'CNB') = 'National authority'
  and (select jurisdiction from entities where short_id = 'ESMA') = 'EU'
  and (select jurisdiction from entities where short_id = 'ECB') = 'EU'
  and (select jurisdiction from entities where short_id = 'BAFIN') = 'DE'
  and (select jurisdiction from entities where short_id = 'BDF') = 'FR'
  and (select jurisdiction from entities where short_id = 'AMF_CONSOB') = 'FR / IT'
  and (select jurisdiction from entities where short_id = 'GBBC') = 'International'
  and (select jurisdiction from entities where short_id = 'DFMI') = 'BE'
  and (select jurisdiction from entities where short_id = 'D7') is null,
  'the long ESMA name resolves, kinds stay put, and jurisdictions match the table'
);

select pg_temp.assert_true(
  (select url from sources where short_id = 'S26')
    = 'https://www.regulationtomorrow.com/2026/10/european-parliament-progresses-negotiations-on-misp-package/'
  and (
    select s.url
    from claims c
    join claim_sources cs on cs.claim_id = c.id
    join sources s on s.id = cs.source_id
    where c.claim_key = 'workbook:MASTER_REG>CSDR:amends:2025-12-04'
  ) = 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943'
  and (
    select relationship_date
    from claims
    where claim_key = 'workbook:MASTER_REG>CSDR:amends:2025-12-04'
  ) = '2025-12-04'
  and public.normalize_source_url('https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943')
    = public.normalize_source_url('https://eur-lex.europa.eu/legal-content/EN/TXT?uri=celex%3A52025PC0943')
  and (select tgenabled from pg_trigger where tgname = 'claims_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'sources_review_guard') = 'O'
  and (select tgenabled from pg_trigger where tgname = 'claim_sources_guard') = 'O',
  'S26 keeps the slash, the Master Regulation claim cites the working EUR-Lex URL, and guards are on'
);

select pg_temp.assert_true(
  to_regprocedure('public.apply_qa_data_group()') is null
  and public.canonical_entity_kind('Central bank') = 'Central bank'
  and public.canonical_entity_kind('National authority') = 'National authority'
  and not exists (select 1 from entities where jurisdiction = 'UK')
  and not exists (
    select 1
    from sources
    where review_status <> 'rejected'
      and url_normalized is distinct from public.normalize_source_url(url)
  )
  and exists (
    select 1
    from pg_constraint
    where conname = 'entities_kind_canonical'
      and conrelid = 'public.entities'::regclass
  )
  and public.normalize_source_url('https://example.test/a?Id=AbC')
    = 'https://example.test/a?id=AbC'
  and (select review_status from sources where short_id = 'S16') = 'draft'
  and (select supersedes_source_id from sources where short_id = 'S16') is null,
  'the one-shot helper is gone, URLs are recomputed, and Central bank stays Central bank'
);

do $$
begin
  insert into entities (kind, name) values ('Not a kind', 'Free text kind');
  raise exception 'an unknown kind was stored';
exception
  when check_violation then
    null;
end
$$;

-- Rebuild the helper the migration already dropped, from that migration,
-- and prove the production two-row path plus a leftover URL collision.
\! sed -n '/^create function public.apply_qa_data_group()$/,/^\$apply\$;$/p' supabase/migrations/20261123120000_qa_data_group.sql > /tmp/apply_qa_data_group.sql
\i /tmp/apply_qa_data_group.sql

-- The local workbook has one draft S16. Production has an approved S16 and
-- a second approved row. This proof builds that pair, runs the same function,
-- and rolls the pair back.
do $s16_two_row$
declare
  dead_id uuid;
  live_id uuid;
  before_links bigint;
  after_links bigint;
  encoded_url text := 'https://eur-lex.europa.eu/legal-content/EN/TXT?uri=celex%3A52025PC0943';
  working_url text := 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943';
  stored_norm text := 'https://eur-lex.europa.eu/legal-content/EN/TXT?uri=CELEX:52025PC0943';
begin
  select s.id
  into dead_id
  from public.sources s
  where s.short_id = 'S16';

  if dead_id is null then
    raise exception 'two-row proof needs workbook S16';
  end if;

  select count(*)
  into before_links
  from public.claim_sources
  where source_id = dead_id;

  if before_links < 1 then
    raise exception 'two-row proof needs a claim on S16';
  end if;

  alter table public.sources disable trigger sources_review_guard;

  update public.sources
  set url = encoded_url,
      url_normalized = encoded_url,
      review_status = 'approved'
  where id = dead_id;

  insert into public.sources (url, url_normalized, title, review_status)
  values (working_url, stored_norm, 'Proposal COM(2025) 943 - Master Regulation', 'approved')
  returning id into live_id;

  alter table public.sources enable trigger sources_review_guard;

  perform public.apply_qa_data_group();

  if (select review_status from public.sources where id = dead_id) is distinct from 'rejected' then
    raise exception 'two-row proof: S16 was not rejected';
  end if;

  if (select review_status from public.sources where id = live_id) is distinct from 'approved' then
    raise exception 'two-row proof: the working row did not stay approved';
  end if;

  if (select supersedes_source_id from public.sources where id = live_id) is distinct from dead_id then
    raise exception 'two-row proof: the working row does not supersede S16';
  end if;

  if (select supersedes_source_id from public.sources where id = dead_id) is not null then
    raise exception 'two-row proof: S16 still records a source it supersedes';
  end if;

  if (select url from public.sources where id = dead_id) is distinct from encoded_url then
    raise exception 'two-row proof: S16 was rewritten instead of retired';
  end if;

  if exists (select 1 from public.claim_sources where source_id = dead_id) then
    raise exception 'two-row proof: a claim still cites S16';
  end if;

  select count(*)
  into after_links
  from public.claim_sources
  where source_id = live_id;

  if after_links is distinct from before_links then
    raise exception 'two-row proof: claims were not all repointed (% to %)', before_links, after_links;
  end if;

  if (select url_normalized from public.sources where id = live_id)
       is distinct from public.normalize_source_url(working_url)
  then
    raise exception 'two-row proof: the working URL was not recomputed';
  end if;

  if (select tgenabled from pg_trigger where tgname = 'sources_review_guard') is distinct from 'O'
     or (select tgenabled from pg_trigger where tgname = 'claim_sources_guard') is distinct from 'O'
  then
    raise exception 'two-row proof: a guard was left disabled';
  end if;

  raise exception 'rollback two-row proof';
exception
  when others then
    if sqlerrm = 'rollback two-row proof' then
      null;
    else
      raise;
    end if;
end
$s16_two_row$;

-- Two approved rows that are not the S16 pair, and whose stored keys still
-- differ, fold to one key. The function must stop before it rebuilds the
-- unique indexes.
do $s16_collision$
begin
  alter table public.sources disable trigger sources_review_guard;

  insert into public.sources (url, url_normalized, title, review_status)
  values
    (
      'https://example.test/collide?Id=AbC',
      'https://example.test/collide?Id=AbC',
      'Collision left',
      'approved'
    ),
    (
      'https://example.test/collide?id=AbC',
      'https://example.test/collide?id=AbC',
      'Collision right',
      'approved'
    );

  alter table public.sources enable trigger sources_review_guard;

  perform public.apply_qa_data_group();
  raise exception 'collision proof: the migration accepted a duplicate approved URL';
exception
  when others then
    if sqlerrm like 'approved url_normalized collision:%' then
      null;
    else
      raise;
    end if;
end
$s16_collision$;

do $s16_proof_cleanup$
begin
  if to_regclass('public.sources_url_normalized_active_uidx') is null
     or to_regclass('public.sources_url_hash_active_uidx') is null
     or to_regclass('public.sources_approved_url_normalized_uidx') is not null
     or to_regclass('public.sources_open_url_normalized_uidx') is not null
  then
    raise exception 'URL unique indexes are wrong after the collision proof';
  end if;

  if (select review_status from public.sources where short_id = 'S16') is distinct from 'draft' then
    raise exception 'the rolled-back proof left S16 changed';
  end if;

  if (select supersedes_source_id from public.sources where short_id = 'S16') is not null then
    raise exception 'the rolled-back proof left a supersedes link on S16';
  end if;

  if exists (
    select 1
    from public.sources
    where url like 'https://example.test/collide%'
       or (
         url = 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943'
         and short_id is null
       )
  ) then
    raise exception 'the rolled-back proof left a fixture source';
  end if;

  if (select tgenabled from pg_trigger where tgname = 'sources_review_guard') is distinct from 'O' then
    raise exception 'sources guard left disabled after the proof';
  end if;

  if to_regprocedure('public.apply_qa_data_group()') is null then
    raise exception 'the proof did not rebuild apply_qa_data_group()';
  end if;
end
$s16_proof_cleanup$;

drop function public.apply_qa_data_group();

rollback;

do $$
declare
  n bigint;
begin
  if (select name from entities where short_id = 'EC') <> 'DG FISMA' then
    raise exception 'DG FISMA rename did not commit';
  end if;
  select count(*) into n from entity_aliases;
  -- DG FISMA, plus BaFin, ACPR, and CNMV from the D14 migration.
  if n <> 4 then
    raise exception 'committed alias count: %', n;
  end if;
  if (select tgenabled from pg_trigger where tgname = 'claims_review_guard') <> 'O' then
    raise exception 'claims guard left disabled';
  end if;
end
$$;
