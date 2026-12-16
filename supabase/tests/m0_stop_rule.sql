-- Proves the M0 stop rule against an already-migrated database.
-- Inserts fixture rows only, then rolls them back. Does not load sample edges.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/m0_stop_rule.sql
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
  enum_range(null::legal_state)::text
    = '{proposal,adopted,in_force,applicable,repealed,guidance}',
  'legal_state labels'
);

select pg_temp.assert_true(
  enum_range(null::review_status)::text
    = '{draft,needs_review,approved,rejected}',
  'review_status labels'
);

select pg_temp.assert_true(
  not rolsuper and not rolbypassrls and not rolcanlogin and not rolinherit,
  'ingest is not a login, superuser, or bypassrls role'
)
from pg_roles
where rolname = 'ingest';

select pg_temp.assert_true(
  not rolsuper and not rolbypassrls and not rolcanlogin,
  'reviewer is not a login or superuser role'
)
from pg_roles
where rolname = 'reviewer';

select pg_temp.assert_true(
  has_function_privilege('reviewer', 'public.promote_source(uuid)', 'execute')
  and has_function_privilege('reviewer', 'public.promote_claim(uuid)', 'execute')
  and has_function_privilege('reviewer', 'public.promote_event(uuid)', 'execute')
  and has_function_privilege('reviewer', 'public.new_claim_version(uuid)', 'execute'),
  'reviewer can execute the promote functions'
);

select pg_temp.assert_true(
  not has_function_privilege('ingest', 'public.promote_source(uuid)', 'execute')
  and not has_function_privilege('ingest', 'public.promote_claim(uuid)', 'execute')
  and not has_function_privilege('ingest', 'public.promote_event(uuid)', 'execute')
  and not has_function_privilege('ingest', 'public.new_claim_version(uuid)', 'execute'),
  'ingest cannot execute the promote functions'
);

select pg_temp.assert_true(
  not has_column_privilege('ingest', 'public.sources', 'review_status', 'update')
  and not has_column_privilege('ingest', 'public.sources', 'review_status', 'insert')
  and not has_column_privilege('ingest', 'public.sources', 'rights_class', 'update')
  and not has_column_privilege('ingest', 'public.sources', 'last_verified_at', 'update')
  and has_column_privilege('ingest', 'public.claims', 'body', 'insert')
  and not has_column_privilege('ingest', 'public.claims', 'body', 'update')
  and not has_column_privilege('ingest', 'public.claims', 'review_status', 'update')
  and has_column_privilege('ingest', 'public.claim_sources', 'quote_or_locator', 'insert')
  and not has_column_privilege('ingest', 'public.claim_sources', 'quote_or_locator', 'update')
  and not has_column_privilege('ingest', 'public.events', 'occurred_at', 'insert')
  and not has_table_privilege('ingest', 'public.sources', 'delete')
  and not has_table_privilege('ingest', 'public.claims', 'delete')
  and not has_table_privilege('ingest', 'public.events', 'delete'),
  'ingest can insert a draft body and locator, and still cannot approve, change them, set rights, or delete'
);

