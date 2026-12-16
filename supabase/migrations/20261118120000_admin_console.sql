-- Admin console.
--
-- A signed-in user is an admin only when public.admin_users says so.
-- super_admin and admin can both insert a draft and approve it. Only a
-- super_admin can insert or delete an admin row. This file does not create
-- a login, does not set a password, and does not connect to the hosted
-- project.
--
-- First super admin, after this migration is applied, in the SQL editor as
-- the database owner (not as ingest, and not as authenticated):
--
--   insert into public.admin_users (user_id, role)
--   values ('<user uuid from Authentication>', 'super_admin');
--
-- Create that user in the Authentication dashboard first, and turn off
-- public sign-ups. Do not put a password in this file.
--
-- Approval from the console is admin_promote_source and admin_promote_claim.
-- Those functions call promote_source and promote_claim. authenticated has
-- no update grant on review_status or last_verified_at, and no execute grant
-- on the promote functions themselves.
--
-- Ingest grants are unchanged. A non-English page is still not a source.
-- The weekly search already keeps those URLs out. The trigger below rejects
-- them for every role except the migration owner, so restore_language_variant_sources
-- can still put a language URL back. The console role cannot.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;

  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
end
$$;

create schema if not exists console;

revoke all on schema console from public;
grant usage on schema console to postgres, authenticated;

create table public.admin_users (
  user_id uuid primary key,
  role text not null,
  created_at timestamptz not null default now(),
  constraint admin_users_role_check check (role in ('super_admin', 'admin'))
);

comment on table public.admin_users is
  'Console login. super_admin creates and removes admin rows. Both roles insert drafts and approve them. The first super_admin is inserted by hand.';

comment on column public.admin_users.role is
  'super_admin or admin. Not a review_status, and not stored in user metadata.';

comment on column public.admin_users.user_id is
  'auth.users.id. The foreign key is added when that table exists.';

-- Hosted Supabase already has auth.uid(). A database without Auth gets a stub
-- that reads the same JWT subject. The hosted function is not replaced.
create schema if not exists auth;

do $$
begin
  if to_regprocedure('auth.uid()') is null then
    execute $create_uid$
      create function auth.uid()
      returns uuid
      language sql
      stable
      as $uid$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $uid$
    $create_uid$;
  end if;
end
$$;

do $$
begin
  if to_regclass('auth.users') is not null
     and not exists (
       select 1
       from pg_constraint
       where conname = 'admin_users_user_id_fkey'
         and conrelid = 'public.admin_users'::regclass
     ) then
    alter table public.admin_users
      add constraint admin_users_user_id_fkey
      foreign key (user_id) references auth.users (id) on delete cascade;
  end if;
end
$$;

create function public.source_url_parts(p_url text)
returns jsonb
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  raw text;
  scheme text;
  rest text;
  authority text;
  path text;
  query text;
  host text;
  port text;
  mark int;
begin
  if p_url is null then
    return jsonb_build_object('ok', false);
  end if;

  raw := btrim(p_url);
  if raw !~ '^[A-Za-z][A-Za-z0-9+.-]*://' then
    return jsonb_build_object('ok', false);
  end if;

  scheme := lower(substring(raw from '^([A-Za-z][A-Za-z0-9+.-]*)'));
  rest := substring(raw from '^[A-Za-z][A-Za-z0-9+.-]*://(.*)$');
  mark := position('#' in rest);
  if mark > 0 then
    rest := substring(rest from 1 for mark - 1);
  end if;

  mark := position('?' in rest);
  if mark > 0 then
    query := substring(rest from mark + 1);
    rest := substring(rest from 1 for mark - 1);
  else
    query := '';
  end if;

  mark := position('/' in rest);
  if mark > 0 then
    authority := substring(rest from 1 for mark - 1);
    path := substring(rest from mark);
  else
    authority := rest;
    path := '';
  end if;

  if scheme not in ('http', 'https') or authority = '' then
    return jsonb_build_object('ok', false);
  end if;

  if position('@' in authority) > 0 then
    authority := regexp_replace(authority, '^.*@', '');
  end if;

  port := substring(authority from ':([0-9]+)$');
  if port is not null then
    host := regexp_replace(authority, ':[0-9]+$', '');
  else
    host := authority;
  end if;

  host := lower(regexp_replace(host, '\.+$', ''));
  if host = '' or left(host, 1) = '[' then
    return jsonb_build_object('ok', false);
  end if;

  return jsonb_build_object(
    'ok', true,
    'scheme', scheme,
    'host', host,
    'port', port,
    'path', path,
    'query', query
  );
