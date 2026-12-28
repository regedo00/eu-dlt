import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { NetworkMap } from "../components/network-map";
import {
  buildNetwork,
  claimQualifies,
  emptyNetwork,
  entityPage,
  initialShownEntity,
  isEntityId,
  kindColor,
  kindLabel,
  kindsIn,
  linkDate,
  matchingNodeIds,
  nodeDetail,
  nodeShown,
  orderedLinks,
  parseThemeParam,
  sourceChipText,
  sourcesForNode,
  themeParam,
  hasThemeFilter,
  themesIn,
  toMapClaim,
  withThemes,
  type MapClaimInput,
  type MapEntityInput,
  type MapSourceInput,
} from "../lib/network";
import {
  createMapSimulation,
  DRAG_ALPHA,
  linkDegrees,
  nodeRadius,
  prepareNodes,
  recenterSimulation,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_MS,
  type ForceLink,
  type ForceNode,
} from "../lib/network-layout";
import { REPO_URL } from "../lib/site";

const HASH = "hash-should-not-leak-into-the-graph";

const REFERENCE_IDS = ["DLTPR", "MISP", "MASTER_REG", "PONTES", "APPIA", "ESMA", "EBSI", "BAFIN", "SETUR"];

function source(overrides: Partial<MapSourceInput> = {}): MapSourceInput {
  return {
    id: "source-1",
    url: "https://example.test/law",
    title: "Example law",
    publisher: "Example",
    shortId: null,
    reviewStatus: "approved",
    rightsClass: "link_only",
    contentHash: HASH,
    lastVerifiedAt: "2026-11-19T00:00:00.000Z",
    quoteOrLocator: "Article 1",
    ...overrides,
  };
}

function entity(overrides: Partial<MapEntityInput> = {}): MapEntityInput {
  return {
    id: "entity-north",
    kind: "Issuer",
    name: "North issuer",
    jurisdiction: "IT",
    shortId: null,
    description: null,
    ...overrides,
  };
}

function claim(overrides: Partial<MapClaimInput> = {}): MapClaimInput {
  return {
    id: "claim-1",
    claimKey: "north-south",
    version: 1,
    reviewStatus: "approved",
    legalState: "in_force",
    body: "The issuer operates the venue.",
    lastVerifiedAt: "2026-11-19T00:00:00.000Z",
    relationLabel: "operates",
    publishedAt: "2024-01-01",
    adoptedAt: null,
    applicableFrom: "2024-03-01",
    observedAt: null,
    relationshipDate: null,
    entity: entity(),
    otherEntity: entity({
      id: "entity-south",
      kind: "Market platform",
      name: "South venue",
      jurisdiction: "EU",
    }),
    sources: [source()],
    ...overrides,
  };
}

function ids(graph: { nodes: { id: string; name: string }[] }): string[] {
  return graph.nodes.map((node) => node.id);
}

test("an empty input is an empty map", () => {
  assert.deepEqual(buildNetwork([]), emptyNetwork());
});

test("the builder drops unapproved rows and does not invent reference nodes", () => {
  const graph = buildNetwork([
    claim({
      id: "draft-dltpr",
      claimKey: "draft-dltpr",
      reviewStatus: "draft",
      entity: entity({ id: "DLTPR", name: "DLT Pilot Regime", kind: "Regulation" }),
      otherEntity: entity({ id: "MISP", name: "MISP", kind: "Regulation" }),
    }),
    claim({
      id: "review-pontes",
      claimKey: "review-pontes",
      reviewStatus: "needs_review",
      entity: entity({ id: "PONTES", name: "Pontes", kind: "Eurosystem project" }),
      otherEntity: entity({ id: "APPIA", name: "Appia", kind: "Eurosystem project" }),
    }),
    claim({
      id: "rejected-esma",
      claimKey: "rejected-esma",
      reviewStatus: "rejected",
      entity: entity({ id: "ESMA", name: "ESMA", kind: "EU institution" }),
      otherEntity: entity({ id: "EBSI", name: "EBSI", kind: "EU digital infrastructure" }),
    }),
    claim({
      id: "missing-body",
      claimKey: "missing-body",
      body: "   ",
      entity: entity({ id: "BAFIN", name: "BaFin", kind: "National authority" }),
      otherEntity: entity({ id: "SETUR", name: "Seturion", kind: "DLT market infrastructure" }),
    }),
    claim({
      id: "missing-state",
      claimKey: "missing-state",
      legalState: null,
      entity: entity({ id: "MASTER_REG", name: "Master Regulation", kind: "Regulation" }),
    }),
    claim({
      id: "missing-verified",
      claimKey: "missing-verified",
      lastVerifiedAt: null,
    }),
    claim({
      id: "missing-locator",
      claimKey: "missing-locator",
      sources: [source({ quoteOrLocator: "  " })],
    }),
    claim({
      id: "do-not-use",
      claimKey: "do-not-use",
      sources: [source({ rightsClass: "do_not_use" })],
    }),
    claim({
      id: "missing-hash",
      claimKey: "missing-hash",
      sources: [source({ contentHash: "  " })],
    }),
    claim({
      id: "unverified-source",
      claimKey: "unverified-source",
      sources: [source({ lastVerifiedAt: null })],
    }),
    claim({
      id: "draft-source",
      claimKey: "draft-source",
      sources: [
        source(),
        source({ id: "source-draft", reviewStatus: "draft", quoteOrLocator: "Article 2" }),
      ],
    }),
    claim({
      id: "fixture",
      claimKey: "fixture-sample",
      entity: entity({ id: "fixture-node", name: "Fixture regime", kind: "Regulation" }),
    }),
    claim(),
  ]);

  assert.deepEqual(ids(graph), ["entity-north", "entity-south"]);
  assert.equal(graph.links.length, 1);
  assert.equal(graph.notes.length, 0);
  const serialized = JSON.stringify(graph);
  for (const referenceId of REFERENCE_IDS) {
    assert.equal(serialized.includes(referenceId), false, referenceId);
  }
  assert.equal(serialized.includes(HASH), false);
  assert.equal(serialized.includes("DLT Pilot Regime"), false);
  assert.equal(graph.links[0]?.sources[0]?.quoteOrLocator, "Article 1");
  assert.equal(graph.links[0]?.sources[0]?.url, "https://example.test/law");
});