select pg_temp.assert_true(
  has_column_privilege('reviewer', 'public.sources', 'rights_class', 'update')
  and has_column_privilege('reviewer', 'public.claims', 'body', 'update')
  and has_table_privilege('reviewer', 'public.claims_current', 'select'),
  'reviewer can set rights_class and body and read claims_current'
);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    if has_table_privilege('anon', 'public.sources', 'select')
       or has_table_privilege('anon', 'public.claims', 'insert')
       or has_table_privilege('anon', 'public.claims_current', 'select')
       or has_function_privilege('anon', 'public.promote_claim(uuid)', 'execute')
       or (
         to_regprocedure('public.admin_promote_claim(uuid)') is not null
         and has_function_privilege('anon', 'public.admin_promote_claim(uuid)', 'execute')
       )
       or (
         to_regclass('public.admin_users') is not null
         and has_table_privilege('anon', 'public.admin_users', 'select')
       ) then
      raise exception 'anon has a grant';
    end if;
  end if;

  -- The admin console grants authenticated a draft path. It still cannot
  -- read claims_current, execute promote_claim, or write review_status.
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    if has_table_privilege('authenticated', 'public.claims_current', 'select')
       or has_function_privilege('authenticated', 'public.promote_claim(uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.promote_source(uuid)', 'execute')
       or has_column_privilege('authenticated', 'public.sources', 'review_status', 'update')
       or has_column_privilege('authenticated', 'public.sources', 'last_verified_at', 'update')
       or has_column_privilege('authenticated', 'public.claims', 'review_status', 'update')
       or has_column_privilege('authenticated', 'public.claims', 'last_verified_at', 'update') then
      raise exception 'authenticated can approve directly or read claims_current';
    end if;
  end if;

  if to_regrole('public') is null then
    null;
  end if;
end
$$;

select pg_temp.assert_true(
  not has_table_privilege('public', 'public.sources', 'select')
  and not has_function_privilege('public', 'public.promote_claim(uuid)', 'execute'),
  'public has no table or promote grant'
);

-- ingest can insert a draft and cannot approve it, even if the column grant
-- is widened for this transaction.

set role ingest;

insert into sources (url, url_normalized, title, publisher)
values (
  'https://example.test/ingest-draft',
  'https://example.test/ingest-draft',
  'Ingest draft',
  'Example'
);

select pg_temp.assert_true(
  review_status = 'draft'
  and rights_class is null
  and content_hash is null
  and last_verified_at is null,
  'ingest insert stays an unverified draft'
)
from sources
where url = 'https://example.test/ingest-draft';

select pg_temp.expect_sqlstate(
  $$insert into sources (url, url_normalized, review_status)
    values ('https://example.test/ingest-approved', 'https://example.test/ingest-approved', 'approved')$$,
  '42501',
  'ingest cannot insert an approved source'
);

select pg_temp.expect_sqlstate(
  $$update sources
    set review_status = 'approved'
    where url = 'https://example.test/ingest-draft'$$,
  '42501',
  'ingest cannot update review_status'
);

reset role;

grant update (review_status, last_verified_at) on sources to ingest;

set role ingest;

select pg_temp.expect_sqlstate(
  $$update sources
    set review_status = 'approved', last_verified_at = transaction_timestamp()
    where url = 'https://example.test/ingest-draft'$$,
  '42501',
  'ingest cannot approve even with a widened column grant'
);

reset role;

revoke update (review_status, last_verified_at) on sources from ingest;

-- Indexes: one approved row and one open draft may share a CELEX.
-- They may not share a normalised URL. Two open drafts may not share either.
-- The same hash on a live row may not.

insert into sources (url, url_normalized, celex, content_hash, rights_class, review_status, publication_date)
values (
  'https://example.test/celex-approved',
  'https://example.test/celex-approved',
  '32022R0858',
  repeat('a', 64),
  'link_only',
  'draft',
  '2022-06-02'
);

select pg_temp.expect_sqlstate(
  $$insert into sources (url, url_normalized, celex, review_status)
    values (
      'https://example.test/celex-second-draft',
      'https://example.test/celex-second-draft',
      '32022R0858',
      'draft'
    )$$,
  '23505',
  'two open drafts cannot share a CELEX'
);

update sources
set review_status = 'needs_review'
where url = 'https://example.test/celex-approved';

select pg_temp.expect_sqlstate(
  $$insert into sources (url, url_normalized, celex, review_status)
    values (
      'https://example.test/celex-third',
      'https://example.test/celex-third',
      '32022R0858',
      'draft'
    )$$,
  '23505',
  'a draft and a needs_review row cannot share a CELEX'
);

update sources
set review_status = 'approved',
    last_verified_at = transaction_timestamp()
where url = 'https://example.test/celex-approved';

