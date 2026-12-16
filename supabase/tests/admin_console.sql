-- Proves the admin console path against an already-migrated database.
-- Inserts fixture rows only, then rolls them back. Does not connect to the
-- hosted project and does not set a password.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_console.sql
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
  public.normalize_source_url('https://example.test/ingest-draft')
    = 'https://example.test/ingest-draft'
  and public.normalize_source_url('https://example.com/') = 'https://example.com/'
  and public.normalize_source_url('https://example.com') = 'https://example.com'
  and public.normalize_source_url('https://example.com:443/a') = 'https://example.com:443/a'
  and public.normalize_source_url('https://example.com./a/') = 'https://example.com/a'
  and public.normalize_source_url('https://user:pass@example.test/a') = 'https://example.test/a'
  and public.normalize_source_url('https://example.test/a/b/?q=1&b=2#f')
    = 'https://example.test/a/b?q=1&b=2'
  and public.normalize_source_url('HTTPS://Finance.EC.Europa.EU/news/Example_EN/')
    = 'https://finance.ec.europa.eu/news/Example_EN'
  and public.normalize_source_url('https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32022R0858')
    = 'https://eur-lex.europa.eu/legal-content/EN/TXT?uri=celex:32022r0858'
  and public.normalize_source_url('https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943')
    = public.normalize_source_url('https://eur-lex.europa.eu/legal-content/EN/TXT?uri=celex%3A52025PC0943')
  and public.normalize_source_url('not a url') = 'not a url',
  'normalize_source_url matches the weekly search'
);

select pg_temp.assert_true(
  public.source_url_is_english('https://example.test/ingest-draft')
  and public.source_url_is_english('https://www.esma.europa.eu/sites/default/files/2026-01/Authorised_DLT_Market_Infrastructures.pdf')
  and public.source_url_is_english('https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en')
  and not public.source_url_is_english('https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de')
  and not public.source_url_is_english('https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_sk')
  and not public.source_url_is_english('https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=en')
  and public.source_url_is_english('https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng')
  and not public.source_url_is_english('https://eur-lex.europa.eu/eli/reg/2022/858/oj/ita')
  and public.source_url_is_english('https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng/')
  and public.source_url_is_english('https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32022R0858')
  and not public.source_url_is_english('https://eur-lex.europa.eu/legal-content/IT/TXT/?uri=CELEX%3A32022R0858')
  and public.source_url_is_english('https://www.ecb.europa.eu/press/pr/date/2025/html/ecb.pr250101~example.en.html')
  and not public.source_url_is_english('https://www.ecb.europa.eu/press/pr/date/2025/html/ecb.pr250101~example.de.html')
  and public.source_url_is_english('https://www.consob.it/web/area-pubblica/bollettino')
  and not public.source_url_is_english('https://finance.ec.europa.eu/news/foo_EN')
  and public.source_url_is_english('https://finance.ec.europa.eu/news/foo_en.pdf')
  and not public.source_url_is_english('https://finance.ec.europa.eu/news/foo_de.pdf')
  and public.source_url_is_english('https://finance.ec.europa.eu/news/foo_sk/')
  and public.source_url_is_english('https://finance.ec.europa.eu/news/foo_en?prefLang=xx')
  and not public.source_url_is_english('https://finance.ec.europa.eu/news/foo_en?PrefLang=de')
  and not public.source_url_is_english('https://eur-lex.europa.eu/legal-content/en/TXT/?uri=CELEX:1')
  and not public.source_url_is_english('https://eur-lex.europa.eu/eli/reg/2022/858/oj/ENG')
  and not public.source_url_is_english('https://www.ecb.europa.eu/a/b.EN.html')
  and not public.source_url_is_english('https://finance.ec.europa.eu/detail/it/page')
  and not public.source_url_is_english('not a url'),
  'source_url_is_english matches the weekly search'
);

