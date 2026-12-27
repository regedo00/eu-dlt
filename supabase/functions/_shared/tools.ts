import {
  DESCRIPTION_ONLY_ENTITY_NOTE,
  ENTITY_SEARCH_CEILING,
  ENTITY_SEARCH_COLUMNS,
  MAX_LIMIT,
  SOURCE_SEARCH_COLUMNS,
  STRING_CAP,
  THEME_ROW_CEILING,
  TIMELINE_SEARCH_COLUMNS,
  UPSTREAM_MESSAGE,
  VIEW_ENTITIES,
  VIEW_SOURCES,
  VIEW_THEMES,
  VIEW_TIMELINE,
  emptyNote,
  hiddenFutureNote,
  MAP_ENTITY_THEME_SELECT,
  PUBLIC_ENTITIES_SELECT,
  PUBLIC_SOURCES_SELECT,
  PUBLIC_TIMELINE_SELECT,
} from "./constants.ts";
import type { Db, Filter, Order, Query } from "./db.ts";
import { sanitizeTerms } from "./search.ts";
import {
  asArray,
  asRecord,
  classifyEntityMatch,
  cleanString,
  entityMatchesName,
  latestVerified,
  pageInfo,
  pageRange,
  shapeClaim,
  shapeClaimHeader,
  shapeEntity,
  shapeProvenanceSource,
  shapeSource,
  sourceIdFromClaimSource,
  withNotices,
  type EntityMatchType,
  type ShapedClaim,
  type ShapedEntity,
} from "./shape.ts";
import type {
  GetClaimInput,
  GetEntityInput,
  ListThemesInput,
  ListTimelineInput,
  SearchEntitiesInput,
  SearchSourcesInput,
} from "./validate.ts";

export type ErrorCode = "invalid_input" | "not_found" | "upstream_error";

export type ToolResult = {
  isError: boolean;
  structuredContent: Record<string, unknown>;
};

export function invalidInput(message: string): ToolResult {
  return {
    isError: true,
    structuredContent: { error: { code: "invalid_input" satisfies ErrorCode, message } },
  };
}

export function upstreamError(): ToolResult {
  return {
    isError: true,
    structuredContent: {
      error: { code: "upstream_error" satisfies ErrorCode, message: UPSTREAM_MESSAGE },
    },
  };
}

function ok(dataAsOf: string | null, payload: Record<string, unknown>): ToolResult {
  return { isError: false, structuredContent: withNotices(dataAsOf, payload) };
}

async function guard(run: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await run();
  } catch (err) {
    console.error("mcp: tool failed", err instanceof Error ? err.name : "error");
    return upstreamError();
  }
}

/** Dataset-wide latest last_verified_at from public_sources, or null when none. */
async function datasetDataAsOf(db: Db): Promise<string | null> {
  const result = await db({
    view: VIEW_SOURCES,
    select: "last_verified_at",
    filters: [],
    order: [{ column: "last_verified_at", ascending: false, nullsFirst: false }],
    range: { from: 0, to: 0 },
  });
  const row = asRecord(result.rows[0]);
  return latestVerified([row?.last_verified_at ?? null]);
}

async function okWithDataAsOf(db: Db, payload: Record<string, unknown>): Promise<ToolResult> {
  return ok(await datasetDataAsOf(db), payload);
}

async function themeExists(db: Db, theme: string): Promise<boolean> {
  const result = await db({
    view: VIEW_THEMES,
    select: "theme_slug",
    filters: [{ kind: "eq", column: "theme_slug", value: theme }],
    order: [],
    range: { from: 0, to: 0 },
  });
  return result.rows.length > 0;
}

const NEWEST: Order[] = [
  { column: "period_start", ascending: false, nullsFirst: false },
  { column: "claim_key", ascending: true, nullsFirst: false },
];

function futureFilter(includeFuture: boolean): Filter[] {
  if (includeFuture) return [];
  return [{ kind: "eq", column: "is_future", value: false }];
}

function termFilters(columns: readonly string[], terms: readonly string[]): Filter[] {
  return terms.map((term) => ({ kind: "or_ilike_contains", columns, term }));
}

function takeClaims(rows: unknown[]): { claims: ShapedClaim[]; warnings: string[] } {
  const claims: ShapedClaim[] = [];
  const warnings: string[] = [];
  for (const row of rows) {
    const shaped = shapeClaim(row);
    if ("warning" in shaped) warnings.push(shaped.warning);
    else claims.push(shaped.claim);
  }
  return { claims, warnings };
}

