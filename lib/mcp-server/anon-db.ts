/**
 * Anon-key query runner for the public MCP tools.
 * Takes a duck-typed Supabase client so Deno and Node can each construct it.
 */

import {
  MAX_TERM_LENGTH,
  QUERY_TIMEOUT_MS,
} from "@/supabase/functions/_shared/constants.ts";
import {
  assertAllowedView,
  assertColumn,
  type Db,
  type Filter,
  type Query,
} from "@/supabase/functions/_shared/db.ts";
import type {
  RateLimitArgs,
  RateLimitRpcResult,
} from "@/supabase/functions/_shared/rate_limit.ts";
import {
  escapeLikeWildcards,
  nameOrAliasFilter,
  orIlikeContains,
} from "@/supabase/functions/_shared/search.ts";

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

export type AnonSelectBuilder = {
  select: (
    columns: string,
    options: { count: "exact"; head?: boolean },
  ) => FilterBuilder;
};

export type AnonRpcBuilder = PromiseLike<{ data: unknown; error: QueryError | null }> & {
  abortSignal: (signal: AbortSignal) => PromiseLike<{ data: unknown; error: QueryError | null }>;
};

export type AnonClient = {
  from: (view: string) => AnonSelectBuilder;
  rpc: (name: string, args: RateLimitArgs) => AnonRpcBuilder;
};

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

function logQueryError(error: QueryError): void {
  const message = (error.message ?? "")
    .replace(/https?:\/\/\S+/g, "[url]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\b/g, "[jwt]")
    .slice(0, 300);
  console.error("mcp: query failed", error.code ?? "error", message);
}

export function createDb(client: AnonClient): Db {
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

export async function hitRateLimit(
  client: AnonClient,
  args: RateLimitArgs,
): Promise<RateLimitRpcResult> {
  const { data, error } = await client
    .rpc("mcp_rate_hit", args)
    .abortSignal(AbortSignal.timeout(QUERY_TIMEOUT_MS));
  if (error) return { data: null, error: { message: error.message ?? "rpc failed" } };
  return { data, error: null };
}
