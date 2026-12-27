/**
 * Per-IP rate limit and cache-header decisions for the public MCP endpoint.
 * No network of its own: the caller injects the RPC. A missing salt, a missing
 * client IP, or a failed check allows the request. OPTIONS is not counted.
 */

export const DEFAULT_RATE_LIMIT_PER_MINUTE = 60;
export const DEFAULT_RATE_LIMIT_PER_DAY = 2000;

export const CACHE_CONTROL_PUBLIC = "public, max-age=60";
export const CACHE_CONTROL_NO_STORE = "no-store";

export const RATE_LIMIT_ERROR_CODE = -32029;
export const RATE_LIMIT_ERROR_MESSAGE = "Rate limit exceeded. Try again later.";
export const MAX_BATCH_COST = 100;
export const BATCH_REJECTED_CODE = -32600;
export const BATCH_REJECTED_MESSAGE = "A batch may contain at most 100 messages.";

const MISSING_SALT_LOG = "mcp: MCP_RATE_LIMIT_SALT is not set; rate limiting is off";
const CHECK_FAILED_LOG = "mcp: rate limit check failed";

const missingSaltLogged = new WeakSet<object>();

export type RateLimitEnv = {
  get(name: string): string | undefined;
};

export type RateLimitArgs = {
  p_ip_hash: string;
  p_limit_minute: number;
  p_limit_day: number;
  p_cost: number;
};

export type RateLimitRpcResult = {
  data: unknown;
  error: { message: string } | null;
};

export type RateLimitRpc = (args: RateLimitArgs) => Promise<RateLimitRpcResult>;

export type RateLimitDecision =
  | { action: "allow" }
  | { action: "deny"; retryAfter: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type ClientIpOptions = {
  /**
   * When true, prefer `x-vercel-forwarded-for` (Vercel sets it).
   * Must stay false on the Supabase Edge Function: that platform does not
   * set the header, so a caller could spoof it to rotate rate-limit identity.
   */
  trustVercelHeader?: boolean;
};

/**
 * Prefer Cloudflare's connecting IP, then the last X-Forwarded-For entry.
 * Optionally prefer Vercel's connecting IP when `trustVercelHeader` is true.
 * The first X-Forwarded-For entry is client-controlled, so it is never used.
 */
export function clientIp(
  headers: { get(name: string): string | null },
  options?: ClientIpOptions,
): string | null {
  if (options?.trustVercelHeader) {
    const vercel = headers.get("x-vercel-forwarded-for")?.trim() ?? "";
    if (vercel.length > 0) {
      const parts = vercel.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
      const last = parts[parts.length - 1];
      if (last !== undefined) return last;
    }
  }
  const cloudflare = headers.get("cf-connecting-ip")?.trim() ?? "";
  if (cloudflare.length > 0) return cloudflare;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded === null) return null;
  const parts = forwarded.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
  const last = parts[parts.length - 1];
  return last === undefined ? null : last;
}

/** One hit per JSON-RPC message. A batch outside 1..100 is rejected. */
export function messageCost(body: unknown): number | null {
  if (!Array.isArray(body)) return 1;
  if (body.length < 1 || body.length > MAX_BATCH_COST) return null;
  return body.length;
}

function acceptedCost(cost: number | undefined): number | null {
  const value = cost === undefined ? 1 : cost;
  if (!Number.isInteger(value) || value < 1 || value > MAX_BATCH_COST) return null;
  return value;
}