end;
$$;

comment on function public.source_url_parts(text) is
  'Scheme, host, path, and query the way the weekly search splits a URL. The fragment and any userinfo are dropped. The path is not rewritten.';

create function public.normalize_source_url(p_url text)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  parts jsonb;
  path text;
  host text;
  port text;
  query text;
  netloc text;
begin
  if p_url is null then
    return null;
  end if;

  parts := public.source_url_parts(p_url);
  if coalesce((parts ->> 'ok')::boolean, false) is not true then
    return btrim(p_url);
  end if;

  path := parts ->> 'path';
  host := parts ->> 'host';
  port := parts ->> 'port';
  query := coalesce(parts ->> 'query', '');
  if length(path) > 1 and right(path, 1) = '/' then
    path := rtrim(path, '/');
  end if;

  netloc := host;
  if port is not null and port <> '' then
    netloc := host || ':' || port;
  end if;

  if query <> '' then
    return (parts ->> 'scheme') || '://' || netloc || path || '?' || query;
  end if;

  return (parts ->> 'scheme') || '://' || netloc || path;
end;
$$;

comment on function public.normalize_source_url(text) is
  'Lowercase scheme and host, drop the fragment and trailing slashes, keep the query. Same shape as the weekly search.';

create function public.recognised_pref_lang(p_query text)
returns text
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  piece text;
  key text;
  val text;
  eq int;
  langs text[] := array[
    'bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'ga', 'hr',
    'hu', 'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv'
  ];
begin
  if p_query is null or p_query = '' then
    return null;
  end if;

  foreach piece in array string_to_array(p_query, '&')
  loop
    eq := position('=' in piece);
    if eq = 0 then
      key := piece;
      val := '';
    else
      key := substring(piece from 1 for eq - 1);
      val := substring(piece from eq + 1);
    end if;

    key := lower(replace(key, '+', ' '));
    if key = 'preflang' then
      val := lower(btrim(replace(val, '+', ' ')));
      if val = any (langs) then
        return val;
      end if;
    end if;
  end loop;

  return null;
end;
$$;

comment on function public.recognised_pref_lang(text) is
  'The first prefLang value that is an EU language code, or null. English is included.';

create function public.source_url_is_english(p_url text)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  parts jsonb;
  host text;
  path text;
  query text;
  stripped text;
  last_seg text;
  head text;
  lang text;
  raw text;
  pref text;
  suffix text;
  suffix_raw text;
  detail text;
  detail_raw text;
  langs text[] := array[
    'bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'ga', 'hr',
    'hu', 'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv'
  ];
  eli jsonb := jsonb_build_object(
    'bul', 'bg', 'ces', 'cs', 'dan', 'da', 'deu', 'de', 'ell', 'el',
    'eng', 'en', 'spa', 'es', 'est', 'et', 'fin', 'fi', 'fra', 'fr',
    'gle', 'ga', 'hrv', 'hr', 'hun', 'hu', 'ita', 'it', 'lit', 'lt',
    'lav', 'lv', 'mlt', 'mt', 'nld', 'nl', 'pol', 'pl', 'por', 'pt',
    'ron', 'ro', 'slk', 'sk', 'slv', 'sl', 'swe', 'sv'
  );