select pg_temp.assert_true(
  not has_function_privilege('ingest', 'public.admin_promote_source(uuid)', 'execute')
  and not has_function_privilege('ingest', 'public.admin_promote_claim(uuid)', 'execute')
  and not has_function_privilege('ingest', 'public.admin_insert_draft(text, text, text, legal_state, text, text, text, text, text, text, text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.promote_source(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.promote_claim(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.new_claim_version(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_promote_source(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.admin_promote_claim(uuid)', 'execute')
  and not has_column_privilege('authenticated', 'public.sources', 'review_status', 'update')
  and not has_column_privilege('authenticated', 'public.sources', 'last_verified_at', 'update')
  and not has_column_privilege('authenticated', 'public.claims', 'review_status', 'update')
  and not has_column_privilege('authenticated', 'public.claims', 'last_verified_at', 'update')
  and has_column_privilege('authenticated', 'public.sources', 'rights_class', 'update')
  and has_column_privilege('authenticated', 'public.sources', 'publisher', 'insert')
  and has_column_privilege('authenticated', 'public.sources', 'publication_date', 'insert')
  and has_column_privilege('authenticated', 'public.sources', 'content_hash', 'update')
  and has_column_privilege('authenticated', 'public.claims', 'body', 'update')
  and has_column_privilege('authenticated', 'public.claim_sources', 'quote_or_locator', 'update')
  and not has_table_privilege('authenticated', 'public.claims_current', 'select')
  and has_column_privilege('ingest', 'public.claims', 'body', 'insert')
  and not has_column_privilege('ingest', 'public.claims', 'body', 'update')
  and not has_column_privilege('ingest', 'public.sources', 'rights_class', 'update'),
  'console grants do not give ingest approval or authenticated a raw approve'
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
  'a non-English URL is not a draft source'
);

select pg_temp.expect_sqlstate(
  $$select admin_insert_draft(
      'http://www.esma.europa.eu/example',
      null,
      'notes',
      'guidance',
      'A short abstract of the page.',
      'Article 1'
    )$$,
  '55000',
  'a draft source URL must be https'
);

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/hot-article.pdf',
  'Hot article',
  'reports on',
  'guidance',
  'ESMA described the pilot. The abstract is not a quotation.',
  '1 Executive Summary',
  'ESMA',
  'EU institution',
  'DLT Pilot Regime',
  'Regulation'
);

select pg_temp.assert_true(
  s.review_status = 'draft'
  and s.last_verified_at is null
  and s.rights_class is null
  and s.content_hash is null
  and s.url_normalized = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf'
  and s.publisher = 'ESMA'
  and s.publication_date is null
  and c.review_status = 'draft'
  and c.last_verified_at is null
  and c.claim_key = 'manual-' || s.id::text
  and c.version = 1
  and c.legal_state = 'guidance'
  and c.body = 'ESMA described the pilot. The abstract is not a quotation.'
  and cs.quote_or_locator = '1 Executive Summary',
  'a hot article is a draft source and a draft claim'
)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
where c.relation_label = 'reports on';

select pg_temp.assert_true(
  to_regclass('public.sources_url_normalized_active_uidx') is not null
  and to_regclass('public.sources_open_url_normalized_uidx') is null
  and to_regclass('public.sources_approved_url_normalized_uidx') is null,
  'one live URL index replaces the split open and approved indexes'
);

do $$
begin
  perform admin_insert_draft(
    'https://www.esma.europa.eu/sites/default/files/hot-article.pdf',
    'Hot article again',
    'notes the',
    'guidance',
    'ESMA described the pilot again. The abstract is not a quotation.',
    '2 Scope',
    'ESMA',
    'EU institution',
    'DLT Pilot Regime',
    'Regulation'
  );
  raise exception 'a second live source was inserted for the same URL';
exception
  when others then
    if sqlerrm like 'This URL already has an open draft. Open /drafts/%' then
      null;
    else
      raise;
    end if;
end
$$;

select admin_insert_draft(
  'https://www.esma.europa.eu/sites/default/files/dated-article.pdf',
  'Dated article',
  'sets out',
  'guidance',
  'ESMA described the dated page. The abstract is not a quotation.',
  '2026-11-23',
  'ESMA',
  'EU institution',
  'DLT Pilot Regime',
  'Regulation',
  '2026-11-23'
);

select pg_temp.assert_true(
  s.publisher = 'ESMA' and s.publication_date = '2026-11-23',
  'a hot article stores an extracted publication date'
)
from sources s
where s.url = 'https://www.esma.europa.eu/sites/default/files/dated-article.pdf';

select pg_temp.expect_sqlstate(
  $$select admin_insert_draft(
      'https://www.esma.europa.eu/sites/default/files/bad-date.pdf',
      'Bad date',
      'reports on',
      'guidance',
      'ESMA described the page. The abstract is not a quotation.',
      'Article 1',
      'ESMA',
      'EU institution',
      'DLT Pilot Regime',
      'Regulation',
      '23 November 2026'
    )$$,
  '55000',
  'a publication date must be a year, a year and month, or a full day'
);

select pg_temp.expect_sqlstate(
  $$update sources
    set review_status = 'approved'
    where url = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf'$$,
  '42501',
  'an admin cannot set review_status with a raw update'
);

