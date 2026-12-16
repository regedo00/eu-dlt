-- Draft maintenance suggestions.
--
-- The model writes a suggestion. Accept is what changes data. Dismiss
-- leaves the data and marks the suggestion dismissed. A model "leave" is
-- not stored.
--
-- Accept does not approve a row and does not set legal_state, review_status,
-- rights_class, or last_verified_at. It does not delete a source or a claim.
-- An approved row is not updated. A merge repoints foreign keys and, only
-- for that repoint, disables claims_review_guard, then enables it again
-- before the function returns. Protected claim columns are checked.
--
-- This file does not connect to the hosted project.

create table public.maintenance_suggestions (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  status text not null default 'open',
  entity_id uuid,
  survivor_entity_id uuid,
  claim_id uuid,
  source_id uuid,
  field_name text,
  proposed_value text not null,
  reason text not null,
  model_id text not null,
  created_at timestamptz not null default now(),
  constraint maintenance_suggestions_job_check check (
    job in ('kind', 'merge', 'relation', 'empty_field')
  ),
  constraint maintenance_suggestions_status_check check (
    status in ('open', 'accepted', 'dismissed')
  ),
  constraint maintenance_suggestions_proposed_not_blank check (
    length(btrim(proposed_value)) > 0
    and length(proposed_value) <= 300
  ),
  constraint maintenance_suggestions_reason_line check (
    length(btrim(reason)) > 0
    and length(reason) <= 200
    and position(E'\n' in reason) = 0
  ),
  constraint maintenance_suggestions_model_not_blank check (
    length(btrim(model_id)) > 0
    and length(model_id) <= 200
  ),
  constraint maintenance_suggestions_field_check check (
    field_name is null
    or field_name in ('publisher', 'title', 'jurisdiction', 'source_type')
  ),
  constraint maintenance_suggestions_shape_check check (
    case job
      when 'kind' then
        entity_id is not null
        and survivor_entity_id is null
        and claim_id is null
        and source_id is null
        and field_name is null
      when 'merge' then
        entity_id is not null
        and survivor_entity_id is not null
        and entity_id <> survivor_entity_id
        and claim_id is null
        and source_id is null
        and field_name is null
      when 'relation' then
        claim_id is not null
        and entity_id is null
        and survivor_entity_id is null
        and source_id is null
        and field_name is null
      when 'empty_field' then
        source_id is not null
        and field_name is not null
        and entity_id is null
        and survivor_entity_id is null
        and claim_id is null
      else false
    end
  )
);

comment on table public.maintenance_suggestions is
  'A proposed maintenance change. Open rows are suggestions only. Accept applies the change. Dismiss leaves the data. Target ids are not foreign keys because a merge deletes the dropped entity and the suggestion keeps the id.';

comment on column public.maintenance_suggestions.job is
  'kind, merge, relation, or empty_field.';

comment on column public.maintenance_suggestions.status is
  'open, accepted, or dismissed.';

comment on column public.maintenance_suggestions.entity_id is
  'Kind: the entity. Merge: the entity to drop.';

comment on column public.maintenance_suggestions.survivor_entity_id is
  'Merge: the entity that keeps the name. The dropped name is stored as an alias.';

comment on column public.maintenance_suggestions.claim_id is
  'Relation: the draft claim.';

comment on column public.maintenance_suggestions.source_id is
  'Empty field: the draft source.';

comment on column public.maintenance_suggestions.field_name is
  'Empty field: publisher, title, jurisdiction, or source_type.';

comment on column public.maintenance_suggestions.proposed_value is
  'The kind, the relation, the field value, or the dropped name. Accept reads the live dropped name for an alias.';

comment on column public.maintenance_suggestions.reason is
  'One short line.';

comment on column public.maintenance_suggestions.model_id is
  'The model id the server sent. Not a value the model chose.';