function withWarnings(payload: Record<string, unknown>, warnings: string[]): Record<string, unknown> {
  if (warnings.length === 0) return payload;
  return { ...payload, warnings };
}

export function searchSources(db: Db, input: SearchSourcesInput): Promise<ToolResult> {
  return guard(async () => {
    const terms = sanitizeTerms(input.query);
    if (!terms.ok) return invalidInput(terms.message);
    const filters: Filter[] = termFilters(SOURCE_SEARCH_COLUMNS, terms.terms);
    if (input.publisher) filters.push({ kind: "ilike_exact", column: "publisher", value: input.publisher });
    if (input.jurisdiction) {
      filters.push({ kind: "ilike_exact", column: "jurisdiction", value: input.jurisdiction });
    }
    if (input.sourceType) filters.push({ kind: "ilike_exact", column: "source_type", value: input.sourceType });
    const query: Query = {
      view: VIEW_SOURCES,
      select: PUBLIC_SOURCES_SELECT,
      filters,
      order: [
        { column: "publication_date", ascending: false, nullsFirst: false },
        { column: "short_id", ascending: true, nullsFirst: false },
      ],
      range: pageRange(input.limit, input.offset),
    };
    const result = await db(query);
    const sources = result.rows.map(shapeSource);
    const payload: Record<string, unknown> = {
      sources,
      ...pageInfo(result.count, input.limit, input.offset, result.rows.length),
    };
    if (sources.length === 0) payload.note = emptyNote("source");
    return okWithDataAsOf(db, payload);
  });
}

export function getEntity(db: Db, input: GetEntityInput): Promise<ToolResult> {
  return guard(async () => {
    const filters: Filter[] = [];
    if (input.id) filters.push({ kind: "eq", column: "id", value: input.id });
    else if (input.shortId) filters.push({ kind: "eq", column: "short_id", value: input.shortId });
    else if (input.name) filters.push({ kind: "name_or_alias", value: input.name });
    const lookup: Query = {
      view: VIEW_ENTITIES,
      select: PUBLIC_ENTITIES_SELECT,
      filters,
      order: [
        { column: "claim_count", ascending: false, nullsFirst: false },
        { column: "name", ascending: true, nullsFirst: false },
      ],
      range: pageRange(MAX_LIMIT, 0),
    };
    const found = await db(lookup);
    const matched = input.name
      ? found.rows.filter((row) => entityMatchesName(row, input.name as string))
      : found.rows;
    if (matched.length === 0) {
      return okWithDataAsOf(db, { entities: [], claims: [], note: emptyNote("entity") });
    }
    const capped = found.count != null && found.count > found.rows.length;
    if (matched.length > 1 || capped) {
      return okWithDataAsOf(db, {
        candidates: matched.map((row) => {
          const entity = shapeEntity(row);
          return { id: entity.id, short_id: entity.short_id, name: entity.name, kind: entity.kind };
        }),
        claims: [],
        note: "More than one approved entity matches. Use id or short_id.",
      });
    }
    const entity = shapeEntity(matched[0]);
    if (entity.id == null) {
      return okWithDataAsOf(db, { entities: [], claims: [], note: emptyNote("entity") });
    }
    const claimsQuery: Query = {
      view: VIEW_TIMELINE,
      select: PUBLIC_TIMELINE_SELECT,
      filters: [
        { kind: "or_eq", columns: ["from_entity_id", "to_entity_id"], value: entity.id },
        ...futureFilter(input.includeFuture),
      ],
      order: NEWEST,
      range: pageRange(input.claimsLimit, 0),
    };
    const claimsResult = await db(claimsQuery);
    const { claims, warnings } = takeClaims(claimsResult.rows);
    const payload = withWarnings(
      {
        entity,
        claims,
        total: claimsResult.count ?? claims.length,
        limit: input.claimsLimit,
        has_more: pageInfo(claimsResult.count, input.claimsLimit, 0, claimsResult.rows.length).has_more,
      },
      warnings,
    );
    if (claims.length === 0) payload.note = emptyNote("claim");
    return okWithDataAsOf(db, payload);
  });
}