insert into sources (
  url, url_normalized, celex, content_hash, rights_class, review_status, publication_date
) values (
  'https://example.test/celex-newer-draft',
  'https://example.test/celex-newer-draft',
  '32022R0858',
  repeat('c', 64),
  'link_only',
  'draft',
  '2022-06'
);

select pg_temp.assert_true(
  (select count(*) from sources where celex = '32022R0858') = 2,
  'one approved source and one open draft may share a CELEX'
);

select pg_temp.expect_sqlstate(
  $$update sources
    set review_status = 'approved', last_verified_at = transaction_timestamp()
    where url = 'https://example.test/celex-newer-draft'$$,
  '23505',
  'a second approved row cannot take the same CELEX'
);

insert into sources (url, url_normalized, review_status)
values (
  'https://example.test/open-url',
  'https://example.test/open-url',
  'draft'
);

select pg_temp.expect_sqlstate(
  $$insert into sources (url, url_normalized, review_status)
    values (
      'https://example.test/open-url-b',
      'https://example.test/open-url',
      'draft'
    )$$,
  '23505',
  'two open rows cannot share a normalised URL'
);

select pg_temp.expect_sqlstate(
  $$insert into sources (url, url_normalized, content_hash, rights_class, review_status)
    values (
      'https://example.test/hash-copy',
      'https://example.test/celex-approved',
      repeat('a', 64),
      'link_only',
      'needs_review'
    )$$,
  '23505',
  'a live row cannot repeat a normalised URL and hash'
);

select pg_temp.expect_sqlstate(
  $$insert into sources (url, url_normalized, content_hash, review_status)
    values (
      'https://example.test/celex-approved-next',
      'https://example.test/celex-approved',
      repeat('d', 64),
      'draft'
    )$$,
  '23505',
  'a live row cannot share a normalised URL with another live row'
);

insert into sources (
  url, url_normalized, content_hash, rights_class, review_status
) values (
  'https://example.test/rejected-hash',
  'https://example.test/rejected-hash',
  repeat('a', 64),
  'do_not_use',
  'rejected'
);

select pg_temp.assert_true(
  exists (
    select 1 from sources
    where url = 'https://example.test/rejected-hash'
      and review_status = 'rejected'
  ),
  'a rejected row may repeat a hash held by an approved row when the URL differs'
);

-- The URL-hash index ignores rejected rows, so the same pair can be rejected
-- beside a live row. Same URL as the approved row is a different index.

insert into sources (
  url, url_normalized, content_hash, review_status
) values (
  'https://example.test/rejected-same-url',
  'https://example.test/celex-approved',
  repeat('a', 64),
  'rejected'
);

select pg_temp.expect_sqlstate(
  $$insert into sources (url, url_normalized, rights_class)
    values ('https://example.test/bad-class', 'https://example.test/bad-class', 'full_text')$$,
  '23514',
  'rights_class is limited to the working set'
);

-- Stop rule. Dates on the draft are not verification.

create temp table fixture (
  label text primary key,
  id uuid not null
);

grant select, insert on fixture to reviewer, ingest;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select on fixture to service_role;
  end if;
end
$$;

insert into entities (kind, name, external_ids)
values ('Regulation', 'Fixture regime', '{"draft_node_id": "FIXTURE"}')
returning id;

insert into fixture (label, id)
select 'entity', id from entities where name = 'Fixture regime';

insert into entities (kind, name)
values ('EU institution', 'Fixture institution');

insert into fixture (label, id)
select 'other', id from entities where name = 'Fixture institution';

insert into sources (
  url,
  url_normalized,
  title,
  publisher,
  celex,
  content_hash,
  rights_class
) values (
  'https://example.test/publishable',
  'https://example.test/publishable',
  'Publishable source',
  'Example',
  '52025PC0943',
  repeat('e', 64),
  null
);

insert into fixture (label, id)
select 'source', id from sources where url = 'https://example.test/publishable';

