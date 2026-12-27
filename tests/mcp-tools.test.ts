import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DESCRIPTION_ONLY_ENTITY_NOTE,
  ENTITY_SEARCH_CEILING,
  ENTITY_SEARCH_COLUMNS,
  MAX_QUERIES_PER_CALL,
  NOT_LEGAL_ADVICE,
  PUBLIC_ENTITIES_SELECT,
  PUBLIC_SOURCES_SELECT,
  PUBLIC_TIMELINE_SELECT,
  SOURCE_SEARCH_COLUMNS,
  THEME_ROW_CEILING,
  TIMELINE_SEARCH_COLUMNS,
  UNTRUSTED_CONTENT_NOTICE,
  UPSTREAM_MESSAGE,
  VIEW_ENTITIES,
  VIEW_SOURCES,
  VIEW_THEMES,
  VIEW_TIMELINE,
  emptyNote,
  hiddenFutureNote,
} from "../supabase/functions/_shared/constants.ts";
import type { Db, Query, QueryResult } from "../supabase/functions/_shared/db.ts";
import {
  getClaim,
  getClaimProvenance,
  getEntity,
  listThemes,
  listTimeline,
  searchEntities,
  searchSources,
  type ToolResult,
} from "../supabase/functions/_shared/tools.ts";
import {
  parseGetClaim,
  parseGetEntity,
  parseListThemes,
  parseListTimeline,
  parseSearchEntities,
  parseSearchSources,
} from "../supabase/functions/_shared/validate.ts";

const CLAIM = "11111111-1111-4111-8111-111111111111";
const FROM = "22222222-2222-4222-8222-222222222222";
const TO = "33333333-3333-4333-8333-333333333333";
const SOURCE = "44444444-4444-4444-8444-444444444444";
const DATASET_AS_OF = "2026-09-15T12:00:00.000Z";

function isDataAsOfQuery(query: Query): boolean {
  return (
    query.view === VIEW_SOURCES &&
    query.select === "last_verified_at" &&
    query.filters.length === 0 &&
    query.range?.from === 0 &&
    query.range?.to === 0
  );
}

function capture(
  responses: Array<QueryResult | Error>,
  dataAsOf: string | null = DATASET_AS_OF,
): { db: Db; queries: Query[] } {
  const queries: Query[] = [];
  let index = 0;
  const db: Db = async (query) => {
    queries.push(query);
    if (isDataAsOfQuery(query)) {
      if (dataAsOf == null) return { rows: [], count: 0 };
      return { rows: [{ last_verified_at: dataAsOf }], count: 1 };
    }
    const next = responses[index] ?? { rows: [], count: 0 };
    index += 1;
    if (next instanceof Error) throw next;
    return next;
  };
  return { db, queries };
}

function themeExistsRow(slug: string): QueryResult {
  return { rows: [{ theme_slug: slug }], count: 1 };
}

function notices(result: ToolResult): void {
  assert.equal(result.isError, false);
  assert.equal(result.structuredContent.not_legal_advice, NOT_LEGAL_ADVICE);
  assert.equal(result.structuredContent.untrusted_content_notice, UNTRUSTED_CONTENT_NOTICE);
  assert.equal("data_as_of" in result.structuredContent, true);
}

function claimRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    claim_id: CLAIM,
    claim_key: "pilot-regime",
    version: 1,
    legal_state: "in_force",
    relation_label: "regulates",
    body: "The pilot regime applies.",
    timeline_date: "2023-03-23",
    date_field: "applicable_from",
    date_precision: "day",
    period_start: "2023-03-23",
    period_end: "2023-03-23",
    is_future: false,
    last_verified_at: "2026-01-02T03:04:05.000Z",
    from_entity_id: FROM,
    from_entity_short_id: "eu",
    from_entity_name: "European Union",
    from_entity_kind: "institution",
    to_entity_id: TO,
    to_entity_short_id: "pilot",
    to_entity_name: "DLT Pilot Regime",
    to_entity_kind: "regime",
    theme_slugs: ["pilot-regime"],
    sources: [
      {
        id: SOURCE,
        short_id: "reg-2022-858",
        title: "Regulation (EU) 2022/858",
        publisher: "EUR-Lex",
        url: "https://eur-lex.europa.eu/eli/reg/2022/858",
        publication_date: "2022-05-30",
        source_type: "regulation",
        rights_class: "official",
        quote_or_locator: "Article 1",
      },
    ],
    ...overrides,
  };
}

function entityRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: TO,
    short_id: "pilot",
    kind: "regime",
    name: "DLT Pilot Regime",
    description: "EU pilot regime.",
    jurisdiction: "EU",
    aliases: ["DLTPR"],
    aliases_text: "DLTPR",
    themes: [{ slug: "pilot-regime", label: "DLT Pilot Regime", group_slug: "regulation" }],
    claim_count: 4,
    ...overrides,
  };
}

