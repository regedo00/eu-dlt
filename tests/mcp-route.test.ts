import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { AnonClient, AnonRpcBuilder, AnonSelectBuilder } from "../lib/mcp-server/anon-db.ts";
import { handleMcpRequest } from "../lib/mcp-server/handle-request.ts";
import { CORS_HEADERS } from "../lib/mcp-server/http.ts";
import { MCP_ENDPOINT, MCP_ENDPOINT_FALLBACK, MCP_HOST, MCP_TOOLS } from "../lib/mcp.ts";
import nextConfig, { mcpHostRewrites, securityHeaders } from "../next.config.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function source(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

function jsonRpc(method: string, params: unknown = {}, id = 1) {
  return {
    jsonrpc: "2.0",
    id,
    method,
    params,
  };
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  const payload = JSON.stringify(body);
  return new Request("https://mcp.eu-dlt.com/", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: payload,
  });
}

type QueryResponse = {
  data: unknown[] | null;
  error: { code?: string; message?: string } | null;
  count: number | null;
};

function mockClient(options?: {
  rateHit?: { allowed: boolean; retry_after: number } | null;
  rows?: unknown[];
  count?: number;
}): AnonClient {
  const rows = options?.rows ?? [];
  const count = options?.count ?? rows.length;

  const filterBuilder = {
    eq() {
      return filterBuilder;
    },
    ilike() {
      return filterBuilder;
    },
    or() {
      return filterBuilder;
    },
    gte() {
      return filterBuilder;
    },
    lte() {
      return filterBuilder;
    },
    contains() {
      return filterBuilder;
    },
    in() {
      return filterBuilder;
    },
    order() {
      return filterBuilder;
    },
    range() {
      return filterBuilder;
    },
    abortSignal(_signal: AbortSignal) {
      return Promise.resolve({
        data: rows,
        error: null,
        count,
      } satisfies QueryResponse);
    },
    then(onFulfilled: (value: QueryResponse) => unknown, onRejected?: (reason: unknown) => unknown) {
      return Promise.resolve({
        data: rows,
        error: null,
        count,
      } satisfies QueryResponse).then(onFulfilled, onRejected);
    },
  };

  const selectBuilder: AnonSelectBuilder = {
    select() {
      return filterBuilder as never;
    },
  };

  const rateHit = options?.rateHit === undefined
    ? { allowed: true, retry_after: 0 }
    : options.rateHit;

  const rpcBuilder = {
    abortSignal(_signal: AbortSignal) {
      if (rateHit === null) {
        return Promise.resolve({ data: null, error: { message: "rpc failed" } });
      }
      return Promise.resolve({ data: [rateHit], error: null });
    },
    then(
      onFulfilled: (value: { data: unknown; error: { message?: string } | null }) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) {
      return this.abortSignal(AbortSignal.timeout(1)).then(onFulfilled, onRejected);
    },
  } as AnonRpcBuilder;

  return {
    from(_view: string) {
      return selectBuilder;
    },
    rpc(_name: string, _args: { p_ip_hash: string; p_limit_minute: number; p_limit_day: number; p_cost: number }) {
      return rpcBuilder;
    },
  };
}

const env = {
  get(name: string): string | undefined {
    if (name === "MCP_RATE_LIMIT_SALT") return "test-salt";
    if (name === "MCP_RATE_LIMIT_PER_MINUTE") return "60";
    if (name === "MCP_RATE_LIMIT_PER_DAY") return "2000";
    return undefined;
  },
};

test("MCP_ENDPOINT points at the custom domain and keeps the Edge fallback", () => {
  assert.equal(MCP_HOST, "mcp.eu-dlt.com");
  assert.equal(MCP_ENDPOINT, "https://mcp.eu-dlt.com");
  assert.equal(
    MCP_ENDPOINT_FALLBACK,
    "https://vloqxukjxkzetyzjznup.supabase.co/functions/v1/mcp",
  );
  assert.deepEqual([...MCP_TOOLS].length, 7);
});

test("host-scoped rewrites send / and /mcp on mcp.eu-dlt.com to /api/mcp", async () => {
  const rules = mcpHostRewrites();
  assert.deepEqual(rules, [
    {
      source: "/",
      has: [{ type: "host", value: "mcp.eu-dlt.com" }],
      destination: "/api/mcp",
    },
    {
      source: "/mcp",
      has: [{ type: "host", value: "mcp.eu-dlt.com" }],
      destination: "/api/mcp",
    },
  ]);
  const load = nextConfig.rewrites;
  assert.ok(load);
  const configured = await load();
  assert.ok(configured && typeof configured === "object" && "beforeFiles" in configured);
  assert.deepEqual(configured.beforeFiles, rules);
});