insert into claims (
  claim_key,
  version,
  from_entity_id,
  to_entity_id,
  relation_label,
  legal_state,
  body,
  published_at
)
select
  'current-passes',
  1,
  (select id from fixture where label = 'entity'),
  (select id from fixture where label = 'other'),
  'proposed',
  null,
  null,
  date '2022-05-30';

insert into fixture (label, id)
select 'claim', id from claims where claim_key = 'current-passes' and version = 1;

insert into claim_sources (claim_id, source_id)
select
  (select id from fixture where label = 'claim'),
  (select id from fixture where label = 'source');

select pg_temp.expect_sqlstate(
  format(
    'select promote_source(%L)',
    (select id from fixture where label = 'source')
  ),
  '55000',
  'promote_source fails when rights_class is null'
);

select pg_temp.assert_true(
  review_status = 'draft' and last_verified_at is null and rights_class is null,
  'a missing rights_class does not stamp verification'
)
from sources
where id = (select id from fixture where label = 'source');

set role reviewer;

update sources
set rights_class = 'link_only',
    publication_date = '2026-11-24'
where id = (select id from fixture where label = 'source');

select promote_source((select id from fixture where label = 'source'));

select pg_temp.assert_true(
  review_status = 'approved'
  and last_verified_at = transaction_timestamp()
  and rights_class = 'link_only',
  'promote_source stamps transaction time'
)
from sources
where id = (select id from fixture where label = 'source');

select pg_temp.expect_sqlstate(
  format(
    'update sources set title = %L where id = %L',
    'rewritten',
    (select id from fixture where label = 'source')
  ),
  '55000',
  'reviewer cannot update an approved source'
);

select pg_temp.expect_sqlstate(
  format(
    'select promote_claim(%L)',
    (select id from fixture where label = 'claim')
  ),
  '55000',
  'promote_claim fails when legal_state is null'
);

select pg_temp.assert_true(
  review_status = 'draft'
  and last_verified_at is null
  and published_at = date '2022-05-30',
  'a null legal_state does not turn the draft date into last_verified_at'
)
from claims
where id = (select id from fixture where label = 'claim');

select pg_temp.assert_true(
  not exists (
    select 1 from claims_current
    where id = (select id from fixture where label = 'claim')
  ),
  'a claim with null legal_state stays out of claims_current'
);

update claims
set legal_state = 'proposal'
where id = (select id from fixture where label = 'claim');

select pg_temp.expect_sqlstate(
  format(
    'select promote_claim(%L)',
    (select id from fixture where label = 'claim')
  ),
  '55000',
  'promote_claim fails when body is empty'
);

update claims
set body = 'The Commission proposed the package.'
where id = (select id from fixture where label = 'claim');

select pg_temp.expect_sqlstate(
  format(
    'select promote_claim(%L)',
    (select id from fixture where label = 'claim')
  ),
  '55000',
  'promote_claim fails when quote_or_locator is empty'
);

update claim_sources
set quote_or_locator = '   '
where claim_id = (select id from fixture where label = 'claim');

select pg_temp.expect_sqlstate(
  format(
    'select promote_claim(%L)',
    (select id from fixture where label = 'claim')
  ),
  '55000',
  'promote_claim fails when the locator is blank'
);

update claim_sources
set quote_or_locator = 'Article 1'
where claim_id = (select id from fixture where label = 'claim');

-- A direct approval cannot keep a date invented from published_at.
select pg_temp.approve_claim_entities((select id from fixture where label = 'claim'));

update claims
set
  review_status = 'approved',
  last_verified_at = timestamptz '2022-05-30 00:00:00+00'
where id = (select id from fixture where label = 'claim');

select pg_temp.assert_true(
  review_status = 'approved'
  and last_verified_at = transaction_timestamp()
  and last_verified_at > timestamptz '2023-01-01',
  'approval stamps transaction time instead of the draft date'
)
from claims
where id = (select id from fixture where label = 'claim');

