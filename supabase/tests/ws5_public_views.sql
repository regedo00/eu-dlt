-- Proves the Workstream 5 public views against an already-migrated database.
-- Inserts fixture rows only, then rolls them back. Does not connect to the
-- hosted project. Counts are fixture counts: CI applies this file to an
-- empty database after the migrations.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/ws5_public_views.sql
--
-- The database password does not belong in this file.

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

create function pg_temp.assert_equal(p_actual text, p_expected text, p_label text)
returns void
language plpgsql
as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'assertion failed: % expected [%] actual [%]',
      p_label, p_expected, p_actual;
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

-- Same approval helper as public_map.sql. A claim cannot be approved while
-- either entity is still a draft, and approval requires a description and a
-- jurisdiction.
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

create function pg_temp.view_shape(p_view text)
returns text
language sql
stable
as $$
  select coalesce(string_agg(
    column_name || ' ' || case
      when data_type = 'ARRAY' and udt_name = '_text' then 'text[]'
      when data_type = 'timestamp with time zone' then 'timestamptz'
      else data_type
    end,
    ', ' order by ordinal_position
  ), '')
  from information_schema.columns
  where table_schema = 'public'
    and table_name = p_view;
$$;

create function pg_temp.absent(p_needle text, p_label text)
returns void
language plpgsql
as $$
begin
  if exists (
    select 1 from public.public_timeline t where t::text like '%' || p_needle || '%'
  ) or exists (
    select 1 from public.public_entities e where e::text like '%' || p_needle || '%'
  ) or exists (
    select 1 from public.public_sources s where s::text like '%' || p_needle || '%'
  ) then
    raise exception 'assertion failed: % is still in a public view (%)', p_label, p_needle;
  end if;
end;
$$;

create function pg_temp.ready_source(
  p_url text,
  p_title text,
  p_rights text,
  p_short_id text,
  p_celex text,
  p_procedure text,
  p_hash text,
  p_source_type text,
  p_topic text,
  p_relevance text,
  p_key_point text,
  p_publisher text
)
returns uuid
language plpgsql
as $$
declare
  new_id uuid;
begin
  insert into public.sources (
    url, url_normalized, title, publisher, content_hash, rights_class,
    publication_date, source_type, topic, jurisdiction, relevance, key_point,
    short_id, celex, procedure_number
  ) values (
    p_url, p_url, p_title, p_publisher, p_hash, p_rights,
    '2024-01-15', p_source_type, p_topic, 'EU', p_relevance, p_key_point,
    p_short_id, p_celex, p_procedure
  )
  returning id into new_id;

  perform public.promote_source(new_id);
  return new_id;
end;
$$;

create function pg_temp.make_entity(
  p_name text,
  p_kind text,
  p_short_id text,
  p_description text
)
returns uuid
language plpgsql
as $$
declare
  new_id uuid;
begin
  insert into public.entities (kind, name, short_id, description, jurisdiction)
  values (p_kind, p_name, p_short_id, p_description, 'EU')
  returning id into new_id;
  return new_id;
end;
$$;


-- 1. Shape.

select pg_temp.assert_true(
  to_regclass('public.public_timeline') is not null
  and to_regclass('public.public_entities') is not null
  and to_regclass('public.public_sources') is not null
  and to_regprocedure('reader.timeline_period(text)') is not null,
  'the three views and reader.timeline_period exist'
);

select pg_temp.assert_equal(
  pg_temp.view_shape('public_timeline'),
  'claim_id uuid, claim_key text, version integer, legal_state text, relation_label text, body text, timeline_date text, date_field text, date_precision text, period_start date, period_end date, is_future boolean, last_verified_at timestamptz, from_entity_id uuid, from_entity_short_id text, from_entity_name text, from_entity_kind text, to_entity_id uuid, to_entity_short_id text, to_entity_name text, to_entity_kind text, theme_slugs text[], sources jsonb',
  'public_timeline columns'
);

select pg_temp.assert_equal(
  pg_temp.view_shape('public_entities'),
  'id uuid, short_id text, kind text, name text, description text, jurisdiction text, aliases jsonb, aliases_text text, themes jsonb, claim_count integer',
  'public_entities columns'
);

select pg_temp.assert_equal(
  pg_temp.view_shape('public_sources'),
  'id uuid, short_id text, url text, title text, publisher text, publication_date text, source_type text, topic text, jurisdiction text, relevance text, key_point text, rights_class text, last_verified_at timestamptz, celex text, procedure_number text, language_pages jsonb, claim_count integer',
  'public_sources columns'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name in ('public_timeline', 'public_entities', 'public_sources')
      and column_name in ('content_hash', 'review_status', 'retrieved_at', 'url_normalized')
  ),
  'the views have no content_hash, review_status, retrieved_at, or url_normalized column'
);

select pg_temp.assert_true(
  exists (
    select 1 from pg_class
    where oid = 'public.public_timeline'::regclass
      and reloptions @> array['security_barrier=true', 'security_invoker=false']
  )
  and exists (
    select 1 from pg_class
    where oid = 'public.public_entities'::regclass
      and reloptions @> array['security_barrier=true', 'security_invoker=false']
  )
  and exists (
    select 1 from pg_class
    where oid = 'public.public_sources'::regclass
      and reloptions @> array['security_barrier=true', 'security_invoker=false']
  ),
  'each view is security_barrier and security_invoker=false'
);