select pg_temp.expect_sqlstate(
  $$update sources
    set last_verified_at = transaction_timestamp()
    where url = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf'$$,
  '42501',
  'an admin cannot set last_verified_at with a raw update'
);

select pg_temp.expect_sqlstate(
  $$update claims
    set review_status = 'approved'
    where relation_label = 'reports on'$$,
  '42501',
  'an admin cannot approve a claim with a raw update'
);

select pg_temp.expect_sqlstate(
  format(
    'select admin_promote_source(%L)',
    (select id from sources where url = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf')
  ),
  '55000',
  'promote_source is refused without a rights_class and a hash'
);

select pg_temp.expect_sqlstate(
  format(
    'select admin_promote_claim(%L)',
    (select id from claims where relation_label = 'reports on')
  ),
  '55000',
  'promote_claim is refused while the source is still a draft'
);

update sources
set rights_class = 'do_not_use',
    publication_date = '2026-11-24',
    content_hash = repeat('a', 64)
where url = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf';

select pg_temp.expect_sqlstate(
  format(
    'select admin_promote_source(%L)',
    (select id from sources where url = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf')
  ),
  '55000',
  'do_not_use is not approved from the console'
);

select pg_temp.assert_true(
  review_status = 'draft' and last_verified_at is null,
  'a refused do_not_use source stays a draft'
)
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf';

update sources
set rights_class = 'summary_ok',
    publication_date = '2026-11-24',
    content_hash = repeat('b', 64)
where url = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf';

select admin_promote_source(id)
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf';

select pg_temp.assert_true(
  review_status = 'approved'
  and last_verified_at = transaction_timestamp()
  and rights_class = 'summary_ok'
  and content_hash = repeat('b', 64),
  'admin_promote_source calls promote_source'
)
from sources
where url = 'https://www.esma.europa.eu/sites/default/files/hot-article.pdf';

select pg_temp.approve_claim_entities(id)
from claims
where relation_label = 'reports on';

select admin_promote_claim(id)
from claims
where relation_label = 'reports on';

select pg_temp.assert_true(
  review_status = 'approved'
  and last_verified_at = transaction_timestamp()
  and legal_state = 'guidance',
  'admin_promote_claim calls promote_claim'
)
from claims
where relation_label = 'reports on';

update claims
set body = 'should not stick'
where relation_label = 'reports on';

select pg_temp.assert_true(
  body = 'ESMA described the pilot. The abstract is not a quotation.',
  'an approved claim is not edited in place'
)
from claims
where relation_label = 'reports on';

select pg_temp.expect_sqlstate(
  $$select admin_insert_draft(
      'https://www.iosco.org/library/pubdocs/pdf/IOSCOPD832.pdf',
      'UniCredit and Cassa Depositi e Prestiti structured the first Italian minibond fully tokenised on a public blockchain.',
      'UniCredit and Cassa Depositi e Prestiti structured the first Italian minibond fully tokenised on a public blockchain.',
      'guidance',
      'UniCredit structured the minibond. The transaction was only an example.',
      'Annex'
    )$$,
  '55000',
  'a sentence about an example is not a draft relation'
);

select admin_insert_draft(
  'https://www.iosco.org/library/pubdocs/pdf/IOSCOPD832.pdf',
  'Tokenization of Financial Assets: 2026 Monitoring Report',
  'reports on',
  'guidance',
  'IOSCO reports on how tokenization of financial assets is developing. The monitoring report finds that the market is still fragmented.',
  'FR/06/2026',
  'IOSCO',
  'International body',
  'tokenization of financial assets',
  'Topic'
);

select pg_temp.assert_true(
  s.review_status = 'draft'
  and s.last_verified_at is null
  and s.rights_class is null
  and s.title = 'Tokenization of Financial Assets: 2026 Monitoring Report'
  and c.review_status = 'draft'
  and c.last_verified_at is null
  and c.relation_label = 'reports on'
  and c.body = 'IOSCO reports on how tokenization of financial assets is developing. The monitoring report finds that the market is still fragmented.'
  and e.name = 'IOSCO'
  and o.name = 'tokenization of financial assets'
  and e.review_status = 'draft'
  and o.review_status = 'draft',
  'a document-level reports on relation stays a draft'
)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
join entities e on e.id = c.from_entity_id
join entities o on o.id = c.to_entity_id
where s.url = 'https://www.iosco.org/library/pubdocs/pdf/IOSCOPD832.pdf';

reset role;

select pg_temp.assert_true(
  exists (
    select 1
    from claims_current
    where relation_label = 'reports on'
      and review_status = 'approved'
  ),
  'an approved hot article passes the stop rule'
);

-- The same gate works for an admin who is not a super admin.

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
set role authenticated;

select admin_insert_draft(
  'https://www.consob.it/web/area-pubblica/hot-note',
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

update sources
set rights_class = 'link_only',
    publication_date = '2026-11-24',
    content_hash = repeat('c', 64)
where url = 'https://www.consob.it/web/area-pubblica/hot-note';

select admin_promote_source(id)
from sources
where url = 'https://www.consob.it/web/area-pubblica/hot-note';

select pg_temp.approve_claim_entities(id)
from claims
where relation_label = 'records';

select admin_promote_claim(id)
from claims
where relation_label = 'records';

select pg_temp.assert_true(
  (select review_status from sources where url = 'https://www.consob.it/web/area-pubblica/hot-note') = 'approved'
  and (select review_status from claims where relation_label = 'records') = 'approved',
  'an admin can insert a draft and approve it'
);

select pg_temp.expect_sqlstate(
  $$insert into admin_users (user_id, role)
    values ('44444444-4444-4444-8444-444444444444', 'admin')$$,
  '42501',
  'an admin cannot create an admin user'
);

delete from admin_users
where user_id = '11111111-1111-4111-8111-111111111111';

reset role;

select pg_temp.assert_true(
  exists (
    select 1
    from admin_users
    where user_id = '11111111-1111-4111-8111-111111111111'
      and role = 'super_admin'
  ),
  'an admin cannot remove a user'
);

set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);

insert into admin_users (user_id, role)
values ('44444444-4444-4444-8444-444444444444', 'admin');

select pg_temp.expect_sqlstate(
  $$insert into admin_users (user_id, role)
    values ('55555555-5555-4555-8555-555555555555', 'super_admin')$$,
  '42501',
  'a super admin cannot create another super admin from the console role'
);

delete from admin_users
where user_id = '44444444-4444-4444-8444-444444444444';

select pg_temp.assert_true(
  not exists (
    select 1 from admin_users where user_id = '44444444-4444-4444-8444-444444444444'
  ),
  'a super admin can remove an admin'
);

select admin_insert_draft(
  'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123~76b6f57b74.en.html',
  'ECB expands acceptance of DLT-based assets as eligible Eurosystem collateral',
  'approved acceptance of DLT assets as collateral',
  'adopted',
  'The European Central Bank approved marketable assets issued on licensed DLT platforms as eligible Eurosystem collateral. Detailed requirements are planned to take effect later.',
  '15 November 2026',
  'European Central Bank',
  'Central bank',
  'Eurosystem collateral framework',
  'Regulation'
);

select pg_temp.assert_true(
  c.relation_label = 'approved acceptance of DLT assets as collateral'
  and c.legal_state = 'adopted'
  and c.review_status = 'draft'
  and c.last_verified_at is null
  and s.review_status = 'draft'
  and s.rights_class is null
  and s.last_verified_at is null
  and cs.quote_or_locator = '15 November 2026'
  and src.name = 'European Central Bank'
  and src.kind = 'Central bank'
  and dst.name = 'Eurosystem collateral framework'
  and dst.kind = 'Regulation',
  'a readable relation with an acronym is stored as a draft'
)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
join entities src on src.id = c.from_entity_id
join entities dst on dst.id = c.to_entity_id
where s.url = 'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123~76b6f57b74.en.html';

select pg_temp.assert_true(
  public.draft_relation_problem(
    'approves acceptance of DLT-based assets as eligible collateral',
    'European Central Bank',
    'Eurosystem collateral framework'
  ) is null
  and public.draft_relation_problem(
    'approved acceptance of DLT assets as collateral',
    'European Central Bank',
    'Eurosystem collateral framework'
  ) is null
  and public.draft_relation_problem(
    'covers EU-wide CSDs',
    'European Central Bank',
    'Eurosystem collateral framework'
  ) is null
  and public.draft_relation_problem(
    'records ECB''s collateral',
    'European Central Bank',
    'Eurosystem collateral framework'
  ) is null
  and public.draft_relation_problem(
    'sets a framework for MiCA',
    'European Central Bank',
    'Eurosystem collateral framework'
  ) is null
  and public.draft_relation_problem(
    'applies CRR2 rules',
    'European Central Bank',
    'Eurosystem collateral framework'
  ) is null
  and public.draft_relation_problem(
    'approves acceptance of Eurosystem collateral framework',
    'European Central Bank',
    'Eurosystem collateral framework'
  ) = 'Eurosystem'
  and public.draft_relation_problem(
    'sets a framework for MiCA',
    'European Central Bank',
    'MiCA'
  ) = 'MiCA'
  and public.draft_relation_problem(
    'expands DLT Pilot Regime',
    'European Central Bank',
    'DLT Pilot Regime'
  ) = 'DLT'
  and public.draft_relation_problem(
    'applies CRR2 rules',
    'European Central Bank',
    'CRR2'
  ) = 'CRR2',
  'the relation rule allows acronyms and refuses a repeated subject'
);

select admin_insert_draft(
  'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123-dlt.en.html',
  'ECB expands acceptance of DLT-based assets as eligible Eurosystem collateral',
  'approves acceptance of DLT-based assets as eligible collateral',
  'adopted',
  'The European Central Bank approved marketable assets issued on licensed DLT platforms as eligible Eurosystem collateral. Detailed requirements are planned to take effect later.',
  '23 November 2026',
  'European Central Bank',
  'Central bank',
  'Eurosystem collateral framework',
  'Topic'
);

select pg_temp.assert_true(
  c.relation_label = 'approves acceptance of DLT-based assets as eligible collateral'
  and c.legal_state = 'adopted'
  and c.review_status = 'draft'
  and c.last_verified_at is null
  and s.review_status = 'draft'
  and s.rights_class is null
  and s.last_verified_at is null
  and cs.quote_or_locator = '23 November 2026'
  and src.name = 'European Central Bank'
  and src.kind = 'Central bank'
  and dst.name = 'Eurosystem collateral framework'
  and dst.kind = 'Regulation',
  'a hyphenated acronym relation is stored as a draft'
)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
join entities src on src.id = c.from_entity_id
join entities dst on dst.id = c.to_entity_id
where s.url = 'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123-dlt.en.html';

do $$
declare
  state text;
  message text;
begin
  begin
    perform public.admin_insert_draft(
      'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123-subject.en.html',
      'ECB expands acceptance of DLT-based assets as eligible Eurosystem collateral',
      'approves acceptance of Eurosystem collateral framework',
      'adopted',
      'The European Central Bank approved marketable assets issued on licensed DLT platforms as eligible Eurosystem collateral. Detailed requirements are planned to take effect later.',
      '23 November 2026',
      'European Central Bank',
      'Central bank',
      'Eurosystem collateral framework',
      'Topic'
    );
    raise exception 'a relation that repeats the subject was stored';
  exception
    when others then
      if sqlerrm = 'a relation that repeats the subject was stored' then
        raise;
      end if;
      state := sqlstate;
      message := sqlerrm;
  end;
  if state is distinct from '55000'
     or message is distinct from 'The word "Eurosystem" cannot be in the relation. Nothing was saved.' then
    raise exception 'subject repeat: state % message %', state, message;
  end if;
end $$;

select pg_temp.expect_sqlstate(
  $$select admin_insert_draft(
      'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261124.en.html',
      'A later note',
      'reports on European Central Bank',
      'adopted',
      'The note names a party inside the relation. The relation is not stored.',
      '16 November 2026',
      'European Central Bank',
      'Central bank',
      'Eurosystem collateral framework',
      'Regulation'
    )$$,
  '55000',
  'a title-case party name inside the relation is still refused'
);

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);

select pg_temp.expect_sqlstate(
  $$select admin_insert_draft(
      'https://www.esma.europa.eu/stranger',
      null,
      'notes',
      'guidance',
      'This account is not an admin.',
      'Article 1'
    )$$,
  '42501',
  'a signed-in user who is not an admin cannot insert a draft'
);

select pg_temp.expect_sqlstate(
  $$select admin_promote_claim('11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'a signed-in user who is not an admin cannot approve'
);

reset role;

set role ingest;

select pg_temp.expect_sqlstate(
  $$insert into sources (url, url_normalized)
    values (
      'https://finance.ec.europa.eu/news/example_de',
      'https://finance.ec.europa.eu/news/example_de'
    )$$,
  '55000',
  'ingest cannot insert a non-English source'
);

insert into sources (url, url_normalized)
values (
  'https://finance.ec.europa.eu/news/example_en',
  'https://finance.ec.europa.eu/news/example_en'
);

select pg_temp.assert_true(
  review_status = 'draft' and rights_class is null and last_verified_at is null,
  'ingest can still insert an English draft and cannot set rights_class'
)
from sources
where url = 'https://finance.ec.europa.eu/news/example_en';

select pg_temp.expect_sqlstate(
  $$select admin_promote_source('11111111-1111-4111-8111-111111111111')$$,
  '42501',
  'ingest cannot call the console promote function'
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
end
$$;