select pg_temp.assert_true(
  (select count(*) from claims_current where claim_key = 'current-passes') = 1,
  'a claim that passes the stop rule is in claims_current'
);

select pg_temp.expect_sqlstate(
  format(
    'update claims set body = %L where id = %L',
    'edited in place',
    (select id from fixture where label = 'claim')
  ),
  '55000',
  'an approved claim is not updated in place'
);

select new_claim_version((select id from fixture where label = 'claim'));

insert into fixture (label, id)
select 'claim-v2', id
from claims
where claim_key = 'current-passes' and version = 2;

select pg_temp.assert_true(
  version = 2
  and review_status = 'draft'
  and last_verified_at is null
  and supersedes_claim_id = (select id from fixture where label = 'claim')
  and body = 'The Commission proposed the package.'
  and published_at = date '2022-05-30'
  and legal_state = 'proposal',
  'new_claim_version inserts a draft and copies the body'
)
from claims
where id = (select id from fixture where label = 'claim-v2');

select pg_temp.assert_true(
  review_status = 'approved'
  and body = 'The Commission proposed the package.',
  'the approved claim is unchanged by new_claim_version'
)
from claims
where id = (select id from fixture where label = 'claim');

select pg_temp.assert_true(
  (select id from claims_current where claim_key = 'current-passes')
    = (select id from fixture where label = 'claim'),
  'claims_current keeps the approved version while the next one is a draft'
);

update claims
set body = 'Corrected body.'
where id = (select id from fixture where label = 'claim-v2');

insert into claim_sources (claim_id, source_id, quote_or_locator)
select
  (select id from fixture where label = 'claim-v2'),
  (select id from fixture where label = 'source'),
  'Article 2';

select pg_temp.approve_claim_entities((select id from fixture where label = 'claim-v2'));
select promote_claim((select id from fixture where label = 'claim-v2'));

select pg_temp.assert_true(
  (select id from claims_current where claim_key = 'current-passes')
    = (select id from fixture where label = 'claim-v2'),
  'claims_current keeps the latest approved version that passes'
);

select pg_temp.assert_true(
  not exists (
    select 1 from claims_current
    where id = (select id from fixture where label = 'claim')
  ),
  'an older approved version drops out of claims_current'
);

insert into sources (url, url_normalized, content_hash, rights_class, publication_date)
values (
  'https://example.test/second-source',
  'https://example.test/second-source',
  repeat('f', 64),
  'link_only',
  '2024'
);

select pg_temp.expect_sqlstate(
  format(
    'insert into claim_sources (claim_id, source_id, quote_or_locator) values (%L, %L, %L)',
    (select id from fixture where label = 'claim-v2'),
    (select id from sources where url = 'https://example.test/second-source'),
    'Article 9'
  ),
  '55000',
  'claim_sources of an approved claim are not changed'
);

reset role;

-- The table owner and a bypassrls role are bound by the same trigger.

select pg_temp.expect_sqlstate(
  format(
    'update claims set body = %L where id = %L',
    'owner rewrite',
    (select id from fixture where label = 'claim')
  ),
  '55000',
  'the table owner cannot update an approved claim'
);

select pg_temp.expect_sqlstate(
  $$insert into claims (claim_key, version, review_status, legal_state, body, last_verified_at)
    values ('owner-inserted', 1, 'approved', 'proposal', 'no', transaction_timestamp())$$,
  '55000',
  'rows are not inserted as approved'
);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role')
     and has_table_privilege('service_role', 'public.claims', 'update') then
    execute 'set role service_role';
    begin
      update claims
      set body = 'service rewrite'
      where id = (select id from fixture where label = 'claim');
      raise exception 'service_role updated an approved claim';
    exception
      when object_not_in_prerequisite_state then
        null;
    end;
    execute 'reset role';
  end if;
end
$$;

set role ingest;