function must<T>(result: { ok: true; value: T } | { ok: false; message: string }): T {
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

test("search_sources builds the source query and shapes rows", async () => {
  const { db, queries } = capture([
    {
      rows: [
        {
          id: SOURCE,
          short_id: "reg-2022-858",
          title: "Regulation (EU) 2022/858",
          publisher: "EUR-Lex",
          publication_date: "2022-05-30",
          claim_count: 2,
          language_pages: [{ language_code: "EN", url: "https://example.test/en", title: "EN" }],
          last_verified_at: "2026-04-01T00:00:00.000Z",
        },
      ],
      count: 1,
    },
  ]);
  const result = await searchSources(
    db,
    must(parseSearchSources({ query: "pilot regime", publisher: "EUR-Lex", limit: 3, offset: 5 })),
  );
  notices(result);
  assert.deepEqual(queries[0], {
    view: VIEW_SOURCES,
    select: PUBLIC_SOURCES_SELECT,
    filters: [
      { kind: "or_ilike_contains", columns: SOURCE_SEARCH_COLUMNS, term: "pilot" },
      { kind: "or_ilike_contains", columns: SOURCE_SEARCH_COLUMNS, term: "regime" },
      { kind: "ilike_exact", column: "publisher", value: "EUR-Lex" },
    ],
    order: [
      { column: "publication_date", ascending: false, nullsFirst: false },
      { column: "short_id", ascending: true, nullsFirst: false },
    ],
    range: { from: 5, to: 7 },
  });
  const sources = result.structuredContent.sources as Array<Record<string, unknown>>;
  assert.equal(sources.length, 1);
  assert.equal(sources[0].claim_count, 2);
  assert.deepEqual(sources[0].language_pages, [
    { language_code: "EN", url: "https://example.test/en", title: "EN" },
  ]);
  assert.equal(result.structuredContent.total, 1);
  assert.equal(result.structuredContent.has_more, false);
  assert.equal(result.structuredContent.data_as_of, DATASET_AS_OF);
  assert.equal(queries.some(isDataAsOfQuery), true);
});

test("search_sources empty rows return the source note", async () => {
  const { db } = capture([{ rows: [], count: 0 }]);
  const result = await searchSources(db, must(parseSearchSources({ query: "ab" })));
  notices(result);
  assert.deepEqual(result.structuredContent.sources, []);
  assert.match(String(result.structuredContent.note), /No approved source matches/);
  assert.equal(result.structuredContent.has_more, false);
});

test("a query that sanitises to nothing does not touch the database", async () => {
  const { db, queries } = capture([]);
  const result = await searchSources(db, must(parseSearchSources({ query: "!!!" })));
  assert.equal(result.isError, true);
  assert.equal(queries.length, 0);
  const error = result.structuredContent.error as { code: string; message: string };
  assert.equal(error.code, "invalid_input");
  assert.equal(error.message.includes("!!!"), false);
});

test("list_timeline filters future rows and periods, and drops them when include_future is set", async () => {
  const hidden = capture([{ rows: [claimRow()], count: 1 }]);
  await listTimeline(
    hidden.db,
    must(parseListTimeline({ from: "2024", to: "2024-06", theme: "pilot-regime", query: "esma" })),
  );
  assert.deepEqual(hidden.queries[0].filters, [
    { kind: "eq", column: "is_future", value: false },
    { kind: "gte", column: "period_end", value: "2024-01-01" },
    { kind: "lte", column: "period_start", value: "2024-06-30" },
    { kind: "contains", column: "theme_slugs", value: ["pilot-regime"] },
    { kind: "or_ilike_contains", columns: TIMELINE_SEARCH_COLUMNS, term: "esma" },
  ]);
  assert.equal(hidden.queries[0].view, VIEW_TIMELINE);
  assert.equal(hidden.queries[0].select, PUBLIC_TIMELINE_SELECT);
  assert.deepEqual(hidden.queries[0].order, [
    { column: "period_start", ascending: false, nullsFirst: false },
    { column: "claim_key", ascending: true, nullsFirst: false },
  ]);

  assert.equal(hidden.queries.filter((query) => !isDataAsOfQuery(query)).length, 2);
  assert.ok(hidden.queries.length <= MAX_QUERIES_PER_CALL);
  assert.equal(hidden.queries[1].head, true);
  assert.equal(hidden.queries[1].range, null);
  assert.deepEqual(hidden.queries[1].filters, [
    { kind: "eq", column: "is_future", value: true },
    { kind: "gte", column: "period_end", value: "2024-01-01" },
    { kind: "lte", column: "period_start", value: "2024-06-30" },
    { kind: "contains", column: "theme_slugs", value: ["pilot-regime"] },
    { kind: "or_ilike_contains", columns: TIMELINE_SEARCH_COLUMNS, term: "esma" },
  ]);
  assert.equal(isDataAsOfQuery(hidden.queries[2]), true);

  const shown = capture([{ rows: [], count: 0 }]);
  await listTimeline(shown.db, must(parseListTimeline({ from: "2024", include_future: true })));
  assert.equal(shown.queries.filter((query) => !isDataAsOfQuery(query)).length, 1);
  assert.deepEqual(shown.queries[0].filters, [
    { kind: "gte", column: "period_end", value: "2024-01-01" },
  ]);
});

test("has_more is false on an exact page and true when another row exists", async () => {
  const rows = [claimRow()];
  const exact = await listTimeline(capture([{ rows, count: 20 }]).db, must(parseListTimeline({ limit: 20 })));
  assert.equal(exact.structuredContent.has_more, false);
  const more = await listTimeline(capture([{ rows, count: 21 }]).db, must(parseListTimeline({ limit: 20 })));
  assert.equal(more.structuredContent.has_more, true);
  const last = await listTimeline(
    capture([{ rows, count: 21 }]).db,
    must(parseListTimeline({ limit: 20, offset: 20 })),
  );
  assert.equal(last.structuredContent.has_more, false);
  const middle = await listTimeline(
    capture([{ rows, count: 41 }]).db,
    must(parseListTimeline({ limit: 20, offset: 20 })),
  );
  assert.equal(middle.structuredContent.has_more, true);
});

test("a timeline row with no citation is dropped and warned", async () => {
  const { db } = capture([{ rows: [claimRow({ sources: [] })], count: 1 }]);
  const result = await listTimeline(db, must(parseListTimeline({})));
  notices(result);
  assert.deepEqual(result.structuredContent.claims, []);
  const warnings = result.structuredContent.warnings as string[];
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /pilot-regime/);
  assert.match(String(result.structuredContent.note), /No approved claim matches/);
});