test("a source title does not become a reference node", () => {
  const graph = buildNetwork([
    claim({
      sources: [
        source({
          title: "DLT Pilot Regime and Pontes",
          url: "https://www.esma.europa.eu/register",
        }),
      ],
    }),
  ]);
  assert.deepEqual(
    graph.nodes.map((node) => node.name),
    ["North issuer", "South venue"],
  );
  assert.equal(JSON.stringify(graph).includes("DLTPR"), false);
  assert.equal(JSON.stringify(graph).includes("PONTES"), false);
  assert.equal(graph.links[0]?.sources[0]?.publisher, "Example");
});

test("a blank entity name is not drawn under a reference id", () => {
  const graph = buildNetwork([
    claim({
      otherEntity: {
        id: "PONTES",
        kind: "Eurosystem project",
        name: "  ",
        jurisdiction: null,
        shortId: null,
        description: null,
      },
    }),
  ]);
  assert.deepEqual(ids(graph), ["entity-north"]);
  assert.equal(graph.links.length, 0);
  assert.equal(graph.notes.length, 1);
  assert.equal(graph.notes[0]?.entityId, "entity-north");
  assert.equal(JSON.stringify(graph).includes("PONTES"), false);
});

test("a claim with no entities adds nothing", () => {
  const graph = buildNetwork([claim({ entity: null, otherEntity: null })]);
  assert.deepEqual(graph, emptyNetwork());
});

test("publishable rights classes pass and any other class drops the claim", () => {
  for (const rightsClass of ["link_only", "summary_ok", "short_quote"] as const) {
    assert.equal(claimQualifies(claim({ sources: [source({ rightsClass })] })), true);
  }
  for (const rightsClass of ["do_not_use", "full_text", "", null]) {
    assert.equal(
      claimQualifies(claim({ sources: [source({ rightsClass })] })),
      false,
      String(rightsClass),
    );
  }
});

test("the latest qualifying version is the one drawn", () => {
  const older = claim({ id: "v1", version: 1, body: "First." });
  const newer = claim({ id: "v2", version: 2, body: "Second." });
  const failedNewer = claim({
    id: "v3",
    claimKey: "other-key",
    version: 3,
    body: "   ",
    entity: entity({ id: "DLTPR", name: "DLT Pilot Regime", kind: "Regulation" }),
    otherEntity: entity({ id: "MISP", name: "MISP", kind: "Regulation" }),
  });
  const keptOlder = claim({
    id: "other-v1",
    claimKey: "other-key",
    version: 1,
    body: "Still current.",
    entity: entity({ id: "kept", name: "Kept issuer", kind: "Issuer" }),
    otherEntity: entity({ id: "kept-venue", name: "Kept venue", kind: "Market platform" }),
  });
  const graph = buildNetwork([older, newer, failedNewer, keptOlder]);
  assert.deepEqual(
    graph.links.map((link) => link.body).sort(),
    ["Second.", "Still current."],
  );
  assert.equal(graph.links.some((link) => link.body === "First."), false);
  assert.equal(JSON.stringify(graph).includes("DLTPR"), false);
});

test("a row without review_status is not treated as approved", () => {
  const row = toMapClaim({
    id: "claim-9",
    claim_key: "bare",
    version: 1,
    legal_state: "guidance",
    body: "A statement.",
    last_verified_at: "2026-11-19T00:00:00.000Z",
    from_entity_id: "DLTPR",
    from_entity_kind: "Regulation",
    from_entity_name: "DLT Pilot Regime",
    to_entity_id: "MISP",
    to_entity_kind: "Regulation",
    to_entity_name: "MISP",
    sources: [
      {
        id: "source-9",
        url: "https://example.test/bare",
        title: "Bare",
        review_status: "approved",
        rights_class: "summary_ok",
        content_hash: HASH,
        last_verified_at: "2026-11-19T00:00:00.000Z",
        quote_or_locator: "p. 1",
      },
    ],
  });
  assert.equal(row.reviewStatus, "");
  assert.equal(claimQualifies(row), false);
  assert.deepEqual(buildNetwork([row]), emptyNetwork());
});

