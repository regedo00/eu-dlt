-- Security and hardening (QA S1 #49, S4 #52).
--
-- S1. guard_source_url_not_language() is a trigger function. Postgres does not
-- check EXECUTE when a trigger fires, so the sources_language_url_guard trigger
-- keeps running for every role that writes sources, including authenticated
-- through admin_insert_draft. Nobody needs to call it directly. ingest and
-- reviewer keep their grant from 20261118120000_admin_console.sql.
--
-- S4. map_claims is a security-definer view on purpose. The comment below is
-- the contract. docs/security.md explains it in more detail.
--
-- This file does not change a row, does not change the map read, and does not
-- connect to the hosted project. Apply it as the database owner.

revoke execute on function public.guard_source_url_not_language()
  from public, anon, authenticated;

comment on function public.guard_source_url_not_language() is
  'Trigger function for sources_language_url_guard. Rejects a source URL that is already a language page URL. Not callable by public, anon or authenticated. The trigger fires without EXECUTE.';

comment on view public.map_claims is
  'Public read of the map. Security definer on purpose (security_invoker = false, security_barrier = true): it selects only from reader.map_claim_rows(), which runs as its owner and reads claims_current, so it exposes approved claims that pass the stop rule and nothing else (no drafts, no needs_review rows, no fixture- keys, no unapproved sources). The edge is from_entity_id to to_entity_id; spellings are included so search can find another name. anon and authenticated get SELECT only, never a write, and no grant on the base tables or claims_current. If this view or reader.map_claim_rows() changes, it must still read only claims_current, must not add a column that is not meant to be public, must keep security_barrier, and must keep anon and authenticated at SELECT only. supabase/tests/public_map.sql and supabase/tests/security_hardening.sql check this. See docs/security.md.';
