-- Proves Workstream 1 (dates) on the local database: approve requires a source
-- publication_date and a claim date, the D6/D12 helper still fills a blank
-- claim from its source, and the seven-source backfill writes the stated
-- values once and is a no-op on a second run. Rolls back its own rows. Does
-- not connect to the hosted project.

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
  has_column_privilege('authenticated', 'public.sources', 'publication_date', 'update')
  and has_column_privilege('authenticated', 'public.claims', 'relationship_date', 'update')
  and not has_column_privilege('authenticated', 'public.sources', 'review_status', 'update')
  and not has_column_privilege('authenticated', 'public.claims', 'review_status', 'update')
  and not has_column_privilege('authenticated', 'public.claims', 'published_at', 'update')
  and not has_function_privilege('authenticated', 'public.claim_approve_requires_date()', 'execute')
  and not has_function_privilege('authenticated', 'public.source_approve_requires_date()', 'execute')
  and to_regprocedure('public.apply_ws1_source_dates()') is null,
  'the console can fill the two text dates and still cannot approve directly; the data pass is dropped'
);

-- The date checks run after the defaults and after the review guard.
select pg_temp.assert_true(
  array(
    select t.tgname::text
    from pg_trigger t
    where t.tgrelid = 'public.claims'::regclass
      and not t.tgisinternal
      and t.tgname in ('claims_approve_defaults', 'claims_review_guard', 'claims_review_require_date')
    order by t.tgname
  ) = array['claims_approve_defaults', 'claims_review_guard', 'claims_review_require_date']
  and array(
    select t.tgname::text
    from pg_trigger t
    where t.tgrelid = 'public.sources'::regclass
      and not t.tgisinternal
      and t.tgname in ('sources_approve_defaults', 'sources_review_guard', 'sources_review_require_date')
    order by t.tgname
  ) = array['sources_approve_defaults', 'sources_review_guard', 'sources_review_require_date'],
  'the date triggers exist and fire after the defaults and the review guard'
);


-- Backfill: rows shaped like the hosted ones on 24 Nov 2026. Nine approved
-- sources with no publication_date, plus one approved source that already has
-- a date. The workbook drafts that share these short_ids are set aside first.

update sources
set review_status = 'rejected'
where short_id in ('S3', 'S36', 'S66', 'S69', 'S70', 'S71', 'S72', 'S73', 'S74', 'S75')
  and review_status <> 'approved';

alter table sources disable trigger sources_review_require_date;

insert into sources (url, url_normalized, title, short_id, content_hash, rights_class)
select
  'https://example.test/ws1-' || lower(v.short_id),
  'https://example.test/ws1-' || lower(v.short_id),
  'WS1 ' || v.short_id,
  v.short_id,
  md5(v.short_id) || md5(v.short_id),
  'link_only'
from (values ('S3'), ('S36'), ('S66'), ('S69'), ('S70'), ('S71'), ('S72'), ('S73'), ('S74')) as v(short_id);

insert into sources (url, url_normalized, title, short_id, content_hash, rights_class, publication_date)
values (
  'https://example.test/ws1-s75',
  'https://example.test/ws1-s75',
  'WS1 S75',
  'S75',
  md5('S75') || md5('S75'),
  'link_only',
  '2026-11'
);

select promote_source(id) from sources where url like 'https://example.test/ws1-s%';

alter table sources enable trigger sources_review_require_date;

select pg_temp.assert_true(
  (
    select count(*) from sources
    where review_status = 'approved'
      and short_id in ('S3', 'S36', 'S66', 'S69', 'S70', 'S71', 'S72', 'S73', 'S74')
      and publication_date is null
  ) = 9,
  'the fixture has the nine undated approved sources'
);

create temp table ws1_before as
select s.* from sources s;

create temp table ws1_claims_before as
select c.* from claims c;

\ir ../migrations/20261124170000_ws1_timeline_dates.sql

select pg_temp.assert_true(
  (
    select count(*)
    from sources s
    join (values
      ('S36', '2025-08-27'), ('S69', '2025-12-04'), ('S70', '2022-06-02'),
      ('S71', '2026-11-11'), ('S72', '2026-11-11'), ('S73', '2026-11-09'),
      ('S74', '2026-11-18')
    ) as want(short_id, publication_date)
      on want.short_id = s.short_id and want.publication_date = s.publication_date
    where s.review_status = 'approved'
  ) = 7,
  'the seven sources carry exactly the stated dates'
);

select pg_temp.assert_true(
  (select publication_date from sources where short_id = 'S3' and review_status = 'approved') is null
  and (select publication_date from sources where short_id = 'S66' and review_status = 'approved') is null
  and (select publication_date from sources where short_id = 'S75' and review_status = 'approved') = '2026-11',
  'S3 and S66 stay null, and a source that already had a date keeps it'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from ws1_before b
    join sources s on s.id = b.id
    where (to_jsonb(s) - 'publication_date') is distinct from (to_jsonb(b) - 'publication_date')
  )
  and (
    select count(*)
    from ws1_before b
    join sources s on s.id = b.id
    where s.publication_date is distinct from b.publication_date
  ) = 7
  and (select count(*) from sources) = (select count(*) from ws1_before),
  'only publication_date changed, on seven rows; review_status, rights_class, and last_verified_at are kept'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from ws1_claims_before b
    join claims c on c.id = b.id
    where to_jsonb(c) is distinct from to_jsonb(b)
  )
  and (select count(*) from claims) = (select count(*) from ws1_claims_before),
  'no claim was written'
);

