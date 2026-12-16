import assert from "node:assert/strict";
import test from "node:test";
import { groupTimelineRows, timelineYear } from "../components/timeline-table";
import type { TimelineRow } from "../lib/timeline-rows";

function row(claimId: string, dateRaw: string): TimelineRow {
  return {
    claimId,
    claimKey: claimId,
    dateRaw,
    headline: claimId,
    body: "",
    from: null,
    to: null,
    themes: [],
    sources: [],
    mapEntityId: claimId,
  };
}

test("timeline years keep order and put undated rows last", () => {
  assert.equal(timelineYear("2026-05-01"), "2026");
  assert.equal(timelineYear(""), "Undated");
  const groups = groupTimelineRows([
    row("a", "2026-02-01"),
    row("b", "2026-01-01"),
    row("c", "2025-12-01"),
    row("d", ""),
    row("e", "2024"),
  ]);
  assert.deepEqual(
    groups.map((group) => [group.year, group.rows.map((item) => item.claimId)]),
    [
      ["2026", ["a", "b"]],
      ["2025", ["c"]],
      ["2024", ["e"]],
      ["Undated", ["d"]],
    ],
  );
});