select pg_temp.assert_true(
  (select bool_and(p.prosecdef)
   from pg_proc p
   where p.oid in (
     'reader.public_timeline_rows()'::regprocedure,
     'reader.public_entities_rows()'::regprocedure,
     'reader.public_sources_rows()'::regprocedure
   ))
  and (select count(*)
       from pg_proc p
       where p.oid in (
         'reader.public_timeline_rows()'::regprocedure,
         'reader.public_entities_rows()'::regprocedure,
         'reader.public_sources_rows()'::regprocedure
       )) = 3,
  'the three reader row functions are security definer'
);

select pg_temp.assert_true(
  position('claims_current' in pg_get_functiondef('reader.public_timeline_rows()'::regprocedure)) = 0
  and position('claims_current' in pg_get_functiondef('reader.public_entities_rows()'::regprocedure)) = 0
  and position('claims_current' in pg_get_functiondef('reader.public_sources_rows()'::regprocedure)) = 0
  and position('map_claim_rows' in pg_get_functiondef('reader.public_timeline_rows()'::regprocedure)) > 0
  and position('map_entity_theme_rows' in pg_get_functiondef('reader.public_timeline_rows()'::regprocedure)) > 0
  and position('map_claim_rows' in pg_get_functiondef('reader.public_entities_rows()'::regprocedure)) > 0
  and position('map_entity_theme_rows' in pg_get_functiondef('reader.public_entities_rows()'::regprocedure)) > 0
  and position('map_claim_rows' in pg_get_functiondef('reader.public_sources_rows()'::regprocedure)) > 0
  and position('source_language_pages' in pg_get_functiondef('reader.public_sources_rows()'::regprocedure)) > 0,
  'row functions read map_claim_rows and do not name claims_current'
);

select pg_temp.assert_true(
  obj_description('public.public_timeline'::regclass, 'pg_class') like '%Security definer on purpose%'
  and obj_description('public.public_timeline'::regclass, 'pg_class') like '%SELECT only%'
  and obj_description('public.public_timeline'::regclass, 'pg_class') like '%ws5_public_views.sql%'
  and obj_description('public.public_entities'::regclass, 'pg_class') like '%Security definer on purpose%'
  and obj_description('public.public_sources'::regclass, 'pg_class') like '%Security definer on purpose%'
  and obj_description('reader.public_timeline_rows()'::regprocedure, 'pg_proc') like '%map_claim_rows%'
  and obj_description('reader.public_sources_rows()'::regprocedure, 'pg_proc') like '%ws5_public_views.sql%',
  'views and functions carry the security-definer contract'
);


-- 2. Privileges.

do $$
declare
  rel text;
  priv text;
  fn text;
  view_name text;
begin
  foreach rel in array array[
    'public.sources', 'public.claims', 'public.entities', 'public.claim_sources',
    'public.claims_current', 'public.entity_aliases', 'public.themes', 'public.entity_themes'
  ]
  loop
    foreach priv in array array['select', 'insert', 'update', 'delete']
    loop
      if has_table_privilege('anon', rel, priv) then
        raise exception 'assertion failed: anon privilege % on %', priv, rel;
      end if;
    end loop;
  end loop;

  foreach priv in array array['select', 'insert', 'update', 'delete']
  loop
    if has_table_privilege('authenticated', 'public.claims_current', priv) then
      raise exception 'assertion failed: authenticated privilege % on claims_current', priv;
    end if;
  end loop;

  foreach view_name in array array[
    'public.public_timeline', 'public.public_entities', 'public.public_sources'
  ]
  loop
    if not has_table_privilege('anon', view_name, 'select')
       or not has_table_privilege('authenticated', view_name, 'select')
       or has_table_privilege('anon', view_name, 'insert')
       or has_table_privilege('anon', view_name, 'update')
       or has_table_privilege('anon', view_name, 'delete')
       or has_table_privilege('authenticated', view_name, 'insert')
       or has_table_privilege('authenticated', view_name, 'update')
       or has_table_privilege('authenticated', view_name, 'delete')
    then
      raise exception 'assertion failed: select-only grants on %', view_name;
    end if;
  end loop;

  foreach fn in array array[
    'reader.public_timeline_rows()',
    'reader.public_entities_rows()',
    'reader.public_sources_rows()',
    'reader.timeline_period(text)'
  ]
  loop
    if not has_function_privilege('anon', fn, 'execute')
       or not has_function_privilege('authenticated', fn, 'execute')
       or has_function_privilege('public', fn, 'execute')
    then
      raise exception 'assertion failed: execute grants on %', fn;
    end if;
  end loop;
end;
$$;

select pg_temp.assert_true(
  (select count(*) from reader.timeline_period('2026-13')) = 1
  and (select period_start is null and period_end is null from reader.timeline_period('2026-13'))
  and (select count(*) from reader.timeline_period('2026-02-30')) = 1
  and (select period_start is null and period_end is null from reader.timeline_period('2026-02-30'))
  and (select period_start is null and period_end is null from reader.timeline_period('abc'))
  and (select period_start is null and period_end is null from reader.timeline_period(null)),
  'timeline_period returns nulls for invalid dates and does not error'
);