test("selecting nothing returns no sources", () => {
  const graph = buildNetwork([
    claim({
      sources: [
        source({ id: "source-a", title: "First source" }),
        source({
          id: "source-b",
          title: "Second source",
          quoteOrLocator: "Article 2",
          rightsClass: "short_quote",
        }),
      ],
    }),
  ]);
  assert.equal(nodeDetail(graph, null), null);
  assert.equal(nodeDetail(graph, ""), null);
  assert.equal(nodeDetail(graph, "DLTPR"), null);
  const detail = nodeDetail(graph, "entity-north");
  assert.equal(detail?.links.length, 1);
  assert.deepEqual(
    detail?.links[0]?.sources.map((item) => item.title),
    ["First source", "Second source"],
  );
  assert.equal(nodeDetail(graph, "entity-south")?.links[0]?.direction, "in");
  const kinds = new Set(kindsIn(graph).map((item) => item.kind));
  assert.equal(matchingNodeIds(graph, "", kinds).size, 2);
  assert.deepEqual([...matchingNodeIds(graph, "south venue", kinds)], ["entity-south"]);
  assert.equal(matchingNodeIds(graph, "Pontes", kinds).size, 0);
  const aliased = buildNetwork([
    claim({
      entity: entity({
        id: "ESMA",
        name: "ESMA",
        kind: "EU institution",
        jurisdiction: "EU",
        spellings: ["European Securities and Markets Authority (ESMA)"],
      }),
      otherEntity: entity({ id: "DLTPR", name: "DLT Pilot Regime", kind: "Regulation", jurisdiction: "EU" }),
    }),
  ]);
  const aliasedKinds = new Set(kindsIn(aliased).map((item) => item.kind));
  assert.equal(
    matchingNodeIds(aliased, "European Securities and Markets Authority", aliasedKinds).has("ESMA"),
    true,
  );
  const panel = renderToStaticMarkup(
    createElement(NetworkMap, { graph: aliased, notice: "", initialSelected: "ESMA" }),
  );
  assert.equal(panel.includes("ESMA"), true);
  assert.equal(panel.includes(">EU<"), true);
});

test("the first render lists no sources", () => {
  const graph = buildNetwork([
    claim({
      sources: [source({ title: "Source that waits for a click", quoteOrLocator: "Article 4" })],
    }),
  ]);
  const html = renderToStaticMarkup(
    createElement(NetworkMap, { graph, notice: "" }),
  );
  assert.equal(html.includes("North issuer"), true);
  assert.equal(html.includes("South venue"), true);
  assert.equal(html.includes("Select an entity to see its links and sources."), true);
  assert.equal(html.includes("Source that waits for a click"), false);
  assert.equal(html.includes("Article 4"), false);
  assert.equal(html.includes(HASH), false);

  const empty = renderToStaticMarkup(
    createElement(NetworkMap, { graph: emptyNetwork(), notice: "" }),
  );
  assert.equal(empty.includes("No approved claims yet."), true);
  assert.equal(empty.includes("Source that waits for a click"), false);
  assert.equal(empty.includes("DLTPR"), false);

  const failed = renderToStaticMarkup(
    createElement(NetworkMap, { graph: emptyNetwork(), notice: "The map could not be loaded." }),
  );
  assert.equal(failed.includes("The map could not be loaded."), true);
  assert.equal(failed.includes("No approved claims yet."), false);
});

test("the page keeps the secret key and the draft graph off the reader", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const files = [
    "app/(public)/page.tsx",
    "app/(public)/map/page.tsx",
    "app/(public)/layout.tsx",
    "components/public-shell.tsx",
    "app/entity/[id]/page.tsx",
    "components/network-map.tsx",
    "components/entity-themes-section.tsx",
    "components/site-footer.tsx",
    "lib/network.ts",
    "lib/load-map.ts",
    "lib/supabase/public.ts",
    "lib/network-layout.ts",
  ];
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    assert.equal(text.includes("eu-dlt-network-draft"), false, file);
    assert.equal(text.includes("SUPABASE_SECRET_KEY"), false, file);
    assert.equal(text.includes("createSecretClient"), false, file);
    assert.equal(text.includes("DLTPR"), false, file);
    assert.equal(text.includes("S52"), false, file);
    assert.equal(text.includes("Core sources"), false, file);
  }
  const footer = readFileSync(join(root, "components/site-footer.tsx"), "utf8");
  const catalog = readFileSync(join(root, "messages/en.json"), "utf8");
  assert.equal(footer.includes("copy.footer.legal"), true);
  assert.equal(catalog.includes("Not legal advice"), true);
  assert.equal(footer.includes('href="/privacy"'), true);
  assert.equal(footer.includes("copy.nav.privacy"), true);
  assert.equal(footer.includes("href={REPO_URL}"), true);
  assert.equal(footer.includes("dlt-finance"), false);
  assert.equal(REPO_URL, "https://github.com/regedo00/eu-dlt");
  assert.equal(footer.includes('href="/login"'), true);
  const page = readFileSync(join(root, "components/public-shell.tsx"), "utf8");
  const entityPageSource = readFileSync(join(root, "app/entity/[id]/page.tsx"), "utf8");
  assert.equal(page.includes("SiteFooter"), true);
  assert.equal(entityPageSource.includes("PublicShell"), true);
  const map = readFileSync(join(root, "components/network-map.tsx"), "utf8");
  assert.equal(map.includes('from "d3"'), true);
  assert.equal(map.includes("cdnjs"), false);
  assert.equal(map.includes("d3.min.js"), false);
  assert.equal(map.includes("<script"), false);
  assert.equal(map.includes("scaleExtent([ZOOM_MIN, ZOOM_MAX])"), true);
  assert.equal(map.includes("fitView"), true);
  assert.equal(map.includes("duration(zoomDuration()).call(behavior.transform, next)"), true);
  assert.equal(map.includes("alphaTarget(DRAG_ALPHA)"), true);
  assert.equal(map.includes("datum.fx = datum.x"), true);
  assert.equal(map.includes("datum.fx = null"), true);
  assert.equal(map.includes("recenterSimulation"), true);
  assert.equal(map.includes("paintOrder"), true);
  const loader = readFileSync(join(root, "lib/load-map.ts"), "utf8");
  assert.equal(loader.includes('from "./supabase/public"'), true);
  assert.equal(loader.includes('from "./supabase/server"'), false);
  assert.equal(loader.includes("map_claims"), true);
  const publicClient = readFileSync(join(root, "lib/supabase/public.ts"), "utf8");
  assert.equal(publicClient.includes('from "@supabase/supabase-js"'), true);
  assert.equal(publicClient.includes("next/headers"), false);
  assert.equal(publicClient.includes("@supabase/ssr"), false);
  assert.equal(publicClient.includes("SECRET"), false);
  const migration = readFileSync(
    join(root, "supabase/migrations/20261119120000_public_map_read.sql"),
    "utf8",
  );
  assert.equal(migration.includes("grant select on table public.map_claims to anon, authenticated"), true);
  assert.equal(/grant\s+(insert|update|delete|all)\b/i.test(migration), false);
  assert.equal(migration.includes("claims_current"), true);
  assert.equal(migration.includes("grant select on public.claims"), false);
  assert.equal(migration.includes("grant select on table public.claims"), false);
});

