-- Workstream 5, part A. Read-only public views for the future MCP server.
--
-- public.map_claims is already a security-definer view over
-- reader.map_claim_rows(). These three views use the same pattern.
-- A security_invoker view would return nothing to anon (RLS has no anon
-- policy) and would show drafts to a signed-in console admin.
--
-- The set of rows is decided only by reader.map_claim_rows(). This file
-- does not change that function, public.map_claims, public.map_entity_themes,
-- or claims_current. It does not add a second copy of the stop rule.
-- celex, procedure_number, and language_pages are the only columns read
-- from public.sources and public.source_language_pages, and only for source
-- ids that already appear in reader.map_claim_rows(), with review_status
-- approved as a defensive check.
--
-- This file does not approve a row, does not grant a write, does not drop
-- or alter an existing object, and does not connect to the hosted project.
-- Apply it as the database owner.


create function reader.timeline_period(d text)
returns table (period_start date, period_end date)
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v text := pg_catalog.btrim(d);
  y int;
  m int;
  day date;
  start_day date;
begin
  -- A blank or null date is not an error. One bad value must not break the view.
  if v is null or v = '' then
    return query select null::date, null::date;
    return;
  end if;

  begin
    if v ~ '^\d{4}$' then
      y := v::int;
      return query select pg_catalog.make_date(y, 1, 1), pg_catalog.make_date(y, 12, 31);
      return;
    elsif v ~ '^\d{4}-\d{2}$' then
      y := pg_catalog.split_part(v, '-', 1)::int;
      m := pg_catalog.split_part(v, '-', 2)::int;
      start_day := pg_catalog.make_date(y, m, 1);
      return query select
        start_day,
        (start_day + interval '1 month' - interval '1 day')::date;
      return;
    elsif v ~ '^\d{4}-\d{2}-\d{2}$' then
      day := v::date;
      return query select day, day;
      return;
    else
      return query select null::date, null::date;
      return;
    end if;
  exception
    when others then
      return query select null::date, null::date;
      return;
  end;
end;
$$;

comment on function reader.timeline_period(text) is
  'First and last calendar day of a timeline date. A year is 1 Jan through 31 Dec. A month is the first through the last day, including 29 Feb in a leap year. A day is that day twice. Any other text, or a date the calendar rejects (2026-13, 2026-02-30), returns nulls and does not raise, so one bad date cannot break public.public_timeline. anon and authenticated can execute it. It does not read a table and it does not write.';

revoke all on function reader.timeline_period(text) from public;
grant execute on function reader.timeline_period(text) to anon, authenticated;