select pg_temp.assert_true(
  (select celex from sources where url = 'https://example.test/publishable') = '52025PC0943'
  and (select review_status from claims where claim_key = 'current-passes' and version = 2) = 'approved',
  'ingest can read dedupe columns on an approved row'
);

select pg_temp.expect_sqlstate(
  format(
    'update claims set relation_label = %L where id = %L',
    'tampered',
    (select id from fixture where label = 'claim')
  ),
  '55000',
  'ingest cannot update an approved claim'
);

select pg_temp.expect_sqlstate(
  format('select promote_claim(%L)', (select id from fixture where label = 'claim-v2')),
  '42501',
  'ingest cannot call promote_claim'
);

insert into claims (
  claim_key, version, from_entity_id, to_entity_id, relation_label, published_at
)
select
  'ingest-open',
  1,
  (select id from fixture where label = 'entity'),
  (select id from fixture where label = 'other'),
  'noted',
  date '2024-01-02';

update claims
set legal_state = 'guidance'
where claim_key = 'ingest-open';

select pg_temp.assert_true(
  legal_state = 'guidance'
  and review_status = 'draft'
  and last_verified_at is null
  and body is null,
  'ingest may store a draft legal_state and still cannot verify the row'
)
from claims
where claim_key = 'ingest-open';

reset role;

select pg_temp.assert_true(
  not exists (select 1 from claims_current where claim_key = 'ingest-open'),
  'an ingest draft stays out of claims_current'
);

-- do_not_use can be approved as a source and still keeps a claim out of the view.

insert into sources (
  url, url_normalized, content_hash, rights_class, publication_date
) values (
  'https://example.test/do-not-use',
  'https://example.test/do-not-use',
  repeat('9', 64),
  'do_not_use',
  '2026-11-24'
);

select promote_source(id)
from sources
where url = 'https://example.test/do-not-use';

insert into claims (
  claim_key, version, legal_state, body, from_entity_id, to_entity_id
)
select
  'do-not-use-claim',
  1,
  'guidance',
  'This must not be current.',
  (select id from fixture where label = 'entity'),
  (select id from fixture where label = 'other');

insert into claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'page 1'
from claims c
join sources s on s.url = 'https://example.test/do-not-use'
where c.claim_key = 'do-not-use-claim';

select pg_temp.expect_sqlstate(
  format(
    'select promote_claim(%L)',
    (select id from claims where claim_key = 'do-not-use-claim')
  ),
  '55000',
  'promote_claim rejects a do_not_use source'
);

select pg_temp.assert_true(
  not exists (select 1 from claims_current where claim_key = 'do-not-use-claim'),
  'do_not_use keeps the claim out of claims_current'
);

-- summary_ok and short_quote are publishable. Each gets its own claim.

insert into sources (url, url_normalized, content_hash, rights_class, publication_date)
values
  ('https://example.test/summary', 'https://example.test/summary', repeat('1', 64), 'summary_ok', '2026-11-24'),
  ('https://example.test/quote', 'https://example.test/quote', repeat('2', 64), 'short_quote', '2026-11-24');

select promote_source(id)
from sources
where url in ('https://example.test/summary', 'https://example.test/quote');

insert into claims (claim_key, version, legal_state, body, from_entity_id, to_entity_id)
select
  claim_key,
  1,
  legal_state,
  body,
  (select id from fixture where label = 'entity'),
  (select id from fixture where label = 'other')
from (values
  ('summary-ok-claim', 'in_force'::legal_state, 'A summary is enough.'),
  ('short-quote-claim', 'applicable'::legal_state, 'A short quote is enough.')
) as rows(claim_key, legal_state, body);

insert into claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'heading'
from claims c
join sources s on s.url = 'https://example.test/summary'
where c.claim_key = 'summary-ok-claim';

insert into claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'recital 4'
from claims c
join sources s on s.url = 'https://example.test/quote'
where c.claim_key = 'short-quote-claim';

