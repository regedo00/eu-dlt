/**
 * Stateless Streamable HTTP handler for the public read-only MCP endpoint.
 * Callers inject the anon client and env reader so Node and tests stay free
 * of Deno APIs.
 */

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import {
  batchRejectedResponse,
  checkRateLimit,
  messageCost,
  rateLimitedResponse,
  type RateLimitEnv,
} from "@/supabase/functions/_shared/rate_limit.ts";
import { normalizeToolCallArguments } from "@/supabase/functions/_shared/rpc.ts";
import { createDb, hitRateLimit, type AnonClient } from "./anon-db.ts";
import { createMcpServer } from "./create-server.ts";
import {
  CORS_HEADERS,
  jsonResponse,
  optionsResponse,
  readLimited,
  respond,
} from "./http.ts";

export type McpRequestDeps = {
  getClient: () => AnonClient | null;
  env: RateLimitEnv;
  /** Prefer x-vercel-forwarded-for. Only the Vercel route should set this. */
  trustVercelHeader?: boolean;
};

export async function handleMcpRequest(
  request: Request,
  deps: McpRequestDeps,
): Promise<Response> {
  if (request.method === "OPTIONS") return optionsResponse();

  if (
    request.method !== "GET" &&
    request.method !== "POST" &&
    request.method !== "DELETE" &&
    request.method !== "HEAD"
  ) {
    return jsonResponse(405, {
      error: { code: "invalid_input", message: "Method not allowed." },
    });
  }

  const client = deps.getClient();
  if (!client) {
    console.error("mcp: missing public Supabase client");
    return jsonResponse(500, {
      error: { code: "upstream_error", message: "The data service is not configured." },
    });
  }

  const limited = await readLimited(request);
  if (limited instanceof Response) return limited;

  let requestBody: unknown;
  let cost = 1;
  if (limited.method === "POST") {
    try {
      requestBody = await limited.clone().json();
      const counted = messageCost(requestBody);
      if (counted === null) return batchRejectedResponse(CORS_HEADERS);
      cost = counted;
    } catch {
      requestBody = undefined;
    }
  }

  const decision = await checkRateLimit({
    method: limited.method,
    headers: limited.headers,
    env: deps.env,
    cost,
    trustVercelHeader: deps.trustVercelHeader,
    rpc: (args) => hitRateLimit(client, args),
  });
  if (decision.action === "deny") {
    return rateLimitedResponse(decision.retryAfter, CORS_HEADERS);
  }

  try {
    const server = createMcpServer(createDb(client));
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    if (limited.method !== "POST" || requestBody === undefined) {
      return respond(await transport.handleRequest(limited), limited.method, undefined);
    }
    return respond(
      await transport.handleRequest(limited, {
        parsedBody: normalizeToolCallArguments(requestBody),
      }),
      limited.method,
      requestBody,
    );
  } catch (err) {
    console.error("mcp: request failed", err instanceof Error ? err.name : "error");
    return jsonResponse(500, {
      error: { code: "upstream_error", message: "The data service did not answer. Try again." },
    });
  }
}
