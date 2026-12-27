import {
  ALLOWED_VIEWS,
  MAX_QUERIES_PER_CALL,
  type AllowedView,
} from "./constants.ts";

export type EqFilter = {
  kind: "eq";
  column: string;
  value: string | number | boolean;
};

export type IlikeExactFilter = {
  kind: "ilike_exact";
  column: string;
  value: string;
};

export type OrIlikeContainsFilter = {
  kind: "or_ilike_contains";
  columns: readonly string[];
  term: string;
};

export type CompareFilter = {
  kind: "gte" | "lte";
  column: string;
  value: string;
};

export type ContainsFilter = {
  kind: "contains";
  column: string;
  value: readonly string[];
};

export type InFilter = {
  kind: "in";
  column: string;
  value: readonly string[];
};

export type OrEqFilter = {
  kind: "or_eq";
  columns: readonly [string, string];
  value: string;
};

export type NameOrAliasFilter = {
  kind: "name_or_alias";
  value: string;
};

export type Filter =
  | EqFilter
  | IlikeExactFilter
  | OrIlikeContainsFilter
  | CompareFilter
  | ContainsFilter
  | InFilter
  | OrEqFilter
  | NameOrAliasFilter;

export type Order = {
  column: string;
  ascending: boolean;
  nullsFirst: boolean;
};

export type Query = {
  view: AllowedView;
  select: string;
  filters: Filter[];
  order: Order[];
  range: { from: number; to: number } | null;
  /** Exact count and no rows. range is ignored. */
  head?: boolean;
};

export type QueryResult = {
  rows: unknown[];
  count: number | null;
};

export type Db = (query: Query) => Promise<QueryResult>;

const COLUMN = /^[a-z_]+$/;

export function assertColumn(column: string): void {
  if (!COLUMN.test(column)) {
    throw new Error("Column is not allowed.");
  }
}

export function assertAllowedView(view: string): asserts view is AllowedView {
  if (!(ALLOWED_VIEWS as readonly string[]).includes(view)) {
    throw new Error("View is not in ALLOWED_VIEWS.");
  }
}

/** At most `max` queries per tool call. Also rejects a view outside the allowlist. */
export function limitQueries(db: Db, max: number = MAX_QUERIES_PER_CALL): Db {
  let used = 0;
  return async (query) => {
    assertAllowedView(query.view);
    used += 1;
    if (used > max) {
      throw new Error("Query cap exceeded.");
    }
    return db(query);
  };
}
