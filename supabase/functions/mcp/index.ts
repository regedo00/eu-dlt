import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { McpServer } from "npm:@modelcontextprotocol/sdk@1.25.3/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "npm:@modelcontextprotocol/sdk@1.25.3/server/webStandardStreamableHttp.js";
import { Hono } from "npm:hono@4.9.7";
import { z } from "npm:zod@4.1.13";

import {
  DEFAULT_LIMIT,
  LEGAL_STATES,
  MAX_BODY_BYTES,
  MAX_LIMIT,
  MAX_OFFSET,
  MAX_TERM_LENGTH,
  QUERY_TIMEOUT_MS,
  SERVER_INSTRUCTIONS,
  SERVER_NAME,
  SERVER_VERSION,
} from "../_shared/constants.ts";
import { assertAllowedView, assertColumn, limitQueries, type Db, type Filter, type Query } from "../_shared/db.ts";
import {
  applyCacheControl,
  batchRejectedResponse,
  CACHE_CONTROL_NO_STORE,
  checkRateLimit,
  messageCost,
  rateLimitedResponse,
  type RateLimitArgs,
} from "../_shared/rate_limit.ts";
import { normalizeToolCallArguments } from "../_shared/rpc.ts";
import { escapeLikeWildcards, nameOrAliasFilter, orIlikeContains } from "../_shared/search.ts";
import { invalidInput, type ToolResult } from "../_shared/tools.ts";
import {
  getClaim,
  getClaimProvenance,
  getEntity,
  listThemes,
  listTimeline,
  searchEntities,
  searchSources,
} from "../_shared/tools.ts";
import {
  parseGetClaim,
  parseGetClaimProvenance,
  parseGetEntity,
  parseListThemes,
  parseListTimeline,
  parseSearchEntities,
  parseSearchSources,
  type ParseResult,
} from "../_shared/validate.ts";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id, authorization",
  "Access-Control-Expose-Headers": "mcp-session-id, retry-after",
  "Access-Control-Max-Age": "86400",
};

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_TERM = /^[\p{L}\p{N}.-]+$/u;

type QueryError = { code?: string; message?: string };
type QueryResponse = {
  data: unknown[] | null;
  error: QueryError | null;
  count: number | null;
};
type FilterBuilder = PromiseLike<QueryResponse> & {
  eq: (column: string, value: string | number | boolean) => FilterBuilder;
  ilike: (column: string, pattern: string) => FilterBuilder;
  or: (filters: string) => FilterBuilder;
  gte: (column: string, value: string) => FilterBuilder;
  lte: (column: string, value: string) => FilterBuilder;
  contains: (column: string, value: readonly string[]) => FilterBuilder;
  in: (column: string, value: readonly string[]) => FilterBuilder;
  order: (column: string, options: { ascending: boolean; nullsFirst: boolean }) => FilterBuilder;
  range: (from: number, to: number) => FilterBuilder;
  abortSignal: (signal: AbortSignal) => FilterBuilder;
};

function jsonResponse(status: number, body: unknown): Response {
  const headers = new Headers(CORS_HEADERS);
  headers.set("content-type", "application/json");
  headers.set("cache-control", CACHE_CONTROL_NO_STORE);
  return new Response(JSON.stringify(body), { status, headers });
}

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function respond(response: Response, method: string, requestBody: unknown): Promise<Response> {
  return applyCacheControl(response, { method, requestBody }).then(withCors);
}

const rateLimitEnv = {
  get(name: string): string | undefined {
    return Deno.env.get(name);
  },
};