select pg_temp.assert_true(
  (select period_start = date '2024-01-01' and period_end = date '2024-12-31'
   from reader.timeline_period('2024'))
  and (select period_start = date '2024-05-01' and period_end = date '2024-05-31'
       from reader.timeline_period('2024-05'))
  and (select period_start = date '2024-05-17' and period_end = date '2024-05-17'
       from reader.timeline_period('2024-05-17'))
  and (select period_start = date '2024-02-01' and period_end = date '2024-02-29'
       from reader.timeline_period('2024-02')),
  'timeline_period year, month, day, and leap-month bounds'
);


-- 3. One visible claim, then the rows that must stay hidden.
-- Hidden approved rows that the approval triggers refuse are planted with
-- session_replication_role = replica. The views must hide them because they
-- are not in reader.map_claim_rows(), not because a second stop rule was added.

select pg_temp.make_entity(
  'Ws5 From Issuer', 'Issuer', 'WS5FROM', 'The issuer in the public-views fixture.'
);
select pg_temp.make_entity(
  'Ws5 To Venue', 'Market platform', null, 'The venue in the public-views fixture.'
);

insert into public.entity_aliases (entity_id, alias)
select e.id, a.alias
from public.entities e
cross join (values ('Pilot Regime'), ('DLT Pilot')) as a(alias)
where e.name = 'Ws5 From Issuer';

insert into public.themes (slug, group_slug, label, sort_order)
values
  ('ws5-zeta', 'regulation', 'Ws5 Zeta', 10),
  ('ws5-alpha', 'regulation', 'Ws5 Alpha', 20),
  ('ws5-off', 'regulation', 'Ws5 Off', 30);

insert into public.entity_themes (entity_id, theme_slug)
select e.id, t.slug
from public.entities e
cross join (values ('ws5-zeta'), ('ws5-alpha'), ('ws5-off')) as t(slug)
where e.name = 'Ws5 From Issuer';

update public.themes set active = false where slug = 'ws5-off';

select pg_temp.ready_source(
  'https://example.test/ws5-link',
  'Ws5 link source',
  'link_only',
  'WS5LNK',
  '32022R0858',
  '2020/0267(COD)',
  repeat('a', 64),
  'Regulation',
  'Pilot',
  'Core',
  'A link point.',
  'Example Gazette'
);

select pg_temp.ready_source(
  'https://example.test/ws5-summary',
  'Ws5 summary source',
  'summary_ok',
  'WS5SUM',
  null,
  null,
  repeat('b', 64),
  'Report',
  'Settlement',
  'High',
  'A summary point.',
  'Example'
);

insert into public.source_language_pages (source_id, language_code, url, url_normalized, title)
select s.id, p.language_code, p.url, p.url, p.title
from public.sources s
cross join (values
  ('de', 'https://example.test/ws5-link-de', 'German page'),
  ('it', 'https://example.test/ws5-link-it', 'Italian page')
) as p(language_code, url, title)
where s.url = 'https://example.test/ws5-link';

insert into public.claims (
  claim_key, version, from_entity_id, to_entity_id,
  relation_label, legal_state, body, relationship_date
)
select
  'ws5-visible',
  1,
  (select id from public.entities where name = 'Ws5 From Issuer'),
  (select id from public.entities where name = 'Ws5 To Venue'),
  'operates',
  'in_force',
  'Ws5 visible body.',
  '2024-05-17';

insert into public.claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, l.locator
from public.claims c
join (values
  ('https://example.test/ws5-link', 'Article 4'),
  ('https://example.test/ws5-summary', 'Section 2')
) as l(url, locator) on true
join public.sources s on s.url = l.url
where c.claim_key = 'ws5-visible';

select pg_temp.approve_claim_entities((select id from public.claims where claim_key = 'ws5-visible'));
select public.promote_claim((select id from public.claims where claim_key = 'ws5-visible'));

-- Draft, needs_review, and rejected claims. Their entities stay drafts.
select pg_temp.make_entity('Ws5 Shelf From', 'Issuer', null, 'A shelf entity that stays a draft.');
select pg_temp.make_entity('Ws5 Shelf To', 'Regulation', null, 'The other shelf entity.');

insert into public.claims (
  claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body
)
select
  k.key,
  1,
  (select id from public.entities where name = 'Ws5 Shelf From'),
  (select id from public.entities where name = 'Ws5 Shelf To'),
  'notes',
  'guidance',
  k.body
from (values
  ('ws5-draft', 'Ws5 draft claim must stay hidden'),
  ('ws5-needs-review', 'Ws5 needs_review claim must stay hidden'),
  ('ws5-rejected', 'Ws5 rejected claim must stay hidden')
) as k(key, body);

update public.claims set review_status = 'needs_review' where claim_key = 'ws5-needs-review';
update public.claims set review_status = 'rejected' where claim_key = 'ws5-rejected';

-- Approved source that no claim cites.
select pg_temp.ready_source(
  'https://example.test/ws5-uncited',
  'Ws5 uncited source',
  'link_only',
  'WS5NONE',
  null,
  null,
  repeat('c', 64),
  'Regulation',
  'Pilot',
  'Supporting',
  'Cited by nobody.',
  'Example'
);

-- Draft entity, rejected entity, approved entity with no claim.
select pg_temp.make_entity('Ws5 Draft Entity', 'Issuer', null, 'A draft entity with no claim.');
select pg_temp.make_entity('Ws5 Rejected Entity', 'Issuer', null, 'An entity that is rejected.');
update public.entities set review_status = 'rejected' where name = 'Ws5 Rejected Entity';
select pg_temp.make_entity('Ws5 Approved Orphan', 'Issuer', null, 'An approved entity with no claim.');
update public.entities set review_status = 'approved' where name = 'Ws5 Approved Orphan';

