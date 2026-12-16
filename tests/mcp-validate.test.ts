import assert from "node:assert/strict";
import test from "node:test";
import {
  parseGetClaim,
  parseGetEntity,
  parseListThemes,
  parseListTimeline,
  parseSearchEntities,
  parseSearchSources,
  periodBounds,
} from "../supabase/functions/_shared/validate.ts";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function message(result: { ok: boolean; message?: string }): string {
  assert.equal(result.ok, false);
  return result.ok ? "" : (result.message ?? "");
}

test("search_sources requires query and applies limit and offset defaults", () => {
  const parsed = parseSearchSources({ query: "  pilot  " });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.query, "pilot");
  assert.equal(parsed.value.limit, 20);
  assert.equal(parsed.value.offset, 0);
  assert.equal(parsed.value.publisher, null);
});

test("search_sources accepts optional exact filters", () => {
  const parsed = parseSearchSources({
    query: "ab",
    publisher: " EUR-Lex ",
    jurisdiction: "EU",
    source_type: "regulation",
    limit: 50,
    offset: 10000,
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.publisher, "EUR-Lex");
  assert.equal(parsed.value.limit, 50);
  assert.equal(parsed.value.offset, 10000);
});

test("limit rejects 0, 51, 20.5, -1 and the string 20", () => {
  for (const limit of [0, 51, 20.5, -1, "20"]) {
    const parsed = parseSearchSources({ query: "ab", limit });
    assert.match(message(parsed), /limit must be an integer from 1 to 50/);
  }
});

test("offset rejects values outside 0 to 10000 and non-integers", () => {
  for (const offset of [-1, 10001, 1.5, "0"]) {
    const parsed = parseSearchSources({ query: "ab", offset });
    assert.match(message(parsed), /offset must be an integer from 0 to 10000/);
  }
});

test("unknown keys are rejected and the value is not echoed", () => {
  const parsed = parseSearchSources({ query: "ab", extra: "secret-value" });
  const text = message(parsed);
  assert.match(text, /Unknown field: extra/);
  assert.equal(text.includes("secret-value"), false);
});

test("query length bounds are enforced without echoing the text", () => {
  assert.match(message(parseSearchSources({})), /query must be a string from 2 to 200/);
  assert.match(message(parseSearchSources({ query: "a" })), /query must be a string from 2 to 200/);
  assert.match(message(parseSearchSources({ query: "x".repeat(201) })), /query must be a string from 2 to 200/);
  assert.equal(message(parseSearchSources({ query: "x".repeat(201) })).includes("xxxx"), false);
});

test("get_entity requires exactly one of id, short_id or name", () => {
  assert.match(message(parseGetEntity({})), /exactly one of id, short_id, or name/);
  assert.match(message(parseGetEntity({ id: ID, short_id: "eu" })), /exactly one/);
  assert.match(message(parseGetEntity({ id: ID, name: "ESMA" })), /exactly one/);
  assert.match(message(parseGetEntity({ short_id: "eu", name: "ESMA" })), /exactly one/);
  assert.match(message(parseGetEntity({ id: ID, short_id: "eu", name: "ESMA" })), /exactly one/);
  assert.equal(parseGetEntity({ id: ID }).ok, true);
  assert.equal(parseGetEntity({ short_id: "eu" }).ok, true);
  assert.equal(parseGetEntity({ name: "ESMA" }).ok, true);
});

test("get_entity checks uuid, claims_limit and include_future", () => {
  assert.match(message(parseGetEntity({ id: "not-a-uuid" })), /id must be a UUID/);
  assert.equal(parseGetEntity({ id: ID.toUpperCase() }).ok, true);
  assert.match(message(parseGetEntity({ id: ID, claims_limit: 51 })), /claims_limit must be an integer from 1 to 50/);
  const defaults = parseGetEntity({ short_id: "eu" });
  assert.equal(defaults.ok, true);
  if (!defaults.ok) return;
  assert.equal(defaults.value.claimsLimit, 20);
  assert.equal(defaults.value.includeFuture, false);
  assert.match(message(parseGetEntity({ short_id: "eu", include_future: "true" })), /include_future must be a boolean/);
  const flagged = parseGetEntity({ short_id: "eu", include_future: true });
  assert.equal(flagged.ok, true);
  if (flagged.ok) assert.equal(flagged.value.includeFuture, true);
});

test("get_claim requires exactly one of id or claim_key", () => {
  assert.match(message(parseGetClaim({})), /exactly one of id or claim_key/);
  assert.match(message(parseGetClaim({ id: ID, claim_key: "pilot" })), /exactly one/);
  assert.equal(parseGetClaim({ id: ID }).ok, true);
  assert.equal(parseGetClaim({ claim_key: "pilot-regime" }).ok, true);
  assert.match(message(parseGetClaim({ claim_key: "" })), /claim_key must be a string from 1 to 200/);
  assert.match(message(parseGetClaim({ id: "today" })), /id must be a UUID/);
});

test("list_timeline accepts year, month and day and rejects bad dates", () => {
  for (const value of ["2026", "2026-05", "2026-05-17"]) {
    const parsed = parseListTimeline({ from: value, to: value });
    assert.equal(parsed.ok, true, value);
  }
  for (const value of ["2026-5", "2026-13", "20260517", "today"]) {
    assert.match(message(parseListTimeline({ from: value })), /from must be YYYY, YYYY-MM, or YYYY-MM-DD/, value);
  }
  assert.equal(parseListTimeline({ from: "2026-02-30" }).ok, false);
  assert.equal(parseListTimeline({ from: "2026-02-29" }).ok, false);
  assert.equal(parseListTimeline({ from: "2024-02-29" }).ok, true);
});

test("period bounds use the calendar, including leap day", () => {
  assert.deepEqual(periodBounds("2026"), { raw: "2026", start: "2026-01-01", end: "2026-12-31" });
  assert.deepEqual(periodBounds("2026-05"), { raw: "2026-05", start: "2026-05-01", end: "2026-05-31" });
  assert.deepEqual(periodBounds("2024-02"), { raw: "2024-02", start: "2024-02-01", end: "2024-02-29" });
  assert.deepEqual(periodBounds("2026-02"), { raw: "2026-02", start: "2026-02-01", end: "2026-02-28" });
  assert.equal(periodBounds("2026-02-30"), null);
});

test("list_timeline rejects from after to and a bad legal_state", () => {
  assert.match(message(parseListTimeline({ from: "2026-06", to: "2026-05" })), /from is after to/);
  assert.equal(parseListTimeline({ from: "2026-05-17", to: "2026-05-17" }).ok, true);
  assert.equal(parseListTimeline({ from: "2026", to: "2026" }).ok, true);
  assert.match(message(parseListTimeline({ legal_state: "draft" })), /legal_state must be one of: proposal, adopted, in_force, applicable, repealed, guidance/);
  const parsed = parseListTimeline({ legal_state: "in_force", entity_id: OTHER, theme: "pilot-regime" });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.legalState, "in_force");
  assert.equal(parsed.value.includeFuture, false);
  assert.equal(parsed.value.theme, "pilot-regime");
});

test("list_timeline rejects a bad theme slug and a non-boolean include_future", () => {
  assert.match(message(parseListTimeline({ theme: "Pilot Regime" })), /theme must be a theme slug/);
  assert.match(message(parseListTimeline({ include_future: 1 })), /include_future must be a boolean/);
  assert.match(message(parseListTimeline({ entity_id: "not-a-uuid" })), /entity_id must be a UUID/);
});

test("search_entities and list_themes validate their fields", () => {
  const entities = parseSearchEntities({ query: "esma", kind: "institution" });
  assert.equal(entities.ok, true);
  if (entities.ok) assert.equal(entities.value.limit, 20);
  assert.match(message(parseSearchEntities({ query: "a" })), /query must be a string from 2 to 200/);
  assert.equal(parseListThemes({}).ok, true);
  assert.equal(parseListThemes({ group: "market-infrastructure" }).ok, true);
  assert.match(message(parseListThemes({ group: "Market" })), /group must be a group slug/);
  assert.match(message(parseListThemes({ extra: true })), /Unknown field: extra/);
});

test("a non-object input is rejected", () => {
  assert.match(message(parseSearchSources(null)), /Input must be an object/);
  assert.match(message(parseListTimeline([])), /Input must be an object/);
});
