// Rules for a public submission, shared by the form and the server route.
// No Node import: the form runs them in the browser. The route runs them
// again, and the table checks repeat the parts that matter.

export const SUBMISSION_KINDS = ["source_suggestion", "claim_flag"] as const;
export type SubmissionKind = (typeof SUBMISSION_KINDS)[number];

export const SOURCE_URL_MAX = 2000;
export const ENTITY_HINT_MAX = 200;
export const NOTE_MAX = 1000;
export const PAGE_PATH_MAX = 300;

/** The hidden field. A person never sees it, so a value means a bot. */
export const HONEYPOT_FIELD = "website";

export type SubmissionField = "source_url" | "claim_id" | "entity_hint" | "note" | "page_path";

export type SubmissionIssue =
  | "url_required"
  | "url_invalid"
  | "url_too_long"
  | "note_required"
  | "note_too_long"
  | "hint_too_long"
  | "claim_invalid"
  | "request_invalid";

export type Submission = {
  kind: SubmissionKind;
  sourceUrl: string | null;
  claimId: string | null;
  entityHint: string | null;
  note: string | null;
  pagePath: string | null;
};

export type SubmissionProblem = { field: SubmissionField | null; issue: SubmissionIssue };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRIVATE_SUFFIXES = ["localhost", "local", "internal", "intranet", "lan", "home", "corp", "home.arpa"];

/**
 * A public https page, or the reason it is not one. A source has a domain
 * name, so every IP address is refused, private or not. The URL parser turns
 * forms like 2130706433 and 0x7f.1 into dotted IPv4 first.
 */
export function submissionUrl(raw: string): { href: string } | { issue: SubmissionIssue } {
  const value = raw.trim();
  if (value.length > SOURCE_URL_MAX) return { issue: "url_too_long" };
  if (!/^https:\/\/[^\s]+$/i.test(value)) return { issue: "url_invalid" };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { issue: "url_invalid" };
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return { issue: "url_invalid" };
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (host.startsWith("[") || /^\d+(\.\d+)*$/.test(host) || !host.includes(".")) return { issue: "url_invalid" };
  if (PRIVATE_SUFFIXES.some((suffix) => host.endsWith(`.${suffix}`))) return { issue: "url_invalid" };
  // Percent-encoding can make the parsed form longer than what was typed.
  if (url.href.length > SOURCE_URL_MAX) return { issue: "url_too_long" };
  return { href: url.href };
}

type TextResult = { ok: true; value: string | null } | { ok: false };

function optionalText(value: unknown): TextResult {
  if (value === undefined || value === null) return { ok: true, value: null };
  // Postgres text cannot hold a NUL.
  if (typeof value !== "string" || value.includes("\u0000")) return { ok: false };
  const trimmed = value.trim();
  return { ok: true, value: trimmed === "" ? null : trimmed };
}

/** Characters as Postgres counts them, so an emoji is one and not two. */
function length(value: string): number {
  return [...value].length;
}

export function validateSubmission(input: Record<string, unknown>):
  | { submission: Submission }
  | { problem: SubmissionProblem } {
  const fail = (field: SubmissionField | null, issue: SubmissionIssue) => ({ problem: { field, issue } });

  const kind = SUBMISSION_KINDS.find((item) => item === input.kind);
  if (!kind) return fail(null, "request_invalid");

  const url = optionalText(input.source_url);
  const claim = optionalText(input.claim_id);
  const hint = optionalText(input.entity_hint);
  const note = optionalText(input.note);
  const path = optionalText(input.page_path);
  if (!url.ok || !claim.ok || !hint.ok || !note.ok || !path.ok) return fail(null, "request_invalid");

  let sourceUrl: string | null = null;
  if (url.value !== null) {
    const checked = submissionUrl(url.value);
    if ("issue" in checked) return fail("source_url", checked.issue);
    sourceUrl = checked.href;
  } else if (kind === "source_suggestion") {
    return fail("source_url", "url_required");
  }

  if (kind === "claim_flag") {
    if (claim.value === null || !UUID_RE.test(claim.value)) return fail("claim_id", "claim_invalid");
    if (note.value === null) return fail("note", "note_required");
  } else if (claim.value !== null) {
    return fail("claim_id", "request_invalid");
  }

  if (hint.value !== null && length(hint.value) > ENTITY_HINT_MAX) return fail("entity_hint", "hint_too_long");
  if (note.value !== null && length(note.value) > NOTE_MAX) return fail("note", "note_too_long");
  if (path.value !== null && (!path.value.startsWith("/") || length(path.value) > PAGE_PATH_MAX)) {
    return fail("page_path", "request_invalid");
  }

  return {
    submission: {
      kind,
      sourceUrl,
      claimId: claim.value?.toLowerCase() ?? null,
      entityHint: hint.value,
      note: note.value,
      pagePath: path.value,
    },
  };
}
