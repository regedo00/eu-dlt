# Security notes

## Why `public.map_claims` is a security-definer view

The public map reads one object: `public.map_claims`. The site reads it on the server with the publishable key and no session (`lib/supabase/public.ts`), so the database sees `anon`. Other callers with the publishable key are seen as `anon`, or `authenticated` when a session cookie is present.

```
public.map_claims          view, security_invoker = false, security_barrier = true
  └─ reader.map_claim_rows()   security definer, runs as its owner
       └─ public.claims_current   security invoker view over claims, sources, claim_sources
```

**Why definer.** `claims_current` is a security-invoker view. If `map_claims` ran as the caller, `anon` would need SELECT on `claims`, `sources`, `claim_sources` and `entities`, and those grants would expose drafts, `needs_review` rows and unapproved sources. Instead, `reader.map_claim_rows()` runs as its owner, and the view only selects from it. `anon` and `authenticated` get EXECUTE on that function and SELECT on the view, and nothing on the base tables or `claims_current`.

**What it exposes.** Only rows in `claims_current` whose two entities are both approved: approved claims that pass the stop rule (legal state, `last_verified_at`, non-empty body, a locator on every source link, every source approved with a content hash, no `fixture-` keys). `reader.map_claim_rows()` filters to `review_status = 'approved'` on both entities. Each row carries the two entities (name, kind, description, jurisdiction, spellings) and the approved sources behind the claim. No draft or rejected row reaches the view.

**Why SELECT only.** The view is the read path for the public map and nothing else. Writes go through the admin console functions and the reviewer and ingest roles, each with its own checks. A write grant on a definer view would bypass those checks.

**What must stay true if it changes.**

- `reader.map_claim_rows()` reads only from `claims_current`, so the stop rule stays the single filter. Do not join a base table in a way that adds rows.
- Every column added to the function and view is meant to be public. Internal fields (reviewer notes, model ids, ingest metadata) stay out.
- The view keeps `security_barrier = true` and stays in `public` with SELECT only for `anon` and `authenticated`. `reader` stays out of the Data API schemas.
- A migration that drops and recreates the view restores the grants and the `COMMENT ON VIEW` (see `supabase/migrations/20261124140500_security_hardening.sql`).
- `supabase/tests/public_map.sql` and `supabase/tests/security_hardening.sql` still pass.
- The rows do not depend on who is asking. `loadMap()` (`lib/load-map.ts`) caches the map graph across requests for an hour under the `public-map` tag (`lib/public-map-cache.ts`), and one cached copy serves every visitor. An admin action that changes what `map_claims` or `map_entity_themes` return calls `revalidatePublicMap()`.

`public.map_entity_themes` is the same kind of read, for themes:

```
public.map_entity_themes          view, security_invoker = false, security_barrier = true
  └─ reader.map_entity_theme_rows()   security definer, runs as its owner
       └─ reader.map_claim_rows()      the nodes
       └─ entity_themes, themes, theme_groups, entities
```

It returns only active themes on approved entities that are nodes on the public map. `anon` and `authenticated` get SELECT on the view and EXECUTE on the function, and nothing on the three theme tables.

**What must stay true if it changes.**

- `reader.map_entity_theme_rows()` returns only those rows. It keeps reading the node list from `reader.map_claim_rows()`, so the map and the themes cannot disagree.
- Every column is meant to be public.
- The view keeps `security_barrier = true` and stays in `public` with SELECT only for `anon` and `authenticated`.
- A migration that replaces the view restores the grants and the `COMMENT ON VIEW`.
- `supabase/tests/public_map.sql` and `supabase/tests/security_hardening.sql` still pass.

## Why the Workstream 5 views are security-definer views

The future MCP server reads three objects: `public.public_timeline`, `public.public_entities`, and `public.public_sources`. The caller uses the publishable key, so the database sees `anon`, or `authenticated` when a session cookie is present.

