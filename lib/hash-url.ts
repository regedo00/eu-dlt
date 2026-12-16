import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const MAX_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export const BROWSER_FETCH_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

const RETRY_STATUSES = new Set([403, 429, 500, 502, 503, 504]);

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function hashUploadedBytes(bytes: Uint8Array): { hash: string } | { error: string } {
  if (bytes.byteLength === 0) {
    return { error: "Choose a file to hash." };
  }
  if (bytes.byteLength > MAX_BYTES) {
    return { error: "The page is too large to hash." };
  }
  return { hash: sha256Hex(bytes) };
}

export function blockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const parts = address.split(".").map((part) => Number(part));
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 0 || a === 10 || a === 127 || a === 255) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (version === 6) {
    const lower = address.toLowerCase();
    if (lower.startsWith("::ffff:")) return blockedAddress(lower.slice("::ffff:".length));
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb")) {
      return true;
    }
    if (lower.startsWith("ff")) return true;
    return false;
  }
  return true;
}

function blockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "metadata.google.internal" || host.endsWith(".internal")) return true;
  return false;
}

export async function publicHttpsUrl(raw: string): Promise<{ href: string } | { error: string }> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: "The URL is not a page address." };
  }
  if (url.protocol !== "https:") return { error: "The page must be https." };
  if (url.username !== "" || url.password !== "") {
    return { error: "The URL must not include a password." };
  }
  const host = url.hostname.toLowerCase();
  if (blockedHost(host) || (isIP(host) !== 0 && blockedAddress(host))) {
    return { error: "That address cannot be fetched." };
  }
  if (isIP(host) === 0) {
    let records: { address: string }[];
    try {
      records = await lookup(host, { all: true, verbatim: true });
    } catch {
      return { error: "The page address did not resolve." };
    }
    if (records.length === 0 || records.some((record) => blockedAddress(record.address))) {
      return { error: "That address cannot be fetched." };
    }
  }
  return { href: url.toString() };
}

type FetchOutcome =
  | { kind: "hash"; hash: string }
  | { kind: "error"; error: string; retryable: boolean; timedOut: boolean };

function statusError(status: number): { error: string; retryable: boolean } {
  if (status === 403) {
    return {
      error:
        "The site refused the server download (HTTP 403). Download the file in your browser, then use Upload and hash.",
      retryable: true,
    };
  }
  if (status === 429) {
    return {
      error:
        "The site is limiting requests (HTTP 429). Try again later, or download the file and use Upload and hash.",
      retryable: true,
    };
  }
  if (RETRY_STATUSES.has(status)) {
    return { error: `The page returned HTTP ${status}.`, retryable: true };
  }
  return { error: `The page returned HTTP ${status}.`, retryable: false };
}

const FETCH_TIMEOUT_MESSAGE =
  "The page did not answer within 15 seconds. Try again, or download the file and use Upload and hash.";

async function hashResponseBody(
  response: Response,
): Promise<{ kind: "hash"; hash: string } | { kind: "error"; error: string; retryable: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { kind: "error", error: "The page had no body.", retryable: false };
  const hash = createHash("sha256");
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        return { kind: "error", error: "The page is too large to hash.", retryable: false };
      }
      hash.update(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof Error && error.name === "TimeoutError") {
      return { kind: "error", error: FETCH_TIMEOUT_MESSAGE, retryable: true };
    }
    return { kind: "error", error: "The page could not be fetched.", retryable: true };
  }
  if (total === 0) {
    return {
      kind: "error",
      error: `The site returned an empty page (HTTP ${response.status}), probably a bot check. Download the file and use Upload and hash.`,
      retryable: false,
    };
  }
  return { kind: "hash", hash: hash.digest("hex") };
}

async function fetchHashOnce(
  raw: string,
  fetchFn: typeof fetch,
): Promise<FetchOutcome> {
  let current = raw.trim();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const checked = await publicHttpsUrl(current);
    if ("error" in checked) return { kind: "error", error: checked.error, retryable: false, timedOut: false };
    let response: Response;
    try {
      response = await fetchFn(checked.href, {
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
        headers: BROWSER_FETCH_HEADERS,
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      return {
        kind: "error",
        error: timedOut ? FETCH_TIMEOUT_MESSAGE : "The page could not be fetched.",
        retryable: true,
        timedOut,
      };
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) {
        return { kind: "error", error: "The page redirected too many times.", retryable: false, timedOut: false };
      }
      current = new URL(location, checked.href).toString();
      continue;
    }
    if (!response.ok) {
      const mapped = statusError(response.status);
      return {
        kind: "error",
        error: mapped.error,
        retryable: mapped.retryable,
        timedOut: false,
      };
    }
    const hashed = await hashResponseBody(response);
    if (hashed.kind === "error") {
      return { kind: "error", error: hashed.error, retryable: hashed.retryable, timedOut: false };
    }
    return { kind: "hash", hash: hashed.hash };
  }
  return { kind: "error", error: "The page redirected too many times.", retryable: false, timedOut: false };
}

export type Sha256OfUrlOptions = {
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

export async function sha256OfUrl(
  raw: string,
  options: Sha256OfUrlOptions = {},
): Promise<{ hash: string } | { error: string }> {
  const fetchFn = options.fetchFn ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  let lastError = "The page could not be fetched.";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const outcome = await fetchHashOnce(raw, fetchFn);
    if (outcome.kind === "hash") {
      return { hash: outcome.hash };
    }
    lastError = outcome.error;
    if (attempt === 0 && outcome.retryable) {
      await sleep(1000);
      continue;
    }
    break;
  }
  return { error: lastError };
}