test("kind colors follow the reference types and do not rename an unmatched kind", () => {
  const colors = {
    Regulation: "var(--c-reg)",
    Policy: "var(--c-pol)",
    "EU institution": "var(--c-eu)",
    "National authority": "var(--c-nca)",
    "Central bank": "var(--c-cb)",
    "Eurosystem project": "var(--c-proj)",
    "DLT market infrastructure": "var(--c-dlt)",
    "Market platform": "var(--c-mkt)",
    Issuer: "var(--c-iss)",
    "Industry association": "var(--c-ind)",
    "EU digital infrastructure": "var(--c-ebsi)",
    Jurisdiction: "var(--c-jur)",
    "International body": "var(--c-int)",
    Topic: "var(--c-top)",
  };
  for (const [kind, color] of Object.entries(colors)) {
    assert.equal(kindColor(kind), color, kind);
    assert.equal(kindColor(`  ${kind.toUpperCase()}  `), color, kind);
    assert.equal(kindLabel(kind), kind);
  }
  assert.equal(kindColor("National competent authority"), "var(--c-nca)");
  assert.equal(kindColor("Directive"), "var(--c-reg)");
  assert.equal(kindColor("EU authority"), "var(--c-eu)");
  assert.equal(kindColor("Policy package"), "var(--c-pol)");
  assert.equal(kindColor("Sovereign state"), "var(--c-jur)");
  assert.equal(kindColor("international organization"), "var(--c-int)");
  assert.equal(kindColor("financial-market activity"), "var(--c-top)");
  assert.equal(kindColor("Financial instrument"), "var(--c-top)");
  assert.equal(kindLabel("Jurisdiction"), "Jurisdiction");
  assert.equal(kindLabel("Directive"), "Directive");
  for (const kind of ["Deal", "Bank", "Institution", "Market"]) {
    assert.equal(kindColor(kind), "var(--c-other)", kind);
    assert.equal(kindLabel(kind), kind);
  }
  assert.equal(kindColor(""), "var(--c-other)");
  assert.equal(kindLabel(""), "Other");
});

test("a link date is a real claim date, and a blank publisher becomes an index", () => {
  assert.equal(
    linkDate({ publishedAt: "2024-01-01", adoptedAt: "2024-02-01", applicableFrom: "", observedAt: "" }),
    "2024-01-01",
  );
  assert.equal(
    linkDate({ publishedAt: "", adoptedAt: "", applicableFrom: "", observedAt: "2025-05-05" }),
    "2025-05-05",
  );
  assert.equal(
    linkDate({ publishedAt: "", adoptedAt: "", applicableFrom: "", observedAt: "" }),
    "",
  );
  const graph = buildNetwork([
    claim({
      publishedAt: "2024-06-01",
      sources: [
        source({ id: "source-a", publisher: "Registrar", title: "Register row", quoteOrLocator: "row 4" }),
        source({
          id: "source-b",
          publisher: " ",
          url: "",
          title: "Untitled page",
          quoteOrLocator: "p. 8",
        }),
      ],
    }),
    claim({
      id: "later",
      claimKey: "north-later",
      publishedAt: null,
      adoptedAt: "2023-01-01",
      applicableFrom: null,
      relationLabel: "reports",
      otherEntity: entity({ id: "entity-east", kind: "Deal", name: "East desk", jurisdiction: null }),
      sources: [source({ id: "source-c", publisher: "Desk", title: "Later note", quoteOrLocator: "p. 2" })],
    }),
  ]);
  const detail = nodeDetail(graph, "entity-north");
  const ordered = orderedLinks(detail?.links ?? []);
  assert.deepEqual(
    ordered.map((link) => linkDate(link)),
    ["2023-01-01", "2024-06-01"],
  );
  const sources = sourcesForNode(graph, "entity-north");
  assert.deepEqual(
    sources.map((item) => sourceChipText(item, sources)),
    ["Registrar", "2", "Desk"],
  );
  assert.equal(sources.some((item) => sourceChipText(item, sources).startsWith("S")), false);
  assert.equal(sourcesForNode(graph, "entity-east").some((item) => item.title === "Register row"), false);
});

