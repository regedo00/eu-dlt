-- Workstream 3, PR 3C: themes, the map theme filter, and the entity
-- description check.
--
-- Adds theme groups, themes, and the tags that join an entity to a theme.
-- An admin adds a theme from the console. The public map reads active themes
-- on approved entities that are already nodes. An approved entity keeps a
-- description of 1–400 characters, on every path.
--
-- Data, and only on the rows that exist:
-- - 4 groups, 24 themes, 130 tags on the 55 listed entities
-- On a fresh database the tag step does nothing. Running this file twice
-- changes nothing.
--
-- This file does not connect to the hosted project.


-- M0. Preconditions. The tag tables come after this.


create or replace function console.assert_live_entities_approved()
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  remaining integer;
begin
  select count(*)
  into remaining
  from public.entities e
  where e.review_status <> 'approved'
    and exists (
      select 1
      from public.claims_current c
      where e.id in (c.from_entity_id, c.to_entity_id)
    );

  if remaining > 0 then
    raise exception
      'Approve the remaining % entities on live claims before this migration (see /drafts/entities).',
      remaining
      using errcode = '55000';
  end if;
end;
$$;

comment on function console.assert_live_entities_approved() is
  'Raises when a live claim still has an entity that is not approved. The 3C migration calls it first. Workstream 4 can call it again.';

revoke all on function console.assert_live_entities_approved()
  from public, anon, authenticated, ingest, reviewer;


do $$
declare
  bad text;
begin
  perform console.assert_live_entities_approved();

  select string_agg(format('%s %s', e.id, e.name), ', ' order by e.name, e.id::text)
  into bad
  from public.entities e
  where (
      e.description is not null
      and char_length(btrim(e.description, E' \t\n\r\f\v')) not between 1 and 400
    )
    or (e.review_status = 'approved' and e.description is null);

  if bad is not null then
    raise exception 'These entities break the description rule: %', bad
      using errcode = '55000';
  end if;
end
$$;


-- M1. Tables.


create table if not exists public.theme_groups (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 2 and 40),
  label text not null check (label = btrim(label) and char_length(label) between 1 and 60),
  sort_order int not null,
  created_at timestamptz not null default transaction_timestamp()
);

comment on table public.theme_groups is
  'A named group of themes, such as Regulation & policy. Adding a group needs a migration.';

comment on column public.theme_groups.slug is
  'The key. Lowercase letters, digits, and single dashes. It does not change.';

comment on column public.theme_groups.label is
  'The name shown in the console and on the map.';

comment on column public.theme_groups.sort_order is
  'The order of this group in the catalog.';

comment on column public.theme_groups.created_at is
  'When the group was added.';


create table if not exists public.themes (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 2 and 40),
  group_slug text not null references public.theme_groups(slug) on update restrict on delete restrict,
  label text not null check (label = btrim(label) and char_length(label) between 1 and 60),
  description text check (description is null or (description = btrim(description) and char_length(description) between 1 and 200)),
  sort_order int not null default 1000,
  active boolean not null default true,
  created_at timestamptz not null default transaction_timestamp(),
  created_by uuid,
  updated_at timestamptz,
  updated_by uuid
);

comment on table public.themes is
  'A theme an entity can have. An admin adds one from the console. A theme is turned off, never deleted.';

comment on column public.themes.slug is
  'The key, the URL value, and the tag. It never changes.';

comment on column public.themes.group_slug is
  'The group this theme belongs to.';

comment on column public.themes.label is
  'The name shown on the map and in the console.';

comment on column public.themes.description is
  'A short explanation shown on the theme chip. Empty means none.';

comment on column public.themes.sort_order is
  'The order of this theme inside its group.';

comment on column public.themes.active is
  'When off, existing tags stay, the public map hides the theme, and it cannot be newly assigned.';

comment on column public.themes.created_at is
  'When the theme was added.';

comment on column public.themes.created_by is
  'The admin who added the theme, or null for the migration.';

comment on column public.themes.updated_at is
  'When the label, description, group, or on/off state last changed.';

comment on column public.themes.updated_by is
  'The admin who last changed the theme.';

create unique index if not exists themes_label_key on public.themes (lower(label));
create index if not exists themes_group_idx on public.themes (group_slug, sort_order);


create table if not exists public.entity_themes (
  entity_id uuid not null references public.entities(id) on delete cascade,
  theme_slug text not null references public.themes(slug) on update restrict on delete restrict,
  created_at timestamptz not null default transaction_timestamp(),
  created_by uuid,
  primary key (entity_id, theme_slug)
);

comment on table public.entity_themes is
  'Which themes an entity has. Written only by admin functions and the merge. Every change is logged in entity_review_log with action themes.';

comment on column public.entity_themes.entity_id is
  'The entity that has this theme. A merge may move the tag to the survivor.';

comment on column public.entity_themes.theme_slug is
  'The theme. It does not change on this row.';

comment on column public.entity_themes.created_at is
  'When the tag was added. It does not change.';

comment on column public.entity_themes.created_by is
  'The admin who added the tag, or null for the migration.';

create index if not exists entity_themes_theme_idx on public.entity_themes (theme_slug);


-- M2. RLS and grants. anon reads the public view, not these tables.


