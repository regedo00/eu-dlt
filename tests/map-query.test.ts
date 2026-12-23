import assert from "node:assert/strict";
import test from "node:test";
import { toMapClaim } from "../lib/network";
import { mapClaimColumnList, selectMapClaimRows, selectMapThemeRows } from "../lib/map-query";

const row = {
  id: "11111111-1111-4111-8111-111111111111",
  claim_key: "workbook:example",
  version: 1,
  review_status: "approved",
  legal_state: "in_force",
  body: "A claim.",
  relation_label: "applies in",
  published_at: null,
  adopted_at: null,
  applicable_from: "2023-03-23",
  observed_at: null,
  relationship_date: null,
  last_verified_at: "2026-11-18T00:00:00Z",
  from_entity_id: "22222222-2222-4222-8222-222222222222",
  from_entity_kind: "Regulation",
  from_entity_name: "DLT Pilot Regime",
  from_entity_jurisdiction: "EU",
  to_entity_id: "33333333-3333-4333-8333-333333333333",
  to_entity_kind: "Jurisdiction",
  to_entity_name: "European Union",
  to_entity_jurisdiction: "EU",
  sources: [],
};

test("the map falls back when spelling columns are missing", async () => {
  const calls: string[] = [];
  const loaded = await selectMapClaimRows(async (columns) => {
    calls.push(columns);
    if (columns.includes("from_spellings")) {
      return { data: null, error: { message: "column map_claims.from_spellings does not exist" } };
    }
    return { data: [row], error: null };
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].includes("from_spellings"), true);
  assert.equal(calls[1].includes("from_spellings"), false);
  assert.equal(calls[1].includes("to_spellings"), false);
  assert.ok(loaded.rows);
  assert.deepEqual(loaded.rows[0].from_spellings, []);
  assert.deepEqual(loaded.rows[0].to_spellings, []);
  const claim = toMapClaim(loaded.rows[0]);
  assert.deepEqual(claim.entity?.spellings, []);
  assert.deepEqual(claim.otherEntity?.spellings, []);
  assert.equal(claim.entity?.jurisdiction, "EU");
  assert.equal(claim.entity?.shortId, null);
  assert.equal(claim.entity?.description, null);
  assert.equal(claim.otherEntity?.shortId, null);
  assert.equal(claim.otherEntity?.description, null);
  assert.equal(calls[1].includes("from_entity_short_id"), true);
  assert.equal(calls[1].includes("from_entity_description"), true);
  assert.equal(calls[1].includes("to_entity_short_id"), true);
  assert.equal(calls[1].includes("to_entity_description"), true);
});

test("a missing spelling column is the only reason to retry", async () => {
  const loaded = await selectMapClaimRows(async () => {
    return { data: null, error: { message: "permission denied for view map_claims" } };
  });
  assert.equal(loaded.rows, null);
  assert.equal(loaded.notice, "The map could not be loaded.");
});

test("a theme-read error leaves the claims and adds no notice", async () => {
  const themes = await selectMapThemeRows(async () => {
    return { data: null, error: { message: "relation map_entity_themes does not exist" } };
  });
  assert.deepEqual(themes, { rows: [], ok: false });
  const thrown = await selectMapThemeRows(async () => {
    throw new Error("network down");
  });
  assert.deepEqual(thrown, { rows: [], ok: false });
  const empty = await selectMapThemeRows(async () => ({ data: null, error: null }));
  assert.deepEqual(empty, { rows: [], ok: false });
  const themeRow = { entity_id: row.from_entity_id, theme_slug: "settlement", theme_label: "Settlement" };
  const read = await selectMapThemeRows(async () => ({ data: [themeRow], error: null }));
  assert.deepEqual(read, { rows: [themeRow], ok: true });
  const none = await selectMapThemeRows(async () => ({ data: [], error: null }));
  assert.deepEqual(none, { rows: [], ok: true });
  const loaded = await selectMapClaimRows(async () => ({ data: [row], error: null }));
  assert.equal(loaded.notice, "");
  assert.equal(loaded.rows?.length, 1);
});

test("the old column list still has the entity fields", () => {
  const columns = mapClaimColumnList(false);
  assert.equal(columns.includes("from_entity_jurisdiction"), true);
  assert.equal(columns.includes("to_entity_name"), true);
  assert.equal(columns.includes("from_entity_short_id"), true);
  assert.equal(columns.includes("from_entity_description"), true);
  assert.equal(columns.includes("to_entity_short_id"), true);
  assert.equal(columns.includes("to_entity_description"), true);
  assert.equal(columns.includes("from_spellings"), false);
  const full = mapClaimColumnList(true);
  assert.equal(full.includes("from_entity_description"), true);
  assert.equal(full.includes("to_entity_short_id"), true);
  assert.equal(full.includes("from_spellings"), true);
});