test("list_timeline shapes a cited claim", async () => {
  const { db } = capture([{ rows: [claimRow()], count: 1 }]);
  const result = await listTimeline(db, must(parseListTimeline({})));
  const claims = result.structuredContent.claims as Array<Record<string, unknown>>;
  assert.equal(claims.length, 1);
  assert.equal(claims[0].claim_key, "pilot-regime");
  assert.equal(claims[0].is_future, false);
  const from = claims[0].from as { id: string; name: string };
  assert.equal(from.id, FROM);
  assert.equal(from.name, "European Union");
  const citations = claims[0].citations as Array<{ locator: string; source_short_id: string }>;
  assert.equal(citations[0].locator, "Article 1");
  assert.equal(citations[0].source_short_id, "reg-2022-858");
  assert.equal(result.structuredContent.data_as_of, DATASET_AS_OF);
  assert.equal("hidden_future_count" in result.structuredContent, false);
});

test("get_entity with an ambiguous name returns candidates and does not load claims", async () => {
  const { db, queries } = capture([
    {
      rows: [entityRow(), entityRow({ id: FROM, short_id: "eu", name: "DLT Pilot Regime", kind: "institution" })],
      count: 2,
    },
  ]);
  const result = await getEntity(db, must(parseGetEntity({ name: "dlt pilot regime" })));
  notices(result);
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 1);
  assert.equal(queries[0].view, VIEW_ENTITIES);
  assert.deepEqual(queries[0].filters, [{ kind: "name_or_alias", value: "dlt pilot regime" }]);
  const candidates = result.structuredContent.candidates as Array<{ id: string }>;
  assert.equal(candidates.length, 2);
  assert.deepEqual(result.structuredContent.claims, []);
});

test("get_entity loads claims for one match and hides future rows by default", async () => {
  const { db, queries } = capture([
    { rows: [entityRow(), entityRow({ id: FROM, name: "Someone else" })], count: 2 },
    { rows: [claimRow()], count: 3 },
  ]);
  const result = await getEntity(db, must(parseGetEntity({ name: "DLT Pilot Regime", claims_limit: 1 })));
  notices(result);
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 2);
  assert.deepEqual(queries[1].filters, [
    { kind: "or_eq", columns: ["from_entity_id", "to_entity_id"], value: TO },
    { kind: "eq", column: "is_future", value: false },
  ]);
  assert.equal(queries[1].view, VIEW_TIMELINE);
  assert.equal(result.structuredContent.total, 3);
  assert.equal(result.structuredContent.has_more, true);
  const entity = result.structuredContent.entity as { claim_count: number; aliases: string[] };
  assert.equal(entity.claim_count, 4);
  assert.deepEqual(entity.aliases, ["DLTPR"]);
});

test("get_entity include_future drops the is_future filter", async () => {
  const { db, queries } = capture([
    { rows: [entityRow()], count: 1 },
    { rows: [], count: 0 },
  ]);
  await getEntity(db, must(parseGetEntity({ id: TO, include_future: true })));
  assert.deepEqual(queries[1].filters, [
    { kind: "or_eq", columns: ["from_entity_id", "to_entity_id"], value: TO },
  ]);
});

test("get_entity with no row returns the entity note", async () => {
  const { db } = capture([{ rows: [], count: 0 }]);
  const result = await getEntity(db, must(parseGetEntity({ short_id: "missing" })));
  notices(result);
  assert.deepEqual(result.structuredContent.entities, []);
  assert.match(String(result.structuredContent.note), /No approved entity matches/);
});