alter table public.theme_groups enable row level security;
alter table public.themes enable row level security;
alter table public.entity_themes enable row level security;

revoke all on table public.theme_groups, public.themes, public.entity_themes
  from public, anon, authenticated, ingest, reviewer;
grant select on table public.theme_groups, public.themes, public.entity_themes
  to authenticated;

drop policy if exists theme_groups_admin_select on public.theme_groups;
create policy theme_groups_admin_select on public.theme_groups
  for select to authenticated
  using (console.is_console_admin());

drop policy if exists themes_admin_select on public.themes;
create policy themes_admin_select on public.themes
  for select to authenticated
  using (console.is_console_admin());

drop policy if exists entity_themes_admin_select on public.entity_themes;
create policy entity_themes_admin_select on public.entity_themes
  for select to authenticated
  using (console.is_console_admin());

comment on policy theme_groups_admin_select on public.theme_groups is
  'A console admin can read theme groups. Nobody inserts, updates, or deletes them from an app role.';

comment on policy themes_admin_select on public.themes is
  'A console admin can read themes. Writes go through the admin functions.';

comment on policy entity_themes_admin_select on public.entity_themes is
  'A console admin can read tags. Writes go through the admin functions and the merge.';

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke insert, update, delete, truncate on table
      public.theme_groups, public.themes, public.entity_themes
      from service_role;
    grant select on table public.theme_groups, public.themes, public.entity_themes
      to service_role;
  end if;
end
$$;


-- M3. Triggers.


create or replace function public.guard_entity_theme()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  entity_status public.review_status;
  theme_label text;
  theme_active boolean;
  tagged integer;
begin
  if tg_op = 'UPDATE' then
    if new.theme_slug is distinct from old.theme_slug
       or new.created_at is distinct from old.created_at
    then
      raise exception 'A theme tag keeps its theme.'
        using errcode = '55000';
    end if;
    return new;
  end if;

  select e.review_status
  into entity_status
  from public.entities e
  where e.id = new.entity_id;

  if entity_status = 'rejected' then
    raise exception 'A rejected entity cannot get themes.'
      using errcode = '55000';
  end if;

  select t.label, t.active
  into theme_label, theme_active
  from public.themes t
  where t.slug = new.theme_slug;

  if not found then
    raise exception 'Unknown theme: %.', new.theme_slug
      using errcode = '55000';
  end if;

  if theme_active is not true then
    raise exception 'The theme % is turned off.', coalesce(theme_label, new.theme_slug)
      using errcode = '55000';
  end if;

  select count(*)
  into tagged
  from public.entity_themes et
  where et.entity_id = new.entity_id;

  if tagged >= 6 then
    raise exception 'Pick at most 6 themes.'
      using errcode = '55000';
  end if;

  return new;
end;
$$;

comment on function public.guard_entity_theme() is
  'Refuses a tag on a rejected entity, an inactive theme, or a seventh theme. An update may change the entity, which is how a merge moves a tag, and may not change the theme or the time.';

revoke all on function public.guard_entity_theme() from public, anon, authenticated;

drop trigger if exists entity_themes_guard on public.entity_themes;
create trigger entity_themes_guard
  before insert or update on public.entity_themes
  for each row execute function public.guard_entity_theme();


create or replace function public.merge_entity_theme()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.entity_id is not distinct from old.entity_id then
    return new;
  end if;

  -- This exists only for accept_maintenance_suggestion. When the survivor
  -- already has this theme, drop that row first. The moved row takes its
  -- place, the primary key holds, and the merge's "still referenced" check
  -- passes.
  if exists (
    select 1
    from public.entity_themes et
    where et.entity_id = new.entity_id
      and et.theme_slug = new.theme_slug
  ) then
    delete from public.entity_themes et
    where et.entity_id = new.entity_id
      and et.theme_slug = new.theme_slug;
  end if;
  return new;
end;
$$;

comment on function public.merge_entity_theme() is
  'This exists only for accept_maintenance_suggestion. Drops the survivor''s copy of a theme so the moved tag can take its place.';

revoke all on function public.merge_entity_theme() from public, anon, authenticated;

drop trigger if exists entity_themes_merge on public.entity_themes;
create trigger entity_themes_merge
  before update of entity_id on public.entity_themes
  for each row execute function public.merge_entity_theme();


create or replace function public.log_entity_theme_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  logged_entity uuid;
  logged_changes jsonb;
begin
  if tg_op = 'INSERT' then
    logged_entity := new.entity_id;
    logged_changes := jsonb_build_object(
      'theme', jsonb_build_object('old', null, 'new', new.theme_slug)
    );
  elsif tg_op = 'DELETE' then
    logged_entity := old.entity_id;
    logged_changes := jsonb_build_object(
      'theme', jsonb_build_object('old', old.theme_slug, 'new', null)
    );
  else
    if old.entity_id is not distinct from new.entity_id then
      return new;
    end if;
    logged_entity := new.entity_id;
    logged_changes := jsonb_build_object(
      'entity_id', jsonb_build_object('old', old.entity_id, 'new', new.entity_id)
    );
  end if;

  insert into public.entity_review_log (entity_id, action, changes, actor, actor_role, note)
  values (
    logged_entity,
    'themes',
    logged_changes,
    auth.uid(),
    coalesce(nullif(current_setting('role', true), 'none'), current_user),
    nullif(current_setting('dlt.entity_review_note', true), '')
  );

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

