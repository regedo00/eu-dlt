import { SUBMISSION_KINDS, type SubmissionKind } from "./submission-rules";

// The admin Submissions list: filters, paths, and rows.

export const SUBMISSION_STATUSES = ["pending", "reviewed", "dismissed"] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const SUBMISSION_PAGE_SIZE = 25;

// ip_hash is not granted to authenticated, so select("*") would fail.
export const SUBMISSION_COLUMNS =
  "id, kind, status, source_url, claim_id, entity_hint, note, page_path, created_at, reviewed_at, claim:claims(relation_label, body)";

export type SubmissionFilters = {
  status: SubmissionStatus | "all";
  kind: SubmissionKind | "all";
  page: number;
};

export type SubmissionRow = {
  id: string;
  kind: SubmissionKind;
  status: SubmissionStatus;
  sourceUrl: string;
  claimId: string;
  claimText: string;
  entityHint: string;
  note: string;
  pagePath: string;
  createdAt: string;
  reviewedAt: string;
};

type Param = string | string[] | null | undefined;

function one(value: Param): string {
  return (Array.isArray(value) ? value[0] : value ?? "")?.trim() ?? "";
}

export function parseSubmissionFilters(input: { status?: Param; kind?: Param; page?: Param }): SubmissionFilters {
  const status = one(input.status);
  const kind = one(input.kind);
  const page = one(input.page);
  return {
    status: status === "all" ? "all" : (SUBMISSION_STATUSES.find((item) => item === status) ?? "pending"),
    kind: SUBMISSION_KINDS.find((item) => item === kind) ?? "all",
    page: /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1,
  };
}

export function submissionsHref(filters: SubmissionFilters, notice = ""): string {
  const params = new URLSearchParams();
  if (filters.status !== "pending") params.set("status", filters.status);
  if (filters.kind !== "all") params.set("kind", filters.kind);
  if (filters.page > 1) params.set("page", String(filters.page));
  if (notice !== "") params.set("notice", notice);
  const query = params.toString();
  return query === "" ? "/submissions" : `/submissions?${query}`;
}

/** The update for one review action, or null when the id or the action is not valid. */
export function submissionReview(
  id: string,
  status: "reviewed" | "dismissed",
  userId: string,
  now: Date,
): { id: string; values: { status: string; reviewed_at: string; reviewed_by: string } } | null {
  const trimmed = id.trim();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(trimmed)) return null;
  return { id: trimmed, values: { status, reviewed_at: now.toISOString(), reviewed_by: userId } };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function toSubmissionRow(row: Record<string, unknown>): SubmissionRow | null {
  const kind = SUBMISSION_KINDS.find((item) => item === row.kind);
  const status = SUBMISSION_STATUSES.find((item) => item === row.status);
  const id = text(row.id);
  if (!kind || !status || id === "") return null;
  const joined = Array.isArray(row.claim) ? row.claim[0] : row.claim;
  const claim = (typeof joined === "object" && joined !== null ? joined : {}) as Record<string, unknown>;
  const url = text(row.source_url);
  return {
    id,
    kind,
    status,
    sourceUrl: url.startsWith("https://") ? url : "",
    claimId: text(row.claim_id),
    claimText: text(claim.body) || text(claim.relation_label),
    entityHint: text(row.entity_hint),
    note: text(row.note),
    pagePath: text(row.page_path),
    createdAt: text(row.created_at),
    reviewedAt: text(row.reviewed_at),
  };
}

export function submissionTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