-- fixture- key: really approved, dropped by the stop rule inside map_claim_rows.
select pg_temp.make_entity('Ws5 Fixture From', 'Issuer', null, 'Endpoint of a fixture-key claim.');
select pg_temp.make_entity('Ws5 Fixture To', 'Regulation', null, 'Other endpoint of a fixture-key claim.');
select pg_temp.ready_source(
  'https://example.test/ws5-fixture',
  'Ws5 fixture source',
  'link_only',
  'WS5FIX',
  null,
  null,
  repeat('d', 64),
  'Regulation',
  'Pilot',
  'Core',
  'A fixture-key source.',
  'Example'
);

insert into public.claims (
  claim_key, version, from_entity_id, to_entity_id,
  relation_label, legal_state, body, relationship_date
)
select
  'fixture-ws5',
  1,
  (select id from public.entities where name = 'Ws5 Fixture From'),
  (select id from public.entities where name = 'Ws5 Fixture To'),
  'notes',
  'guidance',
  'Ws5 fixture key must stay hidden',
  '2022-02-02';

insert into public.claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'Article 9'
from public.claims c
join public.sources s on s.url = 'https://example.test/ws5-fixture'
where c.claim_key = 'fixture-ws5';

select pg_temp.approve_claim_entities((select id from public.claims where claim_key = 'fixture-ws5'));
select public.promote_claim((select id from public.claims where claim_key = 'fixture-ws5'));

-- Sources and entities for the rows the approval path refuses.
select pg_temp.make_entity('Ws5 Draftsrc From', 'Issuer', null, 'Approved, but its only claim has a draft source.');
select pg_temp.make_entity('Ws5 Draftsrc To', 'Regulation', null, 'The other end of the draft-source claim.');
update public.entities
set review_status = 'approved'
where name in ('Ws5 Draftsrc From', 'Ws5 Draftsrc To');

insert into public.sources (url, url_normalized, title)
values (
  'https://example.test/ws5-draft-source',
  'https://example.test/ws5-draft-source',
  'Ws5 draft source'
);

select pg_temp.make_entity('Ws5 Donot From', 'Issuer', null, 'Approved, but its only claim cites do_not_use.');
select pg_temp.make_entity('Ws5 Donot To', 'Regulation', null, 'The other end of the do_not_use claim.');
update public.entities
set review_status = 'approved'
where name in ('Ws5 Donot From', 'Ws5 Donot To');

select pg_temp.ready_source(
  'https://example.test/ws5-do-not-use',
  'Ws5 do_not_use source',
  'do_not_use',
  'WS5DNU',
  null,
  null,
  repeat('e', 64),
  'Regulation',
  'Pilot',
  'Core',
  'Not for the map.',
  'Example'
);

select pg_temp.make_entity('Ws5 Blank From', 'Issuer', null, 'Approved, but its only claim has a blank locator.');
select pg_temp.make_entity('Ws5 Blank To', 'Regulation', null, 'The other end of the blank-locator claim.');
select pg_temp.make_entity('Ws5 Draftfrom Entity', 'Issuer', null, 'Stays a draft while the claim is planted approved.');
select pg_temp.make_entity('Ws5 Draftfrom To', 'Regulation', null, 'Approved end of the draft-from claim.');
update public.entities
set review_status = 'approved'
where name in ('Ws5 Blank From', 'Ws5 Blank To', 'Ws5 Draftfrom To');

select pg_temp.ready_source(
  'https://example.test/ws5-held',
  'Ws5 held source',
  'link_only',
  'WS5HELD',
  null,
  null,
  repeat('f', 64),
  'Regulation',
  'Pilot',
  'Core',
  'Held off the map.',
  'Example'
);

do $plant$
begin
  execute 'set local session_replication_role = replica';

  insert into public.claims (
    claim_key, version, from_entity_id, to_entity_id,
    relation_label, legal_state, body, relationship_date,
    review_status, last_verified_at
  )
  select
    k.key,
    1,
    f.id,
    t.id,
    'notes',
    'guidance',
    k.body,
    '2021-06-01',
    'approved',
    transaction_timestamp()
  from (values
    ('ws5-draft-source', 'Ws5 approved claim with a draft source', 'Ws5 Draftsrc From', 'Ws5 Draftsrc To'),
    ('ws5-do-not-use', 'Ws5 approved claim with do_not_use', 'Ws5 Donot From', 'Ws5 Donot To'),
    ('ws5-blank-locator', 'Ws5 approved claim with a blank locator', 'Ws5 Blank From', 'Ws5 Blank To'),
    ('ws5-draft-from', 'Ws5 approved claim whose from entity is draft', 'Ws5 Draftfrom Entity', 'Ws5 Draftfrom To')
  ) as k(key, body, from_name, to_name)
  join public.entities f on f.name = k.from_name
  join public.entities t on t.name = k.to_name;

  insert into public.claim_sources (claim_id, source_id, quote_or_locator)
  select c.id, s.id, k.locator
  from (values
    ('ws5-draft-source', 'https://example.test/ws5-draft-source', 'Article 1'),
    ('ws5-do-not-use', 'https://example.test/ws5-do-not-use', 'Article 1'),
    ('ws5-blank-locator', 'https://example.test/ws5-held', '   '),
    ('ws5-draft-from', 'https://example.test/ws5-held', 'Article 8')
  ) as k(key, url, locator)
  join public.claims c on c.claim_key = k.key
  join public.sources s on s.url = k.url;

  execute 'set local session_replication_role = origin';
