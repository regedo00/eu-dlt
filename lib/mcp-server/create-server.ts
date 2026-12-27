/**
 * MCP server factory for the seven public read-only tools.
 * Used by the Vercel route. The Supabase Edge Function keeps an equivalent
 * registration so Deno deploy does not need the Node package graph.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  DEFAULT_LIMIT,
  LEGAL_STATES,
  MAX_LIMIT,
  MAX_OFFSET,
  SERVER_INSTRUCTIONS,
  SERVER_NAME,
  SERVER_VERSION,
} from "@/supabase/functions/_shared/constants.ts";
import { limitQueries, type Db } from "@/supabase/functions/_shared/db.ts";
import {
  getClaim,
  getClaimProvenance,
  getEntity,
  invalidInput,
  listThemes,
  listTimeline,
  searchEntities,
  searchSources,
  type ToolResult,
} from "@/supabase/functions/_shared/tools.ts";
import {
  parseGetClaim,
  parseGetClaimProvenance,
  parseGetEntity,
  parseListThemes,
  parseListTimeline,
  parseSearchEntities,
  parseSearchSources,
  type ParseResult,
} from "@/supabase/functions/_shared/validate.ts";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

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

export function createMcpServer(db: Db): McpServer {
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