select pg_temp.assert_true(
  (
    select t.tgenabled
    from pg_trigger t
    where t.tgrelid = 'public.sources'::regclass and t.tgname = 'sources_review_guard'
  ) = 'O'
  and to_regprocedure('public.apply_ws1_source_dates()') is null,
  'the review guard is enabled again and the data pass is dropped'
);

select pg_temp.expect_error(
  $$update sources set publication_date = '2020' where short_id = 'S36' and review_status = 'approved'$$,
  '55000',
  'approved rows are not updated',
  'an approved source is locked again after the backfill'
);

drop table if exists pg_temp.ws1_after;
create temp table ws1_after as
select s.* from sources s;

\ir ../migrations/20261124170000_ws1_timeline_dates.sql

select pg_temp.assert_true(
  not exists (
    select 1
    from ws1_after a
    full join sources s on s.id = a.id
    where to_jsonb(s) is distinct from to_jsonb(a)
  ),
  'a second run of the backfill changes nothing'
);

select pg_temp.assert_true(
  (
    select count(*) from sources
    where review_status = 'approved'
      and (publication_date is null or btrim(publication_date) = '')
      and short_id in ('S3', 'S36', 'S66', 'S69', 'S70', 'S71', 'S72', 'S73', 'S74')
  ) = 2,
  'after the backfill two of the nine are still undated: S3 and S66'
);


-- Console path: an undated hot-article draft is refused until the source date
-- is set. Approve then dates the claim from the source.

insert into admin_users (user_id, role) values
  ('71717171-7171-4171-8171-717171717171', 'admin');

select set_config('request.jwt.claim.sub', '71717171-7171-4171-8171-717171717171', true);
set role authenticated;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/ws1-undated.pdf',
  'WS1 undated',
  'reports on dates',
  'guidance',
  'ESMA described the pilot. The abstract is not a quotation.',
  'Paragraph 1',
  'ESMA',
  'EU institution',
  'WS1 topic',
  'Topic'
);

update sources
set rights_class = 'summary_ok',
    content_hash = repeat('7', 64)
where url = 'https://www.esma.europa.eu/sites/default/files/ws1-undated.pdf';

select pg_temp.expect_error(
  format(
    'select admin_promote_source(%L)',
    (select id from sources where url = 'https://www.esma.europa.eu/sites/default/files/ws1-undated.pdf')
  ),
  '55000',
  'The source has no publication date',
  'admin_promote_source refuses a source with no publication date'
);

select pg_temp.assert_true(
  review_status = 'draft' and last_verified_at is null and short_id is null,
  'a refused source stays a draft with no short_id'
)
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/ws1-undated.pdf';

update sources
set publication_date = '2026-11-18'
where url = 'https://www.esma.europa.eu/sites/default/files/ws1-undated.pdf';

select admin_promote_source(id)
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/ws1-undated.pdf';

select pg_temp.approve_claim_entities(c.id)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
where s.url = 'https://www.esma.europa.eu/sites/default/files/ws1-undated.pdf';

select admin_promote_claim(c.id)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
where s.url = 'https://www.esma.europa.eu/sites/default/files/ws1-undated.pdf';

reset role;

select pg_temp.assert_true(
  c.review_status = 'approved'
  and c.published_at = date '2026-11-18'
  and c.relationship_date is null
  and s.publication_date = '2026-11-18',
  'approve fills a blank claim date from the source (full day to published_at)'
)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
where s.url = 'https://www.esma.europa.eu/sites/default/files/ws1-undated.pdf';

-- A year-month source date goes to relationship_date. A claim's own
-- relationship_date is kept and not overwritten by the source date.

set role authenticated;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/ws1-month.pdf',
  'WS1 month',
  'reports on months',
  'guidance',
  'ESMA described the pilot. The abstract is not a quotation.',
  'Paragraph 2',
  'ESMA',
  'EU institution',
  'WS1 topic',
  'Topic',
  '2026-11'
);

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/ws1-own-date.pdf',
  'WS1 own date',
  'reports on its own date',
  'guidance',
  'ESMA described the pilot. The abstract is not a quotation.',
  'Paragraph 3',
  'ESMA',
  'EU institution',
  'WS1 topic',
  'Topic',
  '2026-11-11'
);

update claims
set relationship_date = '2026-11-10'
where relation_label = 'reports on its own date';

update sources
set rights_class = 'summary_ok',
    content_hash = case url
      when 'https://www.esma.europa.eu/sites/default/files/ws1-month.pdf' then repeat('8', 64)
      else repeat('9', 64)
    end
