import assert from "node:assert/strict";
import test from "node:test";
import { NOT_LEGAL_ADVICE, UNTRUSTED_CONTENT_NOTICE } from "../supabase/functions/_shared/constants.ts";
import {
  cleanString,
  latestVerified,
  shapeClaim,
  withNotices,
} from "../supabase/functions/_shared/shape.ts";

test("cleanString strips control characters, keeps newlines, and collapses blank lines", () => {
  assert.equal(cleanString("a\u0000b\u0007\nc", 400), "ab\nc");
  assert.equal(cleanString("a\n\n\n\nb", 400), "a\n\nb");
  assert.equal(cleanString("   ", 400), null);
  assert.equal(cleanString(null, 400), null);
});

test("cleanString caps body, locator and title and adds an ellipsis", () => {
  const body = cleanString("x".repeat(1501), 1500);
  assert.equal(body?.length, 1500);
  assert.equal(body?.endsWith("…"), true);
  const locator = cleanString("y".repeat(601), 600);
  assert.equal(locator?.length, 600);
  assert.equal(locator?.endsWith("…"), true);
  const title = cleanString("z".repeat(300), 300);
  assert.equal(title, "z".repeat(300));
});

test("data_as_of picks the latest timestamp and ignores nulls", () => {
  assert.equal(
    latestVerified(["2026-01-01T00:00:00.000Z", null, "not-a-date", "2026-06-01T00:00:00.000Z"]),
    "2026-06-01T00:00:00.000Z",
  );
  assert.equal(latestVerified([null, ""]), null);
});

test("withNotices always sets the three top-level keys", () => {
  const result = withNotices("2026-06-01T00:00:00.000Z", { claims: [] });
  assert.equal(result.not_legal_advice, NOT_LEGAL_ADVICE);
  assert.equal(result.untrusted_content_notice, UNTRUSTED_CONTENT_NOTICE);
  assert.equal(result.data_as_of, "2026-06-01T00:00:00.000Z");
  assert.deepEqual(result.claims, []);
  const empty = withNotices(null, {});
  assert.equal(empty.data_as_of, null);
  assert.equal(typeof empty.not_legal_advice, "string");
  assert.equal(typeof empty.untrusted_content_notice, "string");
});

test("a claim row with no citations is dropped", () => {
  const dropped = shapeClaim({ claim_id: "11111111-1111-4111-8111-111111111111", claim_key: "pilot", sources: [] });
  assert.equal("warning" in dropped, true);
  if ("warning" in dropped) assert.match(dropped.warning, /pilot/);
  const kept = shapeClaim({
    claim_key: "pilot",
    body: "text",
    sources: [{ short_id: "s", title: "T", quote_or_locator: "Art. 1" }],
  });
  assert.equal("claim" in kept, true);
  if ("claim" in kept) {
    assert.equal(kept.claim.citations.length, 1);
    assert.equal(kept.claim.citations[0].locator, "Art. 1");
    assert.equal(kept.claim.citations[0].source_short_id, "s");
  }
});
