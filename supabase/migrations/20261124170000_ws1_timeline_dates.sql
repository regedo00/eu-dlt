-- Workstream 1: claim and source dates for a timeline.
--
-- The timeline rule (docs/timeline-data-model.md): a claim's date is the first
-- non-empty of relationship_date, published_at, adopted_at, applicable_from,
-- observed_at. A source's date is its own publication_date. events is not used.
--
-- Code:
-- - Approving a source requires a publication_date (YYYY, YYYY-MM, or
--   YYYY-MM-DD). Trigger sources_review_require_date.
-- - Approving a claim requires every linked source to have a publication_date,
--   and the claim to have one of its five dates after claim_approve_defaults
--   (D6/D12) has copied a blank claim's date from its source. Trigger
--   claims_review_require_date. Both triggers fire on the update that sets
--   review_status, so promote_source, promote_claim, and a direct update are
--   all checked. Postgres fires them in name order: *_approve_defaults, then
--   *_review_guard (role and approval checks), then *_review_require_date.
-- - authenticated may update sources.publication_date and
--   claims.relationship_date. The RLS update policies still limit that to
--   open drafts, so the console can fill a date before Approve.
--
-- Data: apply_ws1_source_dates() fills publication_date on seven approved
-- sources that had none on 24 Nov 2026 (Europe/Rome), with the dates Tony
-- read from the official page, document, or listing. Each write is guarded by
-- review_status = 'approved' and publication_date is null, so a second run
-- changes nothing. S3 and S66 stay null: they are living pages with no
-- document date. sources_review_guard is disabled only for those writes and
-- is enabled again on success or error. No claim row is written. events is
-- not written. On a database without these rows (the local workbook, where
-- S3, S36, and S66 are drafts) nothing is changed. The function is dropped at
-- the end.
--
-- This file does not connect to the hosted project.


create or replace function public.source_approve_requires_date()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.review_status = 'approved'
     and old.review_status is distinct from 'approved'
     and (
       new.publication_date is null
       or new.publication_date !~ '^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$'
     )
  then
    raise exception 'The source has no publication date. Set one (YYYY, YYYY-MM, or YYYY-MM-DD) before approval.'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

comment on function public.source_approve_requires_date() is
  'On approve, a source must have a publication_date in the shape YYYY, YYYY-MM, or YYYY-MM-DD.';

revoke all on function public.source_approve_requires_date() from public, anon, authenticated, ingest, reviewer;

drop trigger if exists sources_review_require_date on public.sources;
create trigger sources_review_require_date
  before update of review_status on public.sources
  for each row execute function public.source_approve_requires_date();


create or replace function public.claim_approve_requires_date()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.review_status = 'approved'
     and old.review_status is distinct from 'approved'
  then
    if exists (
      select 1
      from public.claim_sources cs
      join public.sources s on s.id = cs.source_id
      where cs.claim_id = new.id
        and (
          s.publication_date is null
          or s.publication_date !~ '^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$'
        )
    ) then
      raise exception 'A source of this claim has no publication date. Set one before approval.'
        using errcode = '55000';
    end if;

    if nullif(btrim(coalesce(new.relationship_date, '')), '') is null
       and new.published_at is null
       and new.adopted_at is null
       and new.applicable_from is null
       and new.observed_at is null
    then
      raise exception 'The claim has no date. Set a relationship date, or a source publication date, before approval.'
        using errcode = '55000';
    end if;
  end if;
  return new;
end;
$$;

comment on function public.claim_approve_requires_date() is
  'On approve, every linked source must have a publication_date, and the claim must have relationship_date, published_at, adopted_at, applicable_from, or observed_at. Runs after claims_approve_defaults and claims_review_guard, so a blank claim has already taken its source date.';

revoke all on function public.claim_approve_requires_date() from public, anon, authenticated, ingest, reviewer;

drop trigger if exists claims_review_require_date on public.claims;
create trigger claims_review_require_date
  before update of review_status on public.claims
  for each row execute function public.claim_approve_requires_date();


grant update (publication_date) on public.sources to authenticated;
grant update (relationship_date) on public.claims to authenticated;


create or replace function public.apply_ws1_source_dates()
returns void
language plpgsql
set search_path = pg_catalog, public
as $apply$
declare
  n bigint;
  total bigint := 0;
  guard_was_enabled boolean;
  want record;
  found_row record;
