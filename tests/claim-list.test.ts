import assert from "node:assert/strict";
import test from "node:test";
import {
  applyListFilters,
  formatConsoleDate,
  HAND_TOPIC,
  nextSort,
  parseListFilters,
  parsePage,
  slicePage,
  sortHref,
  topicFromHits,
  utcDay,
  type ClaimListFields,
} from "../lib/claim-list";
import {
  currentVersions,
  isOpenVersion,
  openVersionAbove,
  replacedByVersion,
  toClaimRow,
  type ClaimRecord,
} from "../lib/claim-rows";

const rows: ClaimListFields[] = [
  {
    claimId: "a",
    createdAt: "2026-11-01T08:00:00.000Z",
    lastVerifiedAt: "2026-11-10T12:00:00.000Z",
    legalState: "guidance",
    relation: "reports on",
    topic: "dltpr",
  },
  {
    claimId: "b",
    createdAt: "2026-11-18T23:30:00.000Z",
    lastVerifiedAt: "",
    legalState: "proposal",
    relation: "records",
    topic: HAND_TOPIC,
  },
  {
    claimId: "c",
    createdAt: "2026-11-01T18:00:00.000Z",
    lastVerifiedAt: "2026-11-02T00:30:00.000Z",
    legalState: "guidance",
    relation: "Reports a change",
    topic: "misp",
  },
  {
    claimId: "d",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastVerifiedAt: "2026-11-10T01:00:00.000Z",
    legalState: "in_force",
    relation: "amends",
    topic: "pontes-appia",
  },
];

test("weekly topic comes from the earliest inserted hit", () => {
  assert.equal(topicFromHits([]), HAND_TOPIC);
  assert.equal(
    topicFromHits([{ queryName: "dltpr", disposition: "deduped", createdAt: "2026-01-01T00:00:00Z" }]),
    HAND_TOPIC,
  );
  assert.equal(
    topicFromHits([
      { queryName: "dltpr", disposition: "inserted", createdAt: "2026-02-01T00:00:00Z" },
      { queryName: "misp", disposition: "inserted", createdAt: "2026-01-01T00:00:00Z" },
      { queryName: "pontes-appia", disposition: "held", createdAt: "2025-01-01T00:00:00Z" },
    ]),
    "misp",
  );
  assert.equal(
    topicFromHits([
      { queryName: "pontes-appia", disposition: "inserted", createdAt: "2026-01-01T00:00:00Z" },
      { queryName: "dltpr", disposition: "inserted", createdAt: "2026-01-01T00:00:00Z" },
    ]),
    "dltpr",
  );
});

test("a hand-added row has no topic and the publisher is not the URL", () => {
  const claim: ClaimRecord = {
    id: "claim-1",
    relation_label: "records",
    legal_state: "proposal",
    body: "A note.",
    review_status: "draft",
    created_at: "2026-11-18T23:30:00.000Z",
    last_verified_at: null,
    claim_sources: [
      {
        quote_or_locator: "Bollettino",
        source_id: "source-1",
        sources: {
          id: "source-1",
          url: "https://www.consob.it/web/area-pubblica/hot-note",
          title: "Hot note",
          review_status: "draft",
          rights_class: null,
          content_hash: null,
          draft_hits: [],
        },
      },
    ],
  };
  const row = toClaimRow(claim);
  assert.ok(row);
  assert.equal(row.publisher, "CONSOB");
  assert.equal(row.topic, HAND_TOPIC);
  assert.equal(row.publisher.includes("http"), false);
});

test("an inserted draft hit sets the weekly topic", () => {
  const claim: ClaimRecord = {
    id: "claim-2",
    relation_label: "reports on",
    legal_state: "guidance",
    body: "An abstract.",
    review_status: "approved",
    created_at: "2026-11-01T08:00:00.000Z",
    last_verified_at: "2026-11-10T12:00:00.000Z",
    from_entity: { name: "ESMA" },
    to_entity: [{ name: "DLT Pilot Regime" }],
    claim_sources: [
      {
        quote_or_locator: "Article 1",
        source_id: "source-2",
        sources: {
          id: "source-2",
          url: "https://www.esma.europa.eu/sites/default/files/hot-article.pdf",
          title: "Register",
          review_status: "approved",
          rights_class: "summary_ok",
          content_hash: "b".repeat(64),
          draft_hits: [
            { query_name: "dltpr", disposition: "inserted", created_at: "2026-11-01T07:00:00.000Z" },
          ],
        },
      },
    ],
  };
  const row = toClaimRow(claim);
  assert.ok(row);
  assert.equal(row.publisher, "ESMA");
  assert.equal(row.topic, "dltpr");
  assert.equal(row.fromName, "ESMA");
  assert.equal(row.toName, "DLT Pilot Regime");
});

