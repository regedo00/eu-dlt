-- A hot-article relation may contain an acronym in any form: DLT-based,
-- EU-wide, CSDs, ECB's, or MiCA. It may not repeat the publisher or the
-- subject. The same rule is public.draft_relation_problem and the app check.
-- Does not connect to the hosted project. Does not set review_status,
-- rights_class, or last_verified_at.

create function public.draft_relation_problem(
  p_relation text,
  p_publisher text,
  p_subject text
)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $problem$
declare
  clean text;
  words text[];
  word text;
  party text;
  party_norm text;
  rel_tokens text[] := '{}';
  rel_words text[] := '{}';
  folded text;
  token text;
  party_tokens text[];
  i int;
  j int;
  matched boolean;
  found text[];
begin
  if p_relation is null then
    return null;
  end if;

  clean := regexp_replace(btrim(p_relation), '[[:space:]]+', ' ', 'g');
  if clean = '' then
    return null;
  end if;

  words := regexp_split_to_array(clean, ' ');
  if length(clean) > 300 then
    return words[1];
  end if;

  foreach word in array words loop
    if word ~ '[.!?;:]' then
      return word;
    end if;
  end loop;

  if lower(words[1]) in ('the', 'a', 'an', 'this', 'that', 'these', 'those') then
    return words[1];
  end if;

  found := regexp_match(
    clean,
    '\m(for example|for instance|one example|this example|an example|case study|this case|the case of|this deal|the deal|this transaction|the transaction|the first|minibonds?)\M',
    'i'
  );
  if found is not null then
    return split_part(found[1], ' ', 1);
  end if;

  if cardinality(words) > 8 then
    return words[9];
  end if;

  foreach word in array words loop
    folded := public.normalize_entity_name(word);
    if folded is null or folded = '' then
      continue;
    end if;
    foreach token in array regexp_split_to_array(folded, ' ') loop
      if token <> '' then
        rel_tokens := rel_tokens || token;
        rel_words := rel_words || word;
      end if;
    end loop;
  end loop;

  foreach party in array array[p_publisher, p_subject] loop
    party_norm := public.normalize_entity_name(party);
    if party_norm is null or party_norm = '' then
      continue;
    end if;
    party_tokens := regexp_split_to_array(party_norm, ' ');
    for i in 1 .. cardinality(rel_tokens) - cardinality(party_tokens) + 1 loop
      matched := true;
      for j in 1 .. cardinality(party_tokens) loop
        if rel_tokens[i + j - 1] is distinct from party_tokens[j] then
          matched := false;
          exit;
        end if;
      end loop;
      if matched then
        return rel_words[i];
      end if;
    end loop;
  end loop;

  return null;
end;
$problem$;

comment on function public.draft_relation_problem(text, text, text) is
  'The word that keeps a draft relation from being saved, or null when the relation is a short verb phrase that does not repeat the publisher or the subject. Acronyms may be hyphenated, plural, possessive, or mixed case.';

revoke all on function public.draft_relation_problem(text, text, text) from public;
grant execute on function public.draft_relation_problem(text, text, text) to authenticated;
revoke all on function public.draft_relation_problem(text, text, text) from anon, ingest, reviewer;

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
  relation_problem text;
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

  relation_problem := public.draft_relation_problem(clean_relation, clean_from, clean_to);
  if relation_problem is not null then
    raise exception 'The word "%" cannot be in the relation. Nothing was saved.', relation_problem
      using errcode = '55000';
  end if;

  if clean_relation = '' then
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
