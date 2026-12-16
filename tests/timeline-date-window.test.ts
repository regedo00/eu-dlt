import assert from "node:assert/strict";
import test from "node:test";
import {
  filterTimelineRowsThroughToday,
  isTimelineDateAfterToday,
  timelinePeriodStartYmd,
} from "../lib/timeline-date-window";
import type { TimelineRow } from "../lib/timeline-rows";

function row(dateRaw: string): TimelineRow {
  return {
    claimId: dateRaw,
    claimKey: dateRaw,
    dateRaw,
    headline: "h",
    body: "",
    from: null,
    to: null,
    themes: [],
    sources: [],
    mapEntityId: "x",
  };
}

test("timelinePeriodStartYmd maps year and month precision to period starts", () => {
  assert.equal(timelinePeriodStartYmd("2026"), "2026-01-01");
  assert.equal(timelinePeriodStartYmd("2026-05"), "2026-05-01");
  assert.equal(timelinePeriodStartYmd("2026-05-14"), "2026-05-14");
  assert.equal(timelinePeriodStartYmd(""), null);
});

test("isTimelineDateAfterToday compares against Rome calendar days", () => {
  const today = "2026-12-04";
  assert.equal(isTimelineDateAfterToday("2027-01-01", today), true);
  assert.equal(isTimelineDateAfterToday("2027", today), true);
  assert.equal(isTimelineDateAfterToday("2026-12", today), false);
  assert.equal(isTimelineDateAfterToday("2026-12-04", today), false);
  assert.equal(isTimelineDateAfterToday("2026-05-01", today), false);
  assert.equal(isTimelineDateAfterToday("", today), false);
});

test("filterTimelineRowsThroughToday drops only future-dated claims", () => {
  const rows = [row("2026-12-04"), row("2027-06"), row("2025-01-01"), row("")];
  const kept = filterTimelineRowsThroughToday(rows, "2026-12-04");
  assert.deepEqual(
    kept.map((item) => item.dateRaw),
    ["2026-12-04", "2025-01-01", ""],
  );
});