test("the selected panel lists that node's links and sources, and the first paint does not", () => {
  const graph = buildNetwork([
    claim({
      sources: [
        source({ id: "source-a", publisher: "Registrar", title: "Register row", quoteOrLocator: "row 4" }),
        source({
          id: "source-b",
          publisher: " ",
          url: "",
          title: "Untitled page",
          quoteOrLocator: "p. 8",
        }),
      ],
    }),
  ]);
  const first = renderToStaticMarkup(createElement(NetworkMap, { graph, notice: "" }));
  assert.equal(first.includes("Select an entity to see its links and sources."), true);
  assert.equal(first.includes("Register row"), false);
  assert.equal(first.includes("row 4"), false);
  assert.equal(first.includes(HINT_TEXT), true);
  assert.equal(first.includes('aria-label="Legend"'), false);
  assert.equal(first.includes("Filters · 0"), true);
  assert.equal(first.includes("var(--c-iss)"), true);
  assert.equal(first.includes("var(--c-mkt)"), true);

  const selected = renderToStaticMarkup(
    createElement(NetworkMap, { graph, notice: "", initialSelected: "entity-north" }),
  );
  assert.equal(selected.includes("Links (1)"), true);
  assert.equal(selected.includes("Sources (2)"), true);
  assert.equal(selected.includes("2024-01-01"), true);
  assert.equal(selected.includes("South venue"), true);
  assert.equal(selected.includes("operates"), true);
  assert.equal(selected.includes("Register row"), true);
  assert.equal(selected.includes("Registrar"), true);
  assert.equal(selected.includes("row 4"), true);
  assert.equal(selected.includes("Untitled page"), true);
  assert.equal(selected.includes("p. 8"), true);
  assert.equal(selected.includes('title="2"'), true);
  assert.equal(selected.includes('data-selected="true"'), true);
  assert.equal(selected.includes("var(--map-hl)"), true);
  assert.equal(selected.includes('</h2><p class="mt-1 text-sm break-words text-muted-foreground">IT</p>'), true);
  assert.equal(selected.includes('href="/entity/entity-north"'), true);
  assert.equal(selected.includes("Open entity page →"), true);
  assert.equal(selected.includes("Notes ("), false);
  assert.equal(selected.includes("The issuer operates the venue."), true);
  assert.equal(selected.includes("In force"), true);
  assert.equal(selected.includes("See these claims on the timeline"), true);
  assert.equal(selected.includes("High"), false);
  assert.equal(selected.includes("S52"), false);
  assert.equal(selected.includes("Core sources"), false);
  assert.equal(selected.includes("n/a"), false);

  const undated = renderToStaticMarkup(
    createElement(NetworkMap, {
      graph: buildNetwork([
        claim({ publishedAt: null, adoptedAt: null, applicableFrom: null, observedAt: null }),
      ]),
      notice: "",
      initialSelected: "entity-north",
    }),
  );
  assert.equal(undated.includes("2024-01-01"), false);
  assert.equal(undated.includes("n/a"), false);
  assert.equal(undated.includes("Example law"), true);

  const empty = renderToStaticMarkup(
    createElement(NetworkMap, { graph: emptyNetwork(), notice: "" }),
  );
  assert.equal(empty.includes(HINT_TEXT), false);
  assert.equal(empty.includes('aria-label="Legend"'), false);
});

test("a larger graph lists every name and leaves placement to the simulation", () => {
  const rows = Array.from({ length: 18 }, (_, index) => {
    const tag = String(index).padStart(2, "0");
    return claim({
      id: `claim-${tag}`,
      claimKey: `pair-${tag}`,
      entity: entity({ id: `west-${tag}`, name: `West ${tag} desk`, kind: index % 2 ? "Issuer" : "Policy" }),
      otherEntity: entity({
        id: `east-${tag}`,
        name: `East ${tag} venue`,
        kind: "Market platform",
      }),
    });
  });
  const graph = buildNetwork(rows);
  assert.equal(graph.nodes.length, 36);
  const html = renderToStaticMarkup(createElement(NetworkMap, { graph, notice: "" }));
  for (const node of graph.nodes) assert.equal(html.includes(node.name), true, node.name);
  assert.equal(html.includes("viewBox"), false);
  assert.equal(html.includes("translate("), false);
  assert.equal(html.includes('font-size="13"'), true);
  assert.equal(html.includes('paint-order="stroke"'), true);
  assert.equal(html.includes("West 01 desk"), true);
  assert.equal(html.includes("DLTPR"), false);
});

