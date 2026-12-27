import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  applyCacheControl,
  batchRejectedResponse,
  CACHE_CONTROL_NO_STORE,
  CACHE_CONTROL_PUBLIC,
  checkRateLimit,
  clientIp,
  hashClientIp,
  messageCost,
  rateLimitedResponse,
  type RateLimitArgs,
  type RateLimitEnv,
  type RateLimitRpcResult,
} from "../supabase/functions/_shared/rate_limit.ts";

const IP = "203.0.113.9";

function headers(values: Record<string, string>): Headers {
  return new Headers(values);
}

function env(values: Record<string, string | undefined>): RateLimitEnv {
  return {
    get(name: string) {
      return values[name];
    },
  };
}

function allowHit(): RateLimitRpcResult {
  return { data: [{ allowed: true, retry_after: 0 }], error: null };
}

test("client IP prefers Cloudflare, then the last X-Forwarded-For", () => {
  assert.equal(
    clientIp(headers({
      "x-forwarded-for": "203.0.113.5, 10.0.0.1",
      "cf-connecting-ip": "198.51.100.4",
      "x-real-ip": "192.0.2.1",
    })),
    "198.51.100.4",
  );
  assert.equal(
    clientIp(headers({
      "x-forwarded-for": " 203.0.113.5 , 10.0.0.1 ",
    })),
    "10.0.0.1",
  );
  assert.equal(
    clientIp(headers({ "x-forwarded-for": "203.0.113.5," })),
    "203.0.113.5",
  );
  assert.equal(clientIp(headers({ "x-real-ip": "192.0.2.1" })), null);
  assert.equal(clientIp(headers({})), null);
});

test("x-vercel-forwarded-for is ignored unless trustVercelHeader is true", () => {
  const spoofed = headers({
    "x-forwarded-for": "203.0.113.5, 10.0.0.1",
    "cf-connecting-ip": "198.51.100.4",
    "x-vercel-forwarded-for": "198.51.100.9",
  });
  assert.equal(clientIp(spoofed), "198.51.100.4");
  assert.equal(clientIp(spoofed, { trustVercelHeader: false }), "198.51.100.4");
  assert.equal(clientIp(spoofed, { trustVercelHeader: true }), "198.51.100.9");
  assert.equal(
    clientIp(
      headers({
        "x-forwarded-for": "203.0.113.5, 10.0.0.1",
        "x-vercel-forwarded-for": "203.0.113.8, 198.51.100.9",
      }),
      { trustVercelHeader: true },
    ),
    "198.51.100.9",
  );
  assert.equal(
    clientIp(
      headers({
        "x-forwarded-for": "203.0.113.5, 10.0.0.1",
        "x-vercel-forwarded-for": "198.51.100.9",
      }),
    ),
    "10.0.0.1",
  );
});

test("checkRateLimit ignores a spoofed Vercel header by default", async () => {
  const seen: Array<{ p_ip_hash: string }> = [];
  const spoofed = headers({
    "x-forwarded-for": "203.0.113.5, 10.0.0.1",
    "x-vercel-forwarded-for": "198.51.100.9",
  });
  const salt = "salt-a";
  await checkRateLimit({
    method: "POST",
    headers: spoofed,
    env: env({ MCP_RATE_LIMIT_SALT: salt }),
    rpc: async (args) => {
      seen.push({ p_ip_hash: args.p_ip_hash });
      return allowHit();
    },
  });
  const expectedLastXff = createHash("sha256").update(`${salt}10.0.0.1`, "utf8").digest("hex");
  const spoofedVercel = createHash("sha256").update(`${salt}198.51.100.9`, "utf8").digest("hex");
  assert.equal(seen[0]?.p_ip_hash, expectedLastXff);
  assert.notEqual(seen[0]?.p_ip_hash, spoofedVercel);

  seen.length = 0;
  await checkRateLimit({
    method: "POST",
    headers: spoofed,
    env: env({ MCP_RATE_LIMIT_SALT: salt }),
    trustVercelHeader: true,
    rpc: async (args) => {
      seen.push({ p_ip_hash: args.p_ip_hash });
      return allowHit();
    },
  });
  assert.equal(seen[0]?.p_ip_hash, spoofedVercel);
});

