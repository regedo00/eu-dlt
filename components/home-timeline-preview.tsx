import { TimelineClaimRow } from "@/components/timeline-claim-row";
import { TIMELINE_GRID } from "@/components/timeline-grid";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { fill, messages } from "@/lib/messages";
import type { TimelineRow } from "@/lib/timeline-rows";
import { cn } from "@/lib/utils";

export function HomeTimelinePreview({ rows, total }: { rows: TimelineRow[]; total: number }) {
  const copy = messages();
  const home = copy.home;
  const timeline = copy.timeline;
  return (
    <section id="timeline" className="scroll-mt-4 border-t-[1.5px] border-[var(--ink)] px-4 py-8 lg:px-8">
      <div className="grid items-end gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div>
          <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{home.timelineKicker}</p>
          <h2 className="mt-2 font-display text-[clamp(38px,4.4vw,68px)] leading-[0.95] text-balance">
            {home.timelineHeading} <em className="italic">{home.timelineHeadingEmphasis}</em>
          </h2>
        </div>
        <p className="max-w-md text-sm leading-6 text-[var(--ink-soft)] lg:pb-2">{home.timelineLede}</p>
      </div>
      {rows.length === 0 ? (
        <Empty className="mt-6 border-[1.5px] border-dashed border-[var(--ink)]">
          <EmptyHeader>
            <EmptyTitle className="font-sans text-xl font-semibold">{home.timelineEmpty}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="mt-6">
          <div
            className={cn(
              "hidden border-t-[1.5px] border-[var(--ink)] py-2 font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase lg:grid",
              TIMELINE_GRID,
            )}
          >
            <p>{timeline.date}</p>
            <p>{timeline.whatHappened}</p>
            <p>{timeline.entities}</p>
            <p>{timeline.themesColumn}</p>
            <p>{timeline.sources}</p>
            <p className="sr-only">{timeline.openRow}</p>
          </div>
          <ol className="border-t-[1.5px] border-[var(--ink)] lg:border-t-0">
            {rows.map((row) => (
              <TimelineClaimRow key={row.claimId} row={row} />
            ))}
          </ol>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase">
          {fill(home.timelineShowing, { shown: rows.length, total })}
        </p>
        <a
          href="/timeline"
          className="inline-flex min-h-12 items-center rounded-full border-[1.5px] border-[var(--ink)] px-5 text-sm"
        >
          {home.timelineAll}
        </a>
      </div>
    </section>
  );
}