exception
  when others then
    execute 'set local session_replication_role = origin';
    raise;
end;
$plant$;


-- 4. Visible rows. Hidden fixtures are already in the tables and must not count.

select pg_temp.assert_true(
  (select count(*) from public.public_timeline) = 1
  and (select count(*) from public.public_entities) = 2
  and (select count(*) from public.public_sources) = 2,
  'one visible claim gives 1 timeline row, 2 entities, and 2 sources'
);

select pg_temp.assert_true(
  claim_key = 'ws5-visible'
  and version = 1
  and legal_state = 'in_force'
  and relation_label = 'operates'
  and body = 'Ws5 visible body.'
  and timeline_date = '2024-05-17'
  and date_field = 'relationship_date'
  and date_precision = 'day'
  and period_start = date '2024-05-17'
  and period_end = date '2024-05-17'
  and is_future = false
  and last_verified_at = (select c.last_verified_at from public.claims c where c.claim_key = 'ws5-visible')
  and from_entity_name = 'Ws5 From Issuer'
  and from_entity_short_id = 'WS5FROM'
  and from_entity_kind = 'Issuer'
  and to_entity_name = 'Ws5 To Venue'
  and to_entity_short_id is null
  and to_entity_kind = 'Market platform'
  and theme_slugs = array['ws5-alpha', 'ws5-zeta']::text[]
  and not ('ws5-off' = any (theme_slugs)),
  'visible timeline row, date rule, and sorted theme slugs'
)
from public.public_timeline
where claim_key = 'ws5-visible';

select pg_temp.assert_true(
  (
    select t.sources
    from public.public_timeline t
    where t.claim_key = 'ws5-visible'
  ) = (
    select jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'short_id', s.short_id,
        'title', s.title,
        'publisher', s.publisher,
        'url', s.url,
        'publication_date', s.publication_date,
        'source_type', s.source_type,
        'rights_class', s.rights_class,
        'quote_or_locator', cs.quote_or_locator
      )
      order by s.id
    )
    from public.claim_sources cs
    join public.sources s on s.id = cs.source_id
    where cs.claim_id = (select id from public.claims where claim_key = 'ws5-visible')
  ),
  'visible sources jsonb keeps the nine public keys in map order'
);

select pg_temp.assert_true(
  not exists (
    select 1
    from public.public_timeline t
    cross join lateral jsonb_array_elements(t.sources) elem
    cross join lateral jsonb_object_keys(elem) k
    where k in ('content_hash', 'review_status', 'last_verified_at', 'topic', 'key_point')
  ),
  'timeline source objects omit content_hash, review_status, last_verified_at, topic, and key_point'
);

select pg_temp.assert_true(
  short_id = 'WS5FROM'
  and kind = 'Issuer'
  and description = 'The issuer in the public-views fixture.'
  and jurisdiction = 'EU'
  and aliases = '["DLT Pilot", "Pilot Regime"]'::jsonb
  and aliases_text = 'DLT Pilot | Pilot Regime'
  and themes = jsonb_build_array(
    jsonb_build_object('slug', 'ws5-zeta', 'label', 'Ws5 Zeta', 'group_slug', 'regulation'),
    jsonb_build_object('slug', 'ws5-alpha', 'label', 'Ws5 Alpha', 'group_slug', 'regulation')
  )
  and claim_count = 1,
  'from entity aliases, aliases_text, themes, and claim_count'
)
from public.public_entities
where name = 'Ws5 From Issuer';

select pg_temp.assert_true(
  short_id is null
  and kind = 'Market platform'
  and aliases = '[]'::jsonb
  and aliases_text = ''
  and themes = '[]'::jsonb
  and claim_count = 1,
  'to entity keeps a null short_id and empty aliases'
)
from public.public_entities
where name = 'Ws5 To Venue';

select pg_temp.assert_true(
  short_id = 'WS5LNK'
  and title = 'Ws5 link source'
  and publisher = 'Example Gazette'
  and url = 'https://example.test/ws5-link'
  and publication_date = '2024-01-15'
  and source_type = 'Regulation'
  and topic = 'Pilot'
  and jurisdiction = 'EU'
  and relevance = 'Core'
  and key_point = 'A link point.'
  and rights_class = 'link_only'
  and last_verified_at = (select s.last_verified_at from public.sources s where s.url = 'https://example.test/ws5-link')
  and celex = '32022R0858'
  and procedure_number = '2020/0267(COD)'
  and language_pages = jsonb_build_array(
    jsonb_build_object('language_code', 'de', 'url', 'https://example.test/ws5-link-de', 'title', 'German page'),
    jsonb_build_object('language_code', 'it', 'url', 'https://example.test/ws5-link-it', 'title', 'Italian page')
  )
  and claim_count = 1,
  'link source celex, procedure number, and language pages'
)
from public.public_sources
where url = 'https://example.test/ws5-link';

