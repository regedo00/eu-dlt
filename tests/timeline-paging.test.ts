import assert from "node:assert/strict";
import test from "node:test";
import { sliceTimelinePage, TIMELINE_PAGE_SIZE } from "../lib/timeline-query";
import type { TimelineRow } from "../lib/timeline-rows";

function row(id: string): TimelineRow {
  return {
    claimId: id,
    claimKey: id,
    dateRaw: "2026-01-01",
    headline: id,
    body: "",
    from: null,
    to: null,
    themes: [],
    sources: [],
    mapEntityId: "x",
  };
}

test("sliceTimelinePage returns stable windows", () => {
  const rows = Array.from({ length: 95 }, (_, index) => row(`r-${index}`));
  assert.equal(sliceTimelinePage(rows, 0, TIMELINE_PAGE_SIZE).length, TIMELINE_PAGE_SIZE);
  assert.equal(sliceTimelinePage(rows, TIMELINE_PAGE_SIZE, TIMELINE_PAGE_SIZE).length, TIMELINE_PAGE_SIZE);
  assert.equal(sliceTimelinePage(rows, 80, TIMELINE_PAGE_SIZE).length, 15);
  assert.equal(sliceTimelinePage(rows, 0, TIMELINE_PAGE_SIZE)[0]?.claimId, "r-0");
  assert.equal(sliceTimelinePage(rows, TIMELINE_PAGE_SIZE, TIMELINE_PAGE_SIZE)[0]?.claimId, `r-${TIMELINE_PAGE_SIZE}`);
});