test("get_claim returns a future-dated claim and does not filter is_future", async () => {
  const { db, queries } = capture([{ rows: [claimRow({ is_future: true })], count: 1 }]);
  const result = await getClaim(db, must(parseGetClaim({ id: CLAIM })));
  notices(result);
  assert.deepEqual(queries[0].filters, [{ kind: "eq", column: "claim_id", value: CLAIM }]);
  assert.equal(queries[0].select, PUBLIC_TIMELINE_SELECT);
  const claims = result.structuredContent.claims as Array<{ is_future: boolean }>;
  assert.equal(claims[0].is_future, true);
});

test("get_claim with no row returns the empty note", async () => {
  const { db } = capture([{ rows: [], count: 0 }]);
  const result = await getClaim(db, must(parseGetClaim({ claim_key: "missing" })));
  notices(result);
  assert.deepEqual(result.structuredContent.claims, []);
  assert.match(String(result.structuredContent.note), /No approved claim matches/);
});

test("get_claim_provenance loads the source row and keeps the locator", async () => {
  const { db, queries } = capture([
    { rows: [claimRow()], count: 1 },
    {
      rows: [
        {
          id: SOURCE,
          short_id: "reg-2022-858",
          title: "Regulation (EU) 2022/858",
          publisher: "EUR-Lex",
          url: "https://eur-lex.europa.eu/eli/reg/2022/858",
          publication_date: "2022-05-30",
          source_type: "regulation",
          jurisdiction: "EU",
          celex: "32022R0858",
          procedure_number: "2020/0267(COD)",
          rights_class: "official",
          key_point: "Pilot regime.",
          last_verified_at: "2026-08-01T00:00:00.000Z",
          language_pages: [],
        },
      ],
      count: 1,
    },
  ]);
  const result = await getClaimProvenance(db, must(parseGetClaim({ claim_key: "pilot-regime" })));
  notices(result);
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 2);
  assert.equal(queries[1].view, VIEW_SOURCES);
  assert.equal(queries[1].select, PUBLIC_SOURCES_SELECT);
  assert.deepEqual(queries[1].filters, [{ kind: "in", column: "id", value: [SOURCE] }]);
  const sources = result.structuredContent.sources as Array<Record<string, unknown>>;
  assert.equal(sources[0].celex, "32022R0858");
  assert.equal(sources[0].locator, "Article 1");
  assert.equal(sources[0].key_point, "Pilot regime.");
  const claims = result.structuredContent.claims as Array<{ date_field: string; last_verified_at: string }>;
  assert.equal(claims[0].date_field, "applicable_from");
  assert.equal(result.structuredContent.data_as_of, DATASET_AS_OF);
});

test("search_entities fetches the match ceiling and labels a name hit", async () => {
  const { db, queries } = capture([{ rows: [entityRow()], count: 1 }]);
  const result = await searchEntities(db, must(parseSearchEntities({ query: "pilot regime", kind: "regime" })));
  notices(result);
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 1);
  assert.deepEqual(queries[0].filters, [
    { kind: "or_ilike_contains", columns: ENTITY_SEARCH_COLUMNS, term: "pilot" },
    { kind: "or_ilike_contains", columns: ENTITY_SEARCH_COLUMNS, term: "regime" },
    { kind: "ilike_exact", column: "kind", value: "regime" },
  ]);
  assert.equal(queries[0].view, VIEW_ENTITIES);
  assert.equal(queries[0].select, PUBLIC_ENTITIES_SELECT);
  assert.deepEqual(queries[0].order, [
    { column: "claim_count", ascending: false, nullsFirst: false },
    { column: "name", ascending: true, nullsFirst: false },
  ]);
  assert.deepEqual(queries[0].range, { from: 0, to: ENTITY_SEARCH_CEILING - 1 });
  const entities = result.structuredContent.entities as Array<{
    name: string;
    themes: unknown[];
    match_type: string;
  }>;
  assert.equal(entities[0].name, "DLT Pilot Regime");
  assert.equal(entities[0].themes.length, 1);
  assert.equal(entities[0].match_type, "name_or_alias");
  assert.equal(result.structuredContent.total, 1);
  assert.equal(result.structuredContent.has_more, false);
});

test("search_entities empty rows return the entity note", async () => {
  const { db } = capture([{ rows: [], count: 0 }]);
  const result = await searchEntities(db, must(parseSearchEntities({ query: "zz" })));
  assert.deepEqual(result.structuredContent.entities, []);
  assert.equal(result.structuredContent.total, 0);
  assert.equal(result.structuredContent.has_more, false);
  assert.equal(result.structuredContent.note, emptyNote("entity"));
});

