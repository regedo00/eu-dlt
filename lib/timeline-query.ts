import type { NetworkGraph } from "./network";
import { parseThemeParam } from "./network";
import { todayYmdInTimeZone, filterTimelineRowsThroughToday } from "./timeline-date-window";
import {
  buildTimelineRows,
  filterTimelineRows,
  parseTimelineEntityParam,
  themeClaimCounts,
  type TimelineRow,
} from "./timeline-rows";

export const TIMELINE_PAGE_SIZE = 40;

export type TimelineQuery = {
  themes: string[];
  entityId: string | null;
};

export function parseTimelineQuery(
  graph: NetworkGraph,
  params: { theme?: string | string[]; entity?: string | string[] },
): TimelineQuery {
  return {
    themes: parseThemeParam(params.theme, graph),
    entityId: parseTimelineEntityParam(params.entity, graph),
  };
}

export function timelineRowsForQuery(
  graph: NetworkGraph,
  query: TimelineQuery,
  todayYmd: string = todayYmdInTimeZone(),
): {
  allThroughToday: TimelineRow[];
  filtered: TimelineRow[];
  claimCountsByTheme: Readonly<Record<string, number>>;
} {
  const built = buildTimelineRows(graph);
  const allThroughToday = filterTimelineRowsThroughToday(built, todayYmd);
  const filtered = filterTimelineRows(allThroughToday, graph, query.themes, query.entityId);
  const claimCountsByTheme = themeClaimCounts(allThroughToday, graph);
  return { allThroughToday, filtered, claimCountsByTheme };
}

export function sliceTimelinePage(rows: readonly TimelineRow[], offset: number, limit: number): TimelineRow[] {
  const start = Math.max(0, Math.floor(offset));
  const size = Math.max(0, Math.floor(limit));
  return rows.slice(start, start + size);
}