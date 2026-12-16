-- Rules-only entity match.
--
-- One normalized key reuses one non-rejected entity. A different spelling is
-- stored as an alias. The canonical name stays on entities.name. Zero matches
-- insert a new draft entity. More than one match inserts a new draft entity
-- and leaves the existing rows separate.
--
-- Normalization is public.normalize_entity_name. It is case-insensitive,
-- strips punctuation and extra whitespace, and strips one trailing
-- parenthetical when that parenthetical is a citation: a regulation,
-- directive, or decision reference such as "Reg. EU 2022/858", a CELEX id,
-- or an ELI-style regulation number. Any other parenthetical stays part of
-- the name.
--
-- Existing pairs that share a key are merged here. The survivor is the row
-- with a short_id when exactly one of the pair has one. Otherwise it is the
-- row with more claims, then the oldest created row. Claims, events, and any
-- other foreign key are repointed. claims_review_guard is disabled only for
-- that repoint and enabled again before this file ends. review_status,
-- legal_state, rights_class, body, and last_verified_at are not written.
-- A dropped row is deleted only after nothing still references it. Its name
-- is stored as an alias on the survivor.
--
-- This file does not connect to the hosted project.

create function public.normalize_entity_name(p_name text)
returns text
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, public
as $normalize$
declare
  raw text;
  folded text;
  inner_text text;
  depth int := 0;
  i int;
  ch text;
  citation boolean := false;
begin
  if p_name is null then
    return null;
  end if;

  raw := btrim(p_name);
  raw := regexp_replace(raw, '[[:space:]]+', ' ', 'g');
  if raw = '' then
    return '';
  end if;

  -- One trailing parenthetical, and only when the text inside is a citation.
  if right(raw, 1) = ')' then
    i := length(raw);
    while i >= 1 loop
      ch := substring(raw from i for 1);
      if ch = ')' then
        depth := depth + 1;
      elsif ch = '(' then
        depth := depth - 1;
        if depth = 0 then
          exit;
        end if;
      end if;
      i := i - 1;
    end loop;

    if i >= 1
       and depth = 0
       and (i = 1 or substring(raw from i - 1 for 1) ~ '[[:space:]]')
    then
      inner_text := btrim(substring(raw from i + 1 for length(raw) - i - 1));
      folded := lower(inner_text);
      citation :=
        folded ~ '^(commission[[:space:]]+)?(delegated[[:space:]]+|implementing[[:space:]]+)?(reg(ulation)?|dir(ective)?|dec(ision)?)\.?[[:space:]]*(\(eu\)|\(ec\)|eu|ec)?[[:space:]]*(no\.?[[:space:]]*)?(([0-9]{4}[[:space:]]*/[[:space:]]*[0-9]{1,6}([[:space:]]*/[[:space:]]*(eu|ec))?)|([0-9]{1,4}[[:space:]]*/[[:space:]]*[0-9]{4}))$'
        or folded ~ '^(celex[[:space:]]*:?[[:space:]]*)?[1-9][0-9]{4}[a-z]{1,2}[0-9]{3,6}(r\([0-9]{2}\))?$'
        or folded ~ '^(https?://data\.europa\.eu/)?eli/(reg|dir|dec|reco)(_[a-z]+)?/[0-9]{4}/[0-9]+(/oj)?$'
        or folded ~ '^(reg|dir|dec|reco)(_[a-z]+)?/[0-9]{4}/[0-9]+$'
        or folded ~ '^[0-9]{4}/[0-9]{1,6}$'
        or folded ~ '^[0-9]{1,4}/[0-9]{4}$';
      if citation then
        raw := btrim(substring(raw from 1 for i - 1));
      end if;
    end if;
  end if;

  raw := lower(raw);
  raw := regexp_replace(raw, '[^[:alnum:][:space:]]', ' ', 'g');
  raw := regexp_replace(raw, '[[:space:]]+', ' ', 'g');
  return btrim(raw);
end;
$normalize$;

comment on function public.normalize_entity_name(text) is
  'Entity match key. Case-insensitive, punctuation and extra whitespace removed, and one trailing citation parenthetical removed. A parenthetical that is not a regulation, CELEX, or ELI citation stays in the key.';

revoke all on function public.normalize_entity_name(text) from public;
grant execute on function public.normalize_entity_name(text) to ingest, authenticated, reviewer;


