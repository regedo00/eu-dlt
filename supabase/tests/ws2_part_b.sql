-- Workstream 2 part B. One source, 1 to 3 draft claims, and the AI-text
-- approval gate. Rolls back its own rows. Does not connect to the hosted project.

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

insert into admin_users (user_id, role)
values ('b2b27272-7272-4272-8272-727272727272', 'admin');

select set_config('request.jwt.claim.sub', 'b2b27272-7272-4272-8272-727272727272', true);


select pg_temp.assert_true(
  public.source_claim_key('manual', '00000000-0000-0000-0000-000000000001', 1)
    = 'manual-00000000-0000-0000-0000-000000000001'
  and public.source_claim_key('manual', '00000000-0000-0000-0000-000000000001', 2)
    = 'manual-00000000-0000-0000-0000-000000000001-2'
  and public.source_claim_key('categorize', '00000000-0000-0000-0000-000000000001', 3)
    = 'categorize-00000000-0000-0000-0000-000000000001-3',
  'slot 1 is prefix-uuid and later slots add -n'
);

select pg_temp.expect_error(
  $$select public.source_claim_key('workbook', '00000000-0000-0000-0000-000000000001', 1)$$,
  '55000',
  'unknown claim key prefix',
  'an unknown prefix is refused'
);

select pg_temp.expect_error(
  $$select public.source_claim_key('manual', '00000000-0000-0000-0000-000000000001', 0)$$,
  '55000',
  'a claim key slot starts at 1',
  'slot 0 is refused'
);

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000099', true);

select pg_temp.expect_error(
  $$select public.admin_insert_draft_claims(
      'https://example.test/ws2b-non-admin',
      'WS2B',
      '2026-11-24',
      '[]'::jsonb
    )$$,
  '42501',
  'admin role required',
  'a non-admin cannot insert draft claims'
);

select set_config('request.jwt.claim.sub', 'b2b27272-7272-4272-8272-727272727272', true);

select pg_temp.expect_error(
  $$select public.admin_insert_draft_claims(
      'https://example.test/ws2b-four',
      'WS2B four',
      '2026-11-24',
      jsonb_build_array(
        jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Ws2b Regime','to_entity_kind','Regulation','relation','reports on','legal_state','guidance','body','One. Two.','locator','Article 1','body_ai_suggested',true),
        jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Ws2b Regime','to_entity_kind','Regulation','relation','records','legal_state','guidance','body','One. Two.','locator','Article 2','body_ai_suggested',true),
        jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Ws2b Regime','to_entity_kind','Regulation','relation','amends','legal_state','guidance','body','One. Two.','locator','Article 3','body_ai_suggested',true),
        jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Ws2b Regime','to_entity_kind','Regulation','relation','welcomes','legal_state','guidance','body','One. Two.','locator','Article 4','body_ai_suggested',true)
      )
    )$$,
  '55000',
  'A hot article saves 1 to 3 claims. Nothing was saved.',
  'four claims are refused'
);

select pg_temp.assert_true(
  not exists (select 1 from sources where url = 'https://example.test/ws2b-four'),
  'a refused fourth claim writes nothing'
);

select pg_temp.expect_error(
  $$select public.admin_insert_draft_claims(
      'https://example.test/ws2b-duplicate',
      'WS2B duplicate',
      '2026-11-24',
      jsonb_build_array(
        jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Ws2b Regime','to_entity_kind','Regulation','relation','reports on','legal_state','guidance','body','One. Two.','locator','Article 1','body_ai_suggested',true),
        jsonb_build_object('from_entity_name',' ws2b   authority ','from_entity_kind','National authority','to_entity_name','Ws2b Regime','to_entity_kind','Regulation','relation','Reports On','legal_state','guidance','body','One. Two.','locator','Article 2','body_ai_suggested',false)
      )
    )$$,
  '55000',
  'Two claims are the same. Nothing was saved.',
  'a duplicate claim is refused'
);

select pg_temp.assert_true(
  not exists (select 1 from sources where url = 'https://example.test/ws2b-duplicate'),
  'a refused duplicate writes nothing'
);

create temp table ws2b_ids (slot int primary key, claim_id uuid not null);

insert into ws2b_ids (slot, claim_id)
select ordinality::int, id
from unnest(public.admin_insert_draft_claims(
  'https://example.test/ws2b-three',
  'WS2B three',
  '2026-11-24',
  jsonb_build_array(
    jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Ws2b Regime','to_entity_kind','Regulation','relation','reports on','legal_state','guidance','body','The authority described the regime. The note stays short.','locator','Article 1','body_ai_suggested',true),
    jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','MiCA','to_entity_kind','Regulation','relation','records','legal_state','adopted','body','The authority recorded the rule. The note stays short.','locator','Article 2','body_ai_suggested',true),
    jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Pilot topic','to_entity_kind','Topic','relation','amends','legal_state','proposal','body','The authority amended the topic. The note stays short.','locator','Article 3','body_ai_suggested',true)
  )
)) with ordinality as written(id, ordinality);

