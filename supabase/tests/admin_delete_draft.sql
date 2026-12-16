-- Proves admin_delete_draft against an already-migrated database.
-- Inserts fixture rows only, then rolls them back. Does not connect to the
-- hosted project and does not set a password.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_delete_draft.sql
--
-- The database password does not belong in this file.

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
  has_function_privilege('authenticated', 'public.admin_delete_draft(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.admin_delete_draft(uuid)', 'execute')
  and not has_function_privilege('ingest', 'public.admin_delete_draft(uuid)', 'execute')
  and not has_function_privilege('reviewer', 'public.admin_delete_draft(uuid)', 'execute')
  and not has_function_privilege('public', 'public.admin_delete_draft(uuid)', 'execute')
  and not has_table_privilege('authenticated', 'public.claims', 'delete')
  and not has_table_privilege('authenticated', 'public.sources', 'delete')
  and not has_table_privilege('authenticated', 'public.claim_sources', 'delete')
  and not has_table_privilege('authenticated', 'public.entities', 'delete')
  and not has_table_privilege('anon', 'public.claims', 'delete')
  and not has_table_privilege('public', 'public.claims', 'delete')
  and not has_table_privilege('public', 'public.sources', 'delete')
  and has_table_privilege('reviewer', 'public.claim_sources', 'delete')
  and not has_column_privilege('authenticated', 'public.claims', 'review_status', 'update')
  and has_function_privilege('authenticated', 'public.admin_promote_claim(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_promote_source(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_insert_draft(text, text, text, legal_state, text, text, text, text, text, text, text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.promote_claim(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.promote_source(uuid)', 'execute'),
  'delete is granted only to authenticated, and the approval grants are unchanged'
);

insert into admin_users (user_id, role) values
  ('11111111-1111-4111-8111-111111111111', 'super_admin'),
  ('22222222-2222-4222-8222-222222222222', 'admin');

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set role authenticated;

select pg_temp.expect_sqlstate(
  $$select admin_insert_draft(
      'https://finance.ec.europa.eu/news/example_de',
      'German',
      'notes',
      'guidance',
      'A short abstract of the page.',
      'Article 1'
    )$$,
  '55000',
  'a non-English URL is still not a draft source'
);

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/delete-me.pdf',
  'Delete me',
  'reports on',
  'guidance',
  'ESMA described the pilot. The abstract is not a quotation.',
  '1 Executive Summary',
  'ESMA',
  'EU institution',
  'DLT Pilot Regime',
  'Regulation'
);

reset role;

insert into entities (id, kind, name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Regulation', 'DLT Pilot');

update claims
set from_entity_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
where relation_label = 'reports on';

insert into source_language_pages (source_id, language_code, url, url_normalized)
select id,
       'de',
       'https://www.esma.europa.eu/sites/default/files/delete-me_de.pdf',
       'https://www.esma.europa.eu/sites/default/files/delete-me_de.pdf'
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/delete-me.pdf';

insert into draft_hits (query_name, url, disposition, source_id)
select 'dltpr', url, 'inserted', id
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/delete-me.pdf';

set role authenticated;

select admin_delete_draft(id)
from claims
where relation_label = 'reports on';

reset role;

select pg_temp.assert_true(
  (select count(*) from claims where relation_label = 'reports on') = 0
  and (select count(*) from sources where url = 'https://www.esma.europa.eu/sites/default/files/delete-me.pdf') = 0
  and not exists (
    select 1
    from claim_sources cs
    join sources s on s.id = cs.source_id
    where s.url = 'https://www.esma.europa.eu/sites/default/files/delete-me.pdf'
  )
  and (select count(*) from source_language_pages where url like '%delete-me_de.pdf') = 0
  and (select count(*) from entities where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 1
  and (select source_id from draft_hits where query_name = 'dltpr') is null
  and (select count(*) from draft_hits where query_name = 'dltpr') = 1,
  'confirming deletes the draft, its link, and the unused source, and keeps the entity and the hit'
);

set role authenticated;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/delete-me.pdf',
  'Delete me again',
  'reports on',
  'guidance',
  'The same English page can be entered again after the draft is deleted.',
  '1 Executive Summary',
  'ESMA',
  'EU institution',
  'DLT Pilot Regime',
  'Regulation'
);

reset role;

select pg_temp.assert_true(
  (select count(*) from sources where url = 'https://www.esma.europa.eu/sites/default/files/delete-me.pdf') = 1
  and (select review_status from sources where url = 'https://www.esma.europa.eu/sites/default/files/delete-me.pdf') = 'draft',
  'the same English URL can be entered again'
);

set role authenticated;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/confirmed-article.pdf',
  'Confirmed article',
  'records',
  'guidance',
  'ESMA described the pilot. This claim is approved and must stay.',
  '1 Executive Summary',
  'ESMA',
  'EU institution',
  'DLT Pilot Regime',
  'Regulation'
);

