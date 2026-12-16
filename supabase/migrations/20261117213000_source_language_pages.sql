-- Language pages nest under one source.
--
-- The sources row is the English page when an English URL exists. It stays
-- the map row. Other languages, including EUR-Lex /eng and /ita and Commission
-- prefLang or _sk pages, live in source_language_pages with their own URL and
-- content hash. rights_class stays on sources. This file does not approve a
-- row, does not change review_status, and does not set last_verified_at on a
-- source.
--
-- The data move below runs only when a named draft is present, its
-- rights_class is link_only, and the English source is already stored. A
-- missing row is skipped. restore_language_variant_sources() puts those three
-- URLs back and is not called here.

create table source_language_pages (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references sources (id) on delete restrict,
  language_code text not null,
  url text not null,
  url_normalized text not null,
  title text,
  content_hash text,
  retrieved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint source_language_pages_language_code_check check (
    language_code in (
      'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'ga', 'hr', 'hu',
      'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv'
    )
  ),
  constraint source_language_pages_url_not_blank check (length(btrim(url)) > 0),
  constraint source_language_pages_url_normalized_not_blank check (
    length(btrim(url_normalized)) > 0
  ),
  constraint source_language_pages_content_hash_not_blank check (
    content_hash is null or length(btrim(content_hash)) > 0
  ),
  constraint source_language_pages_title_not_blank check (
    title is null or length(btrim(title)) > 0
  )
);

comment on table source_language_pages is
  'Non-English page of a source. The sources row keeps the English URL and the rights_class. A language page is not its own map source.';

comment on column source_language_pages.language_code is
  'ISO 639-1 code of this page. English stays on sources.url, so en is not stored here.';

comment on column source_language_pages.content_hash is
  'sha256 of this language page. Independent of sources.content_hash.';

comment on column sources.url is
  'Address of the English page when an English page exists. Other languages are source_language_pages.';

create unique index source_language_pages_source_language_uidx
  on source_language_pages (source_id, language_code);

create unique index source_language_pages_url_normalized_uidx
  on source_language_pages (url_normalized);

create function guard_source_language_page()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  parent_status review_status;
begin
  if tg_op = 'DELETE' then
    if current_user = 'ingest' then
      raise exception 'ingest cannot delete a language page'
        using errcode = '42501';
    end if;
    return old;
  end if;

  select s.review_status into parent_status
  from sources s
  where s.id = new.source_id;

  if parent_status is null or parent_status = 'rejected' then
    raise exception 'a language page requires a source that is not rejected'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from sources s
    where s.url_normalized = new.url_normalized
      and s.review_status <> 'rejected'
  ) then
    raise exception 'a language page URL cannot also be a source URL'
      using errcode = '23505';
  end if;

  if current_user = 'ingest'
     and tg_op = 'UPDATE'
     and parent_status is distinct from 'draft' then
    raise exception 'ingest can update a language page only while its source is draft'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create function guard_source_url_not_language()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select 1
    from source_language_pages p
    where p.url_normalized = new.url_normalized
  ) then
    raise exception 'a source URL cannot also be a language page URL'
      using errcode = '23505';
  end if;
  return new;
end;
$$;

create trigger source_language_pages_guard
  before insert or update or delete on source_language_pages
  for each row execute function guard_source_language_page();

create trigger sources_language_url_guard
  before insert or update of url, url_normalized on sources
  for each row execute function guard_source_url_not_language();

create function move_language_variant_sources()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  pair record;
  variant sources;
  parent sources;
