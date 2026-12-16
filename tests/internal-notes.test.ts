import assert from "node:assert/strict";
import test from "node:test";
import { internalNoteMarkers } from "../lib/internal-notes";

test("flags internal QA phrases with source ids in parentheses", () => {
  assert.deepEqual(
    internalNoteMarkers(
      "…distinct from the earlier Gate 2 DSD approvals (S154 and S83).",
    ),
    ["source_short_id"],
  );
  assert.deepEqual(
    internalNoteMarkers(
      "…already approved as a digital securities depository at DSS Gate 2 (S83).",
    ),
    ["source_short_id"],
  );
  assert.equal(
    internalNoteMarkers("…distinct from the earlier Gate 2 DSD approvals.").length,
    0,
  );
  assert.equal(
    internalNoteMarkers("…already approved as a digital securities depository at DSS Gate 2.").length,
    0,
  );
});

test("does not flag ordinary public wording", () => {
  const negatives = [
    "Hash Link Protocol",
    "hash-time locked contracts",
    "draft report",
    "Article 140",
    "Regulation (EU) 2022/858",
    "WP/26/136",
    "EUR 100 billion",
    "The issuer already has a licence.",
  ];
  for (const text of negatives) {
    assert.deepEqual(internalNoteMarkers(text), [], text);
  }
});