test("the IP hash is salted SHA-256 and is not the raw IP", async () => {
  const first = await hashClientIp("salt-a", IP);
  const second = await hashClientIp("salt-b", IP);
  const expected = createHash("sha256").update(`salt-a${IP}`, "utf8").digest("hex");
  assert.equal(first, expected);
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.notEqual(first, IP);
  assert.notEqual(first, second);
});

test("a missing salt fails open once and does not call the database", async () => {
  const logs: string[] = [];
  const source = env({});
  let calls = 0;
  const input = {
    method: "POST",
    headers: headers({ "x-forwarded-for": IP }),
    env: source,
    rpc: async () => {
      calls += 1;
      return allowHit();
    },
    log: (message: string) => logs.push(message),
  };
  assert.deepEqual(await checkRateLimit(input), { action: "allow" });
  assert.deepEqual(await checkRateLimit(input), { action: "allow" });
  assert.equal(calls, 0);
  assert.deepEqual(logs, ["mcp: MCP_RATE_LIMIT_SALT is not set; rate limiting is off"]);
  assert.equal(logs.some((line) => line.includes(IP)), false);
});

test("an RPC error or timeout fails open without the IP", async () => {
  const logs: string[] = [];
  const source = env({ MCP_RATE_LIMIT_SALT: "salt-a" });
  const thrown = await checkRateLimit({
    method: "POST",
    headers: headers({ "x-forwarded-for": IP }),
    env: source,
    rpc: async () => {
      throw new Error(`timeout for ${IP}`);
    },
    log: (message: string) => logs.push(message),
  });
  const failed = await checkRateLimit({
    method: "POST",
    headers: headers({ "x-forwarded-for": IP }),
    env: source,
    rpc: async () => ({ data: null, error: { message: `db down ${IP}` } }),
    log: (message: string) => logs.push(message),
  });
  assert.deepEqual(thrown, { action: "allow" });
  assert.deepEqual(failed, { action: "allow" });
  assert.deepEqual(logs, ["mcp: rate limit check failed", "mcp: rate limit check failed"]);
});

test("invalid limits fall back to the defaults and a valid pair is passed through", async () => {
  const seen: RateLimitArgs[] = [];
  const rpc = async (args: RateLimitArgs) => {
    seen.push(args);
    return allowHit();
  };
  await checkRateLimit({
    method: "POST",
    headers: headers({ "cf-connecting-ip": IP }),
    env: env({
      MCP_RATE_LIMIT_SALT: "salt-a",
      MCP_RATE_LIMIT_PER_MINUTE: "nope",
      MCP_RATE_LIMIT_PER_DAY: "0",
    }),
    rpc,
  });
  await checkRateLimit({
    method: "POST",
    headers: headers({ "x-forwarded-for": `203.0.113.1, ${IP}` }),
    env: env({
      MCP_RATE_LIMIT_SALT: "salt-a",
      MCP_RATE_LIMIT_PER_MINUTE: "15",
      MCP_RATE_LIMIT_PER_DAY: "100",
    }),
    rpc,
  });
  assert.equal(seen[0].p_limit_minute, 60);
  assert.equal(seen[0].p_limit_day, 2000);
  assert.equal(seen[0].p_cost, 1);
  assert.equal(seen[1].p_limit_minute, 15);
  assert.equal(seen[1].p_limit_day, 100);
  assert.equal(seen[1].p_cost, 1);
  assert.notEqual(seen[0].p_ip_hash, IP);
  assert.match(seen[0].p_ip_hash, /^[0-9a-f]{64}$/);
});