create unique index maintenance_suggestions_open_target_uidx
  on public.maintenance_suggestions (
    job,
    coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(survivor_entity_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(claim_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(field_name, '')
  )
  where status = 'open';

create index maintenance_suggestions_open_created_idx
  on public.maintenance_suggestions (created_at)
  where status = 'open';

alter table public.maintenance_suggestions enable row level security;

revoke all on table public.maintenance_suggestions from public, anon, authenticated, ingest, reviewer;


create function public.maintenance_names_are_narrower(p_a text, p_b text)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  na text;
  nb text;
begin
  na := public.normalize_entity_name(p_a);
  nb := public.normalize_entity_name(p_b);
  if na is null or nb is null or na = '' or nb = '' then
    return true;
  end if;
  if na = nb then
    return false;
  end if;
  return nb like na || ' %' or na like nb || ' %';
end;
$$;

comment on function public.maintenance_names_are_narrower(text, text) is
  'True when one normalized name only adds words to the other, as a directorate or a qualified body does. Equal names, including a citation suffix that folds away, are not narrower.';

revoke all on function public.maintenance_names_are_narrower(text, text)
  from public, anon, authenticated, ingest, reviewer;


create function public.maintenance_relation_problem(p_value text)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  clean text;
begin
  clean := regexp_replace(btrim(coalesce(p_value, '')), '[[:space:]]+', ' ', 'g');
  if clean = ''
     or length(clean) > 300
     or clean ~ '[.!?;:]'
     or cardinality(regexp_split_to_array(clean, ' ')) > 8
     or cardinality(regexp_split_to_array(clean, ' ')) < 1
     or lower(split_part(clean, ' ', 1)) in (
       'the', 'a', 'an', 'this', 'that', 'these', 'those'
     )
     or substring(clean from 2) ~ '[[:upper:]]'
     or clean ~* '\m(for example|for instance|one example|this example|an example|case study|this case|the case of|this deal|the deal|this transaction|the transaction|the first|minibonds?)\M'
  then
    return 'a draft relation must be a short verb phrase for the document';
  end if;
  return null;
end;
$$;

comment on function public.maintenance_relation_problem(text) is
  'Null when the text is a short verb phrase for a document. The same rule as a draft relation.';

revoke all on function public.maintenance_relation_problem(text)
  from public, anon, authenticated, ingest, reviewer;


create function public.maintenance_field_problem(p_field text, p_value text)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  clean text;
begin
  if p_field is null
     or p_field not in ('publisher', 'title', 'jurisdiction', 'source_type')
  then
    return 'a source field is required';
  end if;

  clean := regexp_replace(btrim(coalesce(p_value, '')), '[[:space:]]+', ' ', 'g');
  if clean = '' or length(clean) > 300 then
    return 'a source field is required';
  end if;

  if p_field = 'title' and (
    lower(clean) in ('untitled', '(none)', 'none')
    or right(clean, 1) in ('.', '!', '?')
  ) then
    return 'a source title must be the document title';
  end if;

  return null;
end;
$$;

comment on function public.maintenance_field_problem(text, text) is
  'Null when an empty publisher, title, jurisdiction, or source_type may be filled with this value.';

revoke all on function public.maintenance_field_problem(text, text)
  from public, anon, authenticated, ingest, reviewer;


create function public.record_maintenance_suggestion(
  p_job text,
  p_entity_id uuid,
  p_survivor_entity_id uuid,
  p_claim_id uuid,
  p_source_id uuid,
  p_field_name text,
  p_proposed_value text,
  p_reason text,
  p_model_id text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  clean_job text;
  clean_field text;
  clean_value text;
  clean_reason text;
  clean_model text;
  existing_id uuid;
  entity_status review_status;
  entity_kind text;
  entity_name text;
  survivor_status review_status;
  survivor_name text;
  claim_status review_status;
  claim_relation text;
  source_status review_status;
  source_value text;
  new_id uuid;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  clean_job := btrim(coalesce(p_job, ''));
  clean_field := nullif(btrim(coalesce(p_field_name, '')), '');
  clean_value := regexp_replace(btrim(coalesce(p_proposed_value, '')), '[[:space:]]+', ' ', 'g');
  clean_reason := regexp_replace(btrim(coalesce(p_reason, '')), '[[:space:]]+', ' ', 'g');
  clean_model := btrim(coalesce(p_model_id, ''));

  if clean_job not in ('kind', 'merge', 'relation', 'empty_field')
     or lower(clean_job) = 'leave'
     or lower(clean_value) = 'leave'
  then
    raise exception 'a suggestion must be a change'
      using errcode = '55000';
  end if;

  if clean_reason = ''
     or length(clean_reason) > 200
     or position(E'\n' in clean_reason) > 0
     or clean_model = ''
     or length(clean_model) > 200
     or clean_value = ''
     or length(clean_value) > 300
  then
    raise exception 'a suggestion reason is one short line'
      using errcode = '55000';
  end if;

  if clean_job = 'kind' then
    if p_entity_id is null
       or p_survivor_entity_id is not null
       or p_claim_id is not null
       or p_source_id is not null
       or clean_field is not null
    then
      raise exception 'a kind suggestion needs one entity'
        using errcode = '55000';
    end if;

    select e.review_status, e.kind, e.name
    into entity_status, entity_kind, entity_name
    from public.entities e
    where e.id = p_entity_id;

    if entity_status is null then
      raise exception 'entity was not found'
        using errcode = 'P0002';
    end if;

    if entity_status = 'approved' then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if entity_status is distinct from 'draft'
       and entity_status is distinct from 'needs_review'
    then
      raise exception 'a rejected entity is not changed'
        using errcode = '55000';
    end if;

    if length(clean_value) > 80
       or clean_value = regexp_replace(btrim(entity_kind), '[[:space:]]+', ' ', 'g')
    then
      raise exception 'a kind suggestion must be a new kind'
        using errcode = '55000';
    end if;
  elsif clean_job = 'merge' then
    if p_entity_id is null
       or p_survivor_entity_id is null
       or p_entity_id = p_survivor_entity_id
       or p_claim_id is not null
       or p_source_id is not null
       or clean_field is not null
    then
      raise exception 'a merge suggestion needs two entities'
        using errcode = '55000';
    end if;

    select e.review_status, e.name
    into entity_status, entity_name
    from public.entities e
    where e.id = p_entity_id;

    select e.review_status, e.name
    into survivor_status, survivor_name
    from public.entities e
    where e.id = p_survivor_entity_id;

    if entity_status is null or survivor_status is null then
      raise exception 'entity was not found'
        using errcode = 'P0002';
    end if;

    if entity_status = 'approved' or survivor_status = 'approved' then
      -- The survivor may be approved: an alias is an insert, and the row
      -- itself is not updated. The dropped entity is deleted, so it cannot
      -- be approved.
      if entity_status = 'approved' then
        raise exception 'an approved entity is not dropped'
          using errcode = '55000';
      end if;
    end if;

    if entity_status = 'rejected' or survivor_status = 'rejected' then
      raise exception 'a rejected entity is not changed'
        using errcode = '55000';
    end if;

    if entity_status not in ('draft', 'needs_review')
       or survivor_status not in ('draft', 'needs_review', 'approved')
    then
      raise exception 'a merge suggestion needs a draft to drop'
        using errcode = '55000';
    end if;

    if public.maintenance_names_are_narrower(entity_name, survivor_name) then
      raise exception 'that merge is not allowed'
        using errcode = '55000';
    end if;
  elsif clean_job = 'relation' then
    if p_claim_id is null
       or p_entity_id is not null
       or p_survivor_entity_id is not null
       or p_source_id is not null
       or clean_field is not null
    then
      raise exception 'a relation suggestion needs one claim'
        using errcode = '55000';
    end if;

    if public.maintenance_relation_problem(clean_value) is not null then
      raise exception 'a draft relation must be a short verb phrase for the document'
        using errcode = '55000';
    end if;

    select c.review_status, c.relation_label
    into claim_status, claim_relation
    from public.claims c
    where c.id = p_claim_id;

    if claim_status is null then
      raise exception 'claim was not found'
        using errcode = 'P0002';
    end if;

    if claim_status = 'approved' then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if claim_status not in ('draft', 'needs_review') then
      raise exception 'a rejected claim is not changed'
        using errcode = '55000';
    end if;

    if regexp_replace(btrim(coalesce(claim_relation, '')), '[[:space:]]+', ' ', 'g')
         = clean_value
    then
      raise exception 'the relation is already set'
        using errcode = '55000';
    end if;
  else
    if p_source_id is null
       or clean_field is null
       or p_entity_id is not null
       or p_survivor_entity_id is not null
       or p_claim_id is not null
    then
      raise exception 'an empty-field suggestion needs one source field'
        using errcode = '55000';
    end if;

    if public.maintenance_field_problem(clean_field, clean_value) is not null then
      raise exception 'a source field is required'
        using errcode = '55000';
    end if;

    select s.review_status,
      case clean_field
        when 'publisher' then s.publisher
        when 'title' then s.title
        when 'jurisdiction' then s.jurisdiction
        when 'source_type' then s.source_type
      end
    into source_status, source_value
    from public.sources s
    where s.id = p_source_id;

    if source_status is null then
      raise exception 'source was not found'
        using errcode = 'P0002';
    end if;

    if source_status = 'approved' then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if source_status not in ('draft', 'needs_review') then
      raise exception 'a rejected source is not changed'
        using errcode = '55000';
    end if;

    if nullif(btrim(coalesce(source_value, '')), '') is not null then
      raise exception 'that field is already set'
        using errcode = '55000';
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'dlt.maintenance_suggestion.' || clean_job || '.'
        || coalesce(p_entity_id::text, '') || '.'
        || coalesce(p_survivor_entity_id::text, '') || '.'
        || coalesce(p_claim_id::text, '') || '.'
        || coalesce(p_source_id::text, '') || '.'
        || coalesce(clean_field, ''),
      0
    )
  );

  select s.id
  into existing_id
  from public.maintenance_suggestions s
  where s.status = 'open'
    and s.job = clean_job
    and s.entity_id is not distinct from case when clean_job in ('kind', 'merge') then p_entity_id else null end
    and s.survivor_entity_id is not distinct from case when clean_job = 'merge' then p_survivor_entity_id else null end
    and s.claim_id is not distinct from case when clean_job = 'relation' then p_claim_id else null end
    and s.source_id is not distinct from case when clean_job = 'empty_field' then p_source_id else null end
    and s.field_name is not distinct from case when clean_job = 'empty_field' then clean_field else null end
  for update;

  if existing_id is not null then
    return null;
  end if;

  begin
    insert into public.maintenance_suggestions (
      job,
      status,
      entity_id,
      survivor_entity_id,
      claim_id,
      source_id,
      field_name,
      proposed_value,
      reason,
      model_id
    )
    values (
      clean_job,
      'open',
      case when clean_job in ('kind', 'merge') then p_entity_id else null end,
      case when clean_job = 'merge' then p_survivor_entity_id else null end,
      case when clean_job = 'relation' then p_claim_id else null end,
      case when clean_job = 'empty_field' then p_source_id else null end,
      case when clean_job = 'empty_field' then clean_field else null end,
      clean_value,
      clean_reason,
      clean_model
    )
    returning id into new_id;
  exception
    when unique_violation then
      return null;
  end;

  return new_id;
end;
$$;

comment on function public.record_maintenance_suggestion(
  text, uuid, uuid, uuid, uuid, text, text, text, text
) is
  'Inserts one open suggestion. A second open suggestion for the same target and job is not inserted. Does not change entities, claims, or sources.';

revoke all on function public.record_maintenance_suggestion(
  text, uuid, uuid, uuid, uuid, text, text, text, text
) from public, anon, authenticated, ingest, reviewer;

grant execute on function public.record_maintenance_suggestion(
  text, uuid, uuid, uuid, uuid, text, text, text, text
) to authenticated;


create function public.accept_maintenance_suggestion(p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  sug public.maintenance_suggestions%rowtype;
  entity_status review_status;
  entity_kind text;
  entity_name text;
  survivor_status review_status;
  survivor_name text;
  clean_kind text;
  clean_relation text;
  clean_value text;
  claim_status review_status;
  claim_relation text;
  snap_legal legal_state;
  snap_body text;
  snap_verified timestamptz;
  snap_rights text;
  source_status review_status;
  source_value text;
  updated_count integer;
  pair_dropped uuid;
  pair_survivor uuid;
  kept_name text;
  alias_text text;
  fk record;
  guard record;
  remaining bigint;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  select *
  into sug
  from public.maintenance_suggestions
  where id = p_id
  for update;

  if not found then
    raise exception 'suggestion was not found'
      using errcode = 'P0002';
  end if;

  if sug.status is distinct from 'open' then
    raise exception 'suggestion is not open'
      using errcode = '55000';
  end if;

  if sug.job = 'kind' then
    clean_kind := regexp_replace(btrim(sug.proposed_value), '[[:space:]]+', ' ', 'g');

    select e.review_status, e.kind
    into entity_status, entity_kind
    from public.entities e
    where e.id = sug.entity_id
    for update;

    if entity_status is null then
      raise exception 'entity was not found'
        using errcode = 'P0002';
    end if;

    if entity_status = 'approved' then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if entity_status not in ('draft', 'needs_review') then
      raise exception 'a rejected entity is not changed'
        using errcode = '55000';
    end if;

    if clean_kind = '' or length(clean_kind) > 80 then
      raise exception 'a kind suggestion must be a new kind'
        using errcode = '55000';
    end if;

    if clean_kind = regexp_replace(btrim(entity_kind), '[[:space:]]+', ' ', 'g') then
      raise exception 'the kind is already set'
        using errcode = '55000';
    end if;

    update public.entities
    set kind = clean_kind
    where id = sug.entity_id
      and review_status in ('draft', 'needs_review');

    get diagnostics updated_count = row_count;
    if updated_count <> 1 then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;
  elsif sug.job = 'merge' then
    pair_dropped := sug.entity_id;
    pair_survivor := sug.survivor_entity_id;

    if pair_dropped is null
       or pair_survivor is null
       or pair_dropped = pair_survivor
    then
      raise exception 'a merge suggestion needs two entities'
        using errcode = '55000';
    end if;

    perform 1
    from public.entities e
    where e.id in (pair_dropped, pair_survivor)
    order by e.id
    for update;

    select e.review_status, e.name
    into entity_status, entity_name
    from public.entities e
    where e.id = pair_dropped;

    select e.review_status, e.name
    into survivor_status, survivor_name
    from public.entities e
    where e.id = pair_survivor;

    if entity_status is null or survivor_status is null then
      raise exception 'entity was not found'
        using errcode = 'P0002';
    end if;

    if entity_status = 'approved' then
      raise exception 'an approved entity is not dropped'
        using errcode = '55000';
    end if;

    if entity_status not in ('draft', 'needs_review')
       or survivor_status not in ('draft', 'needs_review', 'approved')
       or entity_status = 'rejected'
       or survivor_status = 'rejected'
    then
      raise exception 'a rejected entity is not changed'
        using errcode = '55000';
    end if;

    if public.maintenance_names_are_narrower(entity_name, survivor_name) then
      raise exception 'that merge is not allowed'
        using errcode = '55000';
    end if;

    if exists (
      select 1
      from pg_catalog.pg_constraint con
      where con.contype = 'f'
        and con.confrelid = 'public.entities'::regclass
        and pg_catalog.array_length(con.conkey, 1) is distinct from 1
    ) then
      raise exception 'entity merge cannot move a multi-column foreign key'
        using errcode = '55000';
    end if;

    create temp table if not exists merge_claim_gate (
      id uuid,
      review_status review_status,
      legal_state legal_state,
      body text,
      last_verified_at timestamptz,
      relation_label text
    ) on commit drop;

    create temp table if not exists merge_source_gate (
      id uuid,
      review_status review_status,
      rights_class text,
      last_verified_at timestamptz
    ) on commit drop;

    create temp table if not exists merge_event_gate (
      id uuid,
      review_status review_status,
      last_verified_at timestamptz
    ) on commit drop;

    create temp table if not exists merge_survivor_gate (
      id uuid,
      kind text,
      name text,
      review_status review_status,
      description text
    ) on commit drop;

    truncate merge_claim_gate, merge_source_gate, merge_event_gate, merge_survivor_gate;

    insert into merge_claim_gate
    select id, review_status, legal_state, body, last_verified_at, relation_label
    from public.claims;

    insert into merge_source_gate
    select id, review_status, rights_class, last_verified_at
    from public.sources;

    insert into merge_event_gate
    select id, review_status, last_verified_at
    from public.events;

    insert into merge_survivor_gate
    select id, kind, name, review_status, description
    from public.entities
    where id = pair_survivor;

    create temp table if not exists merge_fks (
      nsp name,
      rel name,
      col name
    ) on commit drop;

    truncate merge_fks;

    insert into merge_fks (nsp, rel, col)
    select n.nspname, c.relname, a.attname
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_class c on c.oid = con.conrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a
      on a.attrelid = c.oid
     and a.attnum = con.conkey[1]
    where con.contype = 'f'
      and con.confrelid = 'public.entities'::regclass
      and pg_catalog.array_length(con.conkey, 1) = 1
      and c.relname <> 'maintenance_suggestions';

    create temp table if not exists merge_guards (
      nsp name,
      rel name,
      tg name
    ) on commit drop;

    truncate merge_guards;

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

    kept_name := regexp_replace(btrim(survivor_name), '[[:space:]]+', ' ', 'g');
    alias_text := regexp_replace(btrim(entity_name), '[[:space:]]+', ' ', 'g');

    if alias_text is distinct from kept_name
       and not exists (
         select 1
         from public.entity_aliases a
         where public.normalize_entity_name(a.alias)
             = public.normalize_entity_name(alias_text)
       )
       and not exists (
         select 1
         from public.entities e
         where e.id <> pair_dropped
           and e.id <> pair_survivor
           and e.review_status <> 'rejected'
           and public.normalize_entity_name(e.name)
             = public.normalize_entity_name(alias_text)
       )
    then
      insert into public.entity_aliases (entity_id, alias)
      values (pair_survivor, alias_text);
    elsif exists (
      select 1
      from public.entities e
      where e.id <> pair_dropped
        and e.id <> pair_survivor
        and e.review_status <> 'rejected'
        and public.normalize_entity_name(e.name)
          = public.normalize_entity_name(alias_text)
    ) or exists (
      select 1
      from public.entity_aliases a
      where a.entity_id <> pair_survivor
        and a.entity_id <> pair_dropped
        and public.normalize_entity_name(a.alias)
          = public.normalize_entity_name(alias_text)
    ) then
      raise exception 'that name already belongs to another entity'
        using errcode = '23505';
    end if;

    for guard in select nsp, rel, tg from merge_guards order by nsp, rel, tg loop
      execute format('alter table %I.%I disable trigger %I', guard.nsp, guard.rel, guard.tg);
    end loop;

    begin
      delete from public.entity_aliases gone
      where gone.entity_id = pair_dropped
        and exists (
          select 1
          from public.entity_aliases kept
          where kept.id <> gone.id
            and public.normalize_entity_name(kept.alias)
              = public.normalize_entity_name(gone.alias)
        );

      for fk in select nsp, rel, col from merge_fks loop
        execute format(
          'update %I.%I set %I = $1 where %I = $2',
          fk.nsp, fk.rel, fk.col, fk.col
        )
        using pair_survivor, pair_dropped;
      end loop;

      for fk in select nsp, rel, col from merge_fks loop
        execute format(
          'select count(*) from %I.%I where %I = $1',
          fk.nsp, fk.rel, fk.col
        )
        into remaining
        using pair_dropped;

        if remaining > 0 then
          raise exception 'entity % still referenced by %.%',
            pair_dropped, fk.nsp, fk.rel
            using errcode = '55000';
        end if;
      end loop;

      if exists (
        select 1
        from merge_claim_gate g
        join public.claims c on c.id = g.id
        where c.review_status is distinct from g.review_status
           or c.legal_state is distinct from g.legal_state
           or c.body is distinct from g.body
           or c.last_verified_at is distinct from g.last_verified_at
           or c.relation_label is distinct from g.relation_label
      ) or (select count(*) from public.claims) is distinct from (select count(*) from merge_claim_gate)
      then
        raise exception 'entity merge changed a protected claim column'
          using errcode = '55000';
      end if;

      if exists (
        select 1
        from merge_source_gate g
        join public.sources s on s.id = g.id
        where s.review_status is distinct from g.review_status
           or s.rights_class is distinct from g.rights_class
           or s.last_verified_at is distinct from g.last_verified_at
      ) or (select count(*) from public.sources) is distinct from (select count(*) from merge_source_gate)
      then
        raise exception 'entity merge changed a protected source column'
          using errcode = '55000';
      end if;

      if exists (
        select 1
        from merge_event_gate g
        join public.events e on e.id = g.id
        where e.review_status is distinct from g.review_status
           or e.last_verified_at is distinct from g.last_verified_at
      ) then
        raise exception 'entity merge changed a protected event column'
          using errcode = '55000';
      end if;

      if exists (
        select 1
        from merge_survivor_gate g
        join public.entities e on e.id = g.id
        where e.kind is distinct from g.kind
           or e.name is distinct from g.name
           or e.review_status is distinct from g.review_status
           or e.description is distinct from g.description
      ) then
        raise exception 'entity merge changed the survivor'
          using errcode = '55000';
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

    if (select t.tgenabled from pg_catalog.pg_trigger t where t.tgname = 'claims_review_guard')
         is distinct from 'O'
    then
      raise exception 'claims_review_guard was not restored'
        using errcode = '55000';
    end if;

    delete from public.entities
    where id = pair_dropped
      and review_status in ('draft', 'needs_review');

    get diagnostics updated_count = row_count;
    if updated_count <> 1 then
      raise exception 'an approved entity is not dropped'
        using errcode = '55000';
    end if;

    update public.maintenance_suggestions
    set status = 'dismissed'
    where status = 'open'
      and id <> sug.id
      and (
        entity_id = pair_dropped
        or survivor_entity_id = pair_dropped
      );
  elsif sug.job = 'relation' then
    clean_relation := regexp_replace(btrim(sug.proposed_value), '[[:space:]]+', ' ', 'g');

    if public.maintenance_relation_problem(clean_relation) is not null then
      raise exception 'a draft relation must be a short verb phrase for the document'
        using errcode = '55000';
    end if;

    select c.review_status, c.relation_label, c.legal_state, c.body, c.last_verified_at
    into claim_status, claim_relation, snap_legal, snap_body, snap_verified
    from public.claims c
    where c.id = sug.claim_id
    for update;

    if claim_status is null then
      raise exception 'claim was not found'
        using errcode = 'P0002';
    end if;

    if claim_status = 'approved' then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if claim_status not in ('draft', 'needs_review') then
      raise exception 'a rejected claim is not changed'
        using errcode = '55000';
    end if;

    if regexp_replace(btrim(coalesce(claim_relation, '')), '[[:space:]]+', ' ', 'g')
         = clean_relation
    then
      raise exception 'the relation is already set'
        using errcode = '55000';
    end if;

    update public.claims
    set relation_label = clean_relation
    where id = sug.claim_id
      and review_status in ('draft', 'needs_review');

    get diagnostics updated_count = row_count;
    if updated_count <> 1 then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if exists (
      select 1
      from public.claims c
      where c.id = sug.claim_id
        and (
          c.review_status is distinct from claim_status
          or c.legal_state is distinct from snap_legal
          or c.body is distinct from snap_body
          or c.last_verified_at is distinct from snap_verified
          or c.relation_label is distinct from clean_relation
        )
    ) then
      raise exception 'a relation change touched another claim column'
        using errcode = '55000';
    end if;
  elsif sug.job = 'empty_field' then
    clean_value := regexp_replace(btrim(sug.proposed_value), '[[:space:]]+', ' ', 'g');

    if public.maintenance_field_problem(sug.field_name, clean_value) is not null then
      raise exception 'a source field is required'
        using errcode = '55000';
    end if;

    select s.review_status,
      s.rights_class,
      s.last_verified_at,
      case sug.field_name
        when 'publisher' then s.publisher
        when 'title' then s.title
        when 'jurisdiction' then s.jurisdiction
        when 'source_type' then s.source_type
      end
    into source_status, snap_rights, snap_verified, source_value
    from public.sources s
    where s.id = sug.source_id
    for update;

    if source_status is null then
      raise exception 'source was not found'
        using errcode = 'P0002';
    end if;

    if source_status = 'approved' then
      raise exception 'approved rows are not updated'
        using errcode = '55000';
    end if;

    if source_status not in ('draft', 'needs_review') then
      raise exception 'a rejected source is not changed'
        using errcode = '55000';
    end if;

    if nullif(btrim(coalesce(source_value, '')), '') is not null then
      raise exception 'that field is already set'
        using errcode = '55000';
    end if;

    if sug.field_name = 'publisher' then
      update public.sources
      set publisher = clean_value
      where id = sug.source_id
        and review_status in ('draft', 'needs_review')
        and nullif(btrim(coalesce(publisher, '')), '') is null;
    elsif sug.field_name = 'title' then
      update public.sources
      set title = clean_value
      where id = sug.source_id
        and review_status in ('draft', 'needs_review')
        and nullif(btrim(coalesce(title, '')), '') is null;
    elsif sug.field_name = 'jurisdiction' then
      update public.sources
      set jurisdiction = clean_value
      where id = sug.source_id
        and review_status in ('draft', 'needs_review')
        and nullif(btrim(coalesce(jurisdiction, '')), '') is null;
    elsif sug.field_name = 'source_type' then
      update public.sources
      set source_type = clean_value
      where id = sug.source_id
        and review_status in ('draft', 'needs_review')
        and nullif(btrim(coalesce(source_type, '')), '') is null;
    else
      raise exception 'a source field is required'
        using errcode = '55000';
    end if;

    get diagnostics updated_count = row_count;
    if updated_count <> 1 then
      raise exception 'that field is already set'
        using errcode = '55000';
    end if;

    if exists (
      select 1
      from public.sources s
      where s.id = sug.source_id
        and (
          s.review_status is distinct from source_status
          or s.rights_class is distinct from snap_rights
          or s.last_verified_at is distinct from snap_verified
        )
    ) then
      raise exception 'an empty field change touched a protected source column'
        using errcode = '55000';
    end if;
  else
    raise exception 'a suggestion must be a change'
      using errcode = '55000';
  end if;

  update public.maintenance_suggestions
  set status = 'accepted'
  where id = sug.id
    and status = 'open';
end;
$$;

comment on function public.accept_maintenance_suggestion(uuid) is
  'Applies one open suggestion. Kind sets entities.kind. Merge stores the dropped name as an alias, repoints foreign keys, and deletes the dropped draft entity. Relation sets relation_label. Empty field fills one blank publisher, title, jurisdiction, or source_type. Does not approve and does not set legal_state, review_status, rights_class, or last_verified_at.';

revoke all on function public.accept_maintenance_suggestion(uuid)
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.accept_maintenance_suggestion(uuid) to authenticated;


create function public.accept_maintenance_suggestions(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  wanted uuid;
  applied integer := 0;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;

  if exists (
    select 1
    from unnest(p_ids) as item (id)
    where item.id is null
       or not exists (
         select 1
         from public.maintenance_suggestions s
         where s.id = item.id
           and s.status = 'open'
       )
  ) then
    raise exception 'suggestion is not open'
      using errcode = '55000';
  end if;

  for wanted in
    select s.id
    from public.maintenance_suggestions s
    where s.id in (select distinct item.id from unnest(p_ids) as item (id))
      and s.status = 'open'
    order by
      case s.job
        when 'empty_field' then 1
        when 'relation' then 2
        when 'kind' then 3
        when 'merge' then 4
        else 5
      end,
      s.id
  loop
    perform public.accept_maintenance_suggestion(wanted);
    applied := applied + 1;
  end loop;

  return applied;
end;
$$;

comment on function public.accept_maintenance_suggestions(uuid[]) is
  'Accepts each open suggestion in the list, in one transaction. The caller chooses the ids. Kind, relation, and empty field run before merge.';

revoke all on function public.accept_maintenance_suggestions(uuid[])
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.accept_maintenance_suggestions(uuid[]) to authenticated;


create function public.dismiss_maintenance_suggestion(p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  updated_count integer;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  update public.maintenance_suggestions
  set status = 'dismissed'
  where id = p_id
    and status = 'open';

  get diagnostics updated_count = row_count;
  if updated_count <> 1 then
    raise exception 'suggestion is not open'
      using errcode = '55000';
  end if;
end;
$$;

comment on function public.dismiss_maintenance_suggestion(uuid) is
  'Marks one open suggestion dismissed. Does not change entities, claims, or sources.';

revoke all on function public.dismiss_maintenance_suggestion(uuid)
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.dismiss_maintenance_suggestion(uuid) to authenticated;


create function public.list_maintenance_suggestions()
returns table (
  id uuid,
  job text,
  status text,
  entity_id uuid,
  survivor_entity_id uuid,
  claim_id uuid,
  source_id uuid,
  field_name text,
  proposed_value text,
  reason text,
  model_id text,
  created_at timestamptz,
  entity_name text,
  entity_kind text,
  survivor_name text,
  relation_label text,
  from_entity_name text,
  to_entity_name text,
  source_title text,
  source_url text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  return query
  select
    s.id,
    s.job,
    s.status,
    s.entity_id,
    s.survivor_entity_id,
    s.claim_id,
    s.source_id,
    s.field_name,
    s.proposed_value,
    s.reason,
    s.model_id,
    s.created_at,
    e.name,
    e.kind,
    survivor.name,
    c.relation_label,
    from_entity.name,
    to_entity.name,
    src.title,
    src.url
  from public.maintenance_suggestions s
  left join public.entities e on e.id = s.entity_id
  left join public.entities survivor on survivor.id = s.survivor_entity_id
  left join public.claims c on c.id = s.claim_id
  left join public.entities from_entity on from_entity.id = c.from_entity_id
  left join public.entities to_entity on to_entity.id = c.to_entity_id
  left join public.sources src on src.id = s.source_id
  where s.status = 'open'
  order by s.created_at, s.id;
end;
$$;

comment on function public.list_maintenance_suggestions() is
  'Open suggestions for a console admin, with the names used on the row.';

revoke all on function public.list_maintenance_suggestions()
  from public, anon, authenticated, ingest, reviewer;

grant execute on function public.list_maintenance_suggestions() to authenticated;