test("security headers still cover every path and do not remove CORS for MCP", () => {
  const headers = securityHeaders("production");
  assert.equal(headers.length, 1);
  assert.equal(headers[0]?.source, "/:path*");
  assert.equal(CORS_HEADERS["Access-Control-Allow-Origin"], "*");
  assert.match(source("app/api/mcp/route.ts"), /Access-Control-Allow-Origin|handleMcpRequest/);
  assert.match(source("lib/mcp-server/http.ts"), /Access-Control-Allow-Origin": "\*"/);
});

test("proxy skips Supabase session work for MCP host and /api/mcp", () => {
  const proxy = source("proxy.ts");
  assert.match(proxy, /MCP_HOST/);
  assert.match(proxy, /\/api\/mcp/);
  assert.match(proxy, /NextResponse\.next\(\)/);
  assert.match(proxy, /www\.eu-dlt\.com/);
  const mcpGuard = proxy.indexOf("isMcpApiPath(path)");
  const sessionCall = proxy.lastIndexOf("updateSession(request)");
  assert.ok(mcpGuard >= 0 && sessionCall >= 0 && mcpGuard < sessionCall);
});

const vercelDeps = {
  getClient: () => mockClient(),
  env,
  trustVercelHeader: true as const,
};

test("OPTIONS returns CORS preflight 204", async () => {
  const response = await handleMcpRequest(
    new Request("https://mcp.eu-dlt.com/", { method: "OPTIONS" }),
    vercelDeps,
  );
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("access-control-allow-methods"), "GET, POST, DELETE, OPTIONS");
  assert.equal(response.headers.get("access-control-max-age"), "86400");
});

test("initialize returns the eu-dlt server info", async () => {
  const response = await handleMcpRequest(
    post(jsonRpc("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    })),
    vercelDeps,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const body = await response.json() as {
    result?: { serverInfo?: { name?: string }; protocolVersion?: string };
  };
  assert.equal(body.result?.serverInfo?.name, "eu-dlt");
  assert.equal(typeof body.result?.protocolVersion, "string");
});

test("tools/list returns the seven public tools", async () => {
  const response = await handleMcpRequest(
    post(jsonRpc("tools/list", {})),
    vercelDeps,
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { result?: { tools?: Array<{ name: string }> } };
  const names = (body.result?.tools ?? []).map((tool) => tool.name);
  assert.deepEqual(names, [...MCP_TOOLS]);
});

test("tools/call list_themes succeeds through the shared tools", async () => {
  const response = await handleMcpRequest(
    post(jsonRpc("tools/call", { name: "list_themes", arguments: {} })),
    {
      ...vercelDeps,
      getClient: () =>
        mockClient({
          rows: [
            {
              entity_id: "11111111-1111-1111-1111-111111111111",
              theme_slug: "pilot-regime",
              theme_label: "DLT Pilot Regime",
              theme_description: "",
              theme_sort: 1,
              group_slug: "eu",
              group_label: "EU",
              group_sort: 1,
            },
          ],
        }),
    },
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, max-age=60");
  const body = await response.json() as {
    result?: { isError?: boolean; structuredContent?: { themes?: unknown[] } };
  };
  assert.equal(body.result?.isError === true, false);
  assert.ok(Array.isArray(body.result?.structuredContent?.themes));
});

test("oversized bodies are rejected with 413 after streaming past the cap", async () => {
  const oversized = "x".repeat(65537);
  const response = await handleMcpRequest(
    new Request("https://mcp.eu-dlt.com/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: oversized,
    }),
    vercelDeps,
  );
  assert.equal(response.status, 413);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const body = await response.json() as { error?: { code?: string } };
  assert.equal(body.error?.code, "invalid_input");
});

test("Content-Length over the cap is rejected before reading the body", async () => {
  const response = await handleMcpRequest(
    new Request("https://mcp.eu-dlt.com/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "content-length": "70000",
      },
      body: "{}",
    }),
    vercelDeps,
  );
  assert.equal(response.status, 413);
});

test("rate-limit denials return 429 with Retry-After", async () => {
  const response = await handleMcpRequest(
    post(jsonRpc("tools/list", {}), {
      "x-vercel-forwarded-for": "203.0.113.50",
    }),
    {
      ...vercelDeps,
      getClient: () => mockClient({ rateHit: { allowed: false, retry_after: 42 } }),
    },
  );
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "42");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json() as { error?: { code?: number } };
  assert.equal(body.error?.code, -32029);
});

test("the Vercel route uses the public client, force-dynamic, and trustVercelHeader", () => {
  const route = source("app/api/mcp/route.ts");
  assert.match(route, /export const dynamic = "force-dynamic"/);
  assert.match(route, /createPublicClient/);
  assert.match(route, /trustVercelHeader:\s*true/);
  assert.match(route, /export async function GET/);
  assert.match(route, /export async function POST/);
  assert.match(route, /export async function DELETE/);
  assert.match(route, /export async function OPTIONS/);
  assert.equal(route.includes("SUPABASE_SECRET"), false);
  assert.equal(route.includes("createSecretClient"), false);
  assert.equal(route.includes("Hono"), false);
});

test("pure shared modules live under supabase/functions/_shared for Edge deploy", () => {
  for (const name of [
    "constants",
    "db",
    "rate_limit",
    "rpc",
    "search",
    "shape",
    "tools",
    "validate",
  ]) {
    const text = source(`supabase/functions/_shared/${name}.ts`);
    assert.equal(text.includes("../../../lib/mcp-server"), false, name);
    assert.equal(/export \* from/.test(text), false, name);
  }
  const wiring = source("lib/mcp-server/handle-request.ts");
  assert.match(wiring, /@\/supabase\/functions\/_shared\/rate_limit/);
  assert.match(wiring, /trustVercelHeader/);
  assert.match(source("docs/mcp-server.md"), /https:\/\/mcp\.eu-dlt\.com/);
  assert.match(source("docs/mcp-server.md"), /fallback/i);
  assert.match(source("docs/mcp-server.md"), /functions\/v1\/mcp/);
});