test("search_entities ranks an exact name above a description mention with more claims", async () => {
  const pontes = entityRow({
    id: "55555555-5555-4555-8555-555555555555",
    short_id: "pontes",
    name: "Pontes",
    description: "Market participant.",
    aliases: [],
    aliases_text: "",
    claim_count: 23,
    kind: "firm",
  });
  const desk = entityRow({
    id: "77777777-7777-4777-8777-777777777777",
    short_id: "pontes-desk",
    name: "Pontes Desk",
    description: "A desk.",
    aliases: [],
    aliases_text: "",
    claim_count: 100,
    kind: "firm",
  });
  const ecb = entityRow({
    id: "66666666-6666-4666-8666-666666666666",
    short_id: "ecb",
    name: "ECB",
    description: "The Eurosystem operates Pontes.",
    aliases: ["Eurosystem"],
    aliases_text: "Eurosystem",
    claim_count: 34,
    kind: "institution",
  });
  const { db, queries } = capture([{ rows: [desk, ecb, pontes], count: 3 }]);
  const result = await searchEntities(db, must(parseSearchEntities({ query: "Pontes" })));
  notices(result);
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 1);
  const entities = result.structuredContent.entities as Array<{ name: string; match_type: string }>;
  assert.deepEqual(
    entities.map((entity) => `${entity.name}:${entity.match_type}`),
    ["Pontes:exact", "Pontes Desk:name_or_alias", "ECB:description"],
  );
  assert.equal(result.structuredContent.total, 3);
  assert.equal(result.structuredContent.note, undefined);

  const page = capture([{ rows: [desk, ecb, pontes], count: 3 }]);
  const paged = await searchEntities(
    page.db,
    must(parseSearchEntities({ query: "Pontes", limit: 1, offset: 1 })),
  );
  const sliced = paged.structuredContent.entities as Array<{ name: string }>;
  assert.equal(sliced.length, 1);
  assert.equal(sliced[0].name, "Pontes Desk");
  assert.equal(paged.structuredContent.total, 3);
  assert.equal(paged.structuredContent.offset, 1);
  assert.equal(paged.structuredContent.has_more, true);
});

test("search_entities still matches Pontes when the query is wrapped in punctuation", async () => {
  const pontes = entityRow({
    id: "55555555-5555-4555-8555-555555555555",
    short_id: "pontes",
    name: "Pontes",
    description: "Market participant.",
    aliases: [],
    aliases_text: "",
    claim_count: 23,
    kind: "firm",
  });
  for (const query of ["(Pontes)", "Pontes,", '"Pontes"']) {
    const { db } = capture([{ rows: [pontes], count: 1 }]);
    const result = await searchEntities(db, must(parseSearchEntities({ query })));
    const entities = result.structuredContent.entities as Array<{ name: string; match_type: string }>;
    assert.deepEqual(
      entities.map((entity) => `${entity.name}:${entity.match_type}`),
      ["Pontes:exact"],
      query,
    );
    assert.equal(result.structuredContent.total, 1, query);
  }
});

test("search_entities drops short-query securities false positives", async () => {
  const securities = entityRow({
    name: "Securities Market",
    short_id: "securities",
    description: "Rules for securities.",
    aliases: ["securities depository"],
    aliases_text: "securities depository",
    claim_count: 50,
  });
  const board = entityRow({
    id: FROM,
    name: "Central Securities Depositories",
    short_id: "csd",
    description: "Securities settlement.",
    aliases: [],
    aliases_text: "",
    claim_count: 12,
  });
  const { db, queries } = capture([{ rows: [securities, board], count: 2 }]);
  const result = await searchEntities(db, must(parseSearchEntities({ query: "SEC" })));
  notices(result);
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 1);
  assert.deepEqual(result.structuredContent.entities, []);
  assert.equal(result.structuredContent.total, 0);
  assert.equal(result.structuredContent.has_more, false);
  assert.equal(result.structuredContent.note, emptyNote("entity"));
});

test("search_entities keeps a whole-word SEC match", async () => {
  const securities = entityRow({
    name: "Securities Market",
    short_id: "securities",
    description: "Rules for securities.",
    aliases: ["securities depository"],
    aliases_text: "securities depository",
    claim_count: 50,
  });
  const exact = entityRow({
    id: FROM,
    name: "SEC",
    short_id: "sec",
    description: "US regulator.",
    aliases: [],
    aliases_text: "",
    claim_count: 1,
  });
  const titled = entityRow({
    id: "88888888-8888-4888-8888-888888888888",
    name: "The SEC",
    short_id: "the-sec",
    description: "Guidance.",
    aliases: ["Commission"],
    aliases_text: "Commission",
    claim_count: 10,
  });
  const { db } = capture([{ rows: [securities, titled, exact], count: 3 }]);
  const result = await searchEntities(db, must(parseSearchEntities({ query: "SEC" })));
  const entities = result.structuredContent.entities as Array<{ name: string; match_type: string }>;
  assert.deepEqual(
    entities.map((entity) => `${entity.name}:${entity.match_type}`),
    ["SEC:exact", "The SEC:name_or_alias"],
  );
  assert.equal(result.structuredContent.total, 2);
  assert.equal(result.structuredContent.note, undefined);
});

