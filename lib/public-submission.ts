import { createHash } from "node:crypto";
import { isIP } from "node:net";
import {
  HONEYPOT_FIELD,
  validateSubmission,
  type Submission,
  type SubmissionField,
  type SubmissionIssue,
} from "./submission-rules";

// POST /api/submissions without its database calls, so tests can drive it.
// Nothing here logs. The raw IP is hashed and then dropped.

export const MAX_BODY_BYTES = 16 * 1024;

const FIELDS = new Set(["kind", "source_url", "claim_id", "entity_hint", "note", "page_path", HONEYPOT_FIELD]);

export type SubmissionErrorCode = SubmissionIssue | "claim_unknown" | "rate_limited" | "unavailable";

export type SubmissionStore = {
  salt: string;
  /** True only for a claim on the public map. Null when the read failed. */
  claimIsPublic(claimId: string): Promise<boolean | null>;
  /** Counts and inserts in one step. Null when the call failed. */
  submit(submission: Submission, ipHash: string): Promise<{ allowed: boolean; retryAfter: number } | null>;
};

type Env = Record<string, string | undefined>;
type HeaderReader = { get(name: string): string | null };

/** The env salts first. The last resort is derived from the secret key, never a value in this public repo. */
export function submissionSalt(env: Env, derived: () => string): string {
  return env.SUBMISSION_RATE_LIMIT_SALT?.trim() || env.MCP_RATE_LIMIT_SALT?.trim() || derived();
}

/**
 * The first X-Forwarded-For hop, then X-Real-IP. Vercel overwrites both, so
 * a client cannot choose them there. On a host that appends to
 * X-Forwarded-For instead, the first hop is client-controlled.
 */
export function submitterIp(headers: HeaderReader): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const ip = [forwarded, headers.get("x-real-ip")?.trim() ?? ""].find((value) => isIP(value) !== 0);
  // Requests with no usable address share one bucket, so they are still limited.
  return ip === undefined ? "unknown" : ipBucket(ip);
}

/** One IPv6 customer holds a whole /64, so the limit counts the /64 and not each address. */
function ipBucket(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1]) return mapped[1];
  const plain = ip.split("%")[0] ?? ip;
  const compact = new URL(`http://[${plain}]`).hostname.slice(1, -1);
  const [head = "", tail] = compact.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/**
 * A browser sends Origin with every POST, so a form on another site is
 * refused. A client without the header (not a browser) passes: this check is
 * against cross-site posts and does not prove who sent the request.
 */
export function sameOrigin(headers: HeaderReader): boolean {
  const origin = headers.get("origin");
  if (origin === null) return true;
  let from: URL;
  try {
    from = new URL(origin);
  } catch {
    return false; // "null", from a sandboxed frame or a file.
  }
  return [headers.get("host"), headers.get("x-forwarded-host")?.split(",")[0]].some((host) => {
    if (!host?.trim()) return false;
    try {
      // The same scheme on both sides drops a default port from both.
      return new URL(`${from.protocol}//${host.trim()}`).host === from.host;
    } catch {
      return false;
    }
  });
}

export function hashIp(ip: string, salt: string): string {
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex");
}

function reply(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function refuse(
  status: number,
  error: SubmissionErrorCode,
  message: string,
  extra: { field?: SubmissionField | null; retryAfter?: number } = {},
): Response {
  return reply(
    status,
    { error, message, ...(extra.field ? { field: extra.field } : {}) },
    extra.retryAfter === undefined ? {} : { "Retry-After": String(extra.retryAfter) },
  );
}

const INVALID = "The submission is not valid.";
const UNAVAILABLE = "Submissions are not available right now.";

export async function handleSubmission(request: Request, openStore: () => SubmissionStore | null): Promise<Response> {
  if (!sameOrigin(request.headers)) return refuse(403, "request_invalid", "Send this from the site itself.");
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return refuse(415, "request_invalid", "Send JSON.");
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) {
    return refuse(413, "request_invalid", "The submission is too large.");
  }

  let body: unknown;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BODY_BYTES) return refuse(413, "request_invalid", "The submission is too large.");
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return refuse(400, "request_invalid", "The body is not JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return refuse(400, "request_invalid", INVALID);
  }
  const input = body as Record<string, unknown>;

  // A bot gets the answer it hopes for, and nothing is stored.
  const trap = input[HONEYPOT_FIELD];
  if (typeof trap === "string" && trap.trim() !== "") return reply(200, { ok: true });
  if (trap !== undefined && typeof trap !== "string") return refuse(400, "request_invalid", INVALID);
  if (Object.keys(input).some((key) => !FIELDS.has(key))) return refuse(400, "request_invalid", INVALID);

  const checked = validateSubmission(input);
  if ("problem" in checked) return refuse(400, checked.problem.issue, INVALID, { field: checked.problem.field });
  const { submission } = checked;

  const store = openStore();
  if (!store) return refuse(503, "unavailable", UNAVAILABLE);

  if (submission.claimId !== null) {
    const known = await store.claimIsPublic(submission.claimId);
    if (known === null) return refuse(503, "unavailable", UNAVAILABLE);
    if (!known) return refuse(400, "claim_unknown", "That claim is not published.", { field: "claim_id" });
  }

  const result = await store.submit(submission, hashIp(submitterIp(request.headers), store.salt));
  if (!result) return refuse(503, "unavailable", UNAVAILABLE);
  if (!result.allowed) {
    return refuse(429, "rate_limited", "Too many submissions. Try again later.", {
      retryAfter: Math.max(1, Math.ceil(result.retryAfter)),
    });
  }
  return reply(201, { ok: true });
}