select pg_temp.approve_claim_entities(id)
from claims
where claim_key in ('summary-ok-claim', 'short-quote-claim');

select promote_claim(id)
from claims
where claim_key in ('summary-ok-claim', 'short-quote-claim');

select pg_temp.assert_true(
  (select count(*) from claims_current
    where claim_key in ('summary-ok-claim', 'short-quote-claim')) = 2,
  'summary_ok and short_quote pass the stop rule'
);

-- A fixture key that otherwise passes stays out of the view.

insert into claims (
  claim_key, version, legal_state, body, published_at, from_entity_id, to_entity_id
)
select
  'fixture-passes',
  1,
  'adopted',
  'Fixture body.',
  date '2023-03-23',
  (select id from fixture where label = 'entity'),
  (select id from fixture where label = 'other');

insert into claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'Article 8'
from claims c
join sources s on s.url = 'https://example.test/publishable'
where c.claim_key = 'fixture-passes';

select pg_temp.approve_claim_entities(id) from claims where claim_key = 'fixture-passes';
select promote_claim(id) from claims where claim_key = 'fixture-passes';

select pg_temp.assert_true(
  review_status = 'approved' and last_verified_at = transaction_timestamp(),
  'a fixture claim can be approved inside the rolled-back proof'
)
from claims
where claim_key = 'fixture-passes';

select pg_temp.assert_true(
  not exists (select 1 from claims_current where claim_key like 'fixture-%'),
  'claims_current excludes claim_key values that start with fixture-'
);

-- The view's own filters, independent of the trigger. These rows are deleted
-- before the trigger is turned back on.

set session_replication_role = replica;

insert into claims (
  id, claim_key, version, legal_state, body, last_verified_at, review_status,
  from_entity_id, to_entity_id
)
select
  id,
  claim_key,
  1,
  legal_state,
  body,
  last_verified_at,
  'approved',
  (select id from fixture where label = 'entity'),
  (select id from fixture where label = 'other')
from (values
  (
    '00000000-0000-4000-8000-000000000001'::uuid,
    'missing-legal-state',
    null::legal_state,
    'Body without a state.',
    transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000000002'::uuid,
    'missing-verified-at',
    'proposal'::legal_state,
    'Body without verification.',
    null::timestamptz
  ),
  (
    '00000000-0000-4000-8000-000000000003'::uuid,
    'missing-body',
    'proposal'::legal_state,
    null::text,
    transaction_timestamp()
  )
) as rows(id, claim_key, legal_state, body, last_verified_at);

insert into sources (
  id, url, url_normalized, content_hash, rights_class, review_status, last_verified_at
) values (
  '00000000-0000-4000-8000-000000000010',
  'https://example.test/unverified-source',
  'https://example.test/unverified-source',
  repeat('7', 64),
  null,
  'approved',
  transaction_timestamp()
);

insert into claims (
  id, claim_key, version, legal_state, body, last_verified_at, review_status,
  from_entity_id, to_entity_id
)
select
  '00000000-0000-4000-8000-000000000004',
  'missing-rights-class',
  1,
  'guidance',
  'Cites a source with no rights class.',
  transaction_timestamp(),
  'approved',
  (select id from fixture where label = 'entity'),
  (select id from fixture where label = 'other');

insert into claim_sources (claim_id, source_id, quote_or_locator) values
  ('00000000-0000-4000-8000-000000000001', (select id from fixture where label = 'source'), 'Article 1'),
  ('00000000-0000-4000-8000-000000000002', (select id from fixture where label = 'source'), 'Article 1'),
  ('00000000-0000-4000-8000-000000000003', (select id from fixture where label = 'source'), 'Article 1'),
  ('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000010', 'Article 1');

set session_replication_role = origin;

select pg_temp.assert_true(
  not exists (
    select 1 from claims_current
    where claim_key in (
      'missing-legal-state',
      'missing-verified-at',
      'missing-body',
      'missing-rights-class'
    )
  ),
  'a missing rights_class, legal_state, last_verified_at, or body keeps the claim out of claims_current'
);