comment on function public.log_entity_theme_change() is
  'Writes one entity_review_log row with action themes when a tag is added, removed, or moved onto the survivor. actor is auth.uid().';

revoke all on function public.log_entity_theme_change() from public, anon, authenticated;

drop trigger if exists entity_themes_log on public.entity_themes;
create trigger entity_themes_log
  after insert or update or delete on public.entity_themes
  for each row execute function public.log_entity_theme_change();


create or replace function public.guard_theme()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Themes are turned off, not deleted.'
      using errcode = '55000';
  end if;

  if new.slug is distinct from old.slug then
    raise exception 'A theme slug never changes. Add a new theme and turn this one off.'
      using errcode = '55000';
  end if;

  if new.created_at is distinct from old.created_at
     or new.created_by is distinct from old.created_by
  then
    raise exception 'The time and person that added a theme cannot change.'
      using errcode = '55000';
  end if;

  return new;
end;
$$;

comment on function public.guard_theme() is
  'Refuses a delete, a slug change, and a change to who added the theme or when. The label, description, group, and on/off state can change.';

revoke all on function public.guard_theme() from public, anon, authenticated;

drop trigger if exists themes_guard on public.themes;
create trigger themes_guard
  before update or delete on public.themes
  for each row execute function public.guard_theme();


comment on column public.entity_review_log.changes is
  'Old and new values of the changed fields among name, kind, jurisdiction, description, short_id, and review_status. Action themes stores theme or entity_id.';


-- M4. Admin functions.


create or replace function public.admin_set_entity_themes(
  p_entity_id uuid,
  p_themes text[]
)
returns text[]
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  entity_status public.review_status;
  wanted text[];
  current_slugs text[];
  one_slug text;
  theme_label text;
  theme_active boolean;
  final_slugs text[];
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select e.review_status
  into entity_status
  from public.entities e
  where e.id = p_entity_id
  for update;

  if not found then
    raise exception 'Entity not found.'
      using errcode = 'P0002';
  end if;

  if entity_status = 'rejected' then
    raise exception 'A rejected entity cannot get themes.'
      using errcode = '55000';
  end if;

  if p_themes is null then
    raise exception 'Use ''{}'' to clear themes.'
      using errcode = '55000';
  end if;

  select coalesce(array_agg(distinct item.slug order by item.slug), array[]::text[])
  into wanted
  from (
    select btrim(raw) as slug
    from unnest(p_themes) as raw
  ) item
  where item.slug <> '';

  if coalesce(cardinality(wanted), 0) > 6 then
    raise exception 'Pick at most 6 themes.'
      using errcode = '55000';
  end if;

  foreach one_slug in array wanted loop
    select t.label, t.active
    into theme_label, theme_active
    from public.themes t
    where t.slug = one_slug;

    if not found then
      raise exception 'Unknown theme: %.', one_slug
        using errcode = '55000';
    end if;

    if theme_active is not true
       and not exists (
         select 1
         from public.entity_themes et
         where et.entity_id = p_entity_id
           and et.theme_slug = one_slug
       )
    then
      raise exception 'The theme % is turned off.', theme_label
        using errcode = '55000';
    end if;
  end loop;

  select coalesce(array_agg(et.theme_slug order by et.theme_slug), array[]::text[])
  into current_slugs
  from public.entity_themes et
  where et.entity_id = p_entity_id;

  if current_slugs is not distinct from wanted then
    select coalesce(array_agg(t.slug order by g.sort_order, t.sort_order, t.slug), array[]::text[])
    into final_slugs
    from public.entity_themes et
    join public.themes t on t.slug = et.theme_slug
    join public.theme_groups g on g.slug = t.group_slug
    where et.entity_id = p_entity_id;
    return final_slugs;
  end if;

  delete from public.entity_themes et
  where et.entity_id = p_entity_id
    and et.theme_slug <> all (wanted);

  insert into public.entity_themes (entity_id, theme_slug, created_by)
  select p_entity_id, item.slug, auth.uid()
  from unnest(wanted) as item(slug)
  where not exists (
    select 1
    from public.entity_themes et
    where et.entity_id = p_entity_id
      and et.theme_slug = item.slug
  );

  select coalesce(array_agg(t.slug order by g.sort_order, t.sort_order, t.slug), array[]::text[])
  into final_slugs
  from public.entity_themes et
  join public.themes t on t.slug = et.theme_slug
  join public.theme_groups g on g.slug = t.group_slug
  where et.entity_id = p_entity_id;

  return final_slugs;
end;
$$;

comment on function public.admin_set_entity_themes(uuid, text[]) is
  'Replaces the themes on one draft, needs-review, or approved entity. A repeat of the same set writes nothing. Returns the slugs in catalog order.';

revoke all on function public.admin_set_entity_themes(uuid, text[]) from public, anon;
grant execute on function public.admin_set_entity_themes(uuid, text[]) to authenticated;