```
public.public_timeline          view, security_invoker = false, security_barrier = true
  └─ reader.public_timeline_rows()     security definer, runs as its owner
       └─ reader.map_claim_rows()
       └─ reader.map_entity_theme_rows()
       └─ reader.timeline_period(text)  period bounds only; reads no table

public.public_entities          view, security_invoker = false, security_barrier = true
  └─ reader.public_entities_rows()     security definer, runs as its owner
       └─ reader.map_claim_rows()
       └─ reader.map_entity_theme_rows()

public.public_sources           view, security_invoker = false, security_barrier = true
  └─ reader.public_sources_rows()      security definer, runs as its owner
       └─ reader.map_claim_rows()
       └─ public.sources                celex, procedure_number only
       └─ public.source_language_pages  language_code, url, title only
```

**Why definer.** The same reason as `public.map_claims`. A security-invoker view would return nothing to `anon`, because the base tables have RLS on and no policy for `anon`. It would show drafts to a signed-in console admin, because the only authenticated policies are the console-admin ones. `reader.public_timeline_rows()`, `reader.public_entities_rows()`, and `reader.public_sources_rows()` run as their owner. The views only select from those functions. The Supabase advisor flags every security-definer view (`security_definer_view`); these three are intentional.

**What each exposes.** The set of rows is decided only by `reader.map_claim_rows()`. A claim, entity, or source is public if and only if it is on the public map.

- `public.public_timeline` is one row per map claim: the latest approved version, the `linkDate` timeline date (`relationship_date`, then `published_at`, `adopted_at`, `applicable_from`, `observed_at`), `date_field`, `date_precision`, `period_start`, `period_end`, and `is_future` (true when `period_start` is after today in Europe/Rome). Future rows stay in the view. `theme_slugs` comes from `reader.map_entity_theme_rows()`. `sources` keeps nine public keys from the map source object: `id`, `short_id`, `title`, `publisher`, `url`, `publication_date`, `source_type`, `rights_class`, `quote_or_locator`.
- `public.public_entities` is one row per distinct from or to entity on that map. Aliases are the spellings already on the map row. Themes are `{slug, label, group_slug}` from `reader.map_entity_theme_rows()`. An approved entity with no public claim is absent.
- `public.public_sources` is one row per distinct source id in the map's `sources` array. Everything except `celex`, `procedure_number`, and `language_pages` comes from that source object. Those three columns are read from `public.sources` and `public.source_language_pages` for ids that appear in `reader.map_claim_rows()`, and only when `review_status = 'approved'`. An approved source that no public claim cites is absent.

No draft, rejected, `needs_review`, `fixture-` key, or unapproved source reaches the views. `content_hash`, `review_status`, `retrieved_at`, and `url_normalized` are not columns. The `sources` JSON of `public.map_claims` does include `content_hash` and `review_status`, because the public map applies the stop rule to them in `lib/network.ts` (`sourcePublishable`); it also carries `topic`, `jurisdiction`, `relevance`, `key_point` and `last_verified_at`. `public.public_timeline.sources` keeps only the nine public keys.

**Why SELECT only.** The views are the read path for the MCP server and nothing else. Writes stay on the admin console functions. A write grant on a definer view would bypass those checks.

**What must stay true if it changes.**

- The row set still comes only from `reader.map_claim_rows()`. Do not join `claims_current` and do not add a second copy of the stop rule. `public.public_sources` may read `public.sources` and `public.source_language_pages` only for `celex`, `procedure_number`, and `language_pages`, and only for ids already in `reader.map_claim_rows()`.
- Every column is meant to be public.
- Each view keeps `security_barrier = true` and `security_invoker = false`, and stays in `public` with SELECT only for `anon` and `authenticated`. `reader` stays out of the Data API schemas.
- A migration that replaces a view restores the grants and the `COMMENT ON VIEW`.
- `supabase/tests/public_map.sql`, `supabase/tests/security_hardening.sql`, and `supabase/tests/ws5_public_views.sql` still pass.