begin
  -- Same rule as the weekly search. A URL with no language marker is the
  -- source row. A marked page is the source row only when the marker is the
  -- canonical English spelling the search keeps on sources.url.
  parts := public.source_url_parts(p_url);
  if coalesce((parts ->> 'ok')::boolean, false) is not true then
    return false;
  end if;

  host := parts ->> 'host';
  path := coalesce(parts ->> 'path', '');
  query := coalesce(parts ->> 'query', '');
  if host = '' then
    return false;
  end if;

  if host = 'eur-lex.europa.eu' then
    raw := substring(path from '/legal-content/([A-Za-z]{2})(?:/|$)');
    if raw is not null and lower(raw) = any (langs) then
      return raw = 'EN';
    end if;

    stripped := path;
    if length(stripped) > 1 and right(stripped, 1) = '/' then
      stripped := left(stripped, length(stripped) - 1);
    end if;

    if position('/eli/' in lower(stripped)) > 0 then
      head := regexp_replace(stripped, '/[^/]*$', '');
      last_seg := regexp_replace(stripped, '^.*/', '');
      lang := eli ->> lower(last_seg);
      if lang is not null then
        return lang = 'en' and last_seg = 'eng';
      end if;
    end if;

    return true;
  end if;

  if host = 'www.ecb.europa.eu' then
    raw := substring(path from '\.([A-Za-z]{2})\.html$');
    if raw is null or not (lower(raw) = any (langs)) then
      return true;
    end if;
    return raw = 'en';
  end if;

  if host is distinct from 'ec.europa.eu' and host not like '%.ec.europa.eu' then
    return true;
  end if;

  pref := public.recognised_pref_lang(query);
  suffix_raw := substring(path from '_([A-Za-z]{2})(?:\.pdf)?$');
  suffix := case when suffix_raw is null then null else lower(suffix_raw) end;
  if suffix is not null and not (suffix = any (langs)) then
    suffix := null;
    suffix_raw := null;
  end if;

  detail_raw := substring(path from '/detail/([A-Za-z]{2})/');
  detail := case when detail_raw is null then null else lower(detail_raw) end;
  if detail is not null and not (detail = any (langs)) then
    detail := null;
    detail_raw := null;
  end if;

  if pref is not null and pref <> 'en' then
    return false;
  end if;
  if suffix is not null and suffix <> 'en' then
    return false;
  end if;
  if detail is not null and detail <> 'en' then
    return false;
  end if;
  if pref = 'en' then
    return false;
  end if;
  if suffix_raw = 'en' or detail_raw = 'en' then
    return true;
  end if;
  if suffix is not null or detail is not null then
    return false;
  end if;

  return true;
end;
$$;

comment on function public.source_url_is_english(text) is
  'True when this URL is the English source row. A non-English marker is false. A URL with no marker is true. Matches the weekly search.';

create function public.guard_source_english_url()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  -- The migration owner runs restore_language_variant_sources, which puts a
  -- language URL back on purpose. The console and ingest do not.
  if current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if not public.source_url_is_english(new.url) then
    raise exception 'a source URL must be the English page'
      using errcode = '55000';
  end if;

  return new;
end;
$$;

comment on function public.guard_source_english_url() is
  'Rejects a non-English source URL for every role except the migration owner.';

create trigger sources_english_url_guard
  before insert or update of url, url_normalized on sources
  for each row execute function public.guard_source_english_url();

-- The language-page guard reads source_language_pages. As an invoker function
-- that read fails for authenticated, who has no grant on that table. The
-- check itself is unchanged.
create or replace function public.guard_source_url_not_language()
returns trigger
language plpgsql
security definer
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

revoke all on function public.guard_source_url_not_language() from public, anon;
grant execute on function public.guard_source_url_not_language() to ingest, reviewer, authenticated;

create function console.is_console_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  return exists (
    select 1
    from public.admin_users
    where user_id = auth.uid()
      and role in ('super_admin', 'admin')
  );
end;
$$;

create function console.is_super_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  return exists (
    select 1
    from public.admin_users
    where user_id = auth.uid()
      and role = 'super_admin'
  );
end;
$$;

comment on function console.is_console_admin() is
  'True when the signed-in user is a super_admin or an admin. Reads admin_users as the owner so the policy does not recurse.';

comment on function console.is_super_admin() is
  'True when the signed-in user is a super_admin.';

revoke all on function console.is_console_admin() from public;
revoke all on function console.is_super_admin() from public;
grant execute on function console.is_console_admin() to authenticated;
grant execute on function console.is_super_admin() to authenticated;