select pg_temp.assert_true(
  short_id = 'WS5SUM'
  and rights_class = 'summary_ok'
  and celex is null
  and procedure_number is null
  and language_pages = '[]'::jsonb
  and publication_date = '2024-01-15'
  and claim_count = 1,
  'summary source has no celex and empty language pages'
)
from public.public_sources
where url = 'https://example.test/ws5-summary';

select pg_temp.absent('Ws5 draft claim must stay hidden', 'draft claim');
select pg_temp.absent('Ws5 needs_review claim must stay hidden', 'needs_review claim');
select pg_temp.absent('Ws5 rejected claim must stay hidden', 'rejected claim');
select pg_temp.absent('Ws5 approved claim with a draft source', 'approved claim with a draft source');
select pg_temp.absent('Ws5 approved claim with do_not_use', 'approved claim with do_not_use');
select pg_temp.absent('Ws5 approved claim with a blank locator', 'approved claim with a blank locator');
select pg_temp.absent('Ws5 fixture key must stay hidden', 'fixture- key');
select pg_temp.absent('Ws5 approved claim whose from entity is draft', 'approved claim with a draft from entity');
select pg_temp.absent('https://example.test/ws5-uncited', 'approved source that no claim cites');
select pg_temp.absent('https://example.test/ws5-draft-source', 'draft source');
select pg_temp.absent('https://example.test/ws5-do-not-use', 'do_not_use source');
select pg_temp.absent('https://example.test/ws5-fixture', 'source cited only by a fixture- claim');
select pg_temp.absent('Ws5 Draft Entity', 'draft entity');
select pg_temp.absent('Ws5 Rejected Entity', 'rejected entity');
select pg_temp.absent('Ws5 Approved Orphan', 'approved entity with no claim');
select pg_temp.absent('Ws5 Fixture From', 'approved entity used only by a fixture- claim');
select pg_temp.absent('Ws5 Draftsrc From', 'approved entity whose only claim has a draft source');
select pg_temp.absent('Ws5 Draftfrom Entity', 'draft from entity of a planted approved claim');
select pg_temp.absent('ws5-off', 'inactive theme');

select pg_temp.assert_true(
  exists (select 1 from public.claims_current where claim_key = 'ws5-draft-from')
  and not exists (select 1 from reader.map_claim_rows() where claim_key = 'ws5-draft-from')
  and not exists (select 1 from public.public_timeline where claim_key = 'ws5-draft-from')
  and not exists (select 1 from public.claims_current where claim_key = 'fixture-ws5')
  and (select review_status from public.claims where claim_key = 'fixture-ws5') = 'approved',
  'a draft from-entity stays in claims_current and out of the view; a fixture- key is approved and out of claims_current'
);


-- 5. anon and authenticated.

set local role anon;

select pg_temp.assert_true(
  (select count(*) from public.public_timeline) = 1
  and (select count(*) from public.public_entities) = 2
  and (select count(*) from public.public_sources) = 2
  and (select period_start from reader.timeline_period('2024')) = date '2024-01-01',
  'anon can select the three views and execute timeline_period'
);

select pg_temp.expect_sqlstate(
  'select count(*) from public.sources',
  '42501',
  'anon cannot read sources'
);

-- The views are not auto-updatable, so a write fails with 55000. The grant
-- check above is what proves anon and authenticated have no INSERT, UPDATE,
-- or DELETE.

select pg_temp.expect_sqlstate(
  'insert into public.public_timeline (claim_id) values (null)',
  '55000',
  'anon cannot insert public_timeline'
);

select pg_temp.expect_sqlstate(
  'insert into public.public_entities (id) values (null)',
  '55000',
  'anon cannot insert public_entities'
);

select pg_temp.expect_sqlstate(
  'insert into public.public_sources (id) values (null)',
  '55000',
  'anon cannot insert public_sources'
);

reset role;

set local role authenticated;

select pg_temp.assert_true(
  (select count(*) from public.public_timeline) = 1
  and (select count(*) from public.public_entities) = 2
  and (select count(*) from public.public_sources) = 2
  and (select count(*) from public.sources) = 0
  and (select period_end from reader.timeline_period('2024-02')) = date '2024-02-29',
  'authenticated can select the views, sees no sources, and can execute timeline_period'
);

select pg_temp.expect_sqlstate(
  'insert into public.public_timeline (claim_id) values (null)',
  '55000',
  'authenticated cannot insert public_timeline'
);

select pg_temp.expect_sqlstate(
  'update public.public_entities set name = ''x''',
  '55000',
  'authenticated cannot update public_entities'
);

select pg_temp.expect_sqlstate(
  'delete from public.public_sources',
  '55000',
  'authenticated cannot delete public_sources'
);

reset role;


-- 6. Versioning. Only the latest approved version is on the map.

select pg_temp.make_entity('Ws5 Version From', 'Issuer', null, 'From entity of the versioned claim.');
select pg_temp.make_entity('Ws5 Version To', 'Regulation', null, 'To entity of the versioned claim.');
select pg_temp.ready_source(
  'https://example.test/ws5-version',
  'Ws5 version source',
  'short_quote',
  'WS5VER',
  null,
  null,
  repeat('9', 64),
  'Regulation',
  'Pilot',
  'Core',
  'Versioned.',
  'Example'
);

insert into public.claims (
  claim_key, version, from_entity_id, to_entity_id,
  relation_label, legal_state, body, relationship_date
)
select
  'ws5-versioned',
  1,
  (select id from public.entities where name = 'Ws5 Version From'),
  (select id from public.entities where name = 'Ws5 Version To'),
  'notes',
  'guidance',
  'Ws5 superseded body',
  '2023-04-04';