test("a request with no client IP is not limited", async () => {
  let calls = 0;
  const decision = await checkRateLimit({
    method: "POST",
    headers: headers({}),
    env: env({ MCP_RATE_LIMIT_SALT: "salt-a" }),
    rpc: async () => {
      calls += 1;
      return { data: [{ allowed: false, retry_after: 9 }], error: null };
    },
  });
  assert.deepEqual(decision, { action: "allow" });
  assert.equal(calls, 0);
});

test("OPTIONS is not limited", async () => {
  let calls = 0;
  const decision = await checkRateLimit({
    method: "OPTIONS",
    headers: headers({ "x-forwarded-for": IP }),
    env: env({ MCP_RATE_LIMIT_SALT: "salt-a" }),
    rpc: async () => {
      calls += 1;
      return { data: [{ allowed: false, retry_after: 9 }], error: null };
    },
  });
  assert.deepEqual(decision, { action: "allow" });
  assert.equal(calls, 0);
});

test("over the limit is HTTP 429 with Retry-After, CORS, and no-store", async () => {
  const decision = await checkRateLimit({
    method: "POST",
    headers: headers({ "x-forwarded-for": IP }),
    env: env({ MCP_RATE_LIMIT_SALT: "salt-a" }),
    rpc: async () => ({ data: [{ allowed: false, retry_after: 17 }], error: null }),
  });
  assert.deepEqual(decision, { action: "deny", retryAfter: 17 });
  if (decision.action !== "deny") return;
  const response = rateLimitedResponse(decision.retryAfter, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Expose-Headers": "mcp-session-id, retry-after",
  });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "17");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("access-control-expose-headers"), "mcp-session-id, retry-after");
  assert.deepEqual(await response.json(), {
    jsonrpc: "2.0",
    id: null,
    error: { code: -32029, message: "Rate limit exceeded. Try again later." },
  });
});

test("cache headers follow success and error rules", async () => {
  const toolCall = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_entities" } };
  const success = new Response(JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: { isError: false, structuredContent: { ok: true } },
  }), { status: 200, headers: { "content-type": "application/json" } });
  const cached = await applyCacheControl(success, { method: "POST", requestBody: toolCall });
  assert.equal(cached.headers.get("cache-control"), CACHE_CONTROL_PUBLIC);
  assert.equal((await cached.json()).result.structuredContent.ok, true);

  const omitted = new Response(JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: { structuredContent: { ok: true } },
  }), { status: 200, headers: { "content-type": "application/json" } });
  assert.equal(
    (await applyCacheControl(omitted, { method: "POST", requestBody: toolCall })).headers.get("cache-control"),
    CACHE_CONTROL_PUBLIC,
  );

  const toolError = new Response(JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: { isError: true },
  }), { status: 200, headers: { "content-type": "application/json" } });
  assert.equal(
    (await applyCacheControl(toolError, { method: "POST", requestBody: toolCall })).headers.get("cache-control"),
    CACHE_CONTROL_NO_STORE,
  );

  const rpcError = new Response(JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32602, message: "bad" },
  }), { status: 200, headers: { "content-type": "application/json" } });
  assert.equal(
    (await applyCacheControl(rpcError, { method: "POST", requestBody: { method: "initialize" } })).headers.get("cache-control"),
    CACHE_CONTROL_NO_STORE,
  );

  const list = new Response(JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    result: { tools: [] },
  }), { status: 200, headers: { "content-type": "application/json" } });
  assert.equal(
    (await applyCacheControl(list, {
      method: "POST",
      requestBody: { method: "tools/list" },
    })).headers.get("cache-control"),
    null,
  );

  const initialize = new Response(JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: { protocolVersion: "2025-03-26" },
  }), { status: 200, headers: { "content-type": "application/json" } });
  assert.equal(
    (await applyCacheControl(initialize, {
      method: "POST",
      requestBody: { method: "initialize" },
    })).headers.get("cache-control"),
    null,
  );

  const get = new Response("ok", { status: 200 });
  assert.equal(
    (await applyCacheControl(get, { method: "GET", requestBody: undefined })).headers.get("cache-control"),
    null,
  );

  const batch = new Response(JSON.stringify([
    { jsonrpc: "2.0", id: 1, result: { isError: false } },
  ]), { status: 200, headers: { "content-type": "application/json" } });
  assert.equal(
    (await applyCacheControl(batch, {
      method: "POST",
      requestBody: [toolCall, { method: "tools/list" }],
    })).headers.get("cache-control"),
    null,
  );

  const failed = new Response(JSON.stringify({
    error: { code: "upstream_error", message: "down" },
  }), { status: 500, headers: { "content-type": "application/json" } });
  const stored = await applyCacheControl(failed, {
    method: "POST",
    requestBody: { method: "tools/list" },
  });
  assert.equal(stored.status, 500);
  assert.equal(stored.headers.get("cache-control"), CACHE_CONTROL_NO_STORE);
  assert.equal((await stored.json()).error.code, "upstream_error");

  const tooLarge = new Response("nope", { status: 413 });
  assert.equal(
    (await applyCacheControl(tooLarge, { method: "POST", requestBody: toolCall })).headers.get("cache-control"),
    CACHE_CONTROL_NO_STORE,
  );
});