create function public.admin_insert_draft(
  p_url text,
  p_title text,
  p_relation text,
  p_legal_state legal_state,
  p_body text,
  p_locator text
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  new_source_id uuid;
  new_claim_id uuid;
  clean_url text;
  clean_title text;
  clean_relation text;
  clean_body text;
  clean_locator text;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  clean_url := btrim(p_url);
  clean_title := nullif(btrim(p_title), '');
  clean_relation := btrim(p_relation);
  clean_body := btrim(p_body);
  clean_locator := btrim(p_locator);

  if clean_url is null or clean_url !~* '^https://' then
    raise exception 'a source URL must be https'
      using errcode = '55000';
  end if;

  if clean_url ~ '://[^/?#]*@' then
    raise exception 'a source URL must not include a password'
      using errcode = '55000';
  end if;

  if length(clean_url) > 2000 then
    raise exception 'a source URL is too long'
      using errcode = '55000';
  end if;

  if not public.source_url_is_english(clean_url) then
    raise exception 'a source URL must be the English page'
      using errcode = '55000';
  end if;

  if clean_relation is null or length(clean_relation) = 0 or length(clean_relation) > 300 then
    raise exception 'a draft claim needs a relation'
      using errcode = '55000';
  end if;

  if p_legal_state is null then
    raise exception 'a draft claim needs a legal_state'
      using errcode = '55000';
  end if;

  if clean_body is null or length(clean_body) = 0 or length(clean_body) > 4000 then
    raise exception 'a draft claim needs a body'
      using errcode = '55000';
  end if;

  if clean_locator is null or length(clean_locator) = 0 or length(clean_locator) > 500 then
    raise exception 'a draft claim needs a quote_or_locator'
      using errcode = '55000';
  end if;

  if clean_title is not null and length(clean_title) > 300 then
    raise exception 'a source title is too long'
      using errcode = '55000';
  end if;

  insert into sources (url, url_normalized, title)
  values (clean_url, public.normalize_source_url(clean_url), clean_title)
  returning id into new_source_id;

  insert into claims (claim_key, version, relation_label, legal_state, body)
  values (
    'manual-' || new_source_id::text,
    1,
    clean_relation,
    p_legal_state,
    clean_body
  )
  returning id into new_claim_id;

  insert into claim_sources (claim_id, source_id, quote_or_locator)
  values (new_claim_id, new_source_id, clean_locator);

  return new_claim_id;
end;
$$;

comment on function public.admin_insert_draft(text, text, text, legal_state, text, text) is
  'Inserts one draft source and one draft claim. Does not set rights_class, review_status, or last_verified_at. Does not approve.';

create function public.admin_promote_source(source_id uuid)
returns sources
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  rec sources;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select * into rec
  from sources
  where id = admin_promote_source.source_id;

  if not found then
    raise exception 'source % not found', admin_promote_source.source_id
      using errcode = 'P0002';
  end if;

  -- do_not_use can be stored on a draft. Approving it would lock a source a
  -- claim cannot use, and an approved source is not edited. The claim gate
  -- stays in promote_claim.
  if rec.rights_class is null
     or rec.rights_class not in ('link_only', 'summary_ok', 'short_quote') then
    raise exception 'admin_promote_source requires a publishable rights_class'
      using errcode = '55000';
  end if;

  if rec.content_hash is null or rec.content_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'promote_source requires content_hash'
      using errcode = '55000';
  end if;

  return public.promote_source(admin_promote_source.source_id);
end;
$$;

comment on function public.admin_promote_source(uuid) is
  'Approves a draft source by calling promote_source. Requires a publishable rights_class and a sha256 hex hash. An admin or a super_admin may call it.';

create function public.admin_promote_claim(claim_id uuid)
returns claims
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  return public.promote_claim(admin_promote_claim.claim_id);
end;
$$;

comment on function public.admin_promote_claim(uuid) is
  'Approves a draft claim by calling promote_claim. The claim gate is unchanged: the source is already approved, the rights class is publishable, and legal_state, body, and quote_or_locator are set.';

revoke all on function
  public.source_url_parts(text),
  public.normalize_source_url(text),
  public.recognised_pref_lang(text),
  public.source_url_is_english(text),
  public.guard_source_english_url(),
  public.admin_insert_draft(text, text, text, legal_state, text, text),
  public.admin_promote_source(uuid),
  public.admin_promote_claim(uuid)
from public;

grant execute on function
  public.source_url_parts(text),
  public.normalize_source_url(text),
  public.recognised_pref_lang(text),
  public.source_url_is_english(text)
to ingest, reviewer, authenticated;

grant execute on function public.guard_source_english_url() to ingest, reviewer, authenticated;

grant execute on function
  public.admin_insert_draft(text, text, text, legal_state, text, text),
  public.admin_promote_source(uuid),
  public.admin_promote_claim(uuid)
to authenticated;

revoke all on table public.admin_users from public, anon, authenticated;

grant select, insert, delete on public.admin_users to authenticated;

grant select on
  public.sources,
  public.claims,
  public.claim_sources
to authenticated;

grant insert (
  url,
  url_normalized,
  title
), update (
  title,
  content_hash,
  rights_class,
  retrieved_at
) on public.sources to authenticated;

grant insert (
  claim_key,
  version,
  relation_label,
  legal_state,
  body
), update (
  relation_label,
  legal_state,
  body
) on public.claims to authenticated;

grant insert (
  claim_id,
  source_id,
  quote_or_locator
), update (
  quote_or_locator
) on public.claim_sources to authenticated;

alter table public.admin_users enable row level security;

create policy admin_users_select_self on public.admin_users
  for select to authenticated
  using (user_id = auth.uid());

create policy admin_users_select_all on public.admin_users
  for select to authenticated
  using (console.is_super_admin());

create policy admin_users_insert_admin on public.admin_users
  for insert to authenticated
  with check (
    console.is_super_admin()
    and role = 'admin'
    and user_id is distinct from auth.uid()
  );

create policy admin_users_delete_admin on public.admin_users
  for delete to authenticated
  using (
    console.is_super_admin()
    and role = 'admin'
  );

create policy sources_admin_select on public.sources
  for select to authenticated
  using (console.is_console_admin());

create policy sources_admin_insert on public.sources
  for insert to authenticated
  with check (
    console.is_console_admin()
    and review_status = 'draft'
    and last_verified_at is null
  );

create policy sources_admin_update on public.sources
  for update to authenticated
  using (
    console.is_console_admin()
    and review_status in ('draft', 'needs_review')
  )
  with check (
    console.is_console_admin()
    and review_status in ('draft', 'needs_review')
    and last_verified_at is null
  );

create policy claims_admin_select on public.claims
  for select to authenticated
  using (console.is_console_admin());

create policy claims_admin_insert on public.claims
  for insert to authenticated
  with check (
    console.is_console_admin()
    and review_status = 'draft'
    and last_verified_at is null
  );

create policy claims_admin_update on public.claims
  for update to authenticated
  using (
    console.is_console_admin()
    and review_status in ('draft', 'needs_review')
  )
  with check (
    console.is_console_admin()
    and review_status in ('draft', 'needs_review')
    and last_verified_at is null
  );

create policy claim_sources_admin_select on public.claim_sources
  for select to authenticated
  using (console.is_console_admin());

create policy claim_sources_admin_insert on public.claim_sources
  for insert to authenticated
  with check (
    console.is_console_admin()
    and exists (
      select 1
      from claims c
      where c.id = claim_id
        and c.review_status in ('draft', 'needs_review')
    )
  );

create policy claim_sources_admin_update on public.claim_sources
  for update to authenticated
  using (
    console.is_console_admin()
    and exists (
      select 1
      from claims c
      where c.id = claim_id
        and c.review_status in ('draft', 'needs_review')
    )
  )
  with check (
    console.is_console_admin()
    and exists (
      select 1
      from claims c
      where c.id = claim_id
        and c.review_status in ('draft', 'needs_review')
    )
  );

do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'ingest']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format(
        'revoke all on function
           public.admin_insert_draft(text, text, text, public.legal_state, text, text),
           public.admin_promote_source(uuid),
           public.admin_promote_claim(uuid)
         from %I',
        role_name
      );
    end if;
  end loop;
end
$$;

grant execute on function
  public.admin_insert_draft(text, text, text, legal_state, text, text),
  public.admin_promote_source(uuid),
  public.admin_promote_claim(uuid)
to authenticated;

revoke all on function
  public.admin_insert_draft(text, text, text, legal_state, text, text),
  public.admin_promote_source(uuid),
  public.admin_promote_claim(uuid),
  public.guard_source_english_url()
from anon;

revoke all on table public.admin_users from anon;
revoke all on table public.claims_current from authenticated, anon;