function timelineFilters(
  input: ListTimelineInput,
  isFuture: boolean | null,
  terms: readonly string[] | null,
): Filter[] {
  const filters: Filter[] = [];
  if (isFuture !== null) filters.push({ kind: "eq", column: "is_future", value: isFuture });
  if (input.from) filters.push({ kind: "gte", column: "period_end", value: input.from.start });
  if (input.to) filters.push({ kind: "lte", column: "period_start", value: input.to.end });
  if (input.entityId) {
    filters.push({ kind: "or_eq", columns: ["from_entity_id", "to_entity_id"], value: input.entityId });
  }
  if (input.theme) filters.push({ kind: "contains", column: "theme_slugs", value: [input.theme] });
  if (input.legalState) filters.push({ kind: "eq", column: "legal_state", value: input.legalState });
  if (terms) filters.push(...termFilters(TIMELINE_SEARCH_COLUMNS, terms));
  return filters;
}

export function listTimeline(db: Db, input: ListTimelineInput): Promise<ToolResult> {
  return guard(async () => {
    let terms: string[] | null = null;
    if (input.query) {
      const parsed = sanitizeTerms(input.query);
      if (!parsed.ok) return invalidInput(parsed.message);
      terms = parsed.terms;
    }
    const filters = timelineFilters(input, input.includeFuture ? null : false, terms);
    const query: Query = {
      view: VIEW_TIMELINE,
      select: PUBLIC_TIMELINE_SELECT,
      filters,
      order: NEWEST,
      range: pageRange(input.limit, input.offset),
    };
    const result = await db(query);
    let hiddenFutureCount = 0;
    if (!input.includeFuture) {
      const counted = await db({
        view: VIEW_TIMELINE,
        select: PUBLIC_TIMELINE_SELECT,
        filters: timelineFilters(input, true, terms),
        order: [],
        range: null,
        head: true,
      });
      hiddenFutureCount = counted.count ?? 0;
    }
    const matched = result.count ?? result.rows.length;
    if (input.theme && matched === 0) {
      const exists = await themeExists(db, input.theme);
      if (!exists) {
        return invalidInput(`Unknown theme "${input.theme}". Call list_themes to see valid theme slugs.`);
      }
    }
    const { claims, warnings } = takeClaims(result.rows);
    const payload = withWarnings(
      {
        claims,
        ...pageInfo(result.count, input.limit, input.offset, result.rows.length),
      },
      warnings,
    );
    const notes: string[] = [];
    if (claims.length === 0) notes.push(emptyNote("claim"));
    if (hiddenFutureCount > 0) {
      payload.hidden_future_count = hiddenFutureCount;
      notes.push(hiddenFutureNote(hiddenFutureCount));
    }
    if (notes.length > 0) payload.note = notes.join(" ");
    return okWithDataAsOf(db, payload);
  });
}

function claimLookup(input: GetClaimInput): Query {
  const filters: Filter[] = input.id
    ? [{ kind: "eq", column: "claim_id", value: input.id }]
    : [{ kind: "eq", column: "claim_key", value: input.claimKey ?? "" }];
  return {
    view: VIEW_TIMELINE,
    select: PUBLIC_TIMELINE_SELECT,
    filters,
    order: [],
    range: { from: 0, to: 0 },
  };
}

export function getClaim(db: Db, input: GetClaimInput): Promise<ToolResult> {
  return guard(async () => {
    const result = await db(claimLookup(input));
    if (result.rows.length === 0) {
      return okWithDataAsOf(db, { claims: [], note: emptyNote("claim") });
    }
    const { claims, warnings } = takeClaims(result.rows.slice(0, 1));
    const payload = withWarnings({ claims }, warnings);
    if (claims.length === 0) payload.note = emptyNote("claim");
    return okWithDataAsOf(db, payload);
  });
}

