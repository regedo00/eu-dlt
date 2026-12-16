import { dbMessage } from "./db-message";
import {
  parseSuggestionJob,
  type Candidates,
  type ClaimCandidate,
  type EntityCandidate,
  type SourceCandidate,
  type SuggestionJob,
  type SuggestionView,
} from "./maintenance";
import { createClient } from "./supabase/server";

type SuggestionRecord = {
  id?: string;
  job?: string;
  entity_id?: string | null;
  survivor_entity_id?: string | null;
  claim_id?: string | null;
  source_id?: string | null;
  field_name?: string | null;
  proposed_value?: string | null;
  reason?: string | null;
  entity_name?: string | null;
  entity_kind?: string | null;
  survivor_name?: string | null;
  relation_label?: string | null;
  from_entity_name?: string | null;
  to_entity_name?: string | null;
  source_title?: string | null;
  source_url?: string | null;
};

function text(value: string | null | undefined): string {
  return typeof value === "string" ? value : "";
}

function suggestionError(error: { code?: string; message?: string } | null): string {
  if (!error) return "";
  if (error.code === "PGRST202" || /schema cache/i.test(error.message ?? "")) {
    return "Suggestions are not available yet.";
  }
  return dbMessage(error, "The suggestions were not loaded.");
}

export async function loadSuggestionRows(): Promise<{ rows: SuggestionView[]; error: string }> {
  const supabase = await createClient();
  if (!supabase) return { rows: [], error: "The server is not configured." };
  const { data, error } = await supabase.rpc("list_maintenance_suggestions");
  if (error) return { rows: [], error: suggestionError(error) };
  const rows: SuggestionView[] = [];
  for (const item of (data ?? []) as SuggestionRecord[]) {
    const job = parseSuggestionJob(text(item.job));
    if (job === "" || typeof item.id !== "string") continue;
    const field = text(item.field_name);
    rows.push({
      id: item.id,
      job,
      entityId: text(item.entity_id) || null,
      survivorEntityId: text(item.survivor_entity_id) || null,
      claimId: text(item.claim_id) || null,
      sourceId: text(item.source_id) || null,
      fieldName:
        field === "publisher" || field === "title" || field === "jurisdiction" || field === "source_type"
          ? field
          : null,
      proposedValue: text(item.proposed_value),
      reason: text(item.reason),
      entityName: text(item.entity_name),
      entityKind: text(item.entity_kind),
      survivorName: text(item.survivor_name),
      relationLabel: text(item.relation_label),
      fromName: text(item.from_entity_name),
      toName: text(item.to_entity_name),
      sourceTitle: text(item.source_title),
      sourceUrl: text(item.source_url),
    });
  }
  return { rows, error: "" };
}

type EntityRecord = {
  id?: string;
  name?: string | null;
  kind?: string | null;
  review_status?: string | null;
};

type ClaimRecord = {
  id?: string;
  relation_label?: string | null;
  review_status?: string | null;
  from_entity_id?: string | null;
  to_entity_id?: string | null;
};

type SourceRecord = {
  id?: string;
  title?: string | null;
  url?: string | null;
  publisher?: string | null;
  jurisdiction?: string | null;
  source_type?: string | null;
  review_status?: string | null;
};

export async function loadMaintenanceCandidates(): Promise<{
  candidates: Candidates;
  error: string;
}> {
  const empty: Candidates = { entities: [], claims: [], sources: [] };
  const supabase = await createClient();
  if (!supabase) return { candidates: empty, error: "The server is not configured." };

  const [entitiesResult, claimsResult, sourcesResult] = await Promise.all([
    supabase
      .from("entities")
      .select("id, name, kind, review_status")
      .neq("review_status", "rejected")
      .limit(1000),
    supabase
      .from("claims")
      .select("id, relation_label, review_status, from_entity_id, to_entity_id")
      .in("review_status", ["draft", "needs_review"])
      .limit(1000),
    supabase
      .from("sources")
      .select("id, title, url, publisher, jurisdiction, source_type, review_status")
      .in("review_status", ["draft", "needs_review"])
      .limit(1000),
  ]);

  const error = entitiesResult.error ?? claimsResult.error ?? sourcesResult.error;
  if (error) return { candidates: empty, error: suggestionError(error) };

  const entities: EntityCandidate[] = ((entitiesResult.data ?? []) as EntityRecord[])
    .filter((row): row is EntityRecord & { id: string } => typeof row.id === "string")
    .map((row) => ({
      id: row.id,
      name: text(row.name),
      kind: text(row.kind),
      reviewStatus: text(row.review_status),
    }));
  const names = new Map(entities.map((row) => [row.id, row.name]));
  const claims: ClaimCandidate[] = ((claimsResult.data ?? []) as ClaimRecord[])
    .filter((row): row is ClaimRecord & { id: string } => typeof row.id === "string")
    .map((row) => ({
      id: row.id,
      relation: text(row.relation_label),
      fromName: names.get(text(row.from_entity_id)) ?? "",
      toName: names.get(text(row.to_entity_id)) ?? "",
      reviewStatus: text(row.review_status),
    }));
  const sources: SourceCandidate[] = ((sourcesResult.data ?? []) as SourceRecord[])
    .filter((row): row is SourceRecord & { id: string } => typeof row.id === "string")
    .map((row) => ({
      id: row.id,
      title: text(row.title),
      url: text(row.url),
      publisher: text(row.publisher),
      jurisdiction: text(row.jurisdiction),
      sourceType: text(row.source_type),
      reviewStatus: text(row.review_status),
    }));
  return { candidates: { entities, claims, sources }, error: "" };
}

export function suggestionJobFrom(value: string): SuggestionJob | "" {
  return parseSuggestionJob(value);
}