function logQueryError(error: QueryError): void {
  const message = (error.message ?? "")
    .replace(/https?:\/\/\S+/g, "[url]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\b/g, "[jwt]")
    .slice(0, 300);
  console.error("mcp: query failed", error.code ?? "error", message);
}

function assertSafeTerm(term: string): void {
  if (term.length < 1 || term.length > MAX_TERM_LENGTH || !SAFE_TERM.test(term)) {
    throw new Error("Search term is not safe to send.");
  }
}

function assertDay(value: string): void {
  if (!DAY.test(value)) throw new Error("Date filter is not a calendar day.");
}

function assertUuid(value: string): void {
  if (!UUID.test(value)) throw new Error("Identifier is not a UUID.");
}

function applyFilter(builder: FilterBuilder, filter: Filter): FilterBuilder {
  switch (filter.kind) {
    case "eq":
      assertColumn(filter.column);
      return builder.eq(filter.column, filter.value);
    case "ilike_exact":
      assertColumn(filter.column);
      return builder.ilike(filter.column, escapeLikeWildcards(filter.value));
    case "or_ilike_contains":
      for (const column of filter.columns) assertColumn(column);
      assertSafeTerm(filter.term);
      return builder.or(orIlikeContains(filter.columns, filter.term));
    case "gte":
      assertColumn(filter.column);
      assertDay(filter.value);
      return builder.gte(filter.column, filter.value);
    case "lte":
      assertColumn(filter.column);
      assertDay(filter.value);
      return builder.lte(filter.column, filter.value);
    case "contains":
      assertColumn(filter.column);
      return builder.contains(filter.column, [...filter.value]);
    case "in":
      assertColumn(filter.column);
      for (const id of filter.value) assertUuid(id);
      return builder.in(filter.column, [...filter.value]);
    case "or_eq":
      assertColumn(filter.columns[0]);
      assertColumn(filter.columns[1]);
      assertUuid(filter.value);
      return builder.or(
        `${filter.columns[0]}.eq.${filter.value},${filter.columns[1]}.eq.${filter.value}`,
      );
    case "name_or_alias":
      if (filter.value.length < 1 || filter.value.length > 200) {
        throw new Error("Name filter is empty or too long.");
      }
      return builder.or(nameOrAliasFilter(filter.value));
    default: {
      const unreachable: never = filter;
      throw new Error(`Unknown filter ${(unreachable as Filter).kind}.`);
    }
  }
}

function createAnonClient(url: string, key: string) {
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

async function hitRateLimit(url: string, key: string, args: RateLimitArgs) {
  const { data, error } = await createAnonClient(url, key)
    .rpc("mcp_rate_hit", args)
    .abortSignal(AbortSignal.timeout(QUERY_TIMEOUT_MS));
  if (error) return { data: null, error: { message: error.message } };
  return { data, error: null };
}

function createDb(url: string, key: string): Db {
  const client = createAnonClient(url, key);
  return async (query: Query) => {
    assertAllowedView(query.view);
    if (!/^[a-z_,]+$/.test(query.select)) throw new Error("Select list is not allowed.");
    const counted = query.head ? { count: "exact" as const, head: true } : { count: "exact" as const };
    let builder = client.from(query.view).select(query.select, counted) as unknown as FilterBuilder;
    for (const filter of query.filters) builder = applyFilter(builder, filter);
    for (const order of query.order) {
      assertColumn(order.column);
      builder = builder.order(order.column, {
        ascending: order.ascending,
        nullsFirst: order.nullsFirst,
      });
    }
    if (query.range && !query.head) builder = builder.range(query.range.from, query.range.to);
    let response: QueryResponse;
    try {
      response = await builder.abortSignal(AbortSignal.timeout(QUERY_TIMEOUT_MS));
    } catch (err) {
      console.error("mcp: query failed", err instanceof Error ? err.name : "error");
      throw new Error("upstream");
    }
    if (response.error) {
      logQueryError(response.error);
      throw new Error("upstream");
    }
    return { rows: Array.isArray(response.data) ? response.data : [], count: response.count };
  };
}

function toCallResult(result: ToolResult) {
  return {
    isError: result.isError,
    structuredContent: result.structuredContent,
    content: [{ type: "text" as const, text: JSON.stringify(result.structuredContent) }],
  };
}

function bind<T>(
  db: Db,
  parse: (input: unknown) => ParseResult<T>,
  run: (db: Db, input: T) => Promise<ToolResult>,
) {
  return async (args: unknown) => {
    const parsed = parse(args);
    if (!parsed.ok) return toCallResult(invalidInput(parsed.message));
    return toCallResult(await run(limitQueries(db), parsed.value));
  };
}

function field(meta: Record<string, unknown>) {
  return z.unknown().optional().meta(meta);
}

function toolSchema(shape: Record<string, ReturnType<typeof field>>, required: readonly string[]) {
  const meta: Record<string, unknown> = { additionalProperties: false };
  if (required.length > 0) meta.required = [...required];
  return z.object(shape).passthrough().meta(meta);
}

const limitField = () =>
  field({
    type: "integer",
    minimum: 1,
    maximum: MAX_LIMIT,
    default: DEFAULT_LIMIT,
    description: `Integer from 1 to ${MAX_LIMIT}. Default ${DEFAULT_LIMIT}. A value above ${MAX_LIMIT} is rejected, not clamped.`,
  });

const offsetField = () =>
  field({
    type: "integer",
    minimum: 0,
    maximum: MAX_OFFSET,
    default: 0,
    description: `Integer from 0 to ${MAX_OFFSET}. Default 0.`,
  });

const queryField = (required: boolean) =>
  field({
    type: "string",
    minLength: 2,
    maxLength: 200,
    description: `${required ? "Required. " : "Optional. "}String from 2 to 200 characters.`,
  });

const exactField = (label: string) =>
  field({
    type: "string",
    minLength: 1,
    maxLength: 100,
    description: `Optional. Exact ${label}, case-insensitive. 1 to 100 characters.`,
  });

const includeFutureField = () =>
  field({
    type: "boolean",
    default: false,
    description: "When false, claims dated after today in Europe/Rome are hidden. Default false.",
  });

const dateField = (label: string) =>
  field({
    type: "string",
    description: `Optional ${label} bound: YYYY, YYYY-MM, or YYYY-MM-DD.`,
  });

function createServer(db: Db): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );

  server.registerTool("search_sources", {
    title: "Search sources",
    description:
      "Search approved sources that a public claim cites. Matches title, publisher, key point, topic, short id, CELEX and procedure number. Returns up to limit results per page (default 20, max 50); total is the full match count; use offset to page.",
    inputSchema: toolSchema({
      query: queryField(true),
      publisher: exactField("publisher"),
      jurisdiction: exactField("jurisdiction"),
      source_type: exactField("source type"),
      limit: limitField(),
      offset: offsetField(),
    }, ["query"]),
    annotations: READ_ONLY,
  }, bind(db, parseSearchSources, searchSources));

  server.registerTool("get_entity", {
    title: "Get entity",
    description:
      "Fetch one approved entity by id, short_id, or exact name (a name or an alias). Returns themes, aliases and that entity's claims, newest first. Future-dated claims are hidden unless include_future is true. If the name matches more than one entity, candidates are returned and claims are not.",
    inputSchema: toolSchema({
      id: field({ type: "string", format: "uuid", description: "Entity id. Provide exactly one of id, short_id, or name." }),
      short_id: field({ type: "string", minLength: 1, maxLength: 40, description: "Entity short id. 1 to 40 characters." }),
      name: field({ type: "string", minLength: 1, maxLength: 200, description: "Exact entity name or alias, case-insensitive. 1 to 200 characters." }),
      claims_limit: field({
        type: "integer",
        minimum: 1,
        maximum: MAX_LIMIT,
        default: DEFAULT_LIMIT,
        description: `How many claims to return. Integer from 1 to ${MAX_LIMIT}. Default ${DEFAULT_LIMIT}.`,
      }),
      include_future: includeFutureField(),
    }, []),
    annotations: READ_ONLY,
  }, bind(db, parseGetEntity, getEntity));

  server.registerTool("list_timeline", {
    title: "List timeline",
    description:
      "List approved claims, newest first. A claim matches a from/to range when its period overlaps that range (period_end on or after the start of from, and period_start on or before the end of to), so a year-only claim matches a range inside that year. Future-dated claims are hidden unless include_future is true. When include_future is false and future-dated claims match the same filters, the result includes hidden_future_count and a note telling you to pass include_future=true.",
    inputSchema: toolSchema({
      from: dateField("start"),
      to: dateField("end"),
      entity_id: field({ type: "string", format: "uuid", description: "Optional. Keep claims whose from or to entity has this id." }),
      theme: field({ type: "string", description: "Optional theme slug." }),
      legal_state: field({
        type: "string",
        enum: [...LEGAL_STATES],
        description: `Optional. One of: ${LEGAL_STATES.join(", ")}.`,
      }),
      query: queryField(false),
      include_future: includeFutureField(),
      limit: limitField(),
      offset: offsetField(),
    }, []),
    annotations: READ_ONLY,
  }, bind(db, parseListTimeline, listTimeline));

  server.registerTool("get_claim", {
    title: "Get claim",
    description:
      "Fetch one approved claim by id or claim_key. This is the current approved version. A future-dated claim is returned when asked for by id or key, with is_future true. Not found is an empty result, not an error.",
    inputSchema: toolSchema({
      id: field({ type: "string", format: "uuid", description: "Claim id. Provide exactly one of id or claim_key." }),
      claim_key: field({ type: "string", minLength: 1, maxLength: 200, description: "Claim key. 1 to 200 characters." }),
    }, []),
    annotations: READ_ONLY,
  }, bind(db, parseGetClaim, getClaim));

  server.registerTool("get_claim_provenance", {
    title: "Get claim provenance",
    description:
      "Fetch provenance and public source records (locator, CELEX, procedure number, last_verified_at) plus a short claim header for one approved claim. Does not return claim body, entities, themes, or legal state — call get_claim for those.",
    inputSchema: toolSchema({
      id: field({ type: "string", format: "uuid", description: "Claim id. Provide exactly one of id or claim_key." }),
      claim_key: field({ type: "string", minLength: 1, maxLength: 200, description: "Claim key. 1 to 200 characters." }),
    }, []),
    annotations: READ_ONLY,
  }, bind(db, parseGetClaimProvenance, getClaimProvenance));

  server.registerTool("search_entities", {
    title: "Search entities",
    description:
      "Search approved entities by name, alias text, short id and description. Ordered by relevance: exact name, alias, or short_id first, then other name, alias, or short_id matches, then description matches, then by claim count. A single term of at most 3 characters matches a whole word, so SEC does not match inside securities. Each entity includes match_type (exact, name_or_alias, or description). claim_count includes future-dated claims, whereas get_entity hides future-dated claims by default unless include_future is true.",
    inputSchema: toolSchema({
      query: queryField(true),
      kind: exactField("kind"),
      jurisdiction: exactField("jurisdiction"),
      limit: limitField(),
      offset: offsetField(),
    }, ["query"]),
    annotations: READ_ONLY,
  }, bind(db, parseSearchEntities, searchEntities));

  server.registerTool("list_themes", {
    title: "List themes",
    description:
      "List the themes on the public map, one row per theme, with how many entities use it. Optional group slug. There is no page size; the read is capped at 1000 rows and fails if that ceiling is hit.",
    inputSchema: toolSchema({
      group: field({ type: "string", description: "Optional group slug." }),
    }, []),
    annotations: READ_ONLY,
  }, bind(db, parseListThemes, listThemes));

  return server;
}