select pg_temp.assert_true((select count(*) from ws2b_ids) = 3, 'three claim ids came back');

select pg_temp.assert_true(
  (select count(distinct cs.source_id) from claim_sources cs join ws2b_ids i on i.claim_id = cs.claim_id) = 1
  and (select count(*) from claim_sources cs join ws2b_ids i on i.claim_id = cs.claim_id) = 3,
  'three claims share one source'
);

select pg_temp.assert_true(
  (select count(*) from claims c join ws2b_ids i on i.claim_id = c.id where c.body_ai_suggested and c.review_status = 'draft') = 3,
  'each claim is a draft with the AI flag'
);

select pg_temp.assert_true(
  (
    select c.claim_key = public.source_claim_key('manual', cs.source_id, i.slot)
    from ws2b_ids i
    join claims c on c.id = i.claim_id
    join claim_sources cs on cs.claim_id = c.id
    where i.slot = 1
  )
  and (
    select c.claim_key = public.source_claim_key('manual', cs.source_id, 2)
    from ws2b_ids i
    join claims c on c.id = i.claim_id
    join claim_sources cs on cs.claim_id = c.id
    where i.slot = 2
  )
  and (
    select c.claim_key = public.source_claim_key('manual', cs.source_id, 3)
    from ws2b_ids i
    join claims c on c.id = i.claim_id
    join claim_sources cs on cs.claim_id = c.id
    where i.slot = 3
  ),
  'keys are manual-sid, manual-sid-2, and manual-sid-3'
);

select pg_temp.expect_error(
  $$select public.admin_insert_draft_claims(
      'https://example.test/ws2b-three',
      'WS2B three again',
      '2026-11-24',
      jsonb_build_array(
        jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Other topic','to_entity_kind','Topic','relation','reports on','legal_state','guidance','body','One. Two.','locator','Article 9','body_ai_suggested',false)
      )
    )$$,
  '55000',
  'This URL already has an open draft',
  'a stored URL keeps today''s message'
);

update sources
set rights_class = 'summary_ok',
    content_hash = repeat('b', 64),
    publication_date = '2026-11-24'
where id = (
  select cs.source_id from claim_sources cs
  join ws2b_ids i on i.claim_id = cs.claim_id
  where i.slot = 1
);

select admin_promote_source(id)
from sources
where url = 'https://example.test/ws2b-three';

select pg_temp.expect_error(
  format(
    'select admin_promote_claim(%L)',
    (select claim_id from ws2b_ids where slot = 1)
  ),
  '55000',
  'Check and confirm the claim text against the source before approving.',
  'approval is refused while the AI flag is set'
);

update claims
set body_ai_suggested = false
where id = (select claim_id from ws2b_ids where slot = 1);

select pg_temp.approve_claim_entities(claim_id)
from ws2b_ids
where slot = 1;

select admin_promote_claim(claim_id)
from ws2b_ids
where slot = 1;

select pg_temp.assert_true(
  c.review_status = 'approved' and s.review_status = 'approved' and c.body_ai_suggested = false,
  'clearing the flag lets the claim and its source be approved'
)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
where c.id = (select claim_id from ws2b_ids where slot = 1);

create temp table ws2b_source_stamp as
select last_verified_at
from sources
where url = 'https://example.test/ws2b-three';

update claims
set body_ai_suggested = false
where id = (select claim_id from ws2b_ids where slot = 2);

select pg_temp.approve_claim_entities(claim_id)
from ws2b_ids
where slot = 2;

select admin_promote_claim(claim_id)
from ws2b_ids
where slot = 2;

select pg_temp.assert_true(
  c.review_status = 'approved'
  and s.review_status = 'approved'
  and s.last_verified_at = (select last_verified_at from ws2b_source_stamp),
  'approving the second claim does not touch the source'
)
from claims c
join claim_sources cs on cs.claim_id = c.id
join sources s on s.id = cs.source_id
where c.id = (select claim_id from ws2b_ids where slot = 2);

select admin_delete_draft(claim_id)
from ws2b_ids
where slot = 3;

