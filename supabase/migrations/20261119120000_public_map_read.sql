-- Public read for the home map.
--
-- The publishable key is anon, or authenticated when a session cookie is
-- present. Both roles had select on claims_current revoked. claims_current is
-- a security invoker view, so granting select on it would also require select
-- on the base tables, and those grants would expose drafts.
--
-- reader.map_claim_rows() runs as its owner and reads claims_current. The
-- owner can see the base tables. The function still returns only rows that
-- qualify. A view that calls it still checks execute as the session user, so
-- anon and authenticated can execute this function and nothing else. They
-- select public.map_claims. They cannot write it, and this file does not
-- grant them the base tables or claims_current. reader is not a Data API
-- schema.
--
-- This file does not approve a row, does not grant a write, and does not
-- connect to the hosted project. Apply it as the database owner.

create schema if not exists reader;

revoke all on schema reader from public;
grant usage on schema reader to current_user, anon, authenticated;

create function reader.map_claim_rows()
returns table (
  id uuid,
  claim_key text,
  version int,
  review_status review_status,
  legal_state legal_state,
  body text,
  relation_label text,
  published_at date,
  adopted_at date,
  applicable_from date,
  observed_at date,
  last_verified_at timestamptz,
  entity_id uuid,
  entity_kind text,
  entity_name text,
  entity_jurisdiction text,
  other_entity_id uuid,
  other_entity_kind text,
  other_entity_name text,
  other_entity_jurisdiction text,
  sources jsonb
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    c.id,
    c.claim_key,
    c.version,
    c.review_status,
    c.legal_state,
    c.body,
    c.relation_label,
    c.published_at,
    c.adopted_at,
    c.applicable_from,
    c.observed_at,
    c.last_verified_at,
    e.id,
    e.kind,
    e.name,
    e.jurisdiction,
    o.id,
    o.kind,
    o.name,
    o.jurisdiction,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'url', s.url,
          'title', s.title,
          'publisher', s.publisher,
          'review_status', s.review_status,
          'rights_class', s.rights_class,
          'content_hash', s.content_hash,
          'last_verified_at', s.last_verified_at,
          'quote_or_locator', cs.quote_or_locator
        )
        order by s.id
      )
      from public.claim_sources cs
      join public.sources s on s.id = cs.source_id
      where cs.claim_id = c.id
    ), '[]'::jsonb)
  from public.claims_current c
  left join public.entities e on e.id = c.entity_id
  left join public.entities o on o.id = c.other_entity_id;
$$;

comment on function reader.map_claim_rows() is
  'Reads claims_current as the function owner. Returns only rows that already qualify. anon and authenticated can execute it so they can select map_claims. It does not write.';

revoke all on function reader.map_claim_rows() from public;
grant execute on function reader.map_claim_rows() to current_user, anon, authenticated;

create view public.map_claims
with (security_barrier = true, security_invoker = false) as
select
  id,
  claim_key,
  version,
  review_status,
  legal_state,
  body,
  relation_label,
  published_at,
  adopted_at,
  applicable_from,
  observed_at,
  last_verified_at,
  entity_id,
  entity_kind,
  entity_name,
  entity_jurisdiction,
  other_entity_id,
  other_entity_kind,
  other_entity_name,
  other_entity_jurisdiction,
  sources
from reader.map_claim_rows();

comment on view public.map_claims is
  'Public read of claims that already qualify for claims_current. anon and authenticated may select. They may not write, and they still cannot select the base tables or claims_current.';

revoke all on table public.map_claims from public;
revoke all on table public.map_claims from anon, authenticated;
grant select on table public.map_claims to anon, authenticated;