begin
  drop table if exists pg_temp.ws1_wanted;
  drop table if exists pg_temp.ws1_source_gate;
  drop table if exists pg_temp.ws1_claim_gate;

  create temp table ws1_wanted (short_id text primary key, publication_date text not null) on commit drop;
  insert into ws1_wanted values
    ('S36', '2025-08-27'),
    ('S69', '2025-12-04'),
    ('S70', '2022-06-02'),
    ('S71', '2026-11-11'),
    ('S72', '2026-11-11'),
    ('S73', '2026-11-09'),
    ('S74', '2026-11-18');

  for want in select w.short_id, w.publication_date from ws1_wanted w order by w.short_id loop
    select s.review_status::text as review_status, s.publication_date into found_row
    from public.sources s
    where s.short_id = want.short_id
      and s.review_status = 'approved';
    if not found then
      raise notice 'WS1: no approved source %. Not changed.', want.short_id;
    elsif found_row.publication_date is not null
          and found_row.publication_date is distinct from want.publication_date then
      raise notice 'WS1: % already has publication_date %, not %. Not changed.',
        want.short_id, found_row.publication_date, want.publication_date;
    end if;
  end loop;

  create temp table ws1_source_gate on commit drop as
  select s.*
  from public.sources s;

  create temp table ws1_claim_gate on commit drop as
  select c.*
  from public.claims c;

  select t.tgenabled <> 'D' into guard_was_enabled
  from pg_catalog.pg_trigger t
  where t.tgrelid = 'public.sources'::regclass
    and t.tgname = 'sources_review_guard';

  alter table public.sources disable trigger sources_review_guard;
  begin
    UPDATE public.sources SET publication_date = '2025-08-27' WHERE short_id = 'S36' AND review_status = 'approved' AND publication_date IS NULL;
    get diagnostics n = row_count; total := total + n;
    UPDATE public.sources SET publication_date = '2025-12-04' WHERE short_id = 'S69' AND review_status = 'approved' AND publication_date IS NULL;
    get diagnostics n = row_count; total := total + n;
    UPDATE public.sources SET publication_date = '2022-06-02' WHERE short_id = 'S70' AND review_status = 'approved' AND publication_date IS NULL;
    get diagnostics n = row_count; total := total + n;
    UPDATE public.sources SET publication_date = '2026-11-11' WHERE short_id = 'S71' AND review_status = 'approved' AND publication_date IS NULL;
    get diagnostics n = row_count; total := total + n;
    UPDATE public.sources SET publication_date = '2026-11-11' WHERE short_id = 'S72' AND review_status = 'approved' AND publication_date IS NULL;
    get diagnostics n = row_count; total := total + n;
    UPDATE public.sources SET publication_date = '2026-11-09' WHERE short_id = 'S73' AND review_status = 'approved' AND publication_date IS NULL;
    get diagnostics n = row_count; total := total + n;
    UPDATE public.sources SET publication_date = '2026-11-18' WHERE short_id = 'S74' AND review_status = 'approved' AND publication_date IS NULL;
    get diagnostics n = row_count; total := total + n;

    if total > 7 then
      raise exception 'WS1: wrote % source dates, expected at most 7', total;
    end if;

    -- Only publication_date changes, only on the seven, and only from null
    -- to the stated value.
    if exists (
      select 1
      from ws1_source_gate g
      join public.sources s on s.id = g.id
      where (to_jsonb(s) - 'publication_date') is distinct from (to_jsonb(g) - 'publication_date')
    ) or (select count(*) from public.sources) is distinct from (select count(*) from ws1_source_gate)
    then
      raise exception 'WS1: the fix changed a source column other than publication_date';
    end if;

    if exists (
      select 1
      from ws1_source_gate g
      join public.sources s on s.id = g.id
      left join ws1_wanted w on w.short_id = g.short_id and g.review_status = 'approved'
      where s.publication_date is distinct from g.publication_date
        and (
          w.short_id is null
          or g.publication_date is not null
          or s.publication_date is distinct from w.publication_date
        )
    ) then
      raise exception 'WS1: a publication_date changed outside the seven stated values';
    end if;

    if exists (
      select 1
      from ws1_claim_gate g
      join public.claims c on c.id = g.id
      where to_jsonb(c) is distinct from to_jsonb(g)
    ) or (select count(*) from public.claims) is distinct from (select count(*) from ws1_claim_gate)
    then
      raise exception 'WS1: the fix changed a claim';
    end if;
  exception
    when others then
      if coalesce(guard_was_enabled, true) then
        alter table public.sources enable trigger sources_review_guard;
      end if;
      raise;
  end;
  if coalesce(guard_was_enabled, true) then
    alter table public.sources enable trigger sources_review_guard;
  end if;

  raise notice 'WS1: filled publication_date on % approved sources', total;

  select count(*) into n
  from public.sources s
  where s.review_status = 'approved'
    and (s.publication_date is null or btrim(s.publication_date) = '');
  raise notice 'WS1: approved sources with no publication_date: %', n;
end;
$apply$;

revoke all on function public.apply_ws1_source_dates() from public, anon, authenticated, ingest, reviewer;

select public.apply_ws1_source_dates();

drop function public.apply_ws1_source_dates();