test("a JSON-RPC batch is charged once per message", async () => {
  const batch = [{ method: "tools/list" }, { method: "tools/list" }, { method: "tools/call" }];
  assert.equal(messageCost(batch), 3);
  assert.equal(messageCost({ method: "tools/list" }), 1);
  assert.equal(messageCost([]), null);
  assert.equal(messageCost(new Array(101).fill({ method: "tools/list" })), null);

  const seen: RateLimitArgs[] = [];
  const decision = await checkRateLimit({
    method: "POST",
    headers: headers({ "cf-connecting-ip": IP }),
    env: env({ MCP_RATE_LIMIT_SALT: "salt-a" }),
    cost: messageCost(batch) ?? undefined,
    rpc: async (args) => {
      seen.push(args);
      return allowHit();
    },
  });
  assert.deepEqual(decision, { action: "allow" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.p_cost, 3);

  let calls = 0;
  const rejectedCost = await checkRateLimit({
    method: "POST",
    headers: headers({ "cf-connecting-ip": IP }),
    env: env({ MCP_RATE_LIMIT_SALT: "salt-a" }),
    cost: 101,
    rpc: async () => {
      calls += 1;
      return allowHit();
    },
  });
  assert.deepEqual(rejectedCost, { action: "deny", retryAfter: 60 });
  assert.equal(calls, 0);

  const rejected = batchRejectedResponse({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": "mcp-session-id, retry-after",
  });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.headers.get("cache-control"), "no-store");
  assert.equal(rejected.headers.get("access-control-expose-headers"), "mcp-session-id, retry-after");
  assert.deepEqual(await rejected.json(), {
    jsonrpc: "2.0",
    id: null,
    error: { code: -32600, message: "A batch may contain at most 100 messages." },
  });
});

test("the handler counts a batch before it queries and exposes Retry-After", () => {
  const source = readFileSync(new URL("../supabase/functions/mcp/index.ts", import.meta.url), "utf8");
  const handler = source.slice(source.indexOf('app.all("*"'));
  const optionsAt = handler.indexOf('c.req.method === "OPTIONS"');
  const bodyAt = handler.indexOf("readLimited");
  const costAt = handler.indexOf("messageCost");
  const limitAt = handler.indexOf("checkRateLimit");
  const dbAt = handler.indexOf("createDb");
  assert.ok(optionsAt >= 0 && optionsAt < bodyAt && bodyAt < costAt && costAt < limitAt && limitAt < dbAt);
  assert.match(source, /rpc\("mcp_rate_hit"/);
  assert.match(source, /Access-Control-Expose-Headers": "mcp-session-id, retry-after"/);
  assert.match(source, /new Headers\(response\.headers\)/);
  assert.match(source, /rateLimitedResponse/);
  assert.equal(source.includes("service_role"), false);
  assert.equal(source.includes("x-real-ip"), false);
});
