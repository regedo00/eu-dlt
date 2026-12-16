import assert from "node:assert/strict";
import test from "node:test";
import { timelineClaimText } from "../lib/timeline-copy";
import { buildTimelineRows, filterTimelineRows, themeClaimCounts } from "../lib/timeline-rows";
import {
  compareTimelineDesc,
  formatTimelineDate,
  timelineSortKeyAsc,
  timelineSortKeyDesc,
} from "../lib/timeline-format";
import { buildNetwork, withThemes, type MapClaimInput, type MapEntityInput, type MapSourceInput } from "../lib/network";

function source(overrides: Partial<MapSourceInput> = {}): MapSourceInput {
  return {
    id: "source-1",
    url: "https://example.test/law",
    title: "Example law",
    publisher: "Example",
    shortId: "S1",
    reviewStatus: "approved",
    rightsClass: "link_only",
    contentHash: "hash",
    lastVerifiedAt: "2026-11-19T00:00:00.000Z",
    quoteOrLocator: "Article 1",
    ...overrides,
  };
}

function entity(overrides: Partial<MapEntityInput> = {}): MapEntityInput {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    kind: "Regulation",
    name: "Alpha",
    jurisdiction: "EU",
    shortId: "ALP",
    description: null,
    ...overrides,
  };
}

function claim(overrides: Partial<MapClaimInput> = {}): MapClaimInput {
  return {
    id: "claim-1",
    claimKey: "alpha-beta",
    version: 1,
    reviewStatus: "approved",
    legalState: "in_force",
    body: "Body text.",
    lastVerifiedAt: "2026-11-19T00:00:00.000Z",
    relationLabel: "connects",
    publishedAt: null,
    adoptedAt: null,
    applicableFrom: null,
    observedAt: null,
    relationshipDate: null,
    entity: entity(),
    otherEntity: entity({
      id: "22222222-2222-2222-2222-222222222222",
      name: "Beta",
      shortId: "BET",
    }),
    sources: [source()],
    ...overrides,
  };
}

test("formatTimelineDate keeps year, month, and day precision", () => {
  assert.equal(formatTimelineDate("2026"), "2026");
  assert.equal(formatTimelineDate("2026-05"), "May 2026");
  assert.equal(formatTimelineDate("2026-05-15"), "15 May 2026");
  assert.equal(formatTimelineDate(""), "");
});

test("year-only and month-only keys sort after dated days in the same period", () => {
  assert.equal(timelineSortKeyAsc("2026") > timelineSortKeyAsc("2026-12-31"), true);
  assert.equal(timelineSortKeyAsc("2026-05") > timelineSortKeyAsc("2026-05-31"), true);
  assert.equal(timelineSortKeyAsc("2026-05-15") < timelineSortKeyAsc("2026-05"), true);
  assert.equal(timelineSortKeyDesc("2026-05-15") > timelineSortKeyDesc("2026-05"), true);
  assert.equal(timelineSortKeyDesc("2026-05") > timelineSortKeyDesc("2026"), true);
});

test("compareTimelineDesc orders newest first with imprecise dates last within a period", () => {
  const dates = ["2026", "2026-05", "2026-05-15", "2025-12-01", ""];
  const sorted = [...dates].sort(compareTimelineDesc);
  assert.deepEqual(sorted, ["2026-05-15", "2026-05", "2026", "2025-12-01", ""]);
});

test("buildTimelineRows sorts by date descending then claim_key", () => {
  const graph = buildNetwork([
    claim({ claimKey: "z-last", relationshipDate: "2024-01-01" }),
    claim({
      id: "claim-2",
      claimKey: "a-first",
      relationshipDate: "2024-01-01",
      entity: entity(),
      otherEntity: entity({
        id: "33333333-3333-3333-3333-333333333333",
        name: "Gamma",
      }),
    }),
    claim({
      id: "claim-3",
      claimKey: "newest",
      relationshipDate: "2026",
      entity: entity({
        id: "44444444-4444-4444-4444-444444444444",
        name: "Delta",
      }),
      otherEntity: entity({
        id: "55555555-5555-5555-5555-555555555555",
        name: "Epsilon",
      }),
    }),
  ]);
  const rows = buildTimelineRows(graph);
  assert.deepEqual(
    rows.map((row) => row.claimKey),
    ["newest", "a-first", "z-last"],
  );
});