create function reader.public_timeline_rows()
returns table (
  claim_id uuid,
  claim_key text,
  version integer,
  legal_state text,
  relation_label text,
  body text,
  timeline_date text,
  date_field text,
  date_precision text,
  period_start date,
  period_end date,
  is_future boolean,
  last_verified_at timestamptz,
  from_entity_id uuid,
  from_entity_short_id text,
  from_entity_name text,
  from_entity_kind text,
  to_entity_id uuid,
  to_entity_short_id text,
  to_entity_name text,
  to_entity_kind text,
  theme_slugs text[],
  sources jsonb
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    m.id,
    m.claim_key,
    m.version,
    m.legal_state::text,
    m.relation_label,
    m.body,
    d.timeline_date,
    d.date_field,
    case length(d.timeline_date)
      when 4 then 'year'
      when 7 then 'month'
      when 10 then 'day'
      else null
    end,
    p.period_start,
    p.period_end,
    coalesce(
      p.period_start > (pg_catalog.now() at time zone 'Europe/Rome')::date,
      false
    ),
    m.last_verified_at,
    m.from_entity_id,
    m.from_entity_short_id,
    m.from_entity_name,
    m.from_entity_kind,
    m.to_entity_id,
    m.to_entity_short_id,
    m.to_entity_name,
    m.to_entity_kind,
    coalesce((
      select pg_catalog.array_agg(s.slug order by s.slug)
      from (
        select distinct t.theme_slug as slug
        from reader.map_entity_theme_rows() t
        where t.entity_id in (m.from_entity_id, m.to_entity_id)
      ) s
    ), '{}'::text[]),
    coalesce((
      select jsonb_agg(built.obj order by built.ord)
      from (
        select
          e.ord,
          jsonb_build_object(
            'id', e.elem -> 'id',
            'short_id', e.elem -> 'short_id',
            'title', e.elem -> 'title',
            'publisher', e.elem -> 'publisher',
            'url', e.elem -> 'url',
            'publication_date', e.elem -> 'publication_date',
            'source_type', e.elem -> 'source_type',
            'rights_class', e.elem -> 'rights_class',
            'quote_or_locator', e.elem -> 'quote_or_locator'
          ) as obj
        from jsonb_array_elements(m.sources) with ordinality as e(elem, ord)
      ) built
    ), '[]'::jsonb)
  from reader.map_claim_rows() m
  cross join lateral (
    select
      coalesce(
        nullif(btrim(m.relationship_date), ''),
        m.published_at::text,
        m.adopted_at::text,
        m.applicable_from::text,
        m.observed_at::text
      ) as timeline_date,
      case
        when nullif(btrim(m.relationship_date), '') is not null then 'relationship_date'
        when m.published_at is not null then 'published_at'
        when m.adopted_at is not null then 'adopted_at'
        when m.applicable_from is not null then 'applicable_from'
        when m.observed_at is not null then 'observed_at'
        else null
      end as date_field
  ) d
  cross join lateral reader.timeline_period(d.timeline_date) p;
$$;

comment on function reader.public_timeline_rows() is
  'One row per row of reader.map_claim_rows(), the latest approved version of each claim on the public map. Security definer on purpose: it selects only from reader.map_claim_rows() and reader.map_entity_theme_rows(), and calls reader.timeline_period for the period. timeline_date is the first non-empty of relationship_date, published_at, adopted_at, applicable_from, observed_at. Future rows stay in the result. Every column is public. anon and authenticated can execute it so they can select public.public_timeline. It does not write, and it grants nothing on the base tables. supabase/tests/ws5_public_views.sql and security_hardening.sql check this. See docs/security.md.';

revoke all on function reader.public_timeline_rows() from public;
grant execute on function reader.public_timeline_rows() to anon, authenticated;

create view public.public_timeline
with (security_barrier = true, security_invoker = false) as
select * from reader.public_timeline_rows();

comment on view public.public_timeline is
  'Public read of the timeline. Security definer on purpose (security_invoker = false, security_barrier = true): it selects only from reader.public_timeline_rows(), which runs as its owner and reads only reader.map_claim_rows() and reader.map_entity_theme_rows(), so it exposes one row per public map claim and nothing else. Every column is public. anon and authenticated get SELECT only, never a write, and no grant on the base tables. If this view or reader.public_timeline_rows() changes, it must still read only reader.map_claim_rows() and map_entity_theme_rows(), must not add a column that is not meant to be public, must keep security_barrier, and must keep anon and authenticated at SELECT only. supabase/tests/ws5_public_views.sql and security_hardening.sql check this. See docs/security.md.';

revoke all on table public.public_timeline from public, anon, authenticated;
grant select on table public.public_timeline to anon, authenticated;


create function reader.public_entities_rows()
returns table (
  id uuid,
  short_id text,
  kind text,
  name text,
  description text,
  jurisdiction text,
  aliases jsonb,
  aliases_text text,
  themes jsonb,
  claim_count integer
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with map_rows as (
    select * from reader.map_claim_rows()
  ),
  ends as (
    select
      m.from_entity_id as id,
      m.from_entity_short_id as short_id,
      m.from_entity_kind as kind,
      m.from_entity_name as name,
      m.from_entity_description as description,
      m.from_entity_jurisdiction as jurisdiction,
      m.from_spellings as spellings
    from map_rows m
    union
    select
      m.to_entity_id,
      m.to_entity_short_id,
      m.to_entity_kind,
      m.to_entity_name,
      m.to_entity_description,
      m.to_entity_jurisdiction,
      m.to_spellings
    from map_rows m
  )
  select
    e.id,
    e.short_id,
    e.kind,
    e.name,
    e.description,
    e.jurisdiction,
    coalesce((
      select jsonb_agg(s.alias order by s.alias)
      from (
        select distinct jsonb_array_elements_text(e.spellings) as alias
      ) s
    ), '[]'::jsonb),
    coalesce((
      select string_agg(s.alias, ' | ' order by s.alias)
      from (
        select distinct jsonb_array_elements_text(e.spellings) as alias
      ) s
    ), ''),
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'slug', t.theme_slug,
          'label', t.theme_label,
          'group_slug', t.group_slug
        )
        order by t.theme_sort, t.theme_slug
      )
      from reader.map_entity_theme_rows() t
      where t.entity_id = e.id
    ), '[]'::jsonb),
    (
      select count(*)::integer
      from map_rows m
      where m.from_entity_id = e.id
         or m.to_entity_id = e.id
    )
  from ends e;
$$;

comment on function reader.public_entities_rows() is
  'One row per distinct from or to entity of reader.map_claim_rows(). Security definer on purpose: it selects only from reader.map_claim_rows() and reader.map_entity_theme_rows(). An approved entity with no public claim is absent. short_id stays null when the entity has none. Every column is public. anon and authenticated can execute it so they can select public.public_entities. It does not write, and it grants nothing on the base tables. supabase/tests/ws5_public_views.sql and security_hardening.sql check this. See docs/security.md.';

revoke all on function reader.public_entities_rows() from public;
grant execute on function reader.public_entities_rows() to anon, authenticated;

create view public.public_entities
with (security_barrier = true, security_invoker = false) as
select * from reader.public_entities_rows();