test("the force layout uses the draft forces and does not pin a large graph", () => {
  assert.equal(ZOOM_MIN, 0.15);
  assert.equal(ZOOM_MAX, 4);
  assert.equal(ZOOM_MS, 400);
  assert.equal(DRAG_ALPHA, 0.25);
  assert.equal(nodeRadius(0), 5);
  assert.equal(nodeRadius(4), 5 + 6.4);

  const pair = prepareNodes(["a", "b"], [{ source: "a", target: "b" }]);
  assert.equal(pair[0]?.x, undefined);
  assert.equal(pair[0]?.degree, 1);
  const pairLinks: ForceLink[] = [{ id: "l", source: "a", target: "b" }];
  const pairSim = createMapSimulation(pair, pairLinks, 800, 600);
  pairSim.stop();
  const linkForce = pairSim.force("link") as unknown as {
    links: () => ForceLink[];
    distance: () => (link: ForceLink, index: number, links: ForceLink[]) => number;
    strength: () => (link: ForceLink, index: number, links: ForceLink[]) => number;
  };
  const resolved = linkForce.links();
  assert.equal(linkForce.distance()(resolved[0], 0, resolved), 60 + nodeRadius(1) + nodeRadius(1));
  assert.equal(linkForce.strength()(resolved[0], 0, resolved), 0.5);
  const charge = pairSim.force("charge") as unknown as {
    strength: () => (node: ForceNode, index: number, nodes: ForceNode[]) => number;
  };
  assert.equal(charge.strength()(pair[0], 0, pair), -260);
  const collide = pairSim.force("collide") as unknown as {
    radius: () => (node: ForceNode, index: number, nodes: ForceNode[]) => number;
  };
  assert.equal(collide.radius()(pair[0], 0, pair), nodeRadius(1) + 14);
  const xForce = pairSim.force("x") as unknown as {
    strength: () => (node: ForceNode, index: number, nodes: ForceNode[]) => number;
    x: () => (node: ForceNode, index: number, nodes: ForceNode[]) => number;
  };
  const yForce = pairSim.force("y") as unknown as {
    strength: () => (node: ForceNode, index: number, nodes: ForceNode[]) => number;
    y: () => (node: ForceNode, index: number, nodes: ForceNode[]) => number;
  };
  assert.equal(xForce.strength()(pair[0], 0, pair), 0.04);
  assert.equal(yForce.strength()(pair[0], 0, pair), 0.05);
  assert.equal(xForce.x()(pair[0], 0, pair), 400);
  assert.equal(yForce.y()(pair[0], 0, pair), 300);

  const count = 36;
  const ids = Array.from({ length: count }, (_, index) => `n${String(index).padStart(2, "0")}`);
  const edges = ids.slice(1).map((id, index) => ({
    source: ids[index % 6] ?? ids[0],
    target: id,
  }));
  const nodes = prepareNodes(ids, edges);
  const links: ForceLink[] = edges.map((edge, index) => ({ id: `e${index}`, ...edge }));
  const simulation = createMapSimulation(nodes, links, 900, 640);
  simulation.stop();
  for (let step = 0; step < 280; step++) simulation.tick();
  const xs = nodes.map((node) => node.x ?? 0);
  const ys = nodes.map((node) => node.y ?? 0);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 120);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 80);
  const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;
  assert.ok(Math.abs(meanX - 450) < 160);
  assert.ok(Math.abs(meanY - 320) < 160);
  assert.equal(nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y)), true);
  assert.notEqual(Math.round(nodes[3]?.x ?? 0), Math.round(nodes[4]?.x ?? 0));

  const loose = prepareNodes(ids, []);
  const looseSim = createMapSimulation(
    loose,
    [],
    900,
    640,
  );
  looseSim.stop();
  for (let step = 0; step < 280; step++) looseSim.tick();
  assert.notEqual(Math.round(loose[8]?.x ?? 0), Math.round(nodes[8]?.x ?? 0));

  const before = meanX;
  recenterSimulation(simulation, 1400, 900);
  for (let step = 0; step < 200; step++) simulation.tick();
  const after = nodes.reduce((sum, node) => sum + (node.x ?? 0), 0) / nodes.length;
  assert.ok(after > before);
  assert.equal(linkDegrees(ids, edges).get("n00"), 6);
});

const HINT_TEXT = "Node size = number of connections. Drag to rearrange, scroll or pinch to zoom.";

test("the timeline date takes relationship, published, adopted, applicable, observed in order", () => {
  const blank = { relationshipDate: "", publishedAt: "", adoptedAt: "", applicableFrom: "", observedAt: "" };
  assert.equal(
    linkDate({ ...blank, relationshipDate: "2026-11", publishedAt: "2026-11-11", observedAt: "2026-11-12" }),
    "2026-11",
  );
  assert.equal(linkDate({ ...blank, publishedAt: "2026-10-05", adoptedAt: "2026-01-01" }), "2026-10-05");
  assert.equal(linkDate({ ...blank, adoptedAt: "2022-05-30", applicableFrom: "2023-03-23" }), "2022-05-30");
  assert.equal(linkDate({ ...blank, applicableFrom: "2023-03-23", observedAt: "2024-01-01" }), "2023-03-23");
  assert.equal(linkDate({ ...blank, applicableFrom: "2023-03-23" }), "2023-03-23");
  assert.equal(linkDate({ ...blank, observedAt: "2025-05-05" }), "2025-05-05");
  assert.equal(linkDate(blank), "");
});

test("dltpr-exempts-csdr: relationship_date wins over a different published_at", () => {
  assert.equal(
    linkDate({
      relationshipDate: "2023-03-23",
      publishedAt: "2022-05-30",
      adoptedAt: "",
      applicableFrom: "",
      observedAt: "",
    }),
    "2023-03-23",
  );
});

test("a link with two publishable sources shows a chip for each source", () => {
  const graph = buildNetwork([
    claim({
      sources: [
        source({ id: "source-s7", publisher: "BaFin", title: "Register entry", quoteOrLocator: "row 7" }),
        source({ id: "source-s45", publisher: "Seturion", title: "Press release", quoteOrLocator: "para 2" }),
      ],
    }),
  ]);
  assert.equal(graph.links.length, 1);
  assert.equal(graph.links[0]?.sources.length, 2);
  const html = renderToStaticMarkup(
    createElement(NetworkMap, { graph, notice: "", initialSelected: "entity-north" }),
  );
  assert.equal(html.includes('title="BaFin"'), true);
  assert.equal(html.includes('title="Seturion"'), true);
  assert.equal(html.includes("Sources (2)"), true);
});

test("a link with one unpublishable source among two is hidden", () => {
  const graph = buildNetwork([
    claim({
      sources: [source({ id: "source-ok" }), source({ id: "source-blocked", rightsClass: "do_not_use" })],
    }),
  ]);
  assert.equal(graph.links.length, 0);
});