begin
  for pair in
    select *
    from (
      values
        (
          'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de',
          'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en',
          'de'
        ),
        (
          'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_sk',
          'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en',
          'sk'
        ),
        (
          'https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en?prefLang=de',
          'https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en',
          'de'
        )
    ) as move (variant_url, english_url, language_code)
  loop
    select *
    into variant
    from sources
    where id = (
      select s.id
      from sources s
      where s.url = pair.variant_url
        and s.review_status = 'draft'
      order by s.created_at
      limit 1
    )
    for update;

    if not found then
      continue;
    end if;

    if variant.last_verified_at is not null
       or variant.rights_class is distinct from 'link_only'
       or variant.supersedes_source_id is not null
       or exists (select 1 from claim_sources cs where cs.source_id = variant.id)
       or exists (select 1 from events e where e.source_id = variant.id)
       or exists (
         select 1
         from sources other
         where other.supersedes_source_id = variant.id
       )
    then
      continue;
    end if;

    select *
    into parent
    from sources
    where id = (
      select s.id
      from sources s
      where s.url = pair.english_url
        and s.review_status <> 'rejected'
        and s.id <> variant.id
      order by case s.review_status
        when 'draft' then 0
        when 'needs_review' then 1
        else 2
      end,
      s.created_at
      limit 1
    )
    for update;

    if not found then
      continue;
    end if;

    if exists (
      select 1
      from source_language_pages p
      where p.source_id = parent.id
        and p.language_code = pair.language_code
        and p.url is distinct from pair.variant_url
    ) then
      continue;
    end if;

    update draft_hits
    set source_id = parent.id
    where source_id = variant.id;

    delete from sources
    where id = variant.id
      and review_status = 'draft';

    if not found then
      raise exception 'language variant source was not removed'
        using errcode = '55000';
    end if;

    if not exists (
      select 1
      from source_language_pages p
      where p.url = pair.variant_url
    ) then
      insert into source_language_pages (
        id,
        source_id,
        language_code,
        url,
        url_normalized,
        title,
        content_hash,
        retrieved_at
      ) values (
        variant.id,
        parent.id,
        pair.language_code,
        variant.url,
        variant.url_normalized,
        variant.title,
        variant.content_hash,
        variant.retrieved_at
      );
    end if;
  end loop;
end;
$$;

comment on function move_language_variant_sources() is
  'Moves three draft link_only language URLs under their English sources. Skips a URL when that draft or the English source is absent. Does not set last_verified_at and does not change review_status.';

create function restore_language_variant_sources()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  pair record;
  page source_language_pages;
begin
  for pair in
    select *
    from (
      values
        (
          'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de',
          'de'
        ),
        (
          'https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_sk',
          'sk'
        ),
        (
          'https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en?prefLang=de',
          'de'
        )
    ) as undo (variant_url, language_code)
  loop
    select *
    into page
    from source_language_pages
    where id = (
      select p.id
      from source_language_pages p
      where p.url = pair.variant_url
        and p.language_code = pair.language_code
      limit 1
    )
    for update;

    if not found then
      continue;
    end if;

    if exists (
      select 1
      from sources s
      where s.url = pair.variant_url
        and s.review_status <> 'rejected'
    ) then
      continue;
    end if;

    delete from source_language_pages
    where id = page.id;

    if not found then
      raise exception 'language page was not removed'
        using errcode = '55000';
    end if;

    insert into sources (
      id,
      url,
      url_normalized,
      title,
      content_hash,
      rights_class,
      retrieved_at,
      review_status
    ) values (
      page.id,
      page.url,
      page.url_normalized,
      page.title,
      page.content_hash,
      'link_only',
      page.retrieved_at,
      'draft'
    );

    update draft_hits
    set source_id = page.id
    where url = pair.variant_url
      and source_id = page.source_id;
  end loop;
end;
$$;

comment on function restore_language_variant_sources() is
  'Puts the three moved language URLs back as draft sources with rights_class link_only. Skips a URL when its language page is absent. Does not set last_verified_at. This migration does not call it.';

revoke all on function
  guard_source_language_page(),
  guard_source_url_not_language(),
  move_language_variant_sources(),
  restore_language_variant_sources()
from public;

grant execute on function move_language_variant_sources() to postgres;
grant execute on function restore_language_variant_sources() to postgres, reviewer;

select move_language_variant_sources();

-- Sample claim esma-dltpr-art14-report stays draft. The plan already assigned
-- legal_state guidance. Body and the locator come from the ESMA report of
-- 25 June 2025 (ESMA75-117376770-460): section 1, Executive Summary, printed
-- page 4. last_verified_at copies that source's retrieved_at and is left null
-- when the source has not been fetched. No source last_verified_at is written.
-- A missing claim, or a claim that is no longer draft guidance, is skipped.