## Public submissions

Readers can suggest a source or flag a published claim. This is the only public write. `anon` still has no privilege on any base table.

```
browser  →  POST /api/submissions            checks the origin and the hidden field, validates, hashes the IP
              └─ public.map_claims            publishable key: is the flagged claim published?
              └─ public.submit_public_submission(...)   secret key: counts and inserts
                   ├─ public.public_submissions
                   └─ public.purge_handled_submissions()   about 1% of stored submissions
admin    →  /submissions                      the admin's own session, under row level security
```

**Why a server route.** A grant to `anon`, or a definer function `anon` can execute, would let anyone with the publishable key skip the validation and make up IP hashes. Only `service_role` can execute `submit_public_submission` or insert a row, so every write passes the route (`lib/public-submission.ts`). The function is a security-invoker function.

**Rate limit.** 5 submissions an hour and 20 in 24 hours for each IP. The function takes a lock for the IP hash, counts, and inserts in one transaction, so parallel requests cannot all pass. Over the limit the route answers `429` with `Retry-After`. An IPv6 address counts as its /64. The IP is the first `X-Forwarded-For` hop, then `X-Real-IP`. That is safe on Vercel, which overwrites those headers. Behind another proxy, check this first.

**Cap for all readers.** 200 submissions in 24 hours for all IPs together, under a second lock, so a bot that changes its IP cannot flood the table. The answer is the same `429` with `Retry-After`. The cost: while a bot holds the cap, real readers are refused too.

**Same origin.** A request whose `Origin` host is not the `Host` or `X-Forwarded-Host` gets `403`. A request without `Origin` passes, so this stops posts from other websites and not scripts.

**Retention.** A row that was reviewed or dismissed more than 90 days ago is deleted, IP hash included. Pending rows are never deleted. The cleanup runs on about 1% of stored submissions, so a row can stay a little longer. `service_role` has no DELETE, so it goes through `purge_handled_submissions()`, a definer function with a fixed rule and no arguments.

**The IP hash.** Only a salted SHA-256 is stored, and no IP is logged. The salt is `SUBMISSION_RATE_LIMIT_SALT`, else `MCP_RATE_LIMIT_SALT`, else a value derived from `SUPABASE_SECRET_KEY`. There is no default in the code: this repository is public, and with a known salt every IPv4 address can be tried. Changing the salt or the key restarts the counts. `authenticated` has no grant on `ip_hash`.

**The hidden field.** A person does not see the `website` field. When it is filled in, the route answers `200` and stores nothing.

**What the route answers.** `201` stored, `400` not valid, `403` another origin, `413` too large, `415` not JSON, `429` over the limit, `503` when the secret key is missing or the database call failed. Always `Cache-Control: no-store`. A draft claim and an unknown id get the same `400`.

**What must stay true if it changes.**

- `anon` and `PUBLIC` get nothing on `public_submissions`, `submit_public_submission` or `purge_handled_submissions`. `authenticated` gets SELECT on every column but `ip_hash`, and UPDATE on `status`, `reviewed_at` and `reviewed_by` only, on pending rows only.
- The text and links are untrusted. The admin page shows them as text, links only `https://` URLs, and the server does not fetch them. A submission never becomes a claim on its own.
- `claim_id` is required by an insert trigger and not by a table check. A check would also run on `ON DELETE SET NULL` and block the delete of a flagged claim.
- `supabase/tests/public_submissions.sql` and `supabase/tests/audit_low_grant_hardening.sql` still pass.

## Trigger functions are not callable

`public.guard_source_url_not_language()` backs the `sources_language_url_guard` trigger. Postgres does not check EXECUTE when a trigger fires, so `public`, `anon` and `authenticated` have no EXECUTE on it; the trigger still runs for every insert or URL update on `sources`. Keep new trigger functions the same way: revoke EXECUTE from `public`, `anon` and `authenticated`.
