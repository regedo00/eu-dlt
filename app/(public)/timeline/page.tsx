import type { Metadata } from "next";
import { TimelineFilters } from "@/components/timeline-filters";
import { TimelineLoadMore } from "@/components/timeline-load-more";
import { TimelineTable } from "@/components/timeline-table";
import { loadTimeline } from "@/lib/load-timeline";
import { buildTimelineFilterProps, joinThemeParam } from "@/lib/timeline-filter-props";
import { fill, messages } from "@/lib/messages";
import { TIMELINE_DESCRIPTION, TIMELINE_TITLE, publicPageMetadata } from "@/lib/seo";
import {
  parseTimelineQuery,
  sliceTimelinePage,
  TIMELINE_PAGE_SIZE,
  timelineRowsForQuery,
} from "@/lib/timeline-query";

export const dynamic = "force-dynamic";

export const metadata: Metadata = publicPageMetadata({
  title: TIMELINE_TITLE,
  description: TIMELINE_DESCRIPTION,
  path: "/timeline",
});

export default async function TimelinePage({
  searchParams,
}: {
  searchParams: Promise<{ entity?: string | string[]; theme?: string | string[] }>;
}) {
  const loaded = await loadTimeline();
  if (loaded.notice) throw new Error(loaded.notice);
  const query = await searchParams;
  const parsed = parseTimelineQuery(loaded.graph, query);
  const { allThroughToday, filtered, claimCountsByTheme } = timelineRowsForQuery(loaded.graph, parsed);
  const filtering = parsed.themes.length > 0 || parsed.entityId != null;
  const filterProps = buildTimelineFilterProps(loaded.graph);
  const firstPage = sliceTimelinePage(filtered, 0, TIMELINE_PAGE_SIZE);
  const themeParam = joinThemeParam(parsed.themes, filterProps.themeOrder);

  const copy = messages().timeline;
  const countLabel = filtering
    ? fill(copy.countFiltered, { filtered: filtered.length, total: allThroughToday.length })
    : fill(copy.countAll, { total: allThroughToday.length });

  return (
    <div className="flex w-full min-w-0 flex-col">
      <div className="grid items-end gap-4 px-4 py-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] lg:px-8">
        <div>
          <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{copy.kicker}</p>
          <h1 className="mt-2 font-display text-[clamp(48px,6vw,96px)] leading-[0.95] text-balance">
            {copy.heading} <em className="italic">{copy.headingEmphasis}</em>
          </h1>
        </div>
        <p className="max-w-md text-sm leading-6 text-[var(--ink-soft)]">
          {copy.lede}
        </p>
      </div>
      <div className="border-y-[1.5px] border-[var(--ink)] bg-[var(--paper-2)] px-4 py-4 lg:px-8">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            <TimelineFilters
              {...filterProps}
              initialThemes={parsed.themes}
              initialEntityId={parsed.entityId}
              claimCountsByTheme={claimCountsByTheme}
            />
          </div>
          <p className="font-mono text-xs tracking-[0.06em] text-[var(--ink-muted)] uppercase tabular-nums" aria-live="polite">
            {countLabel}
          </p>
        </div>
      </div>
      <div className="px-4 py-4 lg:px-8">
        {firstPage.length === 0 ? (
          <TimelineTable rows={firstPage} filtering={filtering} />
        ) : (
          <TimelineLoadMore
            initialRows={firstPage}
            initialOffset={firstPage.length}
            total={filtered.length}
            theme={themeParam}
            entityId={parsed.entityId}
            pageSize={TIMELINE_PAGE_SIZE}
          />
        )}
      </div>
    </div>
  );
}