test("search_entities still drops securities when SEC has trailing punctuation", async () => {
  const securities = entityRow({
    name: "Securities Market",
    short_id: "securities",
    description: "Rules for securities.",
    aliases: ["securities depository"],
    aliases_text: "securities depository",
    claim_count: 50,
  });
  const exact = entityRow({
    id: FROM,
    name: "SEC",
    short_id: "sec",
    description: "US regulator.",
    aliases: [],
    aliases_text: "",
    claim_count: 1,
  });
  const { db } = capture([{ rows: [securities, exact], count: 2 }]);
  const result = await searchEntities(db, must(parseSearchEntities({ query: "SEC," })));
  const entities = result.structuredContent.entities as Array<{ name: string; match_type: string }>;
  assert.deepEqual(
    entities.map((entity) => `${entity.name}:${entity.match_type}`),
    ["SEC:exact"],
  );
  assert.equal(result.structuredContent.total, 1);
});

test("search_entities uses a Unicode word boundary for a short accented query", async () => {
  const prefix = entityRow({
    name: "Über Bank",
    short_id: "ueber",
    description: "A larger bank.",
    aliases: [],
    aliases_text: "",
    claim_count: 30,
  });
  const whole = entityRow({
    id: FROM,
    name: "Üb Bank",
    short_id: "ub-bank",
    description: "A small bank.",
    aliases: [],
    aliases_text: "",
    claim_count: 2,
  });
  const { db } = capture([{ rows: [prefix, whole], count: 2 }]);
  const result = await searchEntities(db, must(parseSearchEntities({ query: "üb" })));
  const entities = result.structuredContent.entities as Array<{ name: string; match_type: string }>;
  assert.deepEqual(
    entities.map((entity) => `${entity.name}:${entity.match_type}`),
    ["Üb Bank:name_or_alias"],
  );
  assert.equal(result.structuredContent.total, 1);
});

test("search_entities notes description-only matches", async () => {
  const nia = entityRow({
    id: "55555555-5555-4555-8555-555555555555",
    name: "Nia",
    short_id: "nia",
    description: "Covers settlement finality.",
    aliases: [],
    aliases_text: "",
    claim_count: 8,
  });
  const zed = entityRow({
    id: TO,
    name: "Zed",
    short_id: "zed",
    description: "Also covers settlement finality.",
    aliases: [],
    aliases_text: "",
    claim_count: 3,
  });
  const amy = entityRow({
    id: FROM,
    name: "Amy",
    short_id: "amy",
    description: "Papers on settlement finality.",
    aliases: [],
    aliases_text: "",
    claim_count: 3,
  });
  const { db, queries } = capture([{ rows: [zed, amy, nia], count: 3 }]);
  const result = await searchEntities(db, must(parseSearchEntities({ query: "settlement finality" })));
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 1);
  const entities = result.structuredContent.entities as Array<{ name: string; match_type: string }>;
  assert.deepEqual(
    entities.map((entity) => `${entity.name}:${entity.match_type}`),
    ["Nia:description", "Amy:description", "Zed:description"],
  );
  assert.equal(result.structuredContent.note, DESCRIPTION_ONLY_ENTITY_NOTE);
  assert.equal(result.structuredContent.total, 3);
});

test("search_entities keeps database order when matches exceed the ceiling", async () => {
  const securities = entityRow({
    name: "Securities Market",
    short_id: "securities",
    description: "securities",
    claim_count: 50,
  });
  const sec = entityRow({
    id: FROM,
    name: "SEC",
    short_id: "sec",
    description: "The commission.",
    claim_count: 1,
  });
  const inside = capture([{ rows: [securities, sec], count: ENTITY_SEARCH_CEILING + 1 }]);
  const rankedAside = await searchEntities(
    inside.db,
    must(parseSearchEntities({ query: "SEC", limit: 1 })),
  );
  assert.equal(inside.queries.filter((query) => !isDataAsOfQuery(query)).length, 1);
  assert.equal(rankedAside.structuredContent.total, ENTITY_SEARCH_CEILING + 1);
  const first = rankedAside.structuredContent.entities as Array<{ name: string }>;
  assert.equal(first[0].name, "Securities Market");
  assert.equal(rankedAside.structuredContent.has_more, true);

  const later = entityRow({ id: FROM, name: "Later", short_id: "later", claim_count: 1 });
  const paged = capture([
    { rows: [securities], count: ENTITY_SEARCH_CEILING + 5 },
    { rows: [later], count: ENTITY_SEARCH_CEILING + 5 },
  ]);
  const result = await searchEntities(
    paged.db,
    must(parseSearchEntities({ query: "pilot", offset: ENTITY_SEARCH_CEILING, limit: 1 })),
  );
  assert.equal(paged.queries.filter((query) => !isDataAsOfQuery(query)).length, 2);
  assert.ok(paged.queries.length <= MAX_QUERIES_PER_CALL);
  assert.deepEqual(paged.queries[1].range, { from: ENTITY_SEARCH_CEILING, to: ENTITY_SEARCH_CEILING });
  const entities = result.structuredContent.entities as Array<{ name: string }>;
  assert.equal(entities[0].name, "Later");
  assert.equal(result.structuredContent.total, ENTITY_SEARCH_CEILING + 5);
});

