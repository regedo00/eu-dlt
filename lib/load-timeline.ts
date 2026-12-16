import "server-only";
import { cache } from "react";
import { loadMapCached } from "./load-map";
import type { NetworkGraph } from "./network";
import { buildTimelineRows, type TimelineRow } from "./timeline-rows";

export type { TimelineEntity, TimelineRow, TimelineSource, TimelineTheme } from "./timeline-rows";
export {
  buildTimelineRows,
  filterTimelineRows,
  parseTimelineEntityParam,
  themeClaimCounts,
} from "./timeline-rows";

export async function loadTimeline(): Promise<{
  graph: NetworkGraph;
  rows: TimelineRow[];
  notice: string;
}> {
  const map = await loadMapCached();
  if (map.notice) return { graph: map.graph, rows: [], notice: map.notice };
  return { graph: map.graph, rows: buildTimelineRows(map.graph), notice: "" };
}

export const loadTimelineCached = cache(loadTimeline);