import { currentVersions } from "./claim-rows";
import { dbMessage } from "./db-message";
import { confirmedSuggestionJob, type ConfirmedClaimCandidate } from "./confirmed-suggestions";
import type { SuggestionView } from "./maintenance";
import { createClient } from "./supabase/server";

type SuggestionRecord = {
  id?: string;
  job?: string;
  claim_id?: string | null;
  proposed_value?: string | null;
  reason?: string | null;
  relation_label?: string | null;
  from_entity_name?: string | null;
  to_entity_name?: string | null;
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

export async function loadConfirmedSuggestions(): Promise<{ rows: SuggestionView[]; error: string }> {
  const supabase = await createClient();
  if (!supabase) return { rows: [], error: "The server is not configured." };
  const { data, error } = await supabase.rpc("list_confirmed_relation_suggestions");
  if (error) return { rows: [], error: suggestionError(error) };
  const rows: SuggestionView[] = [];
  for (const item of (data ?? []) as SuggestionRecord[]) {
    if (confirmedSuggestionJob(text(item.job)) !== "relation" || typeof item.id !== "string") continue;
    const claimId = text(item.claim_id);
    if (claimId === "") continue;
    rows.push({
      id: item.id,
      job: "relation",
      entityId: null,
      survivorEntityId: null,
      claimId,
      sourceId: null,
      fieldName: null,
      proposedValue: text(item.proposed_value),
      reason: text(item.reason),
      entityName: "",
      entityKind: "",
      survivorName: "",
      relationLabel: text(item.relation_label),
      fromName: text(item.from_entity_name),
      toName: text(item.to_entity_name),
      sourceTitle: "",
      sourceUrl: "",
    });
  }
  return { rows, error: "" };
}

type ClaimRecord = {
  id?: string;
  claim_key?: string | null;
  version?: number | null;
  relation_label?: string | null;
  review_status?: string | null;
  from_entity_id?: string | null;
  to_entity_id?: string | null;
};

type EntityRecord = {
  id?: string;
  name?: string | null;
};

export async function loadConfirmedClaimCandidates(): Promise<{
  claims: ConfirmedClaimCandidate[];
  error: string;
}> {
  const supabase = await createClient();
  if (!supabase) return { claims: [], error: "The server is not configured." };

  const [claimsResult, entitiesResult] = await Promise.all([
    supabase
      .from("claims")
      .select("id, claim_key, version, relation_label, review_status, from_entity_id, to_entity_id")
      .eq("review_status", "approved")
      .limit(1000),
    supabase.from("entities").select("id, name").neq("review_status", "rejected").limit(1000),
  ]);

  const error = claimsResult.error ?? entitiesResult.error;
  if (error) return { claims: [], error: suggestionError(error) };

  const names = new Map(
    ((entitiesResult.data ?? []) as EntityRecord[])
      .filter((row): row is EntityRecord & { id: string } => typeof row.id === "string")
      .map((row) => [row.id, text(row.name)]),
  );
  const approved = ((claimsResult.data ?? []) as ClaimRecord[])
    .filter((row): row is ClaimRecord & { id: string } => typeof row.id === "string")
    .filter((row) => text(row.review_status) === "approved")
    .map((row) => ({ ...row, claimKey: text(row.claim_key), version: row.version ?? 1 }));
  // An older approved version is history; the database refuses to edit it.
  const claims: ConfirmedClaimCandidate[] = currentVersions(approved)
    .map((row) => ({
      id: row.id,
      relation: text(row.relation_label),
      fromName: names.get(text(row.from_entity_id)) ?? "",
      toName: names.get(text(row.to_entity_id)) ?? "",
      reviewStatus: "approved",
    }));
  return { claims, error: "" };
}