test("list_timeline reports hidden future claims and keeps the empty note", async () => {
  const { db, queries } = capture([
    { rows: [], count: 0 },
    { rows: [], count: 4 },
    themeExistsRow("pilot-regime"),
  ]);
  const result = await listTimeline(
    db,
    must(parseListTimeline({ from: "2099", include_future: false, entity_id: FROM, theme: "pilot-regime" })),
  );
  notices(result);
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 3);
  assert.ok(queries.length <= MAX_QUERIES_PER_CALL);
  assert.equal(queries[1].head, true);
  assert.deepEqual(queries[0].filters, [
    { kind: "eq", column: "is_future", value: false },
    { kind: "gte", column: "period_end", value: "2099-01-01" },
    { kind: "or_eq", columns: ["from_entity_id", "to_entity_id"], value: FROM },
    { kind: "contains", column: "theme_slugs", value: ["pilot-regime"] },
  ]);
  assert.deepEqual(queries[1].filters, [
    { kind: "eq", column: "is_future", value: true },
    { kind: "gte", column: "period_end", value: "2099-01-01" },
    { kind: "or_eq", columns: ["from_entity_id", "to_entity_id"], value: FROM },
    { kind: "contains", column: "theme_slugs", value: ["pilot-regime"] },
  ]);
  assert.equal(queries[2].view, VIEW_THEMES);
  assert.deepEqual(queries[2].filters, [{ kind: "eq", column: "theme_slug", value: "pilot-regime" }]);
  assert.deepEqual(result.structuredContent.claims, []);
  assert.equal(result.structuredContent.hidden_future_count, 4);
  assert.equal(result.structuredContent.note, `${emptyNote("claim")} ${hiddenFutureNote(4)}`);
});

test("list_timeline adds hidden_future_count beside returned claims", async () => {
  const { db, queries } = capture([
    { rows: [claimRow()], count: 1 },
    { rows: [], count: 1 },
  ]);
  const result = await listTimeline(db, must(parseListTimeline({ include_future: false })));
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 2);
  const claims = result.structuredContent.claims as unknown[];
  assert.equal(claims.length, 1);
  assert.equal(result.structuredContent.hidden_future_count, 1);
  assert.equal(result.structuredContent.note, hiddenFutureNote(1));
});

test("list_timeline rejects an unknown theme with invalid_input", async () => {
  const { db, queries } = capture([
    { rows: [], count: 0 },
    { rows: [], count: 0 },
    { rows: [], count: 0 },
  ]);
  const result = await listTimeline(db, must(parseListTimeline({ theme: "not-a-theme" })));
  assert.equal(result.isError, true);
  const error = result.structuredContent.error as { code: string; message: string };
  assert.equal(error.code, "invalid_input");
  assert.match(error.message, /Unknown theme "not-a-theme"/);
  assert.match(error.message, /list_themes/);
  assert.equal(queries.filter((query) => !isDataAsOfQuery(query)).length, 3);
  assert.equal(queries[2].view, VIEW_THEMES);
  assert.deepEqual(queries[2].filters, [{ kind: "eq", column: "theme_slug", value: "not-a-theme" }]);
  assert.equal(queries.some(isDataAsOfQuery), false);
});

test("list_timeline keeps an empty claims list for a known theme with no matches", async () => {
  const { db, queries } = capture([
    { rows: [], count: 0 },
    { rows: [], count: 0 },
    themeExistsRow("pilot-regime"),
  ]);
  const result = await listTimeline(
    db,
    must(parseListTimeline({ theme: "pilot-regime", from: "1990", to: "1990" })),
  );
  notices(result);
  assert.deepEqual(result.structuredContent.claims, []);
  assert.match(String(result.structuredContent.note), /No approved claim matches/);
  assert.equal(result.isError, false);
  assert.equal(queries[2].view, VIEW_THEMES);
  assert.deepEqual(queries[2].filters, [{ kind: "eq", column: "theme_slug", value: "pilot-regime" }]);
});

test("data_as_of is dataset-wide and identical across tools and page sizes", async () => {
  const claimA = claimRow({ last_verified_at: "2020-01-01T00:00:00.000Z" });
  const claimB = claimRow({
    claim_id: "55555555-5555-4555-8555-555555555555",
    claim_key: "mica",
    last_verified_at: "2021-01-01T00:00:00.000Z",
  });
  const one = await listTimeline(
    capture([{ rows: [claimA], count: 2 }]).db,
    must(parseListTimeline({ limit: 1, include_future: true })),
  );
  const two = await listTimeline(
    capture([{ rows: [claimA, claimB], count: 2 }]).db,
    must(parseListTimeline({ limit: 2, include_future: true })),
  );
  const themes = await listThemes(capture([{ rows: [theme("mica", "MiCA", 1, "regulation", "Regulation", 1, "a")], count: 1 }]).db, must(parseListThemes({})));
  const entities = await searchEntities(
    capture([{ rows: [entityRow()], count: 1 }]).db,
    must(parseSearchEntities({ query: "pilot" })),
  );
  assert.equal(one.structuredContent.data_as_of, DATASET_AS_OF);
  assert.equal(two.structuredContent.data_as_of, DATASET_AS_OF);
  assert.equal(themes.structuredContent.data_as_of, DATASET_AS_OF);
  assert.equal(entities.structuredContent.data_as_of, DATASET_AS_OF);
});