async function readLimited(request: Request): Promise<Request | Response> {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS" || request.method === "DELETE") {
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

function readEnv(): { url: string; key: string } | Response {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !key) {
    const missing: string[] = [];
    if (!url) missing.push("SUPABASE_URL");
    if (!key) missing.push("SUPABASE_ANON_KEY");
    console.error(`mcp: missing ${missing.join(", ")}`);
    return jsonResponse(500, {
      error: { code: "upstream_error", message: "The data service is not configured." },
    });
  }
  return { url, key };
}

/**
 * Edge Functions prefix the path with the function name. Some local runs
 * pass "/" instead. Rewrite that to "/mcp" so basePath("/mcp") matches either.
 */
function prefixed(request: Request): Request {
  const url = new URL(request.url);
  if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) return request;
  const suffix = url.pathname === "/" ? "" : url.pathname;
  url.pathname = `/mcp${suffix}`;
  return new Request(url, request);
}

const app = new Hono({ strict: false }).basePath("/mcp");

app.options("*", () => new Response(null, { status: 204, headers: CORS_HEADERS }));

app.notFound(() =>
  jsonResponse(404, { error: { code: "invalid_input", message: "Not found." } })
);

app.onError((err, _c) => {
  console.error("mcp: request failed", err instanceof Error ? err.name : "error");
  return jsonResponse(500, {
    error: { code: "upstream_error", message: "The data service did not answer. Try again." },
  });
});

app.all("*", async (c) => {
  if (c.req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const env = readEnv();
  if (env instanceof Response) return env;
  const limited = await readLimited(c.req.raw);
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
    method: c.req.method,
    headers: c.req.raw.headers,
    env: rateLimitEnv,
    cost,
    rpc: (args) => hitRateLimit(env.url, env.key, args),
  });
  if (decision.action === "deny") {
    return rateLimitedResponse(decision.retryAfter, CORS_HEADERS);
  }
  const server = createServer(createDb(env.url, env.key));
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
});

Deno.serve((request) => app.fetch(prefixed(request)));