test("filterTimelineRows respects entity and theme query params like the map", () => {
  const graph = withThemes(
    buildNetwork([
      claim({
        entity: entity({ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", name: "Themed A" }),
        otherEntity: entity({ id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Plain B" }),
        claimKey: "ab",
      }),
      claim({
        id: "claim-2",
        claimKey: "cd",
        entity: entity({ id: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: "Themed C" }),
        otherEntity: entity({ id: "dddddddd-dddd-dddd-dddd-dddddddddddd", name: "Themed D" }),
      }),
    ]),
    [
      { entity_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", theme_slug: "mica", theme_label: "MiCA", theme_description: "", theme_sort: 1, group_slug: "g", group_label: "G", group_sort: 0 },
      { entity_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", theme_slug: "mica", theme_label: "MiCA", theme_description: "", theme_sort: 1, group_slug: "g", group_label: "G", group_sort: 0 },
      { entity_id: "dddddddd-dddd-dddd-dddd-dddddddddddd", theme_slug: "mica", theme_label: "MiCA", theme_description: "", theme_sort: 1, group_slug: "g", group_label: "G", group_sort: 0 },
    ],
  );
  const rows = buildTimelineRows(graph);
  const byEntity = filterTimelineRows(rows, graph, [], "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  assert.equal(byEntity.length, 1);
  assert.equal(byEntity[0]?.claimKey, "ab");
  const byTheme = filterTimelineRows(rows, graph, ["mica"], null);
  assert.equal(byTheme.length, 2);
  assert.deepEqual(byTheme.map((row) => row.claimKey).sort(), ["ab", "cd"]);
});

test("a claim is included for every theme chip it displays", () => {
  const graph = withThemes(
    buildNetwork([
      claim({
        entity: entity({ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", name: "ESMA" }),
        otherEntity: entity({ id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Plain B" }),
        claimKey: "esma-mica",
        body: "Under Articles 109 and 110 of MiCA the authority reports.",
      }),
    ]),
    [
      { entity_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", theme_slug: "mica", theme_label: "MiCA", theme_description: "", theme_sort: 1, group_slug: "g", group_label: "G", group_sort: 0 },
    ],
  );
  const rows = buildTimelineRows(graph);
  const shown = rows[0]?.themes.map((theme) => theme.slug) ?? [];
  assert.equal(shown.includes("mica"), true);
  const byTheme = filterTimelineRows(rows, graph, ["mica"], null);
  assert.equal(byTheme.length, 1);
  assert.equal(byTheme[0]?.claimKey, "esma-mica");
  const byThemeAndEntity = filterTimelineRows(rows, graph, ["mica"], "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  assert.equal(byThemeAndEntity.length, 1);
  const otherEntity = filterTimelineRows(rows, graph, ["mica"], "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
  assert.equal(otherEntity.length, 1);
});

test("themeClaimCounts matches filterTimelineRows for a single theme", () => {
  const graph = withThemes(
    buildNetwork([
      claim({
        entity: entity({ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", name: "Themed A" }),
        otherEntity: entity({ id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Plain B" }),
        claimKey: "ab",
      }),
      claim({
        id: "claim-2",
        claimKey: "cd",
        entity: entity({ id: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: "Themed C" }),
        otherEntity: entity({ id: "dddddddd-dddd-dddd-dddd-dddddddddddd", name: "Themed D" }),
      }),
    ]),
    [
      { entity_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", theme_slug: "mica", theme_label: "MiCA", theme_description: "", theme_sort: 1, group_slug: "g", group_label: "G", group_sort: 0 },
      { entity_id: "cccccccc-cccc-cccc-cccc-cccccccccccc", theme_slug: "mica", theme_label: "MiCA", theme_description: "", theme_sort: 1, group_slug: "g", group_label: "G", group_sort: 0 },
      { entity_id: "dddddddd-dddd-dddd-dddd-dddddddddddd", theme_slug: "mica", theme_label: "MiCA", theme_description: "", theme_sort: 1, group_slug: "g", group_label: "G", group_sort: 0 },
    ],
  );
  const rows = buildTimelineRows(graph);
  const counts = themeClaimCounts(rows, graph);
  assert.equal(counts.mica, filterTimelineRows(rows, graph, ["mica"], null).length);
  assert.equal(counts.mica, 2);
});

test("a first sentence that ends with a period stays whole, and the description stops after the next sentence", () => {
  const text = timelineClaimText(
    "The ECB Governing Council approved the acceptance of marketable assets issued on DLT platforms. This decision supports a controlled expansion of eligibility. Implementation is planned for June 2027.",
  );
  assert.equal(
    text.title,
    "The ECB Governing Council approved the acceptance of marketable assets issued on DLT platforms.",
  );
  assert.equal(text.description, "This decision supports a controlled expansion of eligibility.");
  assert.equal(text.description.includes("June 2027"), false);
});

test("a sentence with no period is the whole title", () => {
  const text = timelineClaimText("Joint licensing process for the settlement platform");
  assert.equal(text.title, "Joint licensing process for the settlement platform");
  assert.equal(text.description, "");
});

test("a lowercase start gets a capital and the sentence is not cut", () => {
  const text = timelineClaimText(
    "aims to deliver initial standards for the roadmap of the project. The group reports progress in 2028.",
  );
  assert.equal(text.title, "Aims to deliver initial standards for the roadmap of the project.");
  assert.equal(text.description, "The group reports progress in 2028.");
});

test("the title is shown alone when it and the description are the same sentence", () => {
  const once = timelineClaimText("operates under");
  assert.equal(once.title, "Operates under");
  assert.equal(once.description, "");

  const repeated = timelineClaimText("The register lists the venue. The register lists the venue.");
  assert.equal(repeated.title, "The register lists the venue.");
  assert.equal(repeated.description, "");
});

test("timeline rows use the claim sentences instead of the relation fragment", () => {
  const graph = buildNetwork([
    claim({
      relationLabel: "accepts as eligible collateral for credit operations",
      body: "The ECB approved the assets. This decision supports expansion. Implementation is planned for June 2027.",
    }),
    claim({
      id: "claim-note",
      claimKey: "note-only",
      relationLabel: "operates under",
      body: "operates under",
      otherEntity: null,
    }),
  ]);
  const rows = buildTimelineRows(graph);
  const linked = rows.find((row) => row.claimKey === "alpha-beta");
  assert.equal(linked?.headline, "The ECB approved the assets.");
  assert.equal(linked?.body, "This decision supports expansion.");
  const note = rows.find((row) => row.claimKey === "note-only");
  assert.equal(note?.headline, "Operates under");
  assert.equal(note?.body, "");
});