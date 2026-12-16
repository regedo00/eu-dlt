import {
  claimColumns,
  currentVersions,
  isOpenVersion,
  openVersionAbove,
  replacedByVersion,
  toClaimRow,
  type ClaimListRow,
  type ClaimRecord,
  type VersionRow,
} from "./claim-rows";
import { draftVisit } from "./draft-visit";
import { createClient } from "./supabase/server";

async function loadClaims(
  statuses: string[],
  emptyError: string,
): Promise<{ rows: ClaimListRow[]; error: string }> {
  const supabase = await createClient();
  if (!supabase) return { rows: [], error: "The server is not configured." };
  const { data, error } = await supabase
    .from("claims")
    .select(claimColumns)
    .in("review_status", statuses)
    .order("created_at", { ascending: false });
  if (error) return { rows: [], error: emptyError };

  const rows: ClaimListRow[] = [];
  for (const claim of (data ?? []) as ClaimRecord[]) {
    const row = toClaimRow(claim);
    if (row) rows.push(row);
  }
  return { rows, error: "" };
}

async function loadClaim(
  claimId: string,
  allowed: string[],
  missing: string,
  closed: string,
): Promise<{ row: ClaimListRow | null; error: string; status: string }> {
  const supabase = await createClient();
  if (!supabase) return { row: null, error: "The server is not configured.", status: "" };
  const { data, error } = await supabase
    .from("claims")
    .select(claimColumns)
    .eq("id", claimId)
    .maybeSingle();
  if (error || !data) return { row: null, error: missing, status: "" };
  const claim = data as ClaimRecord;
  if (!allowed.includes(claim.review_status)) {
    return { row: null, error: closed, status: claim.review_status };
  }
  const row = toClaimRow(claim);
  if (!row) return { row: null, error: missing, status: claim.review_status };
  return { row, error: "", status: claim.review_status };
}

export function loadDrafts(): Promise<{ rows: ClaimListRow[]; error: string }> {
  return loadClaims(["draft", "needs_review"], "The draft list could not be loaded.");
}

export async function loadDraft(
  claimId: string,
): Promise<{ row: ClaimListRow | null; error: string; confirmedHref: string }> {
  const loaded = await loadClaim(
    claimId,
    ["draft", "needs_review"],
    "The draft was not found.",
    "This claim is not an open draft.",
  );
  if (loaded.row) return { row: loaded.row, error: "", confirmedHref: "" };
  const visit = draftVisit(loaded.status, claimId);
  if (visit.confirmedHref) return { row: null, error: "", confirmedHref: visit.confirmedHref };
  return { row: null, error: loaded.error, confirmedHref: "" };
}

// The newest approved version of each claim, like claims_current and the map.
export async function loadConfirmed(): Promise<{ rows: ClaimListRow[]; error: string }> {
  const loaded = await loadClaims(["approved"], "The confirmed list could not be loaded.");
  return { rows: currentVersions(loaded.rows), error: loaded.error };
}

export type ReplacedBy = { claimId: string; version: number };

export async function loadConfirmedClaim(
  claimId: string,
): Promise<{
  row: ClaimListRow | null;
  error: string;
  replacedBy: ReplacedBy | null;
  openVersion: { claimId: string; version: number } | null;
}> {
  const loaded = await loadClaim(
    claimId,
    ["approved"],
    "The claim was not found.",
    "This claim is not confirmed.",
  );
  if (!loaded.row || loaded.row.claimKey === "") {
    return { row: loaded.row, error: loaded.error, replacedBy: null, openVersion: null };
  }
  const supabase = await createClient();
  if (!supabase) return { row: loaded.row, error: "", replacedBy: null, openVersion: null };
  const versions = await loadVersions(supabase, [loaded.row.claimKey]);
  const list = versions.get(loaded.row.claimKey) ?? [];
  return {
    row: loaded.row,
    error: "",
    replacedBy: replacedByVersion(loaded.row, list),
    openVersion: openVersionAbove(loaded.row, list),
  };
}

type Supabase = NonNullable<Awaited<ReturnType<typeof createClient>>>;

async function loadVersions(supabase: Supabase, keys: string[]): Promise<Map<string, VersionRow[]>> {
  const byKey = new Map<string, VersionRow[]>();
  if (keys.length === 0) return byKey;
  const { data } = await supabase.from("claims").select("id, claim_key, version, review_status").in("claim_key", keys);
  for (const item of (data ?? []) as { id: string; claim_key: string; version: number; review_status: string }[]) {
    const list = byKey.get(item.claim_key) ?? [];
    list.push({ id: item.id, version: item.version, reviewStatus: item.review_status });
    byKey.set(item.claim_key, list);
  }
  return byKey;
}

// Non-rejected claims that cite any of these sources. Used to group a draft
// with its siblings and to count claims already approved on the same source.
export async function loadClaimsOnSources(sourceIds: string[]): Promise<ClaimListRow[]> {
  const ids = [...new Set(sourceIds.map((id) => id.trim()).filter((id) => id !== ""))];
  if (ids.length === 0) return [];
  const supabase = await createClient();
  if (!supabase) return [];
  const { data: links, error: linkError } = await supabase
    .from("claim_sources")
    .select("claim_id")
    .in("source_id", ids);
  if (linkError || !links) return [];
  const claimIds = [...new Set(links.map((link) => link.claim_id).filter((id): id is string => typeof id === "string"))];
  if (claimIds.length === 0) return [];
  const { data, error } = await supabase
    .from("claims")
    .select(claimColumns)
    .in("id", claimIds)
    .neq("review_status", "rejected");
  if (error || !data) return [];
  return (data as ClaimRecord[])
    .map((claim) => toClaimRow(claim))
    .filter((row): row is ClaimListRow => row !== null);
}

// Approved, current claims with the same from and to entities as the draft.
export async function loadAttachCandidates(draft: ClaimListRow): Promise<ClaimListRow[]> {
  if (draft.fromEntityId === "" || draft.toEntityId === "") return [];
  const supabase = await createClient();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("claims")
    .select(claimColumns)
    .eq("review_status", "approved")
    .eq("from_entity_id", draft.fromEntityId)
    .eq("to_entity_id", draft.toEntityId)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  const rows = (data as ClaimRecord[])
    .map((claim) => toClaimRow(claim))
    .filter((row): row is ClaimListRow => row !== null);
  const keys = [...new Set(rows.map((row) => row.claimKey).filter((key) => key !== ""))];
  const versions = await loadVersions(supabase, keys);
  return rows.filter((row) => row.claimKey === "" || isOpenVersion(row, versions.get(row.claimKey) ?? []));
}