test("toMapClaim carries the short ID and description for both ends", () => {
  const row = toMapClaim({
    from_entity_id: "083f99f6-ad49-4555-89db-683ac685d353",
    from_entity_kind: "Regulation",
    from_entity_name: "DLT Pilot Regime",
    from_entity_jurisdiction: "EU",
    from_entity_short_id: " DLTPR ",
    from_entity_description: " The EU pilot regime. ",
    to_entity_id: "9ec6399f-8f75-4bbe-9948-f9baac6b714d",
    to_entity_kind: "Jurisdiction",
    to_entity_name: "United Kingdom",
    to_entity_jurisdiction: "UK",
    to_entity_short_id: null,
    to_entity_description: "",
  });
  assert.equal(row.entity?.shortId, "DLTPR");
  assert.equal(row.entity?.description, "The EU pilot regime.");
  assert.equal(row.otherEntity?.shortId, null);
  assert.equal(row.otherEntity?.description, null);

  const missing = toMapClaim({
    from_entity_id: "083f99f6-ad49-4555-89db-683ac685d353",
    from_entity_name: "DLT Pilot Regime",
    to_entity_id: "9ec6399f-8f75-4bbe-9948-f9baac6b714d",
    to_entity_name: "United Kingdom",
  });
  assert.equal(missing.entity?.shortId, null);
  assert.equal(missing.entity?.description, null);
  assert.equal(missing.otherEntity?.shortId, null);
  assert.equal(missing.otherEntity?.description, null);

  const graph = buildNetwork([
    claim({
      reviewStatus: "approved",
      entity: missing.entity,
      otherEntity: missing.otherEntity,
    }),
  ]);
  const from = graph.nodes.find((node) => node.id === "083f99f6-ad49-4555-89db-683ac685d353");
  const to = graph.nodes.find((node) => node.id === "9ec6399f-8f75-4bbe-9948-f9baac6b714d");
  assert.equal(from?.shortId, "");
  assert.equal(from?.description, "");
  assert.equal(to?.shortId, "");
  assert.equal(to?.description, "");
});

test("entityPage is null off the map and keeps the map's links, notes, and sources", () => {
  const shared = source({ id: "source-shared", publisher: "ESMA", title: "Shared", quoteOrLocator: "p. 1" });
  const north = entity({ shortId: "NORTH", description: "The north issuer." });
  const graph = buildNetwork([
    claim({
      id: "later-link",
      claimKey: "north-east",
      publishedAt: "2024-06-01",
      relationLabel: "reports",
      entity: north,
      otherEntity: entity({ id: "entity-east", kind: "Deal", name: "East desk", jurisdiction: null }),
      sources: [shared],
    }),
    claim({
      id: "earlier-link",
      claimKey: "north-south",
      publishedAt: "2023-01-01",
      relationLabel: "operates",
      entity: north,
      sources: [shared, source({ id: "source-b", publisher: "Desk", title: "Later note", quoteOrLocator: "p. 2" })],
    }),
    claim({
      id: "note-1",
      claimKey: "north-note",
      publishedAt: "2022-05-01",
      relationLabel: "records",
      body: "A single-entity note.",
      entity: north,
      otherEntity: null,
      sources: [source({ id: "source-note", publisher: "Register", title: "Note source", quoteOrLocator: "row 1" })],
    }),
    claim({
      id: "draft-only",
      claimKey: "draft-only",
      reviewStatus: "draft",
      entity: entity({ id: "entity-draft", name: "Draft only" }),
      otherEntity: entity({ id: "entity-other-draft", name: "Other draft" }),
    }),
    claim({
      id: "blocked-source",
      claimKey: "blocked-source",
      entity: entity({ id: "entity-blocked", name: "Blocked source" }),
      otherEntity: entity({ id: "entity-blocked-other", name: "Blocked other" }),
      sources: [source({ id: "source-secret", rightsClass: "do_not_use" })],
    }),
    claim({
      id: "fixture-only",
      claimKey: "fixture-sample",
      entity: entity({ id: "entity-fixture", name: "Fixture only" }),
      otherEntity: entity({ id: "entity-fixture-other", name: "Fixture other" }),
    }),
  ]);

  assert.equal(entityPage(graph, "missing"), null);
  assert.equal(entityPage(graph, "entity-draft"), null);
  assert.equal(entityPage(graph, "entity-blocked"), null);
  assert.equal(entityPage(graph, "entity-fixture"), null);

  const page = entityPage(graph, "entity-north");
  assert.ok(page);
  assert.equal(page.node.shortId, "NORTH");
  assert.equal(page.node.description, "The north issuer.");
  assert.deepEqual(
    page.links.map((link) => link.other?.id),
    ["entity-south", "entity-east"],
  );
  assert.deepEqual(
    page.links.map((link) => linkDate(link)),
    ["2023-01-01", "2024-06-01"],
  );
  assert.equal(page.links[0]?.direction, "out");
  assert.equal(page.notes.length, 1);
  assert.equal(page.notes[0]?.body, "A single-entity note.");
  assert.deepEqual(
    page.sources.map((item) => item.id),
    ["source-b", "source-note", "source-shared"],
  );
  assert.equal(page.sources.some((item) => item.id === "source-secret"), false);

  const panel = renderToStaticMarkup(
    createElement(NetworkMap, {
      graph,
      notice: "",
      initialSelected: "entity-north",
    }),
  );
  assert.equal(panel.includes("The north issuer."), true);
  assert.equal(panel.includes("NORTH · IT"), true);
  assert.equal(panel.includes("Notes (1)"), true);
  assert.equal(panel.includes("records"), true);
});

