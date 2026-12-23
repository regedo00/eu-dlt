import { loadTimelineCached } from "@/lib/load-timeline";
import {
  parseTimelineQuery,
  sliceTimelinePage,
  TIMELINE_PAGE_SIZE,
  timelineRowsForQuery,
} from "@/lib/timeline-query";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const loaded = await loadTimelineCached();
  if (loaded.notice !== "") {
    return Response.json({ error: loaded.notice }, { status: 503 });
  }
  const url = new URL(request.url);
  const offset = Number(url.searchParams.get("offset") ?? "0");
  const limit = Number(url.searchParams.get("limit") ?? String(TIMELINE_PAGE_SIZE));
  if (!Number.isFinite(offset) || !Number.isFinite(limit) || limit < 1 || limit > 100) {
    return Response.json({ error: "Invalid paging parameters." }, { status: 400 });
  }
  const query = parseTimelineQuery(loaded.graph, {
    theme: url.searchParams.get("theme") ?? undefined,
    entity: url.searchParams.get("entity") ?? undefined,
  });
  const { filtered } = timelineRowsForQuery(loaded.graph, query);
  const rows = sliceTimelinePage(filtered, offset, limit);
  const nextOffset = offset + rows.length;
  return Response.json(
    {
      rows,
      total: filtered.length,
      offset,
      nextOffset,
      hasMore: nextOffset < filtered.length,
    },
    { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600" } },
  );
}
