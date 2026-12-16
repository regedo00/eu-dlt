-- PR A data fixes: D8 (#57), D9 (#59), D10 (#60), D13 (#82), D14 (#83).
--
-- Code:
-- - D14: entity_match_key drops a trailing "(CODE)" only when CODE is the
--   acronym of the words before it ("European Central Bank (ECB)").
--   entity_spelling_match_key does the same for a stored name or alias, and
--   also drops CODE when it is the name or an alias of that same entity.
--   "European Parliament (ECON)" and "BaFin (DE)" keep the code in the key.
--   lib/entity-match.ts mirrors both.
-- - D9: an update an admin makes from the console to an entity's name, kind,
--   description, or jurisdiction is recorded in entity_console_edits. The
--   ingest role then skips any update to that entity. review_status is not
--   changed, so maintenance suggestions on draft entities keep working.
--
-- Data: apply_pr_a_data_fixes() raises when a count differs from the one
-- production had on 24 Nov 2026, and is a no-op on a second run:
-- - D8: the 2 language pages whose url_normalized is not what
--   normalize_source_url(url) returns now ("?prefLang=de" instead of
--   "?preflang=de"). url keeps "?prefLang=de": without it the German page
--   address would equal the English source URL.
-- - D10: the 2 claim_sources rows whose quote_or_locator is exactly 'S16'
--   take the short_id of the source they cite.
-- - D13: the 3 entities with no jurisdiction. Clearstream D7 is 'DE / LU',
--   financial instruments is 'EU', Tokenization of Financial Assets is
--   'International'.
-- - D14: the aliases 'BaFin', 'ACPR', and 'CNMV' on BaFin (DE), ACPR (FR),
--   and CNMV (ES), so a plain name links to the existing entity. Only
--   entity_aliases is written.
-- On a database without those rows (the local workbook) each step does
-- nothing. claim_sources_guard is disabled only for the D10 write. The
-- function is dropped at the end.
--
-- This file does not connect to the hosted project.


-- D14 (#83)

create or replace function public.entity_bracket_rest(p_name text)
returns text
language sql
immutable
parallel safe
set search_path = pg_catalog
as $$
  select regexp_replace(
    regexp_replace(btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g'),
    '[[:space:]]+\([^()]*\)$',
    ''
  );
$$;

comment on function public.entity_bracket_rest(text) is
  'The name without its trailing parenthetical.';

revoke all on function public.entity_bracket_rest(text) from public, anon;
grant execute on function public.entity_bracket_rest(text) to ingest, authenticated, reviewer;


create or replace function public.entity_code_is_acronym(p_code text, p_words text)
returns boolean
language sql
immutable
parallel safe
set search_path = pg_catalog, public
as $$
  select coalesce(
    lower(btrim(coalesce(p_code, ''))) <> ''
    and lower(btrim(p_code)) in (
      string_agg(left(w.word, 1), '' order by w.ord),
      string_agg(left(w.word, 1), '' order by w.ord)
        filter (where w.word not in (
          'and', 'of', 'the', 'for', 'on', 'in', 'to',
          'de', 'des', 'du', 'la', 'le', 'et', 'und', 'fur', 'für', 'di', 'del', 'della'
        ))
    ),
    false
  )
  from unnest(
    regexp_split_to_array(coalesce(public.normalize_entity_name(p_words), ''), ' ')
  ) with ordinality as w(word, ord)
  where w.word <> '';
$$;

comment on function public.entity_code_is_acronym(text, text) is
  'True when the code is the initials of the words, with or without and/of/the and similar small words. ECB for European Central Bank, ESMA for European Securities and Markets Authority.';

revoke all on function public.entity_code_is_acronym(text, text) from public, anon;
grant execute on function public.entity_code_is_acronym(text, text) to ingest, authenticated, reviewer;


create or replace function public.entity_match_key(p_name text)
returns text
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, public
as $$
declare
  code text;
  rest text;
begin
  code := public.entity_bracket_acronym(p_name);
  if code is not null then
    rest := public.entity_bracket_rest(p_name);
    if public.entity_code_is_acronym(code, rest) then
      return public.normalize_entity_name(rest);
    end if;
  end if;
  return public.normalize_entity_name(p_name);
end;
$$;

comment on function public.entity_match_key(text) is
  'normalize_entity_name after a trailing bracket code is removed, only when the code is the acronym of the words before it. "European Central Bank (ECB)" and "european  central bank" share a key. "European Parliament (ECON)" and "BaFin (DE)" keep the code.';

revoke all on function public.entity_match_key(text) from public, anon;
grant execute on function public.entity_match_key(text) to ingest, authenticated, reviewer;


create or replace function public.entity_spelling_match_key(p_spelling text, p_entity_id uuid)
returns text
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  code text;
  rest text;
begin
  code := public.entity_bracket_acronym(p_spelling);
  if code is null then
    return public.normalize_entity_name(p_spelling);
  end if;

  rest := public.entity_bracket_rest(p_spelling);
  if public.entity_code_is_acronym(code, rest)
     or exists (
       select 1
       from public.entities e
       where e.id = p_entity_id
         and public.normalize_entity_name(e.name) = public.normalize_entity_name(code)
     )
     or exists (
       select 1
       from public.entity_aliases a
       where a.entity_id = p_entity_id
         and public.normalize_entity_name(a.alias) = public.normalize_entity_name(code)
     )
  then
    return public.normalize_entity_name(rest);
  end if;

  return public.normalize_entity_name(p_spelling);
end;
$$;

comment on function public.entity_spelling_match_key(text, uuid) is
  'entity_match_key for a stored name or alias of one entity. The trailing bracket code is also removed when it is the name or an alias of that same entity.';

revoke all on function public.entity_spelling_match_key(text, uuid) from public, anon;
grant execute on function public.entity_spelling_match_key(text, uuid) to ingest, authenticated;


create or replace function public.entity_key_match_ids(p_name text)
returns uuid[]
language sql
stable
set search_path = pg_catalog, public
as $$
  select coalesce(array_agg(distinct hit.id), array[]::uuid[])
  from (
    select e.id
    from public.entities e
    where e.review_status <> 'rejected'
      and public.entity_spelling_match_key(e.name, e.id) = public.entity_match_key(p_name)
    union
    select e.id
    from public.entity_aliases a
    join public.entities e on e.id = a.entity_id
    where e.review_status <> 'rejected'
      and public.entity_spelling_match_key(a.alias, e.id) = public.entity_match_key(p_name)
  ) hit
  where coalesce(public.entity_match_key(p_name), '') <> '';
$$;

comment on function public.entity_key_match_ids(text) is
  'Non-rejected entities whose name or alias has the same match key as this name. A stored trailing bracket code is ignored only when it is an acronym, the name, or an alias of that entity.';

revoke all on function public.entity_key_match_ids(text) from public, anon;
grant execute on function public.entity_key_match_ids(text) to ingest, authenticated;


-- D9 (#59)

create table if not exists public.entity_console_edits (
  entity_id uuid primary key,
  edited_at timestamptz not null,
  edited_by uuid
);

comment on table public.entity_console_edits is
  'Entities an admin edited from the console. The ingest role does not update these rows. No foreign key, so an entity merge does not move the mark onto the survivor; a delete removes it.';

alter table public.entity_console_edits enable row level security;
revoke all on table public.entity_console_edits from public, anon, authenticated, ingest, reviewer;


create or replace function public.entity_console_edited(p_entity_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.entity_console_edits m where m.entity_id = p_entity_id
  );
$$;

comment on function public.entity_console_edited(uuid) is
  'True when an admin edited this entity from the console.';

revoke all on function public.entity_console_edited(uuid) from public, anon, authenticated, reviewer;
grant execute on function public.entity_console_edited(uuid) to ingest;


create or replace function public.record_entity_console_edit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.entity_console_edits where entity_id = old.id;
    return old;
  end if;

  if (old.name, old.kind, old.description, old.jurisdiction)
       is distinct from (new.name, new.kind, new.description, new.jurisdiction)
     and current_setting('role', true) = 'authenticated'
     and console.is_console_admin()
  then
    insert into public.entity_console_edits (entity_id, edited_at, edited_by)
    values (new.id, transaction_timestamp(), auth.uid())
    on conflict (entity_id) do update
      set edited_at = excluded.edited_at,
          edited_by = excluded.edited_by;
  end if;
  return new;
end;
$$;

comment on function public.record_entity_console_edit() is
  'Marks an entity in entity_console_edits when a signed-in console admin (role authenticated) changes its name, kind, description, or jurisdiction. Removes the mark when the entity is deleted.';

revoke all on function public.record_entity_console_edit() from public, anon, authenticated, ingest, reviewer;

drop trigger if exists entities_console_edit on public.entities;
create trigger entities_console_edit
  after update or delete on public.entities
  for each row execute function public.record_entity_console_edit();


create or replace function public.guard_ingest_entity()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if current_user = 'ingest' then
    if tg_op = 'UPDATE' and old.review_status is distinct from 'draft' then
      raise exception 'ingest can update a row only while its review_status is draft'
        using errcode = '42501';
    end if;

    if new.review_status is distinct from 'draft' then
      raise exception 'ingest cannot set review_status to %', new.review_status
        using errcode = '42501';
    end if;

    if tg_op = 'UPDATE' and public.entity_console_edited(old.id) then
      raise notice 'ingest skipped entity %: an admin edited it in the console', old.id;
      return null;
    end if;
  end if;

  return new;
end;
$$;

comment on function public.guard_ingest_entity() is
  'Ingest writes only draft entities, and skips an update to an entity an admin edited in the console.';


-- Data: D8, D10, D13.

create or replace function public.apply_pr_a_data_fixes()
returns void
language plpgsql
set search_path = pg_catalog, public
as $apply$
declare
  n bigint;
  guard_was_enabled boolean;
  missing_names text[];
begin
  -- D8 (#57)
  select count(*) into n
  from public.source_language_pages p
  where p.url_normalized is distinct from public.normalize_source_url(p.url);

  if n = 0 then
    raise notice 'D8: every language page already has the current url_normalized';
  elsif n <> 2 then
    raise exception 'D8: expected 2 language pages to re-normalise, found %', n;
  else
    if exists (
      select 1
      from public.source_language_pages p
      join public.source_language_pages o
        on o.id <> p.id
       and o.url_normalized = public.normalize_source_url(p.url)
      where p.url_normalized is distinct from public.normalize_source_url(p.url)
    ) or exists (
      select 1
      from public.source_language_pages p
      join public.sources s
        on s.url_normalized = public.normalize_source_url(p.url)
       and s.review_status <> 'rejected'
      where p.url_normalized is distinct from public.normalize_source_url(p.url)
    ) then
      raise exception 'D8: a re-normalised language page URL collides with another page or a source';
    end if;

    update public.source_language_pages p
    set url_normalized = public.normalize_source_url(p.url)
    where p.url_normalized is distinct from public.normalize_source_url(p.url);

    get diagnostics n = row_count;
    if n <> 2 then
      raise exception 'D8: updated % language pages, expected 2', n;
    end if;
    raise notice 'D8: re-normalised 2 language pages';
  end if;

  -- D10 (#60)
  select count(*) into n
  from public.claim_sources cs
  where cs.quote_or_locator = 'S16';

  if n = 0 then
    raise notice 'D10: no claim_sources row has the locator S16';
  elsif n <> 2 then
    raise exception 'D10: expected 2 claim_sources rows with the locator S16, found %', n;
  else
    if exists (
      select 1
      from public.claim_sources cs
      join public.sources s on s.id = cs.source_id
      where cs.quote_or_locator = 'S16'
        and (
          s.review_status = 'rejected'
          or nullif(btrim(coalesce(s.short_id, '')), '') is null
          or s.short_id = 'S16'
        )
    ) then
      raise exception 'D10: a row with the locator S16 cites a rejected source, a source with no short_id, or S16 itself';
    end if;

    select t.tgenabled <> 'D' into guard_was_enabled
    from pg_catalog.pg_trigger t
    where t.tgrelid = 'public.claim_sources'::regclass
      and t.tgname = 'claim_sources_guard';

    alter table public.claim_sources disable trigger claim_sources_guard;
    begin
      update public.claim_sources cs
      set quote_or_locator = s.short_id
      from public.sources s
      where s.id = cs.source_id
        and cs.quote_or_locator = 'S16';

      get diagnostics n = row_count;
      if n <> 2 then
        raise exception 'D10: updated % claim_sources rows, expected 2', n;
      end if;
    exception
      when others then
        if coalesce(guard_was_enabled, true) then
          alter table public.claim_sources enable trigger claim_sources_guard;
        end if;
        raise;
    end;
    if coalesce(guard_was_enabled, true) then
      alter table public.claim_sources enable trigger claim_sources_guard;
    end if;
    raise notice 'D10: 2 locators S16 now carry the cited source short_id';
  end if;

  -- D13 (#82)
  select count(*) into n
  from public.entities e
  where e.jurisdiction is null;

  if n = 0 then
    raise notice 'D13: every entity has a jurisdiction';
  elsif not exists (
    select 1
    from public.entities e
    where regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') in (
      'financial instruments', 'Tokenization of Financial Assets'
    )
  ) then
    raise notice 'D13: the hosted Topic rows are not in this database. No jurisdiction was set.';
  elsif n <> 3 then
    raise exception 'D13: expected 3 entities with no jurisdiction, found %', n;
  else
    select array_agg(want.name order by want.name) into missing_names
    from unnest(array[
      'Clearstream D7', 'financial instruments', 'Tokenization of Financial Assets'
    ]) as want(name)
    where (
      select count(*)
      from public.entities e
      where e.jurisdiction is null
        and e.review_status <> 'rejected'
        and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = want.name
    ) <> 1;

    if missing_names is not null then
      raise exception 'D13: expected one entity with no jurisdiction named each of %', missing_names;
    end if;

    -- Deutsche Boerse's Clearstream runs D7 from Frankfurt, and the
    -- Luxembourg sovereign bond settled on it through Clearstream Banking
    -- S.A. Same two-country form as 'FR / IT' for AMF & Consob.
    update public.entities set jurisdiction = 'DE / LU'
    where jurisdiction is null
      and regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g') = 'Clearstream D7';

    -- Its only claim is the DLT Pilot Regime (EU law) applying to financial
    -- instruments as MiFID II defines them.
    update public.entities set jurisdiction = 'EU'
    where jurisdiction is null
      and regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g') = 'financial instruments';

    -- Its only claim is IOSCO reporting on it. IOSCO is 'International'.
    update public.entities set jurisdiction = 'International'
    where jurisdiction is null
      and regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g') = 'Tokenization of Financial Assets';

    select count(*) into n from public.entities where jurisdiction is null;
    if n <> 0 then
      raise exception 'D13: % entities still have no jurisdiction', n;
    end if;
    raise notice 'D13: set the jurisdiction of 3 entities';
  end if;

  -- D14 (#83): the plain names of the three national authorities whose
  -- stored name carries a country code.
  select count(*) into n
  from (
    values ('BaFin (DE)', 'BaFin'), ('ACPR (FR)', 'ACPR'), ('CNMV (ES)', 'CNMV')
  ) as want(entity_name, alias)
  where (
    select count(*)
    from public.entities e
    where e.review_status <> 'rejected'
      and regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g') = want.entity_name
  ) = 1;

  if n = 0 then
    raise notice 'D14: BaFin (DE), ACPR (FR), and CNMV (ES) are not in this database. No alias was added.';
  elsif n <> 3 then
    raise exception 'D14: expected one entity named each of BaFin (DE), ACPR (FR), CNMV (ES), found % of 3', n;
  else
    if exists (
      select 1
      from (
        values ('BaFin (DE)', 'BaFin'), ('ACPR (FR)', 'ACPR'), ('CNMV (ES)', 'CNMV')
      ) as want(entity_name, alias)
      join public.entities owner_row
        on owner_row.review_status <> 'rejected'
       and regexp_replace(btrim(owner_row.name), '[[:space:]]+', ' ', 'g') = want.entity_name
      where exists (
        select 1 from public.entity_aliases a
        where public.normalize_entity_name(a.alias) = public.normalize_entity_name(want.alias)
          and a.entity_id <> owner_row.id
      ) or exists (
        select 1 from public.entities e
        where e.id <> owner_row.id
          and e.review_status <> 'rejected'
          and public.normalize_entity_name(e.name) = public.normalize_entity_name(want.alias)
      )
    ) then
      raise exception 'D14: BaFin, ACPR, or CNMV already names or is an alias of another entity';
    end if;

    insert into public.entity_aliases (entity_id, alias)
    select owner_row.id, want.alias
    from (
      values ('BaFin (DE)', 'BaFin'), ('ACPR (FR)', 'ACPR'), ('CNMV (ES)', 'CNMV')
    ) as want(entity_name, alias)
    join public.entities owner_row
      on owner_row.review_status <> 'rejected'
     and regexp_replace(btrim(owner_row.name), '[[:space:]]+', ' ', 'g') = want.entity_name
    where not exists (
      select 1 from public.entity_aliases a
      where public.normalize_entity_name(a.alias) = public.normalize_entity_name(want.alias)
    );

    get diagnostics n = row_count;
    raise notice 'D14: added % of the aliases BaFin, ACPR, CNMV', n;

    select count(*) into n
    from (
      values ('BaFin (DE)', 'BaFin'), ('ACPR (FR)', 'ACPR'), ('CNMV (ES)', 'CNMV')
    ) as want(entity_name, alias)
    join public.entities owner_row
      on regexp_replace(btrim(owner_row.name), '[[:space:]]+', ' ', 'g') = want.entity_name
    join public.entity_aliases a
      on a.entity_id = owner_row.id
     and a.alias = want.alias;
    if n <> 3 then
      raise exception 'D14: expected the 3 aliases on their entities, found %', n;
    end if;
  end if;

  if exists (
    select 1 from public.source_language_pages p
    where p.url_normalized is distinct from public.normalize_source_url(p.url)
  ) then
    raise exception 'D8: a language page still has a stale url_normalized';
  end if;
  if exists (select 1 from public.claim_sources where quote_or_locator = 'S16') then
    raise exception 'D10: a locator S16 is still stored';
  end if;
end;
$apply$;

revoke all on function public.apply_pr_a_data_fixes() from public, anon, authenticated, ingest, reviewer;

select public.apply_pr_a_data_fixes();

drop function public.apply_pr_a_data_fixes();
