-- Let the console edit an entity that sits on an approved claim.
--
-- The Entities tab lists parties of approved claims, including rows whose
-- own review_status is still draft. This function edits name, kind, and
-- description for an approved entity, or for a draft or needs_review entity
-- that is from_entity_id or to_entity_id on an approved claim. It does not
-- change review_status, legal_state, rights_class, or last_verified_at.
-- guard_reviewed_row is disabled only when that guard refuses an approved
-- write, and it is enabled again before the protected-column check.
--
-- This file does not connect to the hosted project.

create or replace function public.admin_edit_confirmed(
  p_target text,
  p_id uuid,
  p_name text default null,
  p_kind text default null,
  p_description text default null,
  p_relation text default null,
  p_publisher text default null,
  p_title text default null,
  p_jurisdiction text default null,
  p_source_type text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target text;
  clean_name text;
  clean_kind text;
  clean_description text;
  clean_relation text;
  clean_publisher text;
  clean_title text;
  clean_jurisdiction text;
  clean_source_type text;
  norm_key text;
  problem text;
  updated_count integer := 0;
  guard_table text := null;
  guard_names text[] := array[]::text[];
  guard_name text;
  before_entity public.entities%rowtype;
  after_entity public.entities%rowtype;
  before_claim public.claims%rowtype;
  after_claim public.claims%rowtype;
  before_source public.sources%rowtype;
  after_source public.sources%rowtype;
begin
  if not console.is_console_admin() then
    raise exception 'admin role required'
      using errcode = '42501';
  end if;

  target := btrim(coalesce(p_target, ''));

  if target = 'entity' then
    select *
    into before_entity
    from public.entities
    where id = p_id
    for update;

    if not found then
      raise exception 'entity was not found'
        using errcode = 'P0002';
    end if;

    if before_entity.review_status = 'rejected'
       or (
         before_entity.review_status is distinct from 'approved'
         and not exists (
           select 1
           from public.claims c
           where c.review_status = 'approved'
             and (c.from_entity_id = p_id or c.to_entity_id = p_id)
         )
       )
    then
      raise exception 'the row is not confirmed'
        using errcode = '55000';
    end if;

    clean_name := regexp_replace(btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g');
    clean_kind := regexp_replace(btrim(coalesce(p_kind, '')), '[[:space:]]+', ' ', 'g');
    clean_description := nullif(
      regexp_replace(btrim(coalesce(p_description, '')), '[[:space:]]+', ' ', 'g'),
      ''
    );

    if clean_name = '' then
      raise exception 'an entity name is required'
        using errcode = '55000';
    end if;

    if length(clean_name) > 200 then
      raise exception 'an entity name is too long'
        using errcode = '55000';
    end if;

    if lower(clean_name) in (
         'untitled', 'unknown', 'n/a', 'na', 'none', 'null', 'example', 'tbd',
         'entity', 'publisher', 'subject'
       )
       or right(clean_name, 1) in ('.', '!', '?')
       or cardinality(regexp_split_to_array(clean_name, ' ')) > 12
    then
      raise exception 'an entity name is required'
        using errcode = '55000';
    end if;

    norm_key := public.normalize_entity_name(clean_name);
    if norm_key is null or norm_key = '' then
      raise exception 'an entity name is required'
        using errcode = '55000';
    end if;

    if clean_kind = ''
       or length(clean_kind) > 80
       or right(clean_kind, 1) in ('.', '!', '?')
    then
      raise exception 'an entity kind is required'
        using errcode = '55000';
    end if;

    if exists (
      select 1
      from public.entities e
      where e.id <> p_id
        and e.review_status <> 'rejected'
        and public.normalize_entity_name(e.name) = norm_key
    ) or exists (
      select 1
      from public.entity_aliases a
      join public.entities e on e.id = a.entity_id
      where e.id <> p_id
        and e.review_status <> 'rejected'
        and public.normalize_entity_name(a.alias) = norm_key
    ) then
      raise exception 'that name already belongs to another entity'
        using errcode = '55000';
    end if;

    begin
      update public.entities
      set name = clean_name,
          kind = clean_kind,
          description = clean_description
      where id = p_id
        and review_status is not distinct from before_entity.review_status;

      get diagnostics updated_count = row_count;
    exception
      when sqlstate '55000' then
        if sqlerrm is distinct from 'approved rows are not updated' then
          raise;
        end if;

        select coalesce(array_agg(t.tgname order by t.tgname), array[]::text[])
        into guard_names
        from pg_catalog.pg_trigger t
        join pg_catalog.pg_class c on c.oid = t.tgrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        join pg_catalog.pg_proc p on p.oid = t.tgfoid
        join pg_catalog.pg_namespace pn on pn.oid = p.pronamespace
        where not t.tgisinternal
          and n.nspname = 'public'
          and pn.nspname = 'public'
          and p.proname = 'guard_reviewed_row'
          and c.relname = 'entities';

        if coalesce(cardinality(guard_names), 0) = 0 then
          raise;
        end if;

        guard_table := 'entities';
        foreach guard_name in array guard_names loop
          execute format('alter table public.entities disable trigger %I', guard_name);
        end loop;

        update public.entities
        set name = clean_name,
            kind = clean_kind,
            description = clean_description
        where id = p_id
          and review_status is not distinct from before_entity.review_status;

        get diagnostics updated_count = row_count;
    end;
  elsif target = 'claim' then
    select *
    into before_claim
    from public.claims
    where id = p_id
    for update;

    if not found then
      raise exception 'claim was not found'
        using errcode = 'P0002';
    end if;

    if before_claim.review_status is distinct from 'approved' then
      raise exception 'the row is not confirmed'
        using errcode = '55000';
    end if;

    clean_relation := regexp_replace(btrim(coalesce(p_relation, '')), '[[:space:]]+', ' ', 'g');
    if public.maintenance_relation_problem(clean_relation) is not null then
      raise exception 'a draft relation must be a short verb phrase for the document'
        using errcode = '55000';
    end if;

    begin
      update public.claims
      set relation_label = clean_relation
      where id = p_id
        and review_status = 'approved';

      get diagnostics updated_count = row_count;
    exception
      when sqlstate '55000' then
        if sqlerrm is distinct from 'approved rows are not updated' then
          raise;
        end if;

        select coalesce(array_agg(t.tgname order by t.tgname), array[]::text[])
        into guard_names
        from pg_catalog.pg_trigger t
        join pg_catalog.pg_class c on c.oid = t.tgrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        join pg_catalog.pg_proc p on p.oid = t.tgfoid
        join pg_catalog.pg_namespace pn on pn.oid = p.pronamespace
        where not t.tgisinternal
          and n.nspname = 'public'
          and pn.nspname = 'public'
          and p.proname = 'guard_reviewed_row'
          and c.relname = 'claims';

        if coalesce(cardinality(guard_names), 0) = 0 then
          raise;
        end if;

        guard_table := 'claims';
        foreach guard_name in array guard_names loop
          execute format('alter table public.claims disable trigger %I', guard_name);
        end loop;

        update public.claims
        set relation_label = clean_relation
        where id = p_id
          and review_status = 'approved';

        get diagnostics updated_count = row_count;
    end;
  elsif target = 'source' then
    select *
    into before_source
    from public.sources
    where id = p_id
    for update;

    if not found then
      raise exception 'source was not found'
        using errcode = 'P0002';
    end if;

    if before_source.review_status is distinct from 'approved' then
      raise exception 'the row is not confirmed'
        using errcode = '55000';
    end if;

    clean_publisher := regexp_replace(btrim(coalesce(p_publisher, '')), '[[:space:]]+', ' ', 'g');
    clean_title := regexp_replace(btrim(coalesce(p_title, '')), '[[:space:]]+', ' ', 'g');
    clean_jurisdiction := regexp_replace(btrim(coalesce(p_jurisdiction, '')), '[[:space:]]+', ' ', 'g');
    clean_source_type := regexp_replace(btrim(coalesce(p_source_type, '')), '[[:space:]]+', ' ', 'g');

    problem := public.maintenance_field_problem('publisher', clean_publisher);
    if problem is not null then
      raise exception 'a source field is required'
        using errcode = '55000';
    end if;

    problem := public.maintenance_field_problem('jurisdiction', clean_jurisdiction);
    if problem is not null then
      raise exception 'a source field is required'
        using errcode = '55000';
    end if;

    problem := public.maintenance_field_problem('source_type', clean_source_type);
    if problem is not null then
      raise exception 'a source field is required'
        using errcode = '55000';
    end if;

    problem := public.maintenance_field_problem('title', clean_title);
    if problem is not null
       or clean_title ~* '\m(for example|for instance|one example|this example|an example|case study|this case|the case of|this deal|the deal|this transaction|the transaction|the first|minibonds?)\M'
       or (
         cardinality(regexp_split_to_array(clean_title, ' ')) >= 12
         and clean_title ~* '\m(structured|issued|announced|completed|arranged|launched|tokenised|tokenized)\M'
       )
    then
      if problem = 'a source field is required' then
        raise exception 'a source field is required'
          using errcode = '55000';
      end if;
      raise exception 'a source title must be the document title'
        using errcode = '55000';
    end if;

    begin
      update public.sources
      set publisher = clean_publisher,
          title = clean_title,
          jurisdiction = clean_jurisdiction,
          source_type = clean_source_type
      where id = p_id
        and review_status = 'approved';

      get diagnostics updated_count = row_count;
    exception
      when sqlstate '55000' then
        if sqlerrm is distinct from 'approved rows are not updated' then
          raise;
        end if;

        select coalesce(array_agg(t.tgname order by t.tgname), array[]::text[])
        into guard_names
        from pg_catalog.pg_trigger t
        join pg_catalog.pg_class c on c.oid = t.tgrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        join pg_catalog.pg_proc p on p.oid = t.tgfoid
        join pg_catalog.pg_namespace pn on pn.oid = p.pronamespace
        where not t.tgisinternal
          and n.nspname = 'public'
          and pn.nspname = 'public'
          and p.proname = 'guard_reviewed_row'
          and c.relname = 'sources';

        if coalesce(cardinality(guard_names), 0) = 0 then
          raise;
        end if;

        guard_table := 'sources';
        foreach guard_name in array guard_names loop
          execute format('alter table public.sources disable trigger %I', guard_name);
        end loop;

        update public.sources
        set publisher = clean_publisher,
            title = clean_title,
            jurisdiction = clean_jurisdiction,
            source_type = clean_source_type
        where id = p_id
          and review_status = 'approved';

        get diagnostics updated_count = row_count;
    end;
  else
    raise exception 'a confirmed edit needs an entity, a claim, or a source'
      using errcode = '55000';
  end if;

  if updated_count <> 1 then
    raise exception 'the row is not confirmed'
      using errcode = '55000';
  end if;

  if guard_table is not null then
    foreach guard_name in array guard_names loop
      execute format('alter table public.%I enable trigger %I', guard_table, guard_name);
    end loop;

    if exists (
      select 1
      from pg_catalog.pg_trigger t
      join pg_catalog.pg_class c on c.oid = t.tgrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname = guard_table
        and t.tgname = any (guard_names)
        and t.tgenabled is distinct from 'O'
    ) then
      raise exception 'a review guard was not restored'
        using errcode = '55000';
    end if;

    guard_table := null;
    guard_names := array[]::text[];
  end if;

  if target = 'entity' then
    before_entity.name := clean_name;
    before_entity.kind := clean_kind;
    before_entity.description := clean_description;

    select *
    into after_entity
    from public.entities
    where id = p_id;

    if after_entity is distinct from before_entity then
      raise exception 'the edit changed a protected column'
        using errcode = '55000';
    end if;
  elsif target = 'claim' then
    before_claim.relation_label := clean_relation;

    select *
    into after_claim
    from public.claims
    where id = p_id;

    if after_claim is distinct from before_claim then
      raise exception 'the edit changed a protected column'
        using errcode = '55000';
    end if;
  else
    before_source.publisher := clean_publisher;
    before_source.title := clean_title;
    before_source.jurisdiction := clean_jurisdiction;
    before_source.source_type := clean_source_type;

    select *
    into after_source
    from public.sources
    where id = p_id;

    if after_source is distinct from before_source then
      raise exception 'the edit changed a protected column'
        using errcode = '55000';
    end if;
  end if;

  if (select t.tgenabled from pg_catalog.pg_trigger t where t.tgname = 'claims_review_guard')
       is distinct from 'O'
     or (select t.tgenabled from pg_catalog.pg_trigger t where t.tgname = 'sources_review_guard')
       is distinct from 'O'
     or (select t.tgenabled from pg_catalog.pg_trigger t where t.tgname = 'events_review_guard')
       is distinct from 'O'
  then
    raise exception 'a review guard was not restored'
      using errcode = '55000';
  end if;
exception
  when others then
    if guard_table is not null then
      foreach guard_name in array guard_names loop
        execute format('alter table public.%I enable trigger %I', guard_table, guard_name);
      end loop;
    end if;
    raise;
end;
$$;

comment on function public.admin_edit_confirmed(
  text, uuid, text, text, text, text, text, text, text, text
) is
  'Updates one confirmed entity, claim, or source from the console. An entity is confirmed when it is approved or when it is an end of an approved claim. Entity columns are name, kind, and description. The claim column is relation_label. Source columns are publisher, title, jurisdiction, and source_type. Does not change review_status, legal_state, rights_class, or last_verified_at. Disables a review guard only when that guard refuses the write, then enables it again.';

revoke all on function public.admin_edit_confirmed(
  text, uuid, text, text, text, text, text, text, text, text
) from public, anon, authenticated, ingest, reviewer;

grant execute on function public.admin_edit_confirmed(
  text, uuid, text, text, text, text, text, text, text, text
) to authenticated;