test("themes filter by any match and stay in the catalog order", () => {
  const graph = withThemes(
    buildNetwork([
      claim({
        id: "claim-themes",
        claimKey: "claim-themes",
        body: "The issuer operates the venue.",
        entity: entity({ id: "11111111-1111-4111-8111-111111111111", name: "Pilot desk", kind: "Market platform" }),
        otherEntity: entity({ id: "22222222-2222-4222-8222-222222222222", name: "MiCA desk", kind: "Issuer" }),
      }),
    ]),
    [
      {
        entity_id: "11111111-1111-4111-8111-111111111111",
        theme_slug: "settlement",
        theme_label: "Settlement & post-trade",
        theme_description: "Post-trade.",
        theme_sort: 20,
        group_slug: "market-infrastructure",
        group_label: "Market infrastructure",
        group_sort: 20,
      },
      {
        entity_id: "11111111-1111-4111-8111-111111111111",
        theme_slug: "pilot-regime",
        theme_label: "DLT Pilot Regime",
        theme_description: "The pilot.",
        theme_sort: 10,
        group_slug: "regulation",
        group_label: "Regulation & policy",
        group_sort: 10,
      },
      {
        entity_id: "22222222-2222-4222-8222-222222222222",
        theme_slug: "mica",
        theme_label: "MiCA",
        theme_description: "",
        theme_sort: 20,
        group_slug: "regulation",
        group_label: "Regulation & policy",
        group_sort: 10,
      },
      {
        entity_id: "not-a-node",
        theme_slug: "emir",
        theme_label: "EMIR",
        theme_description: "",
        theme_sort: 70,
        group_slug: "regulation",
        group_label: "Regulation & policy",
        group_sort: 10,
      },
    ],
  );
  const pilot = graph.nodes.find((node) => node.id === "11111111-1111-4111-8111-111111111111");
  assert.deepEqual(pilot?.themes, ["pilot-regime", "settlement"]);
  assert.deepEqual(
    graph.themes.map((theme) => theme.slug),
    ["pilot-regime", "mica", "settlement"],
  );
  const groups = themesIn(graph);
  assert.deepEqual(
    groups.map((group) => group.label),
    ["Regulation & policy", "Market infrastructure"],
  );
  assert.equal(groups[0]?.themes.find((theme) => theme.slug === "pilot-regime")?.count, 1);
  assert.equal(groups.some((group) => group.themes.some((theme) => theme.slug === "emir")), false);

  assert.deepEqual(parseThemeParam("settlement,pilot-regime,bogus", graph), ["pilot-regime", "settlement"]);
  assert.deepEqual(parseThemeParam(["mica", "mica", "nope"], graph), ["mica"]);
  assert.deepEqual(parseThemeParam(undefined, graph), []);
  assert.equal(themeParam(["settlement", "pilot-regime", "bogus"], graph), "pilot-regime,settlement");

  const kinds = new Set(graph.nodes.map((node) => node.kind));
  assert.equal(nodeShown(pilot!, kinds, new Set()), true);
  assert.equal(nodeShown(pilot!, kinds, new Set(["mica"])), false);
  assert.equal(nodeShown(pilot!, kinds, new Set(["settlement"])), true);
  assert.equal(nodeShown(pilot!, new Set(["Issuer"]), new Set(["pilot-regime"])), false);

  const themed = matchingNodeIds(graph, "", kinds, new Set(["pilot-regime", "mica"]));
  assert.deepEqual(
    [...themed].sort(),
    ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"],
  );
  assert.equal(initialShownEntity("22222222-2222-4222-8222-222222222222", graph, ["pilot-regime"]), null);
  assert.equal(
    initialShownEntity("11111111-1111-4111-8111-111111111111", graph, ["pilot-regime"]),
    "11111111-1111-4111-8111-111111111111",
  );
  assert.equal(initialShownEntity("missing", graph, []), null);

  const open = renderToStaticMarkup(
    createElement(NetworkMap, { graph, notice: "", initialThemes: ["pilot-regime"] }),
  );
  assert.equal(open.includes("Filters · 1"), true);
  assert.equal(open.includes("Show entities with any of these themes."), true);
  assert.equal(open.includes("Clear themes"), true);
  assert.equal(open.includes('aria-expanded="true"'), true);
  assert.equal(open.includes("No entity has these themes."), false);
  assert.equal(hasThemeFilter(graph), true);

  const unthemed = {
    ...graph,
    themes: [],
    nodes: graph.nodes.map((node) => ({ ...node, themes: [] })),
  };
  assert.equal(hasThemeFilter(unthemed), false);
  assert.equal(themesIn(unthemed).length, 0);
  const hidden = renderToStaticMarkup(
    createElement(NetworkMap, { graph: unthemed, notice: "", initialThemes: [] }),
  );
  assert.equal(hidden.includes('aria-controls="theme-filter"'), false);
  assert.equal(hidden.includes("Themes"), false);
  assert.equal(hidden.includes("Search a name"), true);

  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const mapSource = readFileSync(join(root, "components/network-map.tsx"), "utf8");
  assert.equal(mapSource.includes("hasThemeFilter(graph)"), true);
});

test("isEntityId accepts a UUID and rejects anything else", () => {
  assert.equal(isEntityId("083f99f6-ad49-4555-89db-683ac685d353"), true);
  assert.equal(isEntityId("083F99F6-AD49-4555-89DB-683AC685D353"), true);
  assert.equal(isEntityId("abc"), false);
  assert.equal(isEntityId(""), false);
  assert.equal(isEntityId(" 083f99f6-ad49-4555-89db-683ac685d353 "), false);
  assert.equal(isEntityId("../x"), false);
});