create table public.entity_aliases (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id) on delete restrict,
  alias text not null,
  created_at timestamptz not null default now(),
  constraint entity_aliases_alias_not_blank check (length(btrim(alias)) > 0),
  constraint entity_aliases_normalized_not_blank check (
    length(public.normalize_entity_name(alias)) > 0
  )
);

comment on table public.entity_aliases is
  'Another spelling of an entity. entities.name stays the canonical name. The normalized alias matches at most one row.';

comment on column public.entity_aliases.alias is
  'Spelling as stored, not the normalized key. A citation suffix may be the only difference from entities.name.';

create unique index entity_aliases_normalized_key_uidx
  on public.entity_aliases (public.normalize_entity_name(alias));

create index entity_aliases_entity_id_idx
  on public.entity_aliases (entity_id);

alter table public.entity_aliases enable row level security;

revoke all on table public.entity_aliases from public, anon, authenticated, ingest, reviewer;


create function public.resolve_draft_entity(
  p_name text,
  p_kind text,
  p_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $resolve$
declare
  active_role text;
  is_super boolean := false;
  owns_entities boolean := false;
  clean_name text;
  clean_kind text;
  norm_key text;
  match_ids uuid[];
  matched_id uuid;
  canonical text;
begin
  active_role := current_setting('role', true);

  select r.rolsuper, c.relowner = r.oid
  into is_super, owns_entities
  from pg_catalog.pg_roles r
  join pg_catalog.pg_class c on c.relname = 'entities'
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where r.rolname = session_user;

  if active_role = 'ingest' then
    null;
  elsif active_role = 'authenticated' and console.is_console_admin() then
    null;
  elsif coalesce(active_role, 'none') in ('none', '')
        and (coalesce(is_super, false) or coalesce(owns_entities, false))
  then
    null;
  else
    raise exception 'entity resolve is not allowed for this role'
      using errcode = '42501';
  end if;

  clean_name := nullif(
    regexp_replace(btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_kind := nullif(
    regexp_replace(btrim(coalesce(p_kind, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );

  if clean_name is null then
    raise exception 'an entity name is required'
      using errcode = '55000';
  end if;

  if length(clean_name) > 200 then
    raise exception 'an entity name is too long'
      using errcode = '55000';
  end if;

  if clean_kind is null or length(clean_kind) > 80 then
    raise exception 'an entity kind is required'
      using errcode = '55000';
  end if;

  norm_key := public.normalize_entity_name(clean_name);
  if norm_key is null or norm_key = '' then
    raise exception 'an entity name is required'
      using errcode = '55000';
  end if;

  -- One lock for every resolve, so two inserts of the same key cannot both miss.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('dlt.resolve_draft_entity', 0)
  );

  select coalesce(array_agg(distinct hit.id), array[]::uuid[])
  into match_ids
  from (
    select e.id
    from public.entities e
    where e.review_status <> 'rejected'
      and public.normalize_entity_name(e.name) = norm_key
    union
    select e.id
    from public.entity_aliases a
    join public.entities e on e.id = a.entity_id
    where e.review_status <> 'rejected'
      and public.normalize_entity_name(a.alias) = norm_key
  ) hit;

  if coalesce(array_length(match_ids, 1), 0) = 1 then
    matched_id := match_ids[1];

    perform 1
    from public.entities
    where id = matched_id
    for update;

    select e.name into canonical
    from public.entities e
    where e.id = matched_id;

    -- The canonical name, kind, and description stay as they are.
    if regexp_replace(btrim(canonical), '[[:space:]]+', ' ', 'g')
         is distinct from clean_name
       and not exists (
         select 1
         from public.entity_aliases a
         where public.normalize_entity_name(a.alias) = norm_key
       )
    then
      insert into public.entity_aliases (entity_id, alias)
      values (matched_id, clean_name);
    end if;

    return matched_id;
  end if;

  insert into public.entities (id, kind, name)
  values (coalesce(p_id, gen_random_uuid()), clean_kind, clean_name)
  returning id into matched_id;

  return matched_id;
end;
$resolve$;

comment on function public.resolve_draft_entity(text, text, uuid) is
  'Reuses one non-rejected entity when the normalized name matches exactly one entity or alias, and stores a different spelling as an alias. Inserts a draft entity when there is no match or more than one. Does not change an existing name, kind, or description.';

revoke all on function public.resolve_draft_entity(text, text, uuid) from public;
grant execute on function public.resolve_draft_entity(text, text, uuid) to ingest, authenticated;
revoke all on function public.resolve_draft_entity(text, text, uuid) from anon, reviewer;


create or replace function public.admin_insert_draft(
  p_url text,
  p_title text,
  p_relation text,
  p_legal_state legal_state,
  p_body text,
  p_locator text,
  p_from_entity_name text default null,
  p_from_entity_kind text default null,
  p_to_entity_name text default null,
  p_to_entity_kind text default null
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  new_source_id uuid;
  new_claim_id uuid;
  from_id uuid;
  to_id uuid;
  clean_url text;
  clean_title text;
  clean_relation text;
  clean_body text;
  clean_locator text;
  clean_from text;
  clean_from_kind text;
  clean_to text;
  clean_to_kind text;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  clean_url := btrim(p_url);
  clean_title := nullif(
    regexp_replace(btrim(coalesce(p_title, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_relation := regexp_replace(btrim(coalesce(p_relation, '')), '[[:space:]]+', ' ', 'g');
  clean_body := btrim(p_body);
  clean_locator := btrim(p_locator);
  clean_from := nullif(
    regexp_replace(btrim(coalesce(p_from_entity_name, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_to := nullif(
    regexp_replace(btrim(coalesce(p_to_entity_name, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_from_kind := nullif(
    regexp_replace(btrim(coalesce(p_from_entity_kind, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );
  clean_to_kind := nullif(
    regexp_replace(btrim(coalesce(p_to_entity_kind, '')), '[[:space:]]+', ' ', 'g'),
    ''
  );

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

  if clean_relation = ''
     or length(clean_relation) > 300
     or clean_relation ~ '[.!?;:]'
     or cardinality(regexp_split_to_array(clean_relation, ' ')) > 8
     or cardinality(regexp_split_to_array(clean_relation, ' ')) < 1
     or lower(split_part(clean_relation, ' ', 1)) in (
       'the', 'a', 'an', 'this', 'that', 'these', 'those'
     )
     or substring(clean_relation from 2) ~ '[[:upper:]]'
     or clean_relation ~* '\m(for example|for instance|one example|this example|an example|case study|this case|the case of|this deal|the deal|this transaction|the transaction|the first|minibonds?)\M'
  then
    raise exception 'a draft relation must be a short verb phrase for the document'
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

  if clean_title is not null and (
    length(clean_title) > 300
    or lower(clean_title) in ('untitled', '(none)', 'none')
    or right(clean_title, 1) in ('.', '!', '?')
    or lower(clean_title) = lower(clean_relation)
  ) then
    raise exception 'a source title must be the document title'
      using errcode = '55000';
  end if;

  if clean_from is null
     or clean_to is null
     or clean_from_kind is null
     or clean_to_kind is null
     or public.normalize_entity_name(clean_from) = public.normalize_entity_name(clean_to)
     or length(clean_from) > 200
     or length(clean_to) > 200
     or length(clean_from_kind) > 80
     or length(clean_to_kind) > 80
  then
    raise exception 'a draft claim needs both parties'
      using errcode = '55000';
  end if;

  insert into sources (url, url_normalized, title)
  values (clean_url, public.normalize_source_url(clean_url), clean_title)
  returning id into new_source_id;

  from_id := public.resolve_draft_entity(clean_from, clean_from_kind);
  to_id := public.resolve_draft_entity(clean_to, clean_to_kind);

  if from_id = to_id then
    raise exception 'a draft claim needs both parties'
      using errcode = '55000';
  end if;

  insert into claims (
    claim_key,
    version,
    from_entity_id,
    to_entity_id,
    relation_label,
    legal_state,
    body
  )
  values (
    'manual-' || new_source_id::text,
    1,
    from_id,
    to_id,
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

comment on function public.admin_insert_draft(
  text, text, text, legal_state, text, text, text, text, text, text
) is
  'Inserts one draft source and one draft claim. Reuses one non-rejected entity when the normalized party name matches exactly one entity, and stores a different spelling as an alias. Does not change that entity name, kind, or description. Does not set rights_class, review_status, or last_verified_at. Does not approve and does not update an existing claim.';


create function public.merge_normalized_entity_pairs()
returns integer
language plpgsql
set search_path = pg_catalog, public
as $merge$
declare
  pair record;
  fk record;
  guard record;
  merged integer := 0;
  ambiguous integer := 0;
  remaining bigint;
  kept_name text;
  alias_text text;
begin
  if exists (
    select 1
    from pg_catalog.pg_constraint con
    where con.contype = 'f'
      and con.confrelid = 'public.entities'::regclass
      and pg_catalog.array_length(con.conkey, 1) is distinct from 1
  ) then
    raise exception 'entity merge cannot move a multi-column foreign key';
  end if;

  if to_regclass('merge_claim_gate') is not null then
    drop table merge_claim_gate;
  end if;
  if to_regclass('merge_source_gate') is not null then
    drop table merge_source_gate;
  end if;
  if to_regclass('merge_event_gate') is not null then
    drop table merge_event_gate;
  end if;
  if to_regclass('merge_fks') is not null then
    drop table merge_fks;
  end if;
  if to_regclass('merge_plan') is not null then
    drop table merge_plan;
  end if;
  if to_regclass('merge_guards') is not null then
    drop table merge_guards;
  end if;

  create temp table merge_claim_gate on commit drop as
  select id, review_status, legal_state, body, last_verified_at
  from public.claims;

  create temp table merge_source_gate on commit drop as
  select id, review_status, rights_class, last_verified_at
  from public.sources;

  create temp table merge_event_gate on commit drop as
  select id, review_status, last_verified_at
  from public.events;

  create temp table merge_fks on commit drop as
  select
    n.nspname as nsp,
    c.relname as rel,
    a.attname as col
  from pg_catalog.pg_constraint con
  join pg_catalog.pg_class c on c.oid = con.conrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_attribute a
    on a.attrelid = c.oid
   and a.attnum = con.conkey[1]
  where con.contype = 'f'
    and con.confrelid = 'public.entities'::regclass
    and pg_catalog.array_length(con.conkey, 1) = 1;

  create temp table merge_plan on commit drop as
  with active as (
    select
      e.id,
      e.name,
      e.short_id,
      e.created_at,
      public.normalize_entity_name(e.name) as norm_key,
      (
        select count(*)
        from public.claims c
        where c.from_entity_id = e.id
           or c.to_entity_id = e.id
      ) as claim_count
    from public.entities e
    where e.review_status <> 'rejected'
      and public.normalize_entity_name(e.name) <> ''
  ),
  sized as (
    select
      active.*,
      count(*) over (partition by active.norm_key) as group_size,
      count(active.short_id) over (partition by active.norm_key) as short_count
    from active
  )
  select
    winner.id as survivor_id,
    other.id as dropped_id,
    winner.name as survivor_name,
    other.name as dropped_name
  from sized winner
  join sized other
    on other.norm_key = winner.norm_key
   and other.id <> winner.id
  where winner.group_size = 2
    and winner.id = (
      select s.id
      from sized s
      where s.norm_key = winner.norm_key
      order by
        case
          when s.short_count = 1 and s.short_id is not null then 0
          when s.short_count = 1 and s.short_id is null then 1
          else 0
        end,
        s.claim_count desc,
        s.created_at asc,
        s.id asc
      limit 1
    );

  create temp table merge_guards (
    nsp name,
    rel name,
    tg name
  ) on commit drop;

  insert into merge_guards (nsp, rel, tg)
  select distinct n.nspname, c.relname, t.tgname
  from pg_catalog.pg_trigger t
  join pg_catalog.pg_class c on c.oid = t.tgrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  join pg_catalog.pg_proc p on p.oid = t.tgfoid
  join pg_catalog.pg_namespace pn on pn.oid = p.pronamespace
  where not t.tgisinternal
    and pn.nspname = 'public'
    and p.proname = 'guard_reviewed_row'
    and (n.nspname, c.relname) in (
      select f.nsp, f.rel from merge_fks f
    );

  perform 1
  from public.entities e
  where e.id in (
    select survivor_id from merge_plan
    union
    select dropped_id from merge_plan
  )
  order by e.id
  for update;

  for guard in select nsp, rel, tg from merge_guards order by nsp, rel, tg loop
    execute format('alter table %I.%I disable trigger %I', guard.nsp, guard.rel, guard.tg);
  end loop;

  begin
    for pair in
      select survivor_id, dropped_id, survivor_name, dropped_name
      from merge_plan
      order by survivor_id, dropped_id
    loop
      kept_name := regexp_replace(btrim(pair.survivor_name), '[[:space:]]+', ' ', 'g');
      alias_text := regexp_replace(btrim(pair.dropped_name), '[[:space:]]+', ' ', 'g');

      if alias_text is distinct from kept_name
         and not exists (
           select 1
           from public.entity_aliases a
           where public.normalize_entity_name(a.alias)
               = public.normalize_entity_name(alias_text)
         )
      then
        insert into public.entity_aliases (entity_id, alias)
        values (pair.survivor_id, alias_text);
      end if;

      delete from public.entity_aliases gone
      where gone.entity_id = pair.dropped_id
        and exists (
          select 1
          from public.entity_aliases kept
          where public.normalize_entity_name(kept.alias)
              = public.normalize_entity_name(gone.alias)
        );

      for fk in select nsp, rel, col from merge_fks loop
        execute format(
          'update %I.%I set %I = $1 where %I = $2',
          fk.nsp, fk.rel, fk.col, fk.col
        )
        using pair.survivor_id, pair.dropped_id;
      end loop;

      for fk in select nsp, rel, col from merge_fks loop
        execute format(
          'select count(*) from %I.%I where %I = $1',
          fk.nsp, fk.rel, fk.col
        )
        into remaining
        using pair.dropped_id;

        if remaining > 0 then
          raise exception 'entity % still referenced by %.%',
            pair.dropped_id, fk.nsp, fk.rel;
        end if;
      end loop;

      delete from public.entities
      where id = pair.dropped_id;

      merged := merged + 1;
    end loop;

    if exists (
      select 1
      from merge_claim_gate g
      join public.claims c on c.id = g.id
      where c.review_status is distinct from g.review_status
         or c.legal_state is distinct from g.legal_state
         or c.body is distinct from g.body
         or c.last_verified_at is distinct from g.last_verified_at
    ) then
      raise exception 'entity merge changed a protected claim column';
    end if;

    if exists (
      select 1
      from merge_source_gate g
      join public.sources s on s.id = g.id
      where s.review_status is distinct from g.review_status
         or s.rights_class is distinct from g.rights_class
         or s.last_verified_at is distinct from g.last_verified_at
    ) then
      raise exception 'entity merge changed a protected source column';
    end if;

    if exists (
      select 1
      from merge_event_gate g
      join public.events e on e.id = g.id
      where e.review_status is distinct from g.review_status
         or e.last_verified_at is distinct from g.last_verified_at
    ) then
      raise exception 'entity merge changed a protected event column';
    end if;
  exception
    when others then
      for guard in select nsp, rel, tg from merge_guards order by nsp, rel, tg loop
        execute format('alter table %I.%I enable trigger %I', guard.nsp, guard.rel, guard.tg);
      end loop;
      raise;
  end;

  for guard in select nsp, rel, tg from merge_guards order by nsp, rel, tg loop
    execute format('alter table %I.%I enable trigger %I', guard.nsp, guard.rel, guard.tg);
  end loop;

  select count(*) into ambiguous
  from (
    select public.normalize_entity_name(e.name) as norm_key
    from public.entities e
    where e.review_status <> 'rejected'
      and public.normalize_entity_name(e.name) <> ''
    group by 1
    having count(*) > 2
  ) keys;

  raise notice 'normalized entity pairs merged: %', merged;
  raise notice 'normalized entity keys with more than two rows left separate: %', ambiguous;

  return merged;
end;
$merge$;

comment on function public.merge_normalized_entity_pairs() is
  'Merges pairs of non-rejected entities that share a normalized name. Keeps the short_id row when exactly one has one, otherwise the row with more claims, then the oldest. Repoints foreign keys, stores the dropped name as an alias, and deletes the dropped row only when nothing still references it. Does not change review_status, legal_state, rights_class, body, or last_verified_at.';

revoke all on function public.merge_normalized_entity_pairs() from public, anon, authenticated, ingest, reviewer;

do $run_merge$
declare
  merged integer;
begin
  merged := public.merge_normalized_entity_pairs();
  raise notice 'entity alias match merged % existing pair(s)', merged;
end
$run_merge$;