/** SHA-256 hex of salt concatenated with the IP. The raw IP is not returned. */
export async function hashClientIp(salt: string, ip: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}${ip}`));
  const bytes = new Uint8Array(digest);
  const hex: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    hex[i] = (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return hex.join("");
}

function configuredLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const text = raw.trim();
  if (!/^[1-9][0-9]*$/.test(text)) return fallback;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value > 2_147_483_647) return fallback;
  return value;
}

function logMissingSalt(env: object, log: (message: string) => void): void {
  if (missingSaltLogged.has(env)) return;
  missingSaltLogged.add(env);
  log(MISSING_SALT_LOG);
}

function readHit(data: unknown): { allowed: boolean; retryAfter: number } | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!isRecord(row) || typeof row.allowed !== "boolean") return null;
  const retry = row.retry_after;
  const retryAfter = typeof retry === "number" ? retry : Number.NaN;
  if (!Number.isFinite(retryAfter) || retryAfter < 0 || retryAfter > 172800) return null;
  return { allowed: row.allowed, retryAfter: Math.ceil(retryAfter) };
}

export async function checkRateLimit(input: {
  method: string;
  headers: { get(name: string): string | null };
  env: RateLimitEnv;
  rpc: RateLimitRpc;
  cost?: number;
  trustVercelHeader?: boolean;
  log?: (message: string) => void;
}): Promise<RateLimitDecision> {
  const log = input.log ?? ((message: string) => {
    console.error(message);
  });
  if (input.method === "OPTIONS") return { action: "allow" };

  const cost = acceptedCost(input.cost);
  if (cost === null) return { action: "deny", retryAfter: 60 };

  const ip = clientIp(input.headers, { trustVercelHeader: input.trustVercelHeader });
  if (ip === null) return { action: "allow" };

  const salt = input.env.get("MCP_RATE_LIMIT_SALT");
  if (salt === undefined || salt.trim() === "") {
    logMissingSalt(input.env, log);
    return { action: "allow" };
  }

  const perMinute = configuredLimit(
    input.env.get("MCP_RATE_LIMIT_PER_MINUTE"),
    DEFAULT_RATE_LIMIT_PER_MINUTE,
  );
  const perDay = configuredLimit(
    input.env.get("MCP_RATE_LIMIT_PER_DAY"),
    DEFAULT_RATE_LIMIT_PER_DAY,
  );
  const ipHash = await hashClientIp(salt, ip);

  let result: RateLimitRpcResult;
  try {
    result = await input.rpc({
      p_ip_hash: ipHash,
      p_limit_minute: perMinute,
      p_limit_day: perDay,
      p_cost: cost,
    });
  } catch {
    log(CHECK_FAILED_LOG);
    return { action: "allow" };
  }
  const hit = result.error === null ? readHit(result.data) : null;
  if (hit === null) {
    log(CHECK_FAILED_LOG);
    return { action: "allow" };
  }
  if (!hit.allowed) return { action: "deny", retryAfter: hit.retryAfter };
  return { action: "allow" };
}

export function batchRejectedResponse(cors: Record<string, string>): Response {
  const headers = new Headers(cors);
  headers.set("content-type", "application/json");
  headers.set("cache-control", CACHE_CONTROL_NO_STORE);
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: BATCH_REJECTED_CODE, message: BATCH_REJECTED_MESSAGE },
    }),
    { status: 400, headers },
  );
}

export function rateLimitedResponse(retryAfter: number, cors: Record<string, string>): Response {
  const seconds = Number.isFinite(retryAfter) ? Math.max(0, Math.trunc(retryAfter)) : 0;
  const headers = new Headers(cors);
  headers.set("content-type", "application/json");
  headers.set("cache-control", CACHE_CONTROL_NO_STORE);
  headers.set("retry-after", String(seconds));
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: RATE_LIMIT_ERROR_CODE, message: RATE_LIMIT_ERROR_MESSAGE },
    }),
    { status: 429, headers },
  );
}

function isSingleToolCall(body: unknown): boolean {
  return isRecord(body) && body.method === "tools/call";
}

function isJsonRpcError(body: unknown): boolean {
  return isRecord(body) && body.error != null;
}

function isToolErrorResult(body: unknown): boolean {
  return isRecord(body) && isRecord(body.result) && body.result.isError === true;
}

/**
 * public, max-age=60 only for one successful tools/call.
 * no-store for HTTP errors, a JSON-RPC error object, and isError results.
 * tools/list, initialize, GET, and batches are left unset on HTTP 2xx.
 */
export function cacheControlFor(input: {
  method: string;
  status: number;
  requestBody: unknown;
  responseBody: unknown;
}): string | undefined {
  if (input.status >= 400) return CACHE_CONTROL_NO_STORE;
  if (isJsonRpcError(input.responseBody) || isToolErrorResult(input.responseBody)) {
    return CACHE_CONTROL_NO_STORE;
  }
  if (input.method !== "POST" || input.status !== 200) return undefined;
  if (!isSingleToolCall(input.requestBody) || !isRecord(input.responseBody)) return undefined;
  if (!isRecord(input.responseBody.result)) return undefined;
  return CACHE_CONTROL_PUBLIC;
}

export async function applyCacheControl(
  response: Response,
  input: { method: string; requestBody: unknown },
): Promise<Response> {
  let responseBody: unknown;
  if (response.status < 400) {
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("json")) {
      try {
        responseBody = await response.clone().json();
      } catch {
        responseBody = undefined;
      }
    }
  }
  const value = cacheControlFor({
    method: input.method,
    status: response.status,
    requestBody: input.requestBody,
    responseBody,
  });
  if (value === undefined) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
