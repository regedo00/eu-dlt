-- Proves admin_reject_claim against an already-migrated database.
-- Inserts fixture rows only, then rolls them back. Does not connect to the
-- hosted project and does not set a password.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_reject_claim.sql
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
  has_function_privilege('authenticated', 'public.admin_reject_claim(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.admin_reject_claim(uuid)', 'execute')
  and not has_function_privilege('ingest', 'public.admin_reject_claim(uuid)', 'execute')
  and not has_function_privilege('reviewer', 'public.admin_reject_claim(uuid)', 'execute')
  and not has_function_privilege('public', 'public.admin_reject_claim(uuid)', 'execute')
  and not has_column_privilege('authenticated', 'public.claims', 'review_status', 'update')
  and has_function_privilege('authenticated', 'public.admin_promote_claim(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_insert_draft(text, text, text, legal_state, text, text, text, text, text, text, text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.promote_claim(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.promote_source(uuid)', 'execute')
  and has_column_privilege('authenticated', 'public.draft_hits', 'query_name', 'select')
  and has_column_privilege('authenticated', 'public.draft_hits', 'disposition', 'select')
  and not has_column_privilege('authenticated', 'public.draft_hits', 'url', 'update')
  and not has_table_privilege('authenticated', 'public.draft_hits', 'insert')
  and not has_table_privilege('anon', 'public.draft_hits', 'select'),
  'reject is granted only to authenticated, and promote and insert stay as they were'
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
  'https://www.esma.europa.eu/sites/default/files/confirmed-article.pdf',
  'Confirmed article',
  'reports on',
  'guidance',
  'ESMA described the pilot. The abstract is not a quotation.',
  '1 Executive Summary',
  'ESMA',
  'EU institution',
  'DLT Pilot Regime',
  'Regulation'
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
where relation_label = 'reports on';

select admin_promote_claim(id)
from claims
where relation_label = 'reports on';

select pg_temp.expect_sqlstate(
  $$update claims
    set review_status = 'rejected'
    where relation_label = 'reports on'$$,
  '42501',
  'an admin cannot set review_status with a raw update'
);

select pg_temp.expect_sqlstate(
  $$select admin_reject_claim('33333333-3333-4333-8333-333333333333')$$,
  'P0002',
  'a missing claim is not rejected'
);

reset role;

select pg_temp.expect_sqlstate(
  $$update claims
    set review_status = 'rejected'
    where relation_label = 'reports on'$$,
  '55000',
  'the table owner cannot reject an approved claim with a raw update'
);

select set_config('dlt.admin_reject_claim', 'admin_reject_claim', true);

select pg_temp.expect_sqlstate(
  $$update claims
    set review_status = 'rejected',
        body = 'changed'
    where relation_label = 'reports on'$$,
  '55000',
  'a rejection cannot change the claim body'
);

select set_config('dlt.admin_reject_claim', '', true);

select pg_temp.assert_true(
  review_status = 'approved'
  and body = 'ESMA described the pilot. The abstract is not a quotation.',
  'a refused raw update leaves the approved claim'
)
from claims
where relation_label = 'reports on';

create temp table kept (id uuid, verified timestamptz, body text, claim_key text, version int);

insert into kept (id, verified, body, claim_key, version)
select id, last_verified_at, body, claim_key, version
from claims
where relation_label = 'reports on';

grant select on kept to authenticated;

set role authenticated;

select admin_reject_claim(id) from kept;

select pg_temp.assert_true(
  c.review_status = 'rejected'
  and c.body = k.body
  and c.last_verified_at = k.verified
  and c.claim_key = k.claim_key
  and c.version = k.version
  and c.id = k.id,
  'admin_reject_claim keeps the history and only changes review_status'
)
from claims c
join kept k on k.id = c.id;

select pg_temp.assert_true(
  (select review_status from sources
    where url = 'https://www.esma.europa.eu/sites/default/files/confirmed-article.pdf') = 'approved',
  'rejecting a claim does not change the source'
);

reset role;

select pg_temp.assert_true(
  not exists (select 1 from claims_current where id = (select id from kept)),
  'a rejected claim leaves claims_current'
);

select pg_temp.assert_true(
  (select count(*) from claims where id = (select id from kept)) = 1,
  'the rejected claim is not deleted'
);

set role authenticated;

select pg_temp.expect_sqlstate(
  'select admin_reject_claim((select id from kept))',
  '55000',
  'a claim that is already rejected is not rejected again'
);

select admin_insert_draft(
  'https://www.consob.it/web/area-pubblica/still-a-draft',
  null,
  'records',
  'proposal',
  'CONSOB published a note. It stays a draft until approval.',
  'Bollettino',
  'CONSOB',
  'National authority',
  'DLT Pilot Regime',
  'Regulation'
);

select pg_temp.expect_sqlstate(
  $$select admin_reject_claim((select id from claims where relation_label = 'records'))$$,
  '55000',
  'a draft claim is not rejected from the confirmed path'
);

select pg_temp.assert_true(
  review_status = 'draft',
  'a refused rejection leaves the draft'
)
from claims
where relation_label = 'records';

reset role;

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
set role authenticated;

update sources
set rights_class = 'link_only',
    publication_date = '2026-11-24',
    content_hash = repeat('c', 64)
where url = 'https://www.consob.it/web/area-pubblica/still-a-draft';

select admin_promote_source(id)
from sources
where url = 'https://www.consob.it/web/area-pubblica/still-a-draft';

select pg_temp.approve_claim_entities(id)
from claims
where relation_label = 'records';

select admin_promote_claim(id)
from claims
where relation_label = 'records';

select admin_reject_claim(id)
from claims
where relation_label = 'records';

select pg_temp.assert_true(
  review_status = 'rejected'
  and body = 'CONSOB published a note. It stays a draft until approval.',
  'an admin who is not a super admin can reject an approved claim'
)
from claims
where relation_label = 'records';

reset role;

select pg_temp.assert_true(
  not exists (
    select 1 from claims_current where relation_label = 'records'
  ),
  'an admin rejection also leaves claims_current'
);

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
set role authenticated;

select pg_temp.expect_sqlstate(
  $$select admin_reject_claim('11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'a signed-in user who is not an admin cannot reject'
);

reset role;

set role ingest;

select pg_temp.expect_sqlstate(
  $$select admin_reject_claim('11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'ingest cannot call admin_reject_claim'
);

reset role;

set role reviewer;

select pg_temp.expect_sqlstate(
  $$select admin_reject_claim('11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'reviewer cannot call admin_reject_claim'
);

reset role;

insert into draft_hits (query_name, url, disposition, source_id)
select 'dltpr', 'https://www.esma.europa.eu/sites/default/files/confirmed-article.pdf', 'inserted', id
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/confirmed-article.pdf';

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
set role authenticated;

select pg_temp.assert_true(
  (select query_name from draft_hits where disposition = 'inserted') = 'dltpr',
  'a console admin can read the inserted weekly topic'
);

select pg_temp.expect_sqlstate(
  $$select url from draft_hits$$,
  '42501',
  'a console admin cannot read a draft hit URL through the topic grant'
);

reset role;

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
set role authenticated;

select pg_temp.assert_true(
  (select count(query_name) from draft_hits) = 0,
  'a signed-in user who is not an admin cannot read weekly topics'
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
  select count(*) into n from draft_hits;
  if n <> 0 then
    raise exception 'fixture hits remained: %', n;
  end if;
end
$$;