create or replace function public.admin_add_theme(
  p_group text,
  p_slug text,
  p_label text,
  p_description text default null
)
returns public.themes
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  clean_group text;
  clean_slug text;
  clean_label text;
  clean_description text;
  next_sort integer;
  created public.themes;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  clean_group := regexp_replace(btrim(coalesce(p_group, '')), '[[:space:]]+', ' ', 'g');
  clean_slug := regexp_replace(btrim(coalesce(p_slug, '')), '[[:space:]]+', ' ', 'g');
  clean_label := regexp_replace(btrim(coalesce(p_label, '')), '[[:space:]]+', ' ', 'g');
  clean_description := nullif(
    regexp_replace(btrim(coalesce(p_description, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );

  if not exists (select 1 from public.theme_groups g where g.slug = clean_group) then
    raise exception 'Unknown group.'
      using errcode = '55000';
  end if;

  if clean_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(clean_slug) < 2
     or char_length(clean_slug) > 40
  then
    raise exception 'A theme slug uses lowercase letters, digits and single dashes, 2–40 characters.'
      using errcode = '55000';
  end if;

  if char_length(clean_label) < 1 or char_length(clean_label) > 60 then
    raise exception 'A theme label is 1–60 characters.'
      using errcode = '55000';
  end if;

  if clean_description is not null and char_length(clean_description) > 200 then
    raise exception 'A theme description is at most 200 characters.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from public.themes t
    where t.slug = clean_slug
       or lower(t.label) = lower(clean_label)
  ) then
    raise exception 'That theme already exists.'
      using errcode = '55000';
  end if;

  select coalesce(max(t.sort_order), 0) + 10
  into next_sort
  from public.themes t
  where t.group_slug = clean_group;

  insert into public.themes (
    slug, group_slug, label, description, sort_order, active, created_by
  )
  values (
    clean_slug, clean_group, clean_label, clean_description, next_sort, true, auth.uid()
  )
  returning * into created;

  return created;
end;
$$;

comment on function public.admin_add_theme(text, text, text, text) is
  'Adds one active theme in a group that already exists. No migration. The slug cannot be changed later.';

revoke all on function public.admin_add_theme(text, text, text, text) from public, anon;
grant execute on function public.admin_add_theme(text, text, text, text) to authenticated;


create or replace function public.admin_update_theme(
  p_slug text,
  p_label text,
  p_description text default null,
  p_group text default null
)
returns public.themes
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  clean_slug text;
  clean_label text;
  clean_description text;
  clean_group text;
  updated public.themes;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  clean_slug := regexp_replace(btrim(coalesce(p_slug, '')), '[[:space:]]+', ' ', 'g');
  clean_label := regexp_replace(btrim(coalesce(p_label, '')), '[[:space:]]+', ' ', 'g');
  clean_description := nullif(
    regexp_replace(btrim(coalesce(p_description, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_group := nullif(regexp_replace(btrim(coalesce(p_group, '')), '[[:space:]]+', ' ', 'g'), '');

  if not exists (select 1 from public.themes t where t.slug = clean_slug) then
    raise exception 'Theme not found.'
      using errcode = 'P0002';
  end if;

  if clean_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or char_length(clean_slug) < 2
     or char_length(clean_slug) > 40
  then
    raise exception 'A theme slug uses lowercase letters, digits and single dashes, 2–40 characters.'
      using errcode = '55000';
  end if;

  if char_length(clean_label) < 1 or char_length(clean_label) > 60 then
    raise exception 'A theme label is 1–60 characters.'
      using errcode = '55000';
  end if;

  if clean_description is not null and char_length(clean_description) > 200 then
    raise exception 'A theme description is at most 200 characters.'
      using errcode = '55000';
  end if;

  if clean_group is not null
     and not exists (select 1 from public.theme_groups g where g.slug = clean_group)
  then
    raise exception 'Unknown group.'
      using errcode = '55000';
  end if;

  if exists (
    select 1
    from public.themes t
    where t.slug <> clean_slug
      and lower(t.label) = lower(clean_label)
  ) then
    raise exception 'That theme already exists.'
      using errcode = '55000';
  end if;

  update public.themes t
  set label = clean_label,
      description = clean_description,
      group_slug = coalesce(clean_group, t.group_slug),
      updated_at = transaction_timestamp(),
      updated_by = auth.uid()
  where t.slug = clean_slug
  returning * into updated;

  return updated;
end;
$$;

comment on function public.admin_update_theme(text, text, text, text) is
  'Changes the label, the description, and optionally the group. An empty description clears it. The slug stays.';

revoke all on function public.admin_update_theme(text, text, text, text) from public, anon;
grant execute on function public.admin_update_theme(text, text, text, text) to authenticated;


create or replace function public.admin_set_theme_active(p_slug text, p_active boolean)
returns public.themes
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  clean_slug text;
  updated public.themes;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  clean_slug := regexp_replace(btrim(coalesce(p_slug, '')), '[[:space:]]+', ' ', 'g');

  update public.themes t
  set active = p_active,
      updated_at = transaction_timestamp(),
      updated_by = auth.uid()
  where t.slug = clean_slug
  returning * into updated;

  if not found then
    raise exception 'Theme not found.'
      using errcode = 'P0002';
  end if;

  return updated;
end;
$$;

comment on function public.admin_set_theme_active(text, boolean) is
  'Turns a theme on or off. Tags already on entities stay.';

revoke all on function public.admin_set_theme_active(text, boolean) from public, anon;
grant execute on function public.admin_set_theme_active(text, boolean) to authenticated;


-- M5. Description check. A CHECK stays on when a function disables triggers.


do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'entities_description_length'
      and conrelid = 'public.entities'::regclass
  ) then
    alter table public.entities
      add constraint entities_description_length
      check (
        description is null
        or char_length(btrim(description, E' \t\n\r\f\v')) between 1 and 400
      );
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'entities_approved_description'
      and conrelid = 'public.entities'::regclass
  ) then
    alter table public.entities
      add constraint entities_approved_description
      check (review_status <> 'approved' or description is not null);
  end if;
end
$$;

comment on constraint entities_description_length on public.entities is
  'A description is empty, or 1–400 characters after trimming. Holds for every role, including a path that disables the review guard.';

comment on constraint entities_approved_description on public.entities is
  'An approved entity has a description. A draft may have none.';


-- M6. The map shows a claim only when both entities are approved.
-- The body is the previous function plus the two status conditions.


create or replace function reader.map_claim_rows()
returns table (
  id uuid,
  claim_key text,
  version int,
  review_status review_status,
  legal_state legal_state,
  body text,
  relation_label text,
  published_at date,
  adopted_at date,
  applicable_from date,
  observed_at date,
  relationship_date text,
  last_verified_at timestamptz,
  from_entity_id uuid,
  from_entity_short_id text,
  from_entity_kind text,
  from_entity_name text,
  from_entity_description text,
  from_entity_jurisdiction text,
  from_spellings jsonb,
  to_entity_id uuid,
  to_entity_short_id text,
  to_entity_kind text,
  to_entity_name text,
  to_entity_description text,
  to_entity_jurisdiction text,
  to_spellings jsonb,
  sources jsonb
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    c.id,
    c.claim_key,
    c.version,
    c.review_status,
    c.legal_state,
    c.body,
    c.relation_label,
    c.published_at,
    c.adopted_at,
    c.applicable_from,
    c.observed_at,
    c.relationship_date,
    c.last_verified_at,
    e.id,
    e.short_id,
    e.kind,
    e.name,
    e.description,
    e.jurisdiction,
    coalesce((
      select jsonb_agg(a.alias order by a.alias)
      from public.entity_aliases a
      where a.entity_id = e.id
    ), '[]'::jsonb),
    o.id,
    o.short_id,
    o.kind,
    o.name,
    o.description,
    o.jurisdiction,
    coalesce((
      select jsonb_agg(a.alias order by a.alias)
      from public.entity_aliases a
      where a.entity_id = o.id
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'url', s.url,
          'title', s.title,
          'publisher', s.publisher,
          'short_id', s.short_id,
          'publication_date', s.publication_date,
          'source_type', s.source_type,
          'topic', s.topic,
          'jurisdiction', s.jurisdiction,
          'relevance', s.relevance,
          'key_point', s.key_point,
          'review_status', s.review_status,
          'rights_class', s.rights_class,
          'content_hash', s.content_hash,
          'last_verified_at', s.last_verified_at,
          'quote_or_locator', cs.quote_or_locator
        )
        order by s.id
      )
      from public.claim_sources cs
      join public.sources s on s.id = cs.source_id
      where cs.claim_id = c.id
    ), '[]'::jsonb)
  from public.claims_current c
  join public.entities e on e.id = c.from_entity_id
  join public.entities o on o.id = c.to_entity_id
  where e.review_status = 'approved'
    and o.review_status = 'approved';
$$;

comment on function reader.map_claim_rows() is
  'Reads claims_current as the function owner. Both entities must be approved. from_spellings and to_spellings are other names of the two entities. anon and authenticated can execute it so they can select map_claims. It does not write.';


-- M7. Public theme read. Not a new column on map_claims.


create or replace function reader.map_entity_theme_rows()
returns table (
  entity_id uuid,
  theme_slug text,
  theme_label text,
  theme_description text,
  theme_sort int,
  group_slug text,
  group_label text,
  group_sort int
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with nodes as (
    select m.from_entity_id as id from reader.map_claim_rows() m
    union
    select m.to_entity_id from reader.map_claim_rows() m
  )
  select et.entity_id, t.slug, t.label, t.description, t.sort_order, g.slug, g.label, g.sort_order
  from nodes n
  join public.entity_themes et on et.entity_id = n.id
  join public.entities e on e.id = et.entity_id and e.review_status = 'approved'
  join public.themes t on t.slug = et.theme_slug and t.active
  join public.theme_groups g on g.slug = t.group_slug
$$;

comment on function reader.map_entity_theme_rows() is
  'Active themes on approved entities that are nodes on the public map. anon and authenticated can execute it so they can select map_entity_themes. It does not write.';

revoke all on function reader.map_entity_theme_rows() from public;
grant execute on function reader.map_entity_theme_rows() to anon, authenticated;

create or replace view public.map_entity_themes
with (security_barrier = true, security_invoker = false) as
select * from reader.map_entity_theme_rows();

comment on view public.map_entity_themes is
  'Public read of themes on the map. Security definer on purpose (security_invoker = false, security_barrier = true): it selects only from reader.map_entity_theme_rows(), which runs as its owner, so it exposes only active themes on approved entities that are nodes on the public map and nothing else. anon and authenticated get SELECT only, never a write, and no grant on theme_groups, themes, or entity_themes. If this view or reader.map_entity_theme_rows() changes, it must still return only those rows, must not add a column that is not meant to be public, must keep security_barrier, and must keep anon and authenticated at SELECT only. supabase/tests/public_map.sql and supabase/tests/security_hardening.sql check this. See docs/security.md.';

revoke all on table public.map_entity_themes from public, anon, authenticated;
grant select on table public.map_entity_themes to anon, authenticated;


-- M8. Seed the four groups and the 24 themes.


insert into public.theme_groups (slug, label, sort_order)
values
  ('regulation', 'Regulation & policy', 10),
  ('market-infrastructure', 'Market infrastructure', 20),
  ('asset-types', 'Asset types', 30),
  ('use-cases', 'Use cases', 40)
on conflict do nothing;

insert into public.themes (slug, group_slug, label, description, sort_order, active)
values
  ('pilot-regime', 'regulation', 'DLT Pilot Regime', 'The EU DLT Pilot Regime (Reg. 2022/858), the infrastructures it covers, and proposals to change it.', 10, true),
  ('mica', 'regulation', 'MiCA', 'The Markets in Crypto-Assets Regulation (Reg. 2023/1114) and its review.', 20, true),
  ('misp', 'regulation', 'Market Integration & Supervision Package', 'The Commission''s 2025 package: the Master Regulation, the Master Directive and the Settlement Finality Regulation.', 30, true),
  ('csdr', 'regulation', 'CSDR', 'The Central Securities Depositories Regulation (Reg. 909/2014).', 40, true),
  ('mifid', 'regulation', 'MiFID II / MiFIR', 'The EU trading rulebook for financial instruments.', 50, true),
  ('settlement-finality', 'regulation', 'Settlement finality', 'Settlement finality and financial collateral rules.', 60, true),
  ('emir', 'regulation', 'EMIR', 'Derivatives clearing and reporting under EMIR.', 70, true),
  ('licensing', 'regulation', 'Licensing & supervision', 'Authorities that authorise and supervise DLT market infrastructures.', 80, true),
  ('sandbox', 'regulation', 'Sandboxes & innovation hubs', 'Regulatory sandboxes and innovation hubs for DLT.', 90, true),
  ('siu', 'regulation', 'Savings & Investments Union', 'The EU strategy to deepen and integrate capital markets.', 100, true),
  ('trading', 'market-infrastructure', 'Trading venues (DLT MTF / TSS)', 'DLT multilateral trading facilities and trading-and-settlement systems.', 10, true),
  ('settlement', 'market-infrastructure', 'Settlement & post-trade', 'DLT settlement systems and post-trade arrangements.', 20, true),
  ('custody', 'market-infrastructure', 'Custody, CSDs & registers', 'Central securities depositories, custody and DLT registers.', 30, true),
  ('interoperability', 'market-infrastructure', 'Interoperability & bridges to TARGET', 'Links between DLT platforms and central bank payment systems.', 40, true),
  ('eu-blockchain-infrastructure', 'market-infrastructure', 'EU blockchain infrastructure', 'EBSI, the European Blockchain Partnership and related EU infrastructure.', 50, true),
  ('wholesale-cb-money', 'asset-types', 'Central bank money on DLT', 'Settling wholesale DLT transactions in central bank money.', 10, true),
  ('tokenised-bonds', 'asset-types', 'Tokenised & DLT-native bonds', 'Bonds issued or registered on DLT.', 20, true),
  ('tokenised-instruments', 'asset-types', 'Tokenised financial instruments', 'Shares, bonds and other financial instruments represented on DLT.', 30, true),
  ('stablecoins', 'asset-types', 'Stablecoins & e-money tokens', 'E-money tokens and asset-referenced tokens.', 40, true),
  ('crypto-assets', 'asset-types', 'Crypto-assets (non-securities)', 'Crypto-assets that are not financial instruments.', 50, true),
  ('collateral', 'use-cases', 'Collateral', 'Using DLT-based assets as collateral.', 10, true),
  ('primary-issuance', 'use-cases', 'Primary issuance', 'Issuing new securities on DLT.', 20, true),
  ('standards', 'use-cases', 'Standards & industry coordination', 'Standard-setting bodies, industry groups and joint initiatives.', 30, true),
  ('cross-border', 'use-cases', 'International & cross-border', 'International cooperation and cross-border use.', 40, true)
on conflict do nothing;


-- M9. Seed the 130 tags. The list lives in console.seed_ws3c_entity_themes
-- so the SQL test can run it on a fixture. The migration calls it once.


create or replace function console.seed_ws3c_entity_themes()
returns integer
language plpgsql
set search_path = pg_catalog, public
as $seed$
declare
  listed_count integer;
  slug_count integer;
  found integer;
  found_ids text;
  missing_pairs text;
  inserted integer := 0;
begin
  create temporary table if not exists ws3c_listed (
    entity_id uuid primary key,
    slugs text[] not null
  ) on commit drop;

  truncate ws3c_listed;

  insert into ws3c_listed (entity_id, slugs)
  values
    ('62f6f82e-5803-4885-b324-0167a1d8cf51'::uuid, array['pilot-regime', 'trading', 'settlement']::text[]),
    ('29cbe7c0-3428-4974-b52f-c88386672171'::uuid, array['pilot-regime', 'trading']::text[]),
    ('89e1ba59-14b3-4b8b-bda6-50ed16aba7db'::uuid, array['pilot-regime', 'licensing']::text[]),
    ('a6ad9c9d-7ab8-411f-aa60-2346325b8d62'::uuid, array['pilot-regime', 'standards']::text[]),
    ('993c8c85-a3e8-4026-b859-ee948d73fc2a'::uuid, array['pilot-regime']::text[]),
    ('df7c433d-e543-442b-997e-a9e23e204fe6'::uuid, array['interoperability', 'wholesale-cb-money']::text[]),
    ('9ae2f951-2016-445c-be40-3dcaa8f3aaa6'::uuid, array['mica']::text[]),
    ('8fad88fb-47ee-47bc-8342-e71348e2ac29'::uuid, array['pilot-regime', 'trading', 'settlement']::text[]),
    ('f9863dee-994a-43d0-bb5d-3477b302a455'::uuid, array['pilot-regime', 'trading', 'settlement']::text[]),
    ('344a1618-0265-4596-b40f-f61ff6782d5c'::uuid, array['pilot-regime', 'licensing']::text[]),
    ('4edd692a-4d6c-4b6f-88fb-221cec459f4b'::uuid, array['interoperability', 'wholesale-cb-money']::text[]),
    ('60af1515-de14-4c87-b1dd-50f3682b02eb'::uuid, array['pilot-regime', 'licensing']::text[]),
    ('928ee1d6-a498-418d-8c6d-8c0cccdff454'::uuid, array['interoperability', 'wholesale-cb-money', 'tokenised-bonds']::text[]),
    ('94f4b475-d776-42d3-ae5f-95c500e0eaac'::uuid, array['tokenised-bonds', 'primary-issuance']::text[]),
    ('f7252b81-3154-4bc9-b139-af626a0bc9e1'::uuid, array['settlement', 'custody', 'tokenised-bonds']::text[]),
    ('fab7526b-ed20-44b5-9c88-59f184a33207'::uuid, array['pilot-regime', 'licensing']::text[]),
    ('5fb0c473-d3a9-4ee8-9257-7c29e9c60af7'::uuid, array['misp']::text[]),
    ('065c63d3-4666-4736-9b5d-ecfd3f614ddf'::uuid, array['pilot-regime', 'settlement', 'custody']::text[]),
    ('adb4187d-b189-454f-b808-ea7fe70f8442'::uuid, array['csdr', 'settlement', 'custody']::text[]),
    ('93a044a8-fc91-4917-9f5d-eff88a55c2b9'::uuid, array['pilot-regime', 'licensing']::text[]),
    ('cc6ce12f-792a-4ac7-bd86-29cc80ac2b1e'::uuid, array['interoperability', 'wholesale-cb-money']::text[]),
    ('2923c932-780d-45f9-aef4-6acb8af5cbce'::uuid, array['pilot-regime', 'misp', 'sandbox']::text[]),
    ('083f99f6-ad49-4555-89db-683ac685d353'::uuid, array['pilot-regime', 'sandbox']::text[]),
    ('8b89223b-b1d6-4d4a-bd67-ea24cf4f4927'::uuid, array['pilot-regime', 'tokenised-instruments', 'collateral']::text[]),
    ('d33459e1-5818-49e7-ba8b-89247877703b'::uuid, array['eu-blockchain-infrastructure']::text[]),
    ('0ebee7ac-5623-40e8-a0e1-9d4a600e49ce'::uuid, array['interoperability', 'wholesale-cb-money', 'collateral', 'standards']::text[]),
    ('d75eaa06-bafc-4f45-9555-2fe1e68c1067'::uuid, array['pilot-regime', 'standards']::text[]),
    ('944958de-2d88-4923-9eb9-74ada92f235c'::uuid, array['pilot-regime', 'misp', 'licensing']::text[]),
    ('b4216bac-0931-49bc-ba18-88db78afbc60'::uuid, array['settlement', 'custody', 'tokenised-bonds']::text[]),
    ('414141ce-90e6-4dbe-972f-1e943a6d488f'::uuid, array['eu-blockchain-infrastructure']::text[]),
    ('0cc737d8-90e4-40bc-ab62-2780a5cd0691'::uuid, array['sandbox', 'eu-blockchain-infrastructure']::text[]),
    ('bc086c9f-d9b5-492a-9e83-364e0a853473'::uuid, array['misp', 'standards']::text[]),
    ('8d92daea-ea8a-4e41-8a22-3502bd524b43'::uuid, array['wholesale-cb-money', 'tokenised-bonds', 'primary-issuance']::text[]),
    ('22fc1699-5f5e-45b9-8234-a07bbb318228'::uuid, array['misp']::text[]),
    ('7dffb416-b0b6-43e5-a84c-01fe20d9b7cb'::uuid, array['tokenised-bonds', 'primary-issuance']::text[]),
    ('b67d0920-6f4b-47c7-bb7b-8840f5219c03'::uuid, array['pilot-regime', 'cross-border']::text[]),
    ('c1403e17-a79b-496f-b8a2-b5f6f3caace3'::uuid, array['settlement', 'interoperability', 'wholesale-cb-money']::text[]),
    ('077d285c-ee50-4779-8f8f-3de5432f4346'::uuid, array['pilot-regime', 'misp', 'tokenised-instruments']::text[]),
    ('d9cb6001-4cd7-47ea-ab55-98f113a82238'::uuid, array['mica', 'standards', 'cross-border']::text[]),
    ('0cbb3587-4918-4b1c-ab30-aafa206db134'::uuid, array['tokenised-instruments', 'standards', 'cross-border']::text[]),
    ('197e1a52-7867-455f-a714-5d6da380d0cd'::uuid, array['pilot-regime', 'trading', 'settlement']::text[]),
    ('ba01759e-9e7a-4cac-8184-97f81cb989c1'::uuid, array['tokenised-bonds', 'primary-issuance']::text[]),
    ('ee478cf8-22c4-4143-b0a5-5d25421bedb2'::uuid, array['misp', 'siu']::text[]),
    ('55ae51cd-81bd-497c-bd2e-c23dcb452199'::uuid, array['misp', 'mifid']::text[]),
    ('a29573bd-fc1d-448b-99c9-e9f46e63d9af'::uuid, array['pilot-regime', 'mica', 'misp', 'csdr', 'mifid']::text[]),
    ('76ad8488-eaaa-4a52-88f1-e5e9c27be9c0'::uuid, array['mica', 'stablecoins', 'crypto-assets']::text[]),
    ('8e449258-81eb-400f-8f91-116a4e57e842'::uuid, array['mifid', 'trading']::text[]),
    ('3ba4d66e-83b7-4de5-8bf6-ef9142db0d86'::uuid, array['settlement', 'interoperability', 'wholesale-cb-money']::text[]),
    ('54cf7e80-4d52-4719-96d3-bf4dac226332'::uuid, array['tokenised-bonds', 'primary-issuance']::text[]),
    ('d1ee1ac6-b60a-4ef0-9a68-71a59229fa72'::uuid, array['misp', 'siu']::text[]),
    ('141d561b-c62e-4938-b7bf-a67596e84974'::uuid, array['pilot-regime', 'trading', 'settlement']::text[]),
    ('cb3fa9bd-0584-4735-a8a7-118f3ff9aa91'::uuid, array['misp', 'settlement-finality', 'collateral']::text[]),
    ('c77abce5-c762-4f4a-9d16-a0c5fbeb2bf0'::uuid, array['pilot-regime', 'trading', 'settlement']::text[]),
    ('22093539-8df0-4a36-85e6-db00e135de03'::uuid, array['tokenised-instruments', 'cross-border']::text[]),
    ('9ec6399f-8f75-4bbe-9948-f9baac6b714d'::uuid, array['cross-border']::text[]);

  select count(*), coalesce(sum(cardinality(slugs)), 0)
  into listed_count, slug_count
  from ws3c_listed;

  if listed_count <> 55 or slug_count <> 130 then
    raise exception 'the theme tag list must have 55 entities and 130 tags'
      using errcode = '55000';
  end if;

  select count(*)
  into found
  from ws3c_listed l
  where exists (
    select 1 from public.entities e where e.id = l.entity_id
  );

  if found = 0 then
    return 0;
  end if;

  if found <> 55 then
    select string_agg(l.entity_id::text, ', ' order by l.entity_id::text)
    into found_ids
    from ws3c_listed l
    where exists (
      select 1 from public.entities e where e.id = l.entity_id
    );
    raise exception 'entity theme seed expected 0 or 55 of the listed ids, found %: %',
      found, found_ids
      using errcode = '55000';
  end if;

  perform set_config(
    'dlt.entity_review_note',
    'Tagged in migration ws3c from Tony''s list, refreshed 27 Nov 2026 against production; Edoardo can change any tag in the console.',
    true
  );

  begin
    insert into public.entity_themes (entity_id, theme_slug)
    select l.entity_id, slug
    from ws3c_listed l
    cross join lateral unnest(l.slugs) as slug
    on conflict do nothing;

    get diagnostics inserted = row_count;

    select string_agg(format('%s %s', l.entity_id, slug), ', ' order by l.entity_id::text, slug)
    into missing_pairs
    from ws3c_listed l
    cross join lateral unnest(l.slugs) as slug
    where not exists (
      select 1
      from public.entity_themes et
      where et.entity_id = l.entity_id
        and et.theme_slug = slug
    );

    if missing_pairs is not null then
      raise exception 'a listed theme tag is missing: %', missing_pairs
        using errcode = '55000';
    end if;

    perform set_config('dlt.entity_review_note', '', true);
  exception
    when others then
      perform set_config('dlt.entity_review_note', '', true);
      raise;
  end;

  return inserted;
end;
$seed$;

comment on function console.seed_ws3c_entity_themes() is
  'Tags the 55 listed entities when all 55 exist. Does nothing when none of them exist. Raises when only some exist. A second run inserts nothing.';

revoke all on function console.seed_ws3c_entity_themes()
  from public, anon, authenticated, ingest, reviewer;

do $$
begin
  perform console.seed_ws3c_entity_themes();
end
$$;