update claims c
set
  body = $esma_body$On 25 June 2025 ESMA published its report on the functioning and review of the DLT Pilot Regime, under Article 14 of Regulation (EU) 2022/858. The report covers 23 March 2023 to 31 May 2025. It says uptake is limited to three authorised DLT market infrastructures (CSD Prague, 21X AG, and 360X AG) and that live trading is minimal. It identifies interoperability gaps, limited access to central bank money, and thresholds that restrict wider participation, and it recommends recalibrating those thresholds and clarifying whether the regime will be extended, amended, or made permanent.$esma_body$,
  legal_state = 'guidance',
  last_verified_at = s.retrieved_at
from claim_sources cs
join sources s on s.id = cs.source_id
where c.id = cs.claim_id
  and c.claim_key = 'esma-dltpr-art14-report'
  and c.version = 1
  and c.review_status = 'draft'
  and c.legal_state = 'guidance'
  and s.url = 'https://www.esma.europa.eu/sites/default/files/2025-06/ESMA75-117376770-460_Report_on_the_functioning_and_review_of_the_DLTR_-_Art.14.pdf';

update claim_sources cs
set quote_or_locator = '1 Executive Summary, p. 4'
from claims c, sources s
where cs.claim_id = c.id
  and cs.source_id = s.id
  and c.claim_key = 'esma-dltpr-art14-report'
  and c.version = 1
  and c.review_status = 'draft'
  and c.legal_state = 'guidance'
  and s.url = 'https://www.esma.europa.eu/sites/default/files/2025-06/ESMA75-117376770-460_Report_on_the_functioning_and_review_of_the_DLTR_-_Art.14.pdf'
  and c.body = $esma_body$On 25 June 2025 ESMA published its report on the functioning and review of the DLT Pilot Regime, under Article 14 of Regulation (EU) 2022/858. The report covers 23 March 2023 to 31 May 2025. It says uptake is limited to three authorised DLT market infrastructures (CSD Prague, 21X AG, and 360X AG) and that live trading is minimal. It identifies interoperability gaps, limited access to central bank money, and thresholds that restrict wider participation, and it recommends recalibrating those thresholds and clarifying whether the regime will be extended, amended, or made permanent.$esma_body$;

grant select on source_language_pages to ingest, reviewer;

grant insert (
  id,
  source_id,
  language_code,
  url,
  url_normalized,
  title,
  content_hash,
  retrieved_at
), update (
  url,
  url_normalized,
  title,
  content_hash,
  retrieved_at
) on source_language_pages to ingest;

grant select, insert, update, delete on source_language_pages to reviewer;

alter table source_language_pages enable row level security;

create policy source_language_pages_ingest_select on source_language_pages
  for select to ingest using (true);

create policy source_language_pages_ingest_insert on source_language_pages
  for insert to ingest
  with check (
    exists (
      select 1
      from sources s
      where s.id = source_id
        and s.review_status <> 'rejected'
    )
  );

create policy source_language_pages_ingest_update on source_language_pages
  for update to ingest
  using (true)
  with check (
    exists (
      select 1
      from sources s
      where s.id = source_id
        and s.review_status = 'draft'
    )
  );

create policy source_language_pages_reviewer_select on source_language_pages
  for select to reviewer using (true);

create policy source_language_pages_reviewer_insert on source_language_pages
  for insert to reviewer with check (true);

create policy source_language_pages_reviewer_update on source_language_pages
  for update to reviewer using (true) with check (true);

create policy source_language_pages_reviewer_delete on source_language_pages
  for delete to reviewer using (true);

do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format(
        'revoke all on table source_language_pages from %I',
        role_name
      );
      execute format(
        'revoke all on function
           guard_source_language_page(),
           guard_source_url_not_language(),
           move_language_variant_sources(),
           restore_language_variant_sources()
         from %I',
        role_name
      );
    end if;
  end loop;
end
$$;

revoke all on table source_language_pages from public;