select pg_temp.expect_sqlstate(
  $$select admin_promote_source(id)
    from sources
    where url = 'https://www.esma.europa.eu/sites/default/files/confirmed-article.pdf'$$,
  '55000',
  'a source without a rights class is still not approved'
);

update sources
set rights_class = 'summary_ok',
    publication_date = '2026-11-24',
    content_hash = repeat('b', 64)
where url = 'https://www.esma.europa.eu/sites/default/files/confirmed-article.pdf';

select admin_promote_source(id)
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/confirmed-article.pdf';

select pg_temp.approve_claim_entities(id)
from claims
where relation_label = 'records';

select admin_promote_claim(id)
from claims
where relation_label = 'records';

select pg_temp.expect_sqlstate(
  $$select admin_delete_draft(id) from claims where relation_label = 'records'$$,
  '55000',
  'an approved claim is refused'
);

select pg_temp.expect_sqlstate(
  $$delete from claims where relation_label = 'records'$$,
  '42501',
  'an admin cannot delete an approved claim with a raw delete'
);

reset role;

select pg_temp.assert_true(
  review_status = 'approved'
  and body = 'ESMA described the pilot. This claim is approved and must stay.',
  'a refused delete leaves the approved claim'
)
from claims
where relation_label = 'records';

select pg_temp.assert_true(
  review_status = 'approved',
  'a refused delete leaves the approved source'
)
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/confirmed-article.pdf';

select pg_temp.assert_true(
  exists (select 1 from claims_current where relation_label = 'records'),
  'an approved claim stays in claims_current'
);

select pg_temp.expect_sqlstate(
  $$delete from claims where relation_label = 'records'$$,
  '55000',
  'the table owner still cannot delete an approved claim'
);

set role authenticated;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/approved-source.pdf',
  'Approved source',
  'keeps the source',
  'guidance',
  'The source is approved. The claim is still a draft and can be deleted.',
  'Section 2',
  'ESMA',
  'EU institution',
  'DLT Pilot Regime',
  'Regulation'
);

update sources
set rights_class = 'link_only',
    publication_date = '2026-11-24',
    content_hash = repeat('d', 64)
where url = 'https://www.esma.europa.eu/sites/default/files/approved-source.pdf';

select admin_promote_source(id)
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/approved-source.pdf';

select admin_delete_draft(id)
from claims
where relation_label = 'keeps the source';

select pg_temp.expect_sqlstate(
  $$select admin_insert_draft(
      'https://www.esma.europa.eu/sites/default/files/approved-source.pdf',
      'Open beside the approved source',
      'opens again',
      'guidance',
      'An approved source blocks a new open draft.',
      'Section 3',
      'ESMA',
      'EU institution',
      'DLT Pilot Regime',
      'Regulation'
    )$$,
  '55000',
  'an approved source blocks another live row for the same URL'
);

reset role;

select pg_temp.assert_true(
  (select count(*) from claims where relation_label = 'keeps the source') = 0
  and (select review_status from sources where title = 'Approved source') = 'approved'
  and (select count(*) from sources
       where url = 'https://www.esma.europa.eu/sites/default/files/approved-source.pdf') = 1,
  'deleting a draft leaves the approved source, and the URL is not entered again'
);

set role authenticated;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/shared.pdf',
  'Shared page',
  'shares',
  'proposal',
  'This draft shares its source and its entity with another claim.',
  'Article 1',
  'ESMA',
  'EU institution',
  'DLT Pilot Regime',
  'Regulation'
);

reset role;

insert into entities (id, kind, name)
values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'EU institution', 'Shared institution'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Regulation', 'Shared regime');

insert into claims (claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body)
values (
  'manual-shared',
  1,
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'also shares',
  'proposal',
  'The other draft still uses the source and the entity.'
);

insert into claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'Article 2'
from claims c
join sources s on s.url = 'https://www.esma.europa.eu/sites/default/files/shared.pdf'
where c.claim_key = 'manual-shared';

update claims
set from_entity_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
where relation_label = 'shares';

set role authenticated;

select admin_delete_draft(id)
from claims
where relation_label = 'shares';

select pg_temp.expect_sqlstate(
  $$select admin_insert_draft(
      'https://www.esma.europa.eu/sites/default/files/shared.pdf',
      'Shared again',
      'notes',
      'guidance',
      'This URL is still used by the other claim.',
      'Article 3',
      'ESMA',
      'EU institution',
      'DLT Pilot Regime',
      'Regulation'
    )$$,
  '55000',
  'a source another claim uses is not freed'
);

reset role;

