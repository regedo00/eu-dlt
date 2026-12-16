# Timeline data model (dates)

Status: **proposed**. The timeline is built from the dates already stored on claims and sources, and not from `events`. The order below is what the public map already uses (`linkDate` in `lib/timeline-date.ts`, re-exported from `lib/network.ts`). The order is not confirmed yet.

## Two dates, two facts

- A **claim** (a relationship on the map) has its own date: when the relationship happened.
- A **source** (a document) has its own `publication_date`: when the document was published.

These are different facts. On 24 Nov 2026, 36 of the 60 claim–source links that had both dates disagreed, and 20 of those disagreed in the year. A source date is never overwritten with a claim date, and a claim date is never overwritten with a source date. The one exception is the approve helper `claim_approve_defaults`. When a claim is approved and all five of its dates are blank, it copies the source `publication_date` onto the claim. A full day goes to `published_at`. A year or a year-month goes to `relationship_date`.

## Claim timeline date

Use the first non-empty value, in this order:

1. `claims.relationship_date`
2. `claims.published_at`
3. `claims.adopted_at`
4. `claims.applicable_from`
5. `claims.observed_at`

Not timeline dates: `last_verified_at`, `created_at`, `draft_hits.publish_date`, `events.occurred_at`.

All five columns stay. `relationship_date` is text: `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`. The other four are SQL dates.

Example: claim `dltpr-exempts-csdr` has `relationship_date` 2023-03-23 and `published_at` 2022-05-30. Its timeline date is 2023-03-23.

## Source timeline date

Use `sources.publication_date`. It is text: `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`. A year or a year-month is not padded into a made-up day.

## When a date is required

- **Weekly ingest** (`scripts/search_mapper.py`) copies a valid search-hit date onto the new source's `publication_date`. When the hit has no date, the draft source is still inserted with no date. Weekly categorization then fills a still-empty source `publication_date` from the date printed in the document. An existing source date is never overwritten. Claim dates are untouched.
- **Hot article** (`/drafts/new`): the form shows the publication date, pre-filled from the page or the model when present. Accept is refused until it is a valid `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`.
- **Approve** (`/drafts/[id]`): the screen shows the source publication date and the claim dates. Approve is blocked when the source has no publication date, or when the claim would still have no date after the helper runs. The database checks the same rule on the update that approves a row, so `promote_source`, `promote_claim`, and a direct update are all checked: triggers `sources_review_require_date` and `claims_review_require_date`.
- `adopted_at`, `applicable_from`, and `observed_at` are never required. One of the five claim dates is enough. A source still needs its own `publication_date`.

## A claim with several sources

- Each source keeps its own `publication_date`. Every source of a claim needs one before the claim is approved.
- The claim date never changes when a source is added. "Add this source to that claim" on `/drafts/[id]` makes a new version of the approved claim (`admin_attach_draft_source`). The new version copies all five claim dates from the old one, so its timeline date is the same.
- The map shows the newest approved version. A source can be added only to a claim with no newer version waiting for review, so pending work is not skipped.
- When a claim with all five dates blank is approved and takes a date from its sources, it takes the most precise date (a full day before a year-month before a year), then the earliest, then the source with the lowest id. Rejected sources are skipped. This is `claim_date_from_sources` in the database and `dateFromSources` in `lib/approval.ts`. Example: 2026-10 and 2026-10-22 give 2026-10-22; 2024-05-14 and 2024-12-04 give 2024-05-14.

## Query examples

Timeline of approved claims, oldest first. Undated claims go last.

```sql
select
  c.claim_key,
  coalesce(
    nullif(btrim(c.relationship_date), ''),
    c.published_at::text,
    c.adopted_at::text,
    c.applicable_from::text,
    c.observed_at::text
  ) as timeline_date
from public.claims_current c
order by timeline_date nulls last, c.claim_key;
```

The text forms sort correctly against each other because they all start `YYYY`. A year-only `2026` sorts before `2026-01-01`.

Documents by publication date:

```sql
select s.short_id, s.title, s.publication_date
from public.sources s
where s.review_status = 'approved'
  and s.publication_date is not null
order by s.publication_date, s.short_id;
```

Claim–source links where the claim date and the document date differ (expected; they are different facts):

```sql
select c.claim_key, s.short_id,
       coalesce(nullif(btrim(c.relationship_date), ''), c.published_at::text,
                c.adopted_at::text, c.applicable_from::text, c.observed_at::text) as claim_date,
       s.publication_date
from public.claims_current c
join public.claim_sources cs on cs.claim_id = c.id
join public.sources s on s.id = cs.source_id
where s.publication_date is not null
  and left(coalesce(nullif(btrim(c.relationship_date), ''), c.published_at::text,
                    c.adopted_at::text, c.applicable_from::text, c.observed_at::text), 10)
      is distinct from s.publication_date;
```

## Several claims from one source

One hot-article save, one weekly categorization, or one import writes 1 to 3 claims that share a source. That cap is per save. A source can already back more claims from earlier saves.

The first claim's key is `<prefix>-<source uuid>`. The second is `<prefix>-<source uuid>-2`, and the third ends in `-3`. The prefix is `manual` for a hot article, `categorize` for the weekly job, and `import` for a later bulk import. Example: `manual-00000000-0000-0000-0000-000000000001` and `manual-00000000-0000-0000-0000-000000000001-2`.

`claims.body_ai_suggested` is true when the body was written by the model and nobody has confirmed it. Saving the draft with “I checked this text against the source” ticked sets the flag false. Editing the text alone does not. Approval is refused while the flag is true.

## Later

`public.public_timeline` exposes the claim rule above (Workstream 5). It is one row per row of `reader.map_claim_rows()`, so the timeline date uses the same order: `relationship_date`, then `published_at`, `adopted_at`, `applicable_from`, `observed_at`. The view also has `date_field` (the column that won), `date_precision` (`year`, `month`, or `day`), `period_start` and `period_end` from `reader.timeline_period`, and `is_future` (true when `period_start` is after today in Europe/Rome). Future rows stay in the view. `events` is not used for the timeline. Its table and its two leftover draft rows stay as they are.
