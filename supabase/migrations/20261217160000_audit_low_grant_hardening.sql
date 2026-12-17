-- Audit 16 Dec 2026, L4: trigger functions are not callable by API roles.
--
-- guard_source_english_url() and guard_narrow_entity_merge() only back
-- triggers. Postgres does not check EXECUTE when a trigger fires, so the
-- sources_english_url_guard and maintenance_suggestions_narrow_guard triggers
-- keep running for every role that writes those tables. ingest, reviewer and
-- authenticated keep their grant on guard_source_english_url() from
-- 20261118120000_admin_console.sql.
--
-- This file does not change a row, a trigger or a default privilege, and does
-- not connect to the hosted project. Apply it as the database owner.

revoke execute on function public.guard_source_english_url() from public, anon;
revoke execute on function public.guard_narrow_entity_merge() from public, anon, authenticated;

comment on function public.guard_source_english_url() is
  'Trigger function for sources_english_url_guard. Rejects a non-English source URL for every role except the migration owner. Not callable by public or anon. The trigger fires without EXECUTE.';

comment on function public.guard_narrow_entity_merge() is
  'Trigger function for maintenance_suggestions_narrow_guard. Rejects a merge suggestion when one entity only adds words to the other. Not callable by public, anon or authenticated. The trigger fires without EXECUTE.';