insert into public.claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'Article 1'
from public.claims c
join public.sources s on s.url = 'https://example.test/ws5-version'
where c.claim_key = 'ws5-versioned' and c.version = 1;

select pg_temp.approve_claim_entities((select id from public.claims where claim_key = 'ws5-versioned' and version = 1));
select public.promote_claim((select id from public.claims where claim_key = 'ws5-versioned' and version = 1));
select public.new_claim_version((select id from public.claims where claim_key = 'ws5-versioned' and version = 1));

update public.claims
set body = 'Ws5 current body'
where claim_key = 'ws5-versioned' and version = 2;

insert into public.claim_sources (claim_id, source_id, quote_or_locator)
select c.id, s.id, 'Article 3'
from public.claims c
join public.sources s on s.url = 'https://example.test/ws5-version'
where c.claim_key = 'ws5-versioned' and c.version = 2;

select public.promote_claim((select id from public.claims where claim_key = 'ws5-versioned' and version = 2));

select pg_temp.assert_true(
  (select count(*) from public.public_timeline where claim_key = 'ws5-versioned') = 1
  and (select version from public.public_timeline where claim_key = 'ws5-versioned') = 2
  and (select body from public.public_timeline where claim_key = 'ws5-versioned') = 'Ws5 current body'
  and (select review_status from public.claims where claim_key = 'ws5-versioned' and version = 1) = 'approved',
  'only version 2 of a claim_key is in public_timeline'
);

select pg_temp.absent('Ws5 superseded body', 'superseded body');


-- 7. Dates. One shared source, so the source date cannot leak into a claim
-- that already has its own date.

select pg_temp.make_entity('Ws5 Date From', 'Issuer', null, 'From entity of the date fixtures.');
select pg_temp.make_entity('Ws5 Date To', 'Regulation', null, 'To entity of the date fixtures.');
select pg_temp.ready_source(
  'https://example.test/ws5-dates',
  'Ws5 date source',
  'link_only',
  'WS5DATE',
  null,
  null,
  repeat('1', 64),
  'Regulation',
  'Pilot',
  'Core',
  'Dates.',
  'Example'
);

create function pg_temp.dated_claim(
  p_key text,
  p_body text,
  p_relationship_date text,
  p_published_at date,
  p_adopted_at date,
  p_applicable_from date,
  p_observed_at date
)
returns void
language plpgsql
as $$
declare
  new_id uuid;
begin
  insert into public.claims (
    claim_key, version, from_entity_id, to_entity_id,
    relation_label, legal_state, body,
    relationship_date, published_at, adopted_at, applicable_from, observed_at
  ) values (
    p_key,
    1,
    (select id from public.entities where name = 'Ws5 Date From'),
    (select id from public.entities where name = 'Ws5 Date To'),
    'notes',
    'guidance',
    p_body,
    p_relationship_date,
    p_published_at,
    p_adopted_at,
    p_applicable_from,
    p_observed_at
  )
  returning id into new_id;

  insert into public.claim_sources (claim_id, source_id, quote_or_locator)
  select new_id, s.id, 'page 1'
  from public.sources s
  where s.url = 'https://example.test/ws5-dates';

  perform pg_temp.approve_claim_entities(new_id);
  perform public.promote_claim(new_id);
end;
$$;

select pg_temp.dated_claim('ws5-date-relationship', 'Relationship date wins.', '2024', null, null, null, null);
select pg_temp.dated_claim('ws5-date-published', 'Published at only.', null, date '2019-03-04', null, null, null);
select pg_temp.dated_claim('ws5-date-adopted', 'Adopted at only.', null, null, date '2018-07-01', null, null);
select pg_temp.dated_claim('ws5-date-applicable', 'Applicable from only.', null, null, null, date '2017-11-02', null);
select pg_temp.dated_claim('ws5-date-observed', 'Observed at only.', null, null, null, null, date '2016-04-09');
select pg_temp.dated_claim('ws5-date-both', 'Two fields, higher one wins.', '2024-05', date '2020-01-01', null, null, null);
select pg_temp.dated_claim('ws5-date-day', 'A full day.', '2024-05-17', null, null, null, null);
select pg_temp.dated_claim('ws5-date-leap', 'A leap month.', '2024-02', null, null, null, null);
select pg_temp.dated_claim('ws5-date-past', 'A past day.', '2001-06-15', null, null, null, null);
select pg_temp.dated_claim(
  'ws5-date-current-year',
  'The current year is not future.',
  to_char((now() at time zone 'Europe/Rome')::date, 'YYYY'),
  null, null, null, null
);
select pg_temp.dated_claim(
  'ws5-date-current-month',
  'The current month is not future.',
  to_char((now() at time zone 'Europe/Rome')::date, 'YYYY-MM'),
  null, null, null, null
);
select pg_temp.dated_claim(
  'ws5-date-today',
  'Today in Rome is not future.',
  to_char((now() at time zone 'Europe/Rome')::date, 'YYYY-MM-DD'),
  null, null, null, null
);
select pg_temp.dated_claim('ws5-date-future-year', 'A future year.', '2999', null, null, null, null);
select pg_temp.dated_claim('ws5-date-future-month', 'A future month.', '2999-12', null, null, null, null);
select pg_temp.dated_claim('ws5-date-future-day', 'A future day.', '2999-12-31', null, null, null, null);
select pg_temp.dated_claim('ws5-date-bad-month', 'An invalid month.', '2026-13', null, null, null, null);
select pg_temp.dated_claim('ws5-date-bad-day', 'An invalid day.', '2026-02-30', null, null, null, null);

