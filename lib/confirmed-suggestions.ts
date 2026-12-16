// Relation suggestions for approved claims. The model proposes. Accept writes
// the label. This module does not call the network. The server passes fetch.

import type { GatewayPrompt } from "./prompts";
import {
  DEFAULT_GATEWAY_MODEL,
  GATEWAY_CHAT_URL,
  gatewayCompletion,
  gatewayModel,
  messageContent,
  oneLine,
  gatewayClientError,
  postGateway,
  relationPhraseProblem,
  suggestionDocument,
} from "./maintenance";

export { DEFAULT_GATEWAY_MODEL, GATEWAY_CHAT_URL, gatewayModel, postGateway };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type ConfirmedClaimCandidate = {
  id: string;
  relation: string;
  fromName: string;
  toName: string;
  reviewStatus: string;
};

export type ConfirmedRelationDraft = {
  claimId: string;
  proposedValue: string;
  reason: string;
};

export function confirmedSuggestionJob(value: string): "relation" | "" {
  return value.trim() === "relation" ? "relation" : "";
}

export function filterConfirmedSuggestions<T extends { job: string }>(rows: T[], job: string): T[] {
  if (confirmedSuggestionJob(job) === "") return rows;
  return rows.filter((row) => row.job === "relation");
}

export function confirmedAcceptIds(rows: { id: string; job: string }[], job: string): string[] {
  return filterConfirmedSuggestions(rows, job).map((row) => row.id);
}

// The claim, when it is a current approved candidate. An old version is not
// in the candidates, so nothing is run for it.
export function singleClaimCandidates(
  claims: ConfirmedClaimCandidate[],
  claimId: string,
): ConfirmedClaimCandidate[] {
  return claims.filter((row) => row.id === claimId && row.reviewStatus === "approved");
}

export function acceptFailureNotice(message: string | undefined): string {
  return (message ?? "").includes("old version of the claim") ? "suggestion-old-version" : "suggestion-failed";
}

// Bulk accept returns how many suggestions were applied. A smaller count
// means the rest point at an old version and were left open.
export function bulkAcceptNotice(
  sent: number,
  accepted: number,
): "suggestions-accepted" | "suggestions-some-old" {
  return accepted < sent ? "suggestions-some-old" : "suggestions-accepted";
}

// One accepted suggestion is singular. None accepted is not a success.
export function bulkAcceptSomeOldNotice(
  accepted: number,
  leftOpen: number,
): { tone: "ok" | "error"; text: string } {
  const acceptedText =
    accepted === 1 ? "1 suggestion was accepted" : `${accepted} suggestions were accepted`;
  return {
    tone: accepted === 0 ? "error" : "ok",
    text: `${acceptedText}. ${leftOpen} are for an old version of a claim and were left open. Dismiss them, and run a suggestion from the current version.`,
  };
}

export function confirmedSuggestionsPath(job: string, notice = ""): string {
  const params = new URLSearchParams();
  params.set("tab", "suggestions");
  if (confirmedSuggestionJob(job) === "relation") params.set("job", "relation");
  if (notice !== "") params.set("notice", notice);
  const query = params.toString();
  return query === "" ? "/confirmed" : `/confirmed?${query}`;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function uuidOf(value: unknown): string | null {
  const text = textOf(value).trim();
  return UUID_RE.test(text) ? text : null;
}

function isLeave(value: string): boolean {
  return value.trim().toLowerCase() === "leave";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function draftFromItem(item: unknown): ConfirmedRelationDraft | null {
  const record = asRecord(item);
  if (!record) return null;
  const action = textOf(record.action);
  const jobText = textOf(record.job).trim().toLowerCase();
  if (isLeave(action) || isLeave(jobText)) return null;
  if (jobText !== "" && jobText !== "relation") return null;
  const claimId = uuidOf(record.claim_id ?? record.claimId);
  const proposedValue = oneLine(textOf(record.proposed_value ?? record.proposedValue), 300);
  const reason = oneLine(textOf(record.reason), 200);
  if (claimId === null || proposedValue === "" || reason === "" || isLeave(proposedValue)) return null;
  return { claimId, proposedValue, reason };
}

export function parseConfirmedSuggestions(content: string): ConfirmedRelationDraft[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    const start = content.indexOf("{");
    const end = content.lastIndexOf("}");
    if (start < 0 || end <= start) return [];
    try {
      parsed = JSON.parse(content.slice(start, end + 1));
    } catch {
      return [];
    }
  }
  const root = asRecord(parsed);
  const list = root && Array.isArray(root.suggestions) ? root.suggestions : [];
  const seen = new Set<string>();
  const rows: ConfirmedRelationDraft[] = [];
  for (const item of list) {
    const draft = draftFromItem(item);
    if (!draft || seen.has(draft.claimId)) continue;
    seen.add(draft.claimId);
    rows.push(draft);
  }
  return rows;
}

export function keepConfirmedSuggestions(
  rows: ConfirmedRelationDraft[],
  claims: ConfirmedClaimCandidate[],
): ConfirmedRelationDraft[] {
  const byId = new Map(claims.map((row) => [row.id, row]));
  return rows.filter((row) => {
    const claim = byId.get(row.claimId);
    if (!claim || claim.reviewStatus !== "approved") return false;
    if (relationPhraseProblem(row.proposedValue) !== null) return false;
    return row.proposedValue !== claim.relation.trim().replace(/\s+/g, " ");
  });
}

export function confirmedCandidatePayload(claims: ConfirmedClaimCandidate[]): {
  claims: { id: string; relation_label: string; from: string; to: string }[];
} {
  return {
    claims: claims
      .filter((row) => row.reviewStatus === "approved")
      .map((row) => ({
        id: row.id,
        relation_label: row.relation,
        from: row.fromName,
        to: row.toName,
      })),
  };
}

export function buildConfirmedGatewayBody(
  model: string,
  claims: ConfirmedClaimCandidate[],
  prompt: GatewayPrompt,
): string {
  return JSON.stringify(
    gatewayCompletion(model, JSON.stringify(confirmedCandidatePayload(claims)), prompt),
  );
}

export async function runConfirmedSuggestions(input: {
  apiKey: string;
  model: string;
  prompt: GatewayPrompt;
  claims: ConfirmedClaimCandidate[];
  post: (body: string) => Promise<string>;
  record: (row: ConfirmedRelationDraft) => Promise<"inserted" | "duplicate" | "skipped">;
}): Promise<{ ok: true; recorded: number } | { ok: false; error: string }> {
  if (input.apiKey.trim() === "") {
    return { ok: false, error: "AI_GATEWAY_API_KEY is not set. Nothing was saved." };
  }
  let raw: string;
  try {
    raw = await input.post(buildConfirmedGatewayBody(input.model, input.claims, input.prompt));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return { ok: false, error: gatewayClientError(message) ?? "The model did not answer. Nothing was saved." };
  }
  const extracted = messageContent(raw);
  const content = extracted.trim() !== "" ? extracted : raw;
  if (!suggestionDocument(content)) {
    return { ok: false, error: "The model did not return suggestions. Nothing was saved." };
  }
  const parsed = parseConfirmedSuggestions(content);
  const kept = keepConfirmedSuggestions(parsed, input.claims);
  let recorded = 0;
  for (const row of kept) {
    try {
      const result = await input.record(row);
      if (result === "inserted") recorded += 1;
    } catch {
      return { ok: false, error: "A suggestion was not saved." };
    }
  }
  return { ok: true, recorded };
}