comment on view public.public_entities is
  'Public read of entities on the map. Security definer on purpose (security_invoker = false, security_barrier = true): it selects only from reader.public_entities_rows(), which runs as its owner and reads only reader.map_claim_rows() and reader.map_entity_theme_rows(), so an entity appears only when it is a from or to entity of a public map claim. Every column is public. anon and authenticated get SELECT only, never a write, and no grant on the base tables. If this view or reader.public_entities_rows() changes, it must still read only reader.map_claim_rows() and map_entity_theme_rows(), must not add a column that is not meant to be public, must keep security_barrier, and must keep anon and authenticated at SELECT only. supabase/tests/ws5_public_views.sql and security_hardening.sql check this. See docs/security.md.';

revoke all on table public.public_entities from public, anon, authenticated;
grant select on table public.public_entities to anon, authenticated;


create function reader.public_sources_rows()
returns table (
  id uuid,
  short_id text,
  url text,
  title text,
  publisher text,
  publication_date text,
  source_type text,
  topic text,
  jurisdiction text,
  relevance text,
  key_point text,
  rights_class text,
  last_verified_at timestamptz,
  celex text,
  procedure_number text,
  language_pages jsonb,
  claim_count integer
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with map_rows as (
    select * from reader.map_claim_rows()
  ),
  cited as (
    select
      m.id as claim_id,
      (elem ->> 'id')::uuid as source_id,
      elem ->> 'short_id' as short_id,
      elem ->> 'url' as url,
      elem ->> 'title' as title,
      elem ->> 'publisher' as publisher,
      elem ->> 'publication_date' as publication_date,
      elem ->> 'source_type' as source_type,
      elem ->> 'topic' as topic,
      elem ->> 'jurisdiction' as jurisdiction,
      elem ->> 'relevance' as relevance,
      elem ->> 'key_point' as key_point,
      elem ->> 'rights_class' as rights_class,
      (elem ->> 'last_verified_at')::timestamptz as last_verified_at
    from map_rows m
    cross join lateral jsonb_array_elements(m.sources) elem
  ),
  one as (
    select distinct on (c.source_id)
      c.source_id,
      c.short_id,
      c.url,
      c.title,
      c.publisher,
      c.publication_date,
      c.source_type,
      c.topic,
      c.jurisdiction,
      c.relevance,
      c.key_point,
      c.rights_class,
      c.last_verified_at
    from cited c
    order by c.source_id
  )
  select
    o.source_id,
    o.short_id,
    o.url,
    o.title,
    o.publisher,
    o.publication_date,
    o.source_type,
    o.topic,
    o.jurisdiction,
    o.relevance,
    o.key_point,
    o.rights_class,
    o.last_verified_at,
    s.celex,
    s.procedure_number,
    case
      when s.id is null then '[]'::jsonb
      else coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'language_code', lp.language_code,
            'url', lp.url,
            'title', lp.title
          )
          order by lp.language_code
        )
        from public.source_language_pages lp
        where lp.source_id = s.id
      ), '[]'::jsonb)
    end,
    (
      select count(distinct c.claim_id)::integer
      from cited c
      where c.source_id = o.source_id
    )
  from one o
  left join public.sources s
    on s.id = o.source_id
   and s.review_status = 'approved';
$$;

comment on function reader.public_sources_rows() is
  'One row per distinct source id in the sources array of reader.map_claim_rows(). Security definer on purpose: the set of rows is decided only by reader.map_claim_rows(). celex and procedure_number are read from public.sources, and language_pages from public.source_language_pages, for those columns only, and only for ids that appear in reader.map_claim_rows() with review_status approved. publication_date stays null when the source has none. Every column is public. anon and authenticated can execute it so they can select public.public_sources. It does not write, and it grants nothing on the base tables. supabase/tests/ws5_public_views.sql and security_hardening.sql check this. See docs/security.md.';

revoke all on function reader.public_sources_rows() from public;
grant execute on function reader.public_sources_rows() to anon, authenticated;

create view public.public_sources
with (security_barrier = true, security_invoker = false) as
select * from reader.public_sources_rows();

comment on view public.public_sources is
  'Public read of sources on the map. Security definer on purpose (security_invoker = false, security_barrier = true): it selects only from reader.public_sources_rows(), which runs as its owner. The set of rows is decided only by reader.map_claim_rows(). celex, procedure_number, and language_pages are the only columns read from public.sources and public.source_language_pages, and only for source ids already on the map with review_status approved. Every column is public. anon and authenticated get SELECT only, never a write, and no grant on the base tables. If this view or reader.public_sources_rows() changes, it must still take its rows only from reader.map_claim_rows(), must not add a column that is not meant to be public, must keep security_barrier, and must keep anon and authenticated at SELECT only. supabase/tests/ws5_public_views.sql and security_hardening.sql check this. See docs/security.md.';

revoke all on table public.public_sources from public, anon, authenticated;
grant select on table public.public_sources to anon, authenticated;
