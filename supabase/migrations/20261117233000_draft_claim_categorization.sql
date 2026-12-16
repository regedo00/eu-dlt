-- Let ingest insert a categorization draft.
--
-- A draft claim may carry a body and a locator. review_status stays draft.
-- last_verified_at stays null. rights_class is unchanged: ingest still cannot
-- set it. This file does not update an existing row, does not approve one,
-- and does not connect to the hosted project.
--
-- The approval branch of guard_reviewed_row is the reviewer's existing path.
-- Ingest cannot set review_status to approved, so ingest cannot reach the
-- last_verified_at assignment in that branch.

create or replace function guard_reviewed_row()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    if old.review_status = 'approved' then
      raise exception 'approved rows are not deleted'
        using errcode = '55000';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.review_status = 'approved' then
    raise exception 'approved rows are not updated'
      using errcode = '55000';
  end if;

  if tg_op = 'INSERT' and new.review_status = 'approved' then
    raise exception 'rows are not inserted as approved'
      using errcode = '55000';
  end if;

  if current_user = 'ingest' then
    if tg_op = 'UPDATE' and old.review_status is distinct from 'draft' then
      raise exception 'ingest can update a row only while its review_status is draft'
        using errcode = '42501';
    end if;

    if new.review_status is distinct from 'draft' then
      raise exception 'ingest cannot set review_status to %', new.review_status
        using errcode = '42501';
    end if;

    if new.last_verified_at is not null
       and (tg_op = 'INSERT' or new.last_verified_at is distinct from old.last_verified_at) then
      raise exception 'ingest cannot set last_verified_at'
        using errcode = '42501';
    end if;

    if tg_table_name = 'sources' then
      if tg_op = 'INSERT' and new.rights_class is not null then
        raise exception 'ingest cannot set rights_class'
          using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and new.rights_class is distinct from old.rights_class then
        raise exception 'ingest cannot set rights_class'
          using errcode = '42501';
      end if;
    elsif tg_table_name = 'claims' then
      -- Insert may set the draft body. A later update may not, so a re-run
      -- cannot overwrite a person's edit.
      if tg_op = 'UPDATE' and new.body is distinct from old.body then
        raise exception 'ingest cannot change body'
          using errcode = '42501';
      end if;
    elsif tg_table_name = 'events' then
      if tg_op = 'INSERT' and new.occurred_at is not null then
        raise exception 'ingest cannot set occurred_at'
          using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and new.occurred_at is distinct from old.occurred_at then
        raise exception 'ingest cannot set occurred_at'
          using errcode = '42501';
      end if;
    end if;
  end if;

  if tg_op = 'UPDATE'
     and new.review_status = 'approved'
     and old.review_status is distinct from 'approved' then
    if old.review_status not in ('draft', 'needs_review') then
      raise exception 'approval requires review_status draft or needs_review'
        using errcode = '55000';
    end if;

    if tg_table_name = 'sources' then
      perform assert_source_approvable(new.rights_class, new.content_hash);
    elsif tg_table_name = 'claims' then
      perform assert_claim_approvable(new.id, new.legal_state, new.body);
    elsif tg_table_name = 'events' then
      perform assert_event_approvable(new.occurred_at, new.source_id);
    else
      raise exception 'approval is not defined for %', tg_table_name
        using errcode = '55000';
    end if;

    -- Transaction time, never a date copied from the draft.
    new.last_verified_at := transaction_timestamp();
  end if;

  return new;
end;
$$;

create or replace function guard_claim_sources()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  claim_status review_status;
begin
  if tg_op = 'DELETE' or tg_op = 'UPDATE' then
    select c.review_status into claim_status
    from claims c
    where c.id = old.claim_id;

    if claim_status = 'approved' then
      raise exception 'claim_sources of an approved claim are not changed'
        using errcode = '55000';
    end if;
  end if;

  if tg_op = 'INSERT' or tg_op = 'UPDATE' then
    select c.review_status into claim_status
    from claims c
    where c.id = new.claim_id;

    if claim_status = 'approved' then
      raise exception 'claim_sources of an approved claim are not changed'
        using errcode = '55000';
    end if;

    if current_user = 'ingest'
       and tg_op = 'UPDATE'
       and new.quote_or_locator is distinct from old.quote_or_locator then
      raise exception 'ingest cannot change quote_or_locator'
        using errcode = '42501';
    end if;

    return new;
  end if;

  return old;
end;
$$;

comment on column claims.body is
  'Categorization may set this on a draft insert. It is a short abstract, not a quotation. A person approves. Ingest cannot change the body later and cannot set last_verified_at.';

comment on column claim_sources.quote_or_locator is
  'Article, heading, or register row. Categorization may set it on a draft insert. It is not a paste of the document.';

drop policy claims_ingest_insert on claims;

create policy claims_ingest_insert on claims
  for insert to ingest
  with check (
    review_status = 'draft'
    and last_verified_at is null
  );

drop policy claim_sources_ingest_insert on claim_sources;

create policy claim_sources_ingest_insert on claim_sources
  for insert to ingest
  with check (
    exists (
      select 1
      from claims c
      where c.id = claim_id
        and c.review_status = 'draft'
        and c.last_verified_at is null
    )
  );

grant insert (body) on claims to ingest;

grant insert (quote_or_locator) on claim_sources to ingest;
