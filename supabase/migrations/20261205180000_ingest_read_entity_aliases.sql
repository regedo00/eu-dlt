-- Let categorization read aliases. Writes stay in resolve_draft_entity (security definer).
-- Does not connect to the hosted project. Apply by hand after merge.

grant select on table public.entity_aliases to ingest;

create policy entity_aliases_ingest_select on public.entity_aliases
  for select to ingest using (true);