set session_replication_role = replica;

delete from claim_sources
where claim_id in (
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000004'
);

delete from claims
where id in (
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000004'
);

delete from sources
where id = '00000000-0000-4000-8000-000000000010';

set session_replication_role = origin;

-- Events: occurred_at and a publishable source are required. The draft date
-- is not filled in by the function.

insert into events (event_type, entity_id, source_id, occurred_at)
select
  'authorisation',
  (select id from fixture where label = 'entity'),
  (select id from fixture where label = 'source'),
  null;

select pg_temp.expect_sqlstate(
  format(
    'select promote_event(%L)',
    (select id from events where event_type = 'authorisation')
  ),
  '55000',
  'promote_event fails when occurred_at is null'
);

select pg_temp.assert_true(
  last_verified_at is null and review_status = 'draft',
  'a missing occurred_at does not stamp the event'
)
from events
where event_type = 'authorisation';

set role reviewer;

update events
set occurred_at = date '2024-12-03'
where event_type = 'authorisation';

select promote_event(id) from events where event_type = 'authorisation';

select pg_temp.assert_true(
  review_status = 'approved'
  and occurred_at = date '2024-12-03'
  and last_verified_at = transaction_timestamp(),
  'promote_event keeps the day a person set and stamps transaction time'
)
from events
where event_type = 'authorisation';

select pg_temp.expect_sqlstate(
  $$update events set event_type = 'rewritten' where event_type = 'authorisation'$$,
  '55000',
  'an approved event is not updated'
);

reset role;

set role ingest;

select pg_temp.expect_sqlstate(
  $$update events set event_type = 'tampered' where event_type = 'authorisation'$$,
  '55000',
  'ingest cannot update an approved event'
);

insert into events (event_type, entity_id)
select 'council_general_approach', (select id from fixture where label = 'entity');

select pg_temp.assert_true(
  occurred_at is null and last_verified_at is null and review_status = 'draft',
  'ingest leaves occurred_at null'
)
from events
where event_type = 'council_general_approach';

insert into ingest_runs (query_name, started_at, outcome, result_count)
values ('dltpr', transaction_timestamp(), 'empty', 0);

insert into draft_hits (ingest_run_id, query_name, url, publish_date, disposition)
select id, 'dltpr', 'https://example.test/hit', date '2026-01-15', 'held'
from ingest_runs
where query_name = 'dltpr';

select pg_temp.assert_true(
  (select count(*) from claims where published_at = date '2026-01-15') = 0,
  'a search publish_date is not copied onto a claim'
);

reset role;

select pg_temp.expect_sqlstate(
  $$insert into ingest_runs (query_name, started_at, outcome) values ('bad', now(), 'pending')$$,
  '23514',
  'ingest outcome is ok, empty, or error'
);

-- Nothing in this script is a sample edge from the HTML draft.
select pg_temp.assert_true(
  not exists (select 1 from entities where external_ids ->> 'draft_node_id' = 'DLTPR'),
  'the sample edges are not imported'
);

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
  select count(*) into n from events;
  if n <> 0 then
    raise exception 'fixture events remained: %', n;
  end if;
  select count(*) into n from entities where short_id is null;
  if n <> 0 then
    raise exception 'fixture entities remained: %', n;
  end if;
  select count(*) into n
  from claim_sources cs
  join claims c on c.id = cs.claim_id
  where c.claim_key not like 'workbook:%';
  if n <> 0 then
    raise exception 'fixture claim_sources remained: %', n;
  end if;
  select count(*) into n from ingest_runs;
  if n <> 0 then
    raise exception 'fixture ingest_runs remained: %', n;
  end if;
  select count(*) into n from draft_hits;
  if n <> 0 then
    raise exception 'fixture draft_hits remained: %', n;
  end if;
end
$$;