select pg_temp.assert_true(
  not exists (select 1 from claims where id = (select claim_id from ws2b_ids where slot = 3))
  and exists (select 1 from sources where url = 'https://example.test/ws2b-three')
  and (
    select count(*) from claim_sources cs
    join sources s on s.id = cs.source_id
    where s.url = 'https://example.test/ws2b-three'
  ) = 2,
  'deleting one claim leaves the source for the others'
);

create temp table ws2b_attach (slot int primary key, claim_id uuid not null);

insert into ws2b_attach (slot, claim_id)
select ordinality::int, id
from unnest(public.admin_insert_draft_claims(
  'https://example.test/ws2b-attach',
  'WS2B attach',
  '2026-11-25',
  jsonb_build_array(
    jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Ws2b Regime','to_entity_kind','Regulation','relation','reports on','legal_state','guidance','body','The authority described the regime again. The note stays short.','locator','Article 4','body_ai_suggested',false),
    jsonb_build_object('from_entity_name','Ws2b Authority','from_entity_kind','National authority','to_entity_name','Ws2b Regime','to_entity_kind','Regulation','relation','records','legal_state','guidance','body','The authority recorded a second note. The note stays short.','locator','Article 5','body_ai_suggested',false)
  )
)) with ordinality as written(id, ordinality);

update sources
set rights_class = 'link_only',
    content_hash = repeat('c', 64)
where url = 'https://example.test/ws2b-attach';

select admin_attach_draft_source(
  (select claim_id from ws2b_attach where slot = 1),
  (select claim_id from ws2b_ids where slot = 1)
);

select pg_temp.assert_true(
  exists (
    select 1
    from claims newer
    join claims older on older.claim_key = newer.claim_key
    where older.id = (select claim_id from ws2b_ids where slot = 1)
      and newer.version = older.version + 1
      and newer.review_status = 'approved'
  )
  and exists (
    select 1
    from claims c
    join claim_sources cs on cs.claim_id = c.id
    join sources s on s.id = cs.source_id
    where c.id = (select claim_id from ws2b_attach where slot = 2)
      and c.review_status = 'draft'
      and s.review_status = 'approved'
      and s.url = 'https://example.test/ws2b-attach'
  ),
  'attach writes a new version and leaves the sibling a draft on the approved source'
);

select pg_temp.assert_true(
  not exists (
    select 1 from map_claims
    where id = (select claim_id from ws2b_attach where slot = 2)
  )
  and exists (
    select 1
    from map_claims m
    join claims newer on newer.id = m.id
    join claims older on older.claim_key = newer.claim_key
    where older.id = (select claim_id from ws2b_ids where slot = 1)
      and newer.version > older.version
  )
  and not exists (
    select 1 from claims_current
    where id = (select claim_id from ws2b_attach where slot = 2)
  ),
  'the map shows the approved current claim and not the draft'
);

insert into entities (id, kind, name) values
  ('b2b00000-0000-4000-8000-0000000000a1', 'National authority', 'Ws2b Ingest From'),
  ('b2b00000-0000-4000-8000-0000000000a2', 'Regulation', 'Ws2b Ingest To');

set role ingest;

insert into claims (
  id, claim_key, version, from_entity_id, to_entity_id, relation_label, legal_state, body, body_ai_suggested
) values (
  'b2b00000-0000-4000-8000-0000000000c1',
  'ingest-ws2b-flag',
  1,
  'b2b00000-0000-4000-8000-0000000000a1',
  'b2b00000-0000-4000-8000-0000000000a2',
  'reports on',
  'guidance',
  'Ingest wrote a flagged draft.',
  true
);

select pg_temp.expect_error(
  $$update claims set body_ai_suggested = false where id = 'b2b00000-0000-4000-8000-0000000000c1'$$,
  '42501',
  'permission denied',
  'ingest cannot update body_ai_suggested'
);

reset role;

select pg_temp.assert_true(
  body_ai_suggested and review_status = 'draft',
  'ingest can insert a draft with the flag set'
)
from claims
where id = 'b2b00000-0000-4000-8000-0000000000c1';

select pg_temp.assert_true(
  (select count(*) from pg_trigger where tgname in (
    'claim_sources_guard',
    'claims_approve_defaults',
    'claims_history_guard',
    'claims_review_guard',
    'claims_review_require_date',
    'sources_review_guard',
    'sources_review_require_date'
  ) and tgenabled = 'O') = 7
  and (
    select count(*) from pg_trigger
    where not tgisinternal
      and tgrelid::regclass::text = 'entities'
  ) = 4
  and (
    select count(*) from pg_trigger
    where not tgisinternal
      and tgrelid::regclass::text in ('sources', 'claims', 'claim_sources', 'entities')
  ) = 14,
  'part B adds no trigger; entity approval adds the review guard and the log'
);

rollback;