select pg_temp.assert_true(
  (select date_field = 'relationship_date' and timeline_date = '2024' and date_precision = 'year'
     and period_start = date '2024-01-01' and period_end = date '2024-12-31'
   from public.public_timeline where claim_key = 'ws5-date-relationship')
  and (select date_field = 'published_at' and timeline_date = '2019-03-04'
       from public.public_timeline where claim_key = 'ws5-date-published')
  and (select date_field = 'adopted_at' and timeline_date = '2018-07-01'
       from public.public_timeline where claim_key = 'ws5-date-adopted')
  and (select date_field = 'applicable_from' and timeline_date = '2017-11-02'
       from public.public_timeline where claim_key = 'ws5-date-applicable')
  and (select date_field = 'observed_at' and timeline_date = '2016-04-09'
       from public.public_timeline where claim_key = 'ws5-date-observed')
  and (select date_field = 'relationship_date' and timeline_date = '2024-05' and date_precision = 'month'
        and period_start = date '2024-05-01' and period_end = date '2024-05-31'
       from public.public_timeline where claim_key = 'ws5-date-both')
  and (select date_precision = 'day' and timeline_date = '2024-05-17'
        and period_start = date '2024-05-17' and period_end = date '2024-05-17'
       from public.public_timeline where claim_key = 'ws5-date-day')
  and (select date_precision = 'month' and period_start = date '2024-02-01' and period_end = date '2024-02-29'
       from public.public_timeline where claim_key = 'ws5-date-leap'),
  'date precedence, precision, and period bounds'
);

select pg_temp.assert_true(
  (select is_future = false from public.public_timeline where claim_key = 'ws5-date-past')
  and (select is_future = false from public.public_timeline where claim_key = 'ws5-date-current-year')
  and (select is_future = false from public.public_timeline where claim_key = 'ws5-date-current-month')
  and (select is_future = false from public.public_timeline where claim_key = 'ws5-date-today')
  and (select is_future = true and date_precision = 'year' from public.public_timeline where claim_key = 'ws5-date-future-year')
  and (select is_future = true and date_precision = 'month' from public.public_timeline where claim_key = 'ws5-date-future-month')
  and (select is_future = true and date_precision = 'day' from public.public_timeline where claim_key = 'ws5-date-future-day')
  and (select timeline_date = to_char((now() at time zone 'Europe/Rome')::date, 'YYYY-MM-DD')
       from public.public_timeline where claim_key = 'ws5-date-today'),
  'is_future is false through today in Europe/Rome and true for 2999'
);

select pg_temp.assert_true(
  (select date_field = 'relationship_date' and date_precision = 'month'
     and timeline_date = '2026-13' and period_start is null and period_end is null and is_future = false
   from public.public_timeline where claim_key = 'ws5-date-bad-month')
  and (select date_precision = 'day' and timeline_date = '2026-02-30'
        and period_start is null and period_end is null and is_future = false
       from public.public_timeline where claim_key = 'ws5-date-bad-day'),
  'an invalid stored date stays in the view with null periods and does not error'
);

select pg_temp.assert_true(
  (select theme_slugs = '{}'::text[] from public.public_timeline where claim_key = 'ws5-date-relationship'),
  'a claim whose entities have no themes has an empty theme_slugs array'
);


-- 8. No divergence from reader.map_claim_rows().

select pg_temp.assert_true(
  (select count(*) from public.public_timeline) = (select count(*) from reader.map_claim_rows())
  and (select count(*) from public.public_entities) = (
    select count(*)
    from (
      select m.from_entity_id as id from reader.map_claim_rows() m
      union
      select m.to_entity_id from reader.map_claim_rows() m
    ) ids
  )
  and (select count(*) from public.public_sources) = (
    select count(distinct (elem ->> 'id')::uuid)
    from reader.map_claim_rows() m
    cross join lateral jsonb_array_elements(m.sources) elem
  )
  and not exists (
    select 1
    from public.public_timeline t
    where not exists (
      select 1 from reader.map_claim_rows() m where m.id = t.claim_id
    )
  )
  and (select count(*) from public.claims_current) > (select count(*) from reader.map_claim_rows()),
  'view counts match map_claim_rows and not claims_current'
);

select pg_temp.assert_true(
  not exists (select 1 from public.public_timeline where theme_slugs is null or is_future is null)
  and not exists (
    select 1 from public.public_entities
    where aliases is null or aliases_text is null or themes is null
  )
  and not exists (select 1 from public.public_sources where language_pages is null)
  and (select claim_count from public.public_entities where name = 'Ws5 From Issuer') = 1
  and (select claim_count from public.public_sources where url = 'https://example.test/ws5-link') = 1,
  'empty arrays stay empty, and the visible claim_count does not pick up hidden rows'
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
  select count(*) into n from entities where short_id is null;
  if n <> 0 then
    raise exception 'fixture entities remained: %', n;
  end if;
end
$$;

\echo 'ws5_public_views: all checks passed'