select pg_temp.assert_true(
  (select count(*) from claims where relation_label = 'shares') = 0
  and (select count(*) from claims where claim_key = 'manual-shared') = 1
  and (select from_entity_id from claims where claim_key = 'manual-shared')
    = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  and (select count(*) from entities where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') = 1
  and (select review_status from sources where url = 'https://www.esma.europa.eu/sites/default/files/shared.pdf')
    = 'draft'
  and exists (
    select 1
    from claim_sources cs
    join claims c on c.id = cs.claim_id
    join sources s on s.id = cs.source_id
    where c.claim_key = 'manual-shared'
      and s.url = 'https://www.esma.europa.eu/sites/default/files/shared.pdf'
  ),
  'a source or entity another claim uses is kept'
);

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
set role authenticated;

select admin_insert_draft(
  'https://www.consob.it/web/area-pubblica/still-open',
  null,
  'notes',
  'guidance',
  'CONSOB published a note. An admin who is not a super admin can delete it.',
  'Bollettino',
  'CONSOB',
  'National authority',
  'DLT Pilot Regime',
  'Regulation'
);

reset role;

update claims
set review_status = 'needs_review'
where relation_label = 'notes'
  and body like 'CONSOB%';

update sources
set review_status = 'needs_review'
where url = 'https://www.consob.it/web/area-pubblica/still-open';

set role authenticated;

select admin_delete_draft(id)
from claims
where relation_label = 'notes'
  and body like 'CONSOB%';

reset role;

select pg_temp.assert_true(
  (select count(*) from claims where body like 'CONSOB%') = 0
  and (select count(*) from sources where url = 'https://www.consob.it/web/area-pubblica/still-open') = 0,
  'an admin who is not a super admin can delete an open draft'
);

set role authenticated;

select admin_insert_draft(
  'https://www.consob.it/web/area-pubblica/still-open',
  'Open again',
  'notes',
  'guidance',
  'The needs_review draft was deleted, so this URL can be entered again.',
  'Bollettino',
  'CONSOB',
  'National authority',
  'DLT Pilot Regime',
  'Regulation'
);

reset role;

select pg_temp.assert_true(
  (select count(*) from sources where url = 'https://www.consob.it/web/area-pubblica/still-open') = 1,
  'deleting a needs_review draft frees its URL'
);

set role authenticated;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/has-an-event.pdf',
  'Has an event',
  'cites',
  'guidance',
  'An event still points at this source, so the draft stays.',
  'Section 1',
  'ESMA',
  'EU institution',
  'DLT Pilot Regime',
  'Regulation'
);

reset role;

insert into events (event_type, source_id)
select 'authorisation', id
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/has-an-event.pdf';

set role authenticated;

select pg_temp.expect_sqlstate(
  $$select admin_delete_draft(id) from claims where relation_label = 'cites'$$,
  '55000',
  'a draft whose source has an event is not deleted'
);

reset role;

select pg_temp.assert_true(
  (select count(*) from claims where relation_label = 'cites') = 1
  and (select review_status from claims where relation_label = 'cites') = 'draft'
  and (select count(*) from events where event_type = 'authorisation') = 1
  and (select count(*) from sources where url = 'https://www.esma.europa.eu/sites/default/files/has-an-event.pdf') = 1,
  'a refused delete leaves the draft, the source, and the event'
);

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
set role authenticated;

select pg_temp.expect_sqlstate(
  $$select admin_delete_draft('11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'a signed-in user who is not an admin cannot delete a draft'
);

reset role;

set role ingest;

select pg_temp.expect_sqlstate(
  $$select admin_delete_draft('11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'ingest cannot call admin_delete_draft'
);

reset role;

set role reviewer;

select pg_temp.expect_sqlstate(
  $$select admin_delete_draft('11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'reviewer cannot call admin_delete_draft'
);

reset role;

set role anon;

select pg_temp.expect_sqlstate(
  $$select admin_delete_draft('11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'anon cannot call admin_delete_draft'
);

reset role;

rollback;

do $$
declare
  n bigint;
begin
  select count(*) into n from admin_users;
  if n <> 0 then
    raise exception 'admin users remained: %', n;
  end if;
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
  select count(*) into n
  from claim_sources cs
  join claims c on c.id = cs.claim_id
  where c.claim_key not like 'workbook:%';
  if n <> 0 then
    raise exception 'fixture claim_sources remained: %', n;
  end if;
  select count(*) into n from draft_hits;
  if n <> 0 then
    raise exception 'fixture hits remained: %', n;
  end if;
  select count(*) into n from source_language_pages;
  if n <> 0 then
    raise exception 'fixture language pages remained: %', n;
  end if;
  select count(*) into n from events;
  if n <> 0 then
    raise exception 'fixture events remained: %', n;
  end if;
end
$$;