test("data_as_of is null when public_sources has no freshness row", async () => {
  const { db } = capture([{ rows: [claimRow()], count: 1 }, { rows: [], count: 0 }], null);
  const result = await listTimeline(db, must(parseListTimeline({ include_future: true })));
  notices(result);
  assert.equal(result.structuredContent.data_as_of, null);
});

test("mcp tool descriptions explain paging, provenance, and claim_count", () => {
  const source = readFileSync(
    fileURLToPath(new URL("../supabase/functions/mcp/index.ts", import.meta.url)),
    "utf8",
  );
  assert.equal(source.includes("Results are capped."), false);
  assert.equal(
    source.includes(
      "Returns up to limit results per page (default 20, max 50); total is the full match count; use offset to page.",
    ),
    true,
  );
  assert.equal(
    source.includes(
      "Fetch provenance and public source records (locator, CELEX, procedure number, last_verified_at) plus a short claim header for one approved claim. Does not return claim body, entities, themes, or legal state — call get_claim for those.",
    ),
    true,
  );
  assert.equal(
    source.includes(
      "claim_count includes future-dated claims, whereas get_entity hides future-dated claims by default unless include_future is true.",
    ),
    true,
  );
  assert.equal(source.includes("hidden_future_count"), true);
});

test("list_themes aggregates entity counts and sorts by group then theme", async () => {
  const { db, queries } = capture([
    {
      rows: [
        theme("pilot-regime", "Pilot", 2, "regulation", "Regulation", 2, "a"),
        theme("pilot-regime", "Pilot", 2, "regulation", "Regulation", 2, "b"),
        theme("pilot-regime", "Pilot", 2, "regulation", "Regulation", 2, "a"),
        theme("mica", "MiCA", 1, "regulation", "Regulation", 2, "a"),
        theme("settlement", "Settlement", 1, "market-infrastructure", "Market", 1, "c"),
      ],
      count: 5,
    },
  ]);
  const result = await listThemes(db, must(parseListThemes({})));
  notices(result);
  assert.equal(queries[0].view, VIEW_THEMES);
  assert.equal(queries[0].range?.from, 0);
  assert.equal(queries[0].range?.to, THEME_ROW_CEILING - 1);
  const themes = result.structuredContent.themes as Array<{ slug: string; entity_count: number }>;
  assert.deepEqual(
    themes.map((item) => `${item.slug}:${item.entity_count}`),
    ["settlement:1", "mica:1", "pilot-regime:2"],
  );
});

test("list_themes fails closed when the view returns the 1000-row ceiling", async () => {
  const logged: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };
  try {
    const rows = Array.from({ length: THEME_ROW_CEILING }, (_, i) =>
      theme(`t${i}`, "T", 1, "regulation", "Regulation", 1, `e${i}`),
    );
    const result = await listThemes(capture([{ rows, count: THEME_ROW_CEILING }]).db, must(parseListThemes({})));
    assert.equal(result.isError, true);
    assert.equal("themes" in result.structuredContent, false);
    const error = result.structuredContent.error as { code: string; message: string };
    assert.equal(error.code, "upstream_error");
    assert.equal(error.message, UPSTREAM_MESSAGE);
    assert.match(logged.map((line) => line.join(" ")).join("\n"), /1000-row ceiling/);
  } finally {
    console.error = original;
  }
});

test("a thrown database error becomes upstream_error and hides the message", async () => {
  const { db } = capture([new Error("password=hunter2 host=db.internal")]);
  const result = await searchSources(db, must(parseSearchSources({ query: "ab" })));
  assert.equal(result.isError, true);
  const error = result.structuredContent.error as { code: string; message: string };
  assert.equal(error.code, "upstream_error");
  assert.equal(error.message, UPSTREAM_MESSAGE);
  const encoded = JSON.stringify(result);
  assert.equal(encoded.includes("hunter2"), false);
  assert.equal(encoded.includes("db.internal"), false);
});

function theme(
  slug: string,
  label: string,
  themeSort: number,
  group: string,
  groupLabel: string,
  groupSort: number,
  entityId: string,
): Record<string, unknown> {
  return {
    entity_id: entityId,
    theme_slug: slug,
    theme_label: label,
    theme_description: `${label} description`,
    theme_sort: themeSort,
    group_slug: group,
    group_label: groupLabel,
    group_sort: groupSort,
  };
}
