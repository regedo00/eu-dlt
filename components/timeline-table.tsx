import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { TimelineClaimRow } from "@/components/timeline-claim-row";
import { TIMELINE_GRID } from "@/components/timeline-grid";
import { cn } from "@/lib/utils";
import { messages } from "@/lib/messages";
import type { TimelineRow } from "@/lib/timeline-rows";

export function timelineYear(dateRaw: string): string {
  const year = dateRaw.trim().slice(0, 4);
  return /^\d{4}$/.test(year) ? year : messages().timeline.undated;
}

export function groupTimelineRows(rows: readonly TimelineRow[]): { year: string; rows: TimelineRow[] }[] {
  const groups: { year: string; rows: TimelineRow[] }[] = [];
  for (const row of rows) {
    const year = timelineYear(row.dateRaw);
    const last = groups[groups.length - 1];
    if (last && last.year === year) last.rows.push(row);
    else groups.push({ year, rows: [row] });
  }
  const undatedLabel = messages().timeline.undated;
  const dated = groups.filter((group) => group.year !== undatedLabel);
  const undated = groups.filter((group) => group.year === undatedLabel);
  return [...dated, ...undated];
}

export function TimelineYearGroups({ rows }: { rows: readonly TimelineRow[] }) {
  const groups = groupTimelineRows(rows);
  return (
    <div className="min-w-0">
      <div className="hidden border-b border-[var(--rule-soft,var(--border))] py-2 font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase lg:grid lg:grid-cols-[120px_minmax(0,1fr)]">
        <div>
          <span className="sr-only">{messages().timeline.year}</span>
        </div>
        <div className={cn("grid", TIMELINE_GRID)}>
          <span>{messages().timeline.date}</span>
          <span>{messages().timeline.whatHappened}</span>
          <span>{messages().timeline.entities}</span>
          <span>{messages().timeline.themesColumn}</span>
          <span>{messages().timeline.sources}</span>
          <span className="sr-only">{messages().timeline.openRow}</span>
        </div>
      </div>
      {groups.map((group) => (
        <section key={group.year} className="grid border-b border-[var(--rule-soft,var(--border))] lg:grid-cols-[120px_minmax(0,1fr)]">
          <h2 className="scroll-mt-16 px-1 pt-4 font-display text-[44px] leading-none lg:sticky lg:top-0 lg:bg-[var(--paper,var(--background))] lg:py-4 lg:text-[56px]">
            {group.year}
          </h2>
          <ol>
            {group.rows.map((row) => (
              <TimelineClaimRow key={row.claimId} row={row} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

export function TimelineTable({ rows, filtering }: { rows: TimelineRow[]; filtering: boolean }) {
  if (rows.length === 0) {
    const copy = messages().timeline;
    const title = filtering ? copy.emptyFiltered : copy.empty;
    return (
      <Empty className="border-[1.5px] border-dashed border-[var(--ink,var(--border))]">
        <EmptyHeader>
          <EmptyTitle className="font-sans text-xl font-semibold">{title}</EmptyTitle>
        </EmptyHeader>
        {filtering ? (
          <a
            href="/timeline"
            className="inline-flex min-h-10 items-center rounded-full border-[1.5px] border-[var(--ink,var(--border))] px-4 text-sm"
          >
            {copy.clearFilters}
          </a>
        ) : null}
      </Empty>
    );
  }
  return <TimelineYearGroups rows={rows} />;
}
