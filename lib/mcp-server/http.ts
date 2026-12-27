/**
 * Shared HTTP helpers for the public read-only MCP endpoint.
 * No framework, no secrets, no network.
 */

import { MAX_BODY_BYTES } from "@/supabase/functions/_shared/constants.ts";
import {
  applyCacheControl,
  CACHE_CONTROL_NO_STORE,
} from "@/supabase/functions/_shared/rate_limit.ts";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id, authorization",
  "Access-Control-Expose-Headers": "mcp-session-id, retry-after",
  "Access-Control-Max-Age": "86400",
};

export function jsonResponse(status: number, body: unknown): Response {
  const headers = new Headers(CORS_HEADERS);
  headers.set("content-type", "application/json");
  headers.set("cache-control", CACHE_CONTROL_NO_STORE);
  return new Response(JSON.stringify(body), { status, headers });
}

export function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) headers.set(key, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function respond(
  response: Response,
  method: string,
  requestBody: unknown,
): Promise<Response> {
  return applyCacheControl(response, { method, requestBody }).then(withCors);
}

export function optionsResponse(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * Enforce the body size cap on Content-Length and on actual streamed bytes.
 * Returns the original request for methods without a body, a rebuilt Request
 * with the buffered body, or a 413 Response when the cap is exceeded.
 */
export async function readLimited(request: Request): Promise<Request | Response> {
  if (
    request.method === "GET" ||
    request.method === "HEAD" ||
    request.method === "OPTIONS" ||
    request.method === "DELETE"
  ) {
    return request;
  }
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > MAX_BODY_BYTES) {
    return jsonResponse(413, {
      error: { code: "invalid_input", message: "Request body exceeds 65536 bytes." },
    });
  }
  if (!request.body) return request;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    if (!step.value) continue;
    total += step.value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return jsonResponse(413, {
        error: { code: "invalid_input", message: "Request body exceeds 65536 bytes." },
      });
    }
    chunks.push(step.value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: total > 0 ? body : undefined,
  });
}