export function getClaimProvenance(db: Db, input: GetClaimInput): Promise<ToolResult> {
  return guard(async () => {
    const result = await db(claimLookup(input));
    if (result.rows.length === 0) {
      return okWithDataAsOf(db, { claims: [], sources: [], note: emptyNote("claim") });
    }
    const row = asRecord(result.rows[0]);
    const header = shapeClaimHeader(row);
    const embedded = asArray(row?.sources);
    const ids: string[] = [];
    const locators = new Map<string, unknown>();
    for (const item of embedded) {
      const id = sourceIdFromClaimSource(item);
      if (id == null || locators.has(id)) continue;
      if (ids.length === MAX_LIMIT) break;
      ids.push(id);
      locators.set(id, asRecord(item)?.quote_or_locator);
    }
    if (ids.length === 0 || header == null) {
      const key = header?.claim_key ?? header?.claim_id ?? "unknown";
      return okWithDataAsOf(db, {
        claims: [],
        sources: [],
        warnings: [`Claim ${key} was omitted because it has no source citation.`],
        note: emptyNote("claim"),
      });
    }
    let fullRows: unknown[] = [];
    if (ids.length > 0) {
      const sourcesQuery: Query = {
        view: VIEW_SOURCES,
        select: PUBLIC_SOURCES_SELECT,
        filters: [{ kind: "in", column: "id", value: ids }],
        order: [],
        range: pageRange(ids.length, 0),
      };
      const sourcesResult = await db(sourcesQuery);
      fullRows = sourcesResult.rows;
    }
    const byId = new Map<string, unknown>();
    for (const sourceRow of fullRows) {
      const id = shapeSource(sourceRow).id;
      if (id) byId.set(id.toLowerCase(), sourceRow);
    }
    const warnings: string[] = [];
    const sources = ids.map((id) => {
      const full = byId.get(id.toLowerCase());
      if (!full) warnings.push(`Source ${id} was not on the public source list.`);
      return shapeProvenanceSource(full ?? { id }, locators.get(id));
    });
    const payload = withWarnings({ claims: [header], sources }, warnings);
    return okWithDataAsOf(db, payload);
  });
}

const ENTITY_ORDER: Order[] = [
  { column: "claim_count", ascending: false, nullsFirst: false },
  { column: "name", ascending: true, nullsFirst: false },
];

const MATCH_TIER: Record<EntityMatchType, number> = {
  exact: 0,
  name_or_alias: 1,
  description: 2,
};

type RankedEntity = ShapedEntity & { match_type: EntityMatchType };

function isShortSingleTerm(terms: readonly string[]): boolean {
  return terms.length === 1 && terms[0].length <= 3;
}

function entityFilters(input: SearchEntitiesInput, terms: readonly string[]): Filter[] {
  const filters: Filter[] = termFilters(ENTITY_SEARCH_COLUMNS, terms);
  if (input.kind) filters.push({ kind: "ilike_exact", column: "kind", value: input.kind });
  if (input.jurisdiction) {
    filters.push({ kind: "ilike_exact", column: "jurisdiction", value: input.jurisdiction });
  }
  return filters;
}

function compareRanked(left: RankedEntity, right: RankedEntity): number {
  const byTier = MATCH_TIER[left.match_type] - MATCH_TIER[right.match_type];
  if (byTier !== 0) return byTier;
  const leftClaims = left.claim_count ?? Number.NEGATIVE_INFINITY;
  const rightClaims = right.claim_count ?? Number.NEGATIVE_INFINITY;
  if (leftClaims !== rightClaims) return rightClaims - leftClaims;
  return (left.name ?? "").localeCompare(right.name ?? "", "en");
}

function rankEntities(
  rows: readonly unknown[],
  query: string,
  terms: readonly string[],
  wordBoundary: boolean,
): RankedEntity[] {
  const ranked: RankedEntity[] = [];
  for (const row of rows) {
    const matchType = classifyEntityMatch(row, query, terms, wordBoundary);
    if (matchType == null) continue;
    ranked.push({ ...shapeEntity(row), match_type: matchType });
  }
  ranked.sort(compareRanked);
  return ranked;
}

function labelEntity(row: unknown, query: string, terms: readonly string[]): RankedEntity {
  const matchType = classifyEntityMatch(row, query, terms, false) ?? "description";
  return { ...shapeEntity(row), match_type: matchType };
}