test("filter inputs keep a valid day, legal state, relation, and topic", () => {
  const filters = parseListFilters({
    sort: ["relation"],
    dir: "asc",
    created: "2026-11-01",
    verified: "2026-02-31",
    legal: "guidance",
    relation: "  Reports ",
    topic: "misp",
  });
  assert.equal(filters.sort, "relation");
  assert.equal(filters.dir, "asc");
  assert.equal(filters.created, "2026-11-01");
  assert.equal(filters.verified, "");
  assert.equal(filters.legal, "guidance");
  assert.equal(filters.relation, "Reports");
  assert.equal(filters.topic, "misp");
  assert.deepEqual(
    applyListFilters(rows, filters).map((row) => row.claimId),
    ["c"],
  );
});

test("an unknown sort or legal state does not hide the list", () => {
  const filters = parseListFilters({ sort: "title", dir: "sideways", legal: "Guidance", topic: "" });
  assert.equal(filters.sort, "created");
  assert.equal(filters.dir, "desc");
  assert.equal(filters.legal, "");
  assert.deepEqual(
    applyListFilters(rows, filters).map((row) => row.claimId),
    ["b", "c", "a", "d"],
  );
});

test("last verified sorts the dated rows and leaves a blank date last", () => {
  const filters = parseListFilters({ sort: "verified", dir: "asc" });
  assert.deepEqual(
    applyListFilters(rows, filters).map((row) => row.claimId),
    ["c", "d", "a", "b"],
  );
  const descending = parseListFilters({ sort: "verified", dir: "desc" });
  assert.deepEqual(
    applyListFilters(rows, descending).map((row) => row.claimId),
    ["a", "d", "c", "b"],
  );
});

test("topic and relation filters are exact for topic and a case-insensitive relation", () => {
  assert.deepEqual(
    applyListFilters(rows, parseListFilters({ topic: HAND_TOPIC })).map((row) => row.claimId),
    ["b"],
  );
  assert.deepEqual(
    applyListFilters(rows, parseListFilters({ relation: "report" })).map((row) => row.claimId),
    ["c", "a"],
  );
});

test("a sort link toggles the active column and keeps the other filters", () => {
  const filters = parseListFilters({
    sort: "created",
    dir: "desc",
    legal: "guidance",
    topic: "dltpr",
    relation: "reports on",
  });
  const href = sortHref("/drafts", filters, "created");
  const url = new URL(href, "https://console.test");
  assert.equal(url.pathname, "/drafts");
  assert.equal(url.searchParams.get("sort"), "created");
  assert.equal(url.searchParams.get("dir"), "asc");
  assert.equal(url.searchParams.get("legal"), "guidance");
  assert.equal(url.searchParams.get("topic"), "dltpr");
  assert.equal(url.searchParams.get("relation"), "reports on");
  assert.deepEqual(nextSort(filters, "topic"), { sort: "topic", dir: "asc" });
  assert.equal(sortHref("/confirmed", parseListFilters({}), "legal").includes("sort=legal"), true);
});

test("free text matches an entity, a title, or a source and pages the rest", () => {
  const searchable = rows.map((row, index) => ({
    ...row,
    title: index === 0 ? "List of Authorised DLT Market Infrastructures" : "Other note",
    publisher: index === 0 ? "ESMA" : "CONSOB",
    fromName: index === 0 ? "21X" : "Council",
    toName: index === 0 ? "DLT Pilot Regime" : "MiCA",
  }));
  const filters = parseListFilters({ q: "  21x " });
  assert.equal(filters.q, "21x");
  assert.deepEqual(
    applyListFilters(searchable, filters).map((row) => row.claimId),
    ["a"],
  );
  assert.deepEqual(
    applyListFilters(searchable, parseListFilters({ q: "authorised" })).map((row) => row.claimId),
    ["a"],
  );
  assert.deepEqual(
    applyListFilters(searchable, parseListFilters({ q: "esma" })).map((row) => row.claimId),
    ["a"],
  );
  assert.equal(parseListFilters({ q: "x".repeat(250) }).q.length, 200);
  assert.equal(parsePage("2"), 2);
  assert.equal(parsePage("0"), 1);
  assert.equal(parsePage("nope"), 1);
  const page = slicePage(searchable, 2, 2);
  assert.equal(page.page, 2);
  assert.equal(page.pages, 2);
  assert.equal(page.from, 3);
  assert.equal(page.to, 4);
  assert.deepEqual(page.rows.map((row) => row.claimId), ["c", "d"]);
  const href = sortHref("/confirmed", parseListFilters({ q: "ESMA", legal: "guidance" }), "relation");
  const url = new URL(href, "https://console.test");
  assert.equal(url.searchParams.get("q"), "ESMA");
  assert.equal(url.searchParams.get("legal"), "guidance");
  assert.equal(url.searchParams.get("page"), null);
});

test("console dates are UTC days", () => {
  assert.equal(utcDay("2026-11-18T23:30:00.000Z"), "2026-11-18");
  assert.equal(utcDay("2026-11-18T00:30:00+01:00"), "2026-11-17");
  assert.equal(formatConsoleDate("2026-11-18T23:30:00.000Z"), "18 Nov 2026");
  assert.equal(formatConsoleDate(""), "");
});