where url in (
  'https://www.esma.europa.eu/sites/default/files/ws1-month.pdf',
  'https://www.esma.europa.eu/sites/default/files/ws1-own-date.pdf'
);

select admin_promote_source(id)
from sources
where url in (
  'https://www.esma.europa.eu/sites/default/files/ws1-month.pdf',
  'https://www.esma.europa.eu/sites/default/files/ws1-own-date.pdf'
);

select pg_temp.approve_claim_entities(id)
from claims
where relation_label in ('reports on months', 'reports on its own date');

select admin_promote_claim(id)
from claims
where relation_label in ('reports on months', 'reports on its own date');

reset role;

select pg_temp.assert_true(
  (select relationship_date from claims where relation_label = 'reports on months') = '2026-11'
  and (select published_at from claims where relation_label = 'reports on months') is null
  and (select relationship_date from claims where relation_label = 'reports on its own date') = '2026-11-10'
  and (select published_at from claims where relation_label = 'reports on its own date') is null
  and (
    select s.publication_date
    from sources s
    where s.url = 'https://www.esma.europa.eu/sites/default/files/ws1-own-date.pdf'
  ) = '2026-11-11',
  'a year-month source date goes to relationship_date, and a claim and its source keep their own dates'
);


-- Raw path: a source approved before this rule (like S3 or S66) has no
-- publication_date. A claim citing it is refused, through promote_claim and
-- through a direct update, with or without a claim date of its own.

alter table sources disable trigger sources_review_require_date;

insert into sources (url, url_normalized, title, content_hash, rights_class)
values (
  'https://example.test/ws1-legacy-undated',
  'https://example.test/ws1-legacy-undated',
  'WS1 legacy undated',
  repeat('6', 64),
  'link_only'
);

select promote_source(id) from sources where url = 'https://example.test/ws1-legacy-undated';

alter table sources enable trigger sources_review_require_date;

insert into claims (claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
select
  'ws1-legacy-claim',
  1,
  (select id from entities where name = 'ESMA' order by created_at limit 1),
  (select id from entities where name = 'WS1 topic' order by created_at limit 1),
  'cites a legacy page',
  'guidance',
  'The claim cites an undated approved page. The abstract is not a quotation.';

insert into claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'Section 1'
from claims c
join sources s on s.url = 'https://example.test/ws1-legacy-undated'
where c.claim_key = 'ws1-legacy-claim';

select pg_temp.approve_claim_entities((select id from claims where claim_key = 'ws1-legacy-claim'));

select pg_temp.expect_error(
  format('select promote_claim(%L)', (select id from claims where claim_key = 'ws1-legacy-claim')),
  '55000',
  'A source of this claim has no publication date',
  'promote_claim refuses a claim whose source and claim are both undated'
);

select pg_temp.expect_error(
  $$update claims set review_status = 'approved' where claim_key = 'ws1-legacy-claim'$$,
  '55000',
  'A source of this claim has no publication date',
  'a direct update cannot skip the date check'
);

update claims set relationship_date = '2023-03-23' where claim_key = 'ws1-legacy-claim';

select pg_temp.expect_error(
  format('select promote_claim(%L)', (select id from claims where claim_key = 'ws1-legacy-claim')),
  '55000',
  'A source of this claim has no publication date',
  'a claim date does not stand in for the source publication date'
);

select pg_temp.assert_true(
  review_status = 'draft' and last_verified_at is null,
  'the refused claim stays a draft'
)
from claims
where claim_key = 'ws1-legacy-claim';

-- A dated source but a claim with every date cleared after the defaults ran:
-- the claim check refuses it.

alter table claims disable trigger claims_approve_defaults;

insert into sources (url, url_normalized, title, content_hash, rights_class, publication_date)
values (
  'https://example.test/ws1-dated',
  'https://example.test/ws1-dated',
  'WS1 dated',
  repeat('5', 64),
  'link_only',
  '2025'
);

select promote_source(id) from sources where url = 'https://example.test/ws1-dated';

insert into claims (claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
select
  'ws1-undated-claim',
  1,
  (select id from entities where name = 'ESMA' order by created_at limit 1),
  (select id from entities where name = 'WS1 topic' order by created_at limit 1),
  'has no date of its own',
  'guidance',
  'The claim has no date. The abstract is not a quotation.';

insert into claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'Section 2'
from claims c
join sources s on s.url = 'https://example.test/ws1-dated'
where c.claim_key = 'ws1-undated-claim';

select pg_temp.approve_claim_entities((select id from claims where claim_key = 'ws1-undated-claim'));

select pg_temp.expect_error(
  format('select promote_claim(%L)', (select id from claims where claim_key = 'ws1-undated-claim')),
  '55000',
  'The claim has no date',
  'promote_claim refuses a claim that still has no date'
);

alter table claims enable trigger claims_approve_defaults;

select promote_claim(id) from claims where claim_key = 'ws1-undated-claim';

select pg_temp.assert_true(
  relationship_date = '2025' and review_status = 'approved',
  'with the defaults on, the same claim takes the year from its source'
)
from claims
where claim_key = 'ws1-undated-claim';


rollback;