export function searchEntities(db: Db, input: SearchEntitiesInput): Promise<ToolResult> {
  return guard(async () => {
    const terms = sanitizeTerms(input.query);
    if (!terms.ok) return invalidInput(terms.message);
    const filters = entityFilters(input, terms.terms);
    const fetched = await db({
      view: VIEW_ENTITIES,
      select: PUBLIC_ENTITIES_SELECT,
      filters,
      order: ENTITY_ORDER,
      range: { from: 0, to: ENTITY_SEARCH_CEILING - 1 },
    });
    const overflow =
      (fetched.count != null && fetched.count > ENTITY_SEARCH_CEILING) ||
      (fetched.count == null && fetched.rows.length >= ENTITY_SEARCH_CEILING);
    if (overflow) {
      let rows: unknown[];
      let count = fetched.count;
      const pageFits = input.offset + input.limit <= fetched.rows.length;
      const pastEnd = fetched.count != null && input.offset >= fetched.count;
      if (pastEnd) {
        rows = [];
      } else if (pageFits) {
        rows = fetched.rows.slice(input.offset, input.offset + input.limit);
      } else {
        const page = await db({
          view: VIEW_ENTITIES,
          select: PUBLIC_ENTITIES_SELECT,
          filters,
          order: ENTITY_ORDER,
          range: pageRange(input.limit, input.offset),
        });
        rows = page.rows;
        count = page.count ?? fetched.count;
      }
      const entities = rows.map((row) => labelEntity(row, input.query, terms.terms));
      return okWithDataAsOf(db, {
        entities,
        ...pageInfo(count, input.limit, input.offset, rows.length),
      });
    }
    const ranked = rankEntities(fetched.rows, input.query, terms.terms, isShortSingleTerm(terms.terms));
    const page = ranked.slice(input.offset, input.offset + input.limit);
    const payload: Record<string, unknown> = {
      entities: page,
      ...pageInfo(ranked.length, input.limit, input.offset, page.length),
    };
    if (ranked.length === 0) payload.note = emptyNote("entity");
    else if (ranked.every((entity) => entity.match_type === "description")) {
      payload.note = DESCRIPTION_ONLY_ENTITY_NOTE;
    }
    return okWithDataAsOf(db, payload);
  });
}

type ThemeAcc = {
  slug: string;
  label: string | null;
  description: string | null;
  group_slug: string | null;
  group_label: string | null;
  group_sort: number;
  theme_sort: number;
  entities: Set<string>;
};

export function listThemes(db: Db, input: ListThemesInput): Promise<ToolResult> {
  return guard(async () => {
    const filters: Filter[] = [];
    if (input.group) filters.push({ kind: "eq", column: "group_slug", value: input.group });
    const query: Query = {
      view: VIEW_THEMES,
      select: MAP_ENTITY_THEME_SELECT,
      filters,
      order: [
        { column: "group_sort", ascending: true, nullsFirst: false },
        { column: "theme_sort", ascending: true, nullsFirst: false },
      ],
      range: { from: 0, to: THEME_ROW_CEILING - 1 },
    };
    const result = await db(query);
    if (result.rows.length >= THEME_ROW_CEILING) {
      console.error("mcp: map_entity_themes returned the 1000-row ceiling");
      return upstreamError();
    }
    const bySlug = new Map<string, ThemeAcc>();
    for (const value of result.rows) {
      const row = asRecord(value);
      if (!row) continue;
      const slug = typeof row.theme_slug === "string" ? row.theme_slug : "";
      if (slug === "") continue;
      let acc = bySlug.get(slug);
      if (!acc) {
        acc = {
          slug,
          label: typeof row.theme_label === "string" ? row.theme_label : null,
          description: typeof row.theme_description === "string" ? row.theme_description : null,
          group_slug: typeof row.group_slug === "string" ? row.group_slug : null,
          group_label: typeof row.group_label === "string" ? row.group_label : null,
          group_sort: typeof row.group_sort === "number" ? row.group_sort : 0,
          theme_sort: typeof row.theme_sort === "number" ? row.theme_sort : 0,
          entities: new Set<string>(),
        };
        bySlug.set(slug, acc);
      }
      if (typeof row.entity_id === "string" && row.entity_id !== "") acc.entities.add(row.entity_id);
    }
    const themes = [...bySlug.values()]
      .sort((a, b) => a.group_sort - b.group_sort || a.theme_sort - b.theme_sort || a.slug.localeCompare(b.slug))
      .map((theme) => ({
        slug: cleanString(theme.slug, STRING_CAP),
        label: cleanString(theme.label, STRING_CAP),
        description: cleanString(theme.description, STRING_CAP),
        group_slug: cleanString(theme.group_slug, STRING_CAP),
        group_label: cleanString(theme.group_label, STRING_CAP),
        entity_count: theme.entities.size,
      }))
      .filter((theme) => theme.slug != null);
    const payload: Record<string, unknown> = { themes };
    if (themes.length === 0) payload.note = emptyNote("theme");
    return okWithDataAsOf(db, payload);
  });
}