test("toClaimRow keeps every source, earliest publication date first and undated last", () => {
  const link = (id: string, date: string | null, locator: string) => ({
    quote_or_locator: locator,
    source_id: id,
    sources: {
      id,
      short_id: id.toUpperCase(),
      url: `https://www.esma.europa.eu/${id}.pdf`,
      title: `Title ${id}`,
      publisher: "ESMA",
      publication_date: date,
      review_status: "approved",
      rights_class: "link_only",
      content_hash: "c".repeat(64),
      draft_hits: [],
    },
  });
  const claim: ClaimRecord = {
    id: "claim-3",
    claim_key: "workbook:ECB>TRIALS24:ran:2024-05-13",
    version: 2,
    relation_label: "ran",
    legal_state: "guidance",
    body: "An abstract.",
    review_status: "approved",
    created_at: "2026-11-01T08:00:00.000Z",
    last_verified_at: "2026-11-10T12:00:00.000Z",
    from_entity_id: "ecb",
    to_entity_id: "trials",
    claim_sources: [link("a-undated", null, "Page 0"), link("s32", "2024-12-04", "Para 2"), link("s29", "2024-05-14", "Para 1")],
  };
  const row = toClaimRow(claim);
  assert.ok(row);
  assert.deepEqual(
    row.sources.map((source) => `${source.shortId} ${source.publicationDate} ${source.locator}`),
    ["S29 2024-05-14 Para 1", "S32 2024-12-04 Para 2", "A-UNDATED  Page 0"],
  );
  assert.equal(row.title, "Title s29");
  assert.equal(row.sourceUrl, "https://www.esma.europa.eu/s29.pdf");
  assert.equal(row.claimKey, "workbook:ECB>TRIALS24:ran:2024-05-13");
  assert.equal(row.version, 2);
  assert.equal(row.fromEntityId, "ecb");
  assert.equal(row.toEntityId, "trials");
});

test("currentVersions keeps only the newest version of each claim", () => {
  const rows = [
    { claimId: "v1", claimKey: "k", version: 1 },
    { claimId: "v2", claimKey: "k", version: 2 },
    { claimId: "other", claimKey: "j", version: 1 },
    { claimId: "keyless", claimKey: "", version: 1 },
  ];
  assert.deepEqual(currentVersions(rows).map((row) => row.claimId), ["v2", "other", "keyless"]);
});

test("a version is replaced only by a newer approved version", () => {
  const approvedV2 = [
    { id: "v1", version: 1, reviewStatus: "approved" },
    { id: "v2", version: 2, reviewStatus: "approved" },
  ];
  assert.deepEqual(replacedByVersion({ version: 1 }, approvedV2), { claimId: "v2", version: 2 });
  assert.equal(replacedByVersion({ version: 2 }, approvedV2), null);

  // Version 2 deleted: version 1 is on the map again, so its page shows Delete.
  const rejectedV2 = [
    { id: "v1", version: 1, reviewStatus: "approved" },
    { id: "v2", version: 2, reviewStatus: "rejected" },
  ];
  assert.equal(replacedByVersion({ version: 1 }, rejectedV2), null);
});

test("a source can be added to a version whose newer versions were all deleted", () => {
  const versions = [
    { id: "v1", version: 1, reviewStatus: "approved" },
    { id: "v2", version: 2, reviewStatus: "rejected" },
  ];
  assert.equal(isOpenVersion({ version: 1 }, versions), true);
  assert.equal(isOpenVersion({ version: 1 }, [...versions, { id: "v3", version: 3, reviewStatus: "approved" }]), false);
  assert.equal(isOpenVersion({ version: 1 }, [...versions, { id: "v3", version: 3, reviewStatus: "draft" }]), false);
});

test("openVersionAbove finds a draft or needs_review above this version", () => {
  const base = [
    { id: "v1", version: 1, reviewStatus: "approved" },
    { id: "v2", version: 2, reviewStatus: "draft" },
  ];
  assert.deepEqual(openVersionAbove({ version: 1 }, base), { claimId: "v2", version: 2 });
  assert.equal(openVersionAbove({ version: 2 }, base), null);

  const needsReview = [
    { id: "v1", version: 1, reviewStatus: "approved" },
    { id: "v2", version: 2, reviewStatus: "needs_review" },
  ];
  assert.deepEqual(openVersionAbove({ version: 1 }, needsReview), { claimId: "v2", version: 2 });

  const rejectedAbove = [
    { id: "v1", version: 1, reviewStatus: "approved" },
    { id: "v2", version: 2, reviewStatus: "rejected" },
    { id: "v3", version: 3, reviewStatus: "draft" },
  ];
  assert.deepEqual(openVersionAbove({ version: 1 }, rejectedAbove), { claimId: "v3", version: 3 });

  const approvedAbove = [
    { id: "v1", version: 1, reviewStatus: "approved" },
    { id: "v2", version: 2, reviewStatus: "approved" },
  ];
  assert.equal(openVersionAbove({ version: 1 }, approvedAbove), null);
});
