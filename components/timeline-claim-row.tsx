import { FlagClaim } from "@/components/public-submission-dialog";
import { ThemeChip } from "@/components/theme-chip";
import { TimelineRowToggle } from "@/components/timeline-row-toggle";
import { fill, messages } from "@/lib/messages";
import { formatTimelineDate } from "@/lib/timeline-format";
import type { TimelineRow } from "@/lib/timeline-rows";
import { cn } from "@/lib/utils";

export function TimelineHeadline({ row, className }: { row: TimelineRow; className: string }) {
  return <span className={className}>{row.headline || "—"}</span>;
}

export function TimelineClaimRow({ row }: { row: TimelineRow }) {
  const copy = messages().timeline;
  const source = row.sources[0];
  const extraThemes = Math.max(0, row.themes.length - 1);
  const headlineId = `timeline-headline-${row.claimId}`;
  const entities = (
    <>
      {row.from ? row.from.name : "—"}
      {row.from && row.to ? <span className="text-[var(--ink-muted,var(--muted-foreground))]"> → </span> : null}
      {row.to ? row.to.name : null}
    </>
  );
  return (
    <TimelineRowToggle
      headlineId={headlineId}
      summary={
        <>
          <p className="col-start-1 font-mono text-xs whitespace-nowrap text-[var(--ink-muted,var(--muted-foreground))] tabular-nums">
            {formatTimelineDate(row.dateRaw) || "—"}
          </p>
          <p id={headlineId} className="col-start-1 min-w-0 text-sm font-medium break-words lg:col-start-2">
            <TimelineHeadline
              row={row}
              className="group-data-[open=false]:line-clamp-2 lg:group-data-[open=false]:line-clamp-1"
            />
          </p>
          <p className="hidden min-w-0 truncate text-sm lg:block">{entities}</p>
          <p className="hidden min-w-0 items-center gap-1 lg:flex">
            {row.themes[0] ? (
              <ThemeChip label={row.themes[0].label} groupSlug={row.themes[0].groupSlug} title={row.themes[0].label} />
            ) : (
              <span className="text-[var(--ink-muted,var(--muted-foreground))]">—</span>
            )}
            {extraThemes > 0 ? (
              <span className="font-mono text-xs text-[var(--ink-muted,var(--muted-foreground))]">+{extraThemes}</span>
            ) : null}
          </p>
          <p className="hidden truncate font-mono text-xs lg:block">{source ? source.shortId || source.title : "—"}</p>
        </>
      }
      panel={
        <>
          {row.body !== "" ? <p className="break-words">{row.body}</p> : null}
          <p className="break-words">{entities}</p>
          {row.themes.length > 0 ? (
            <ul className="flex flex-wrap gap-1">
              {row.themes.map((theme) => (
                <li key={theme.slug}>
                  <ThemeChip
                    href={`/timeline?theme=${theme.slug}`}
                    label={theme.label}
                    groupSlug={theme.groupSlug}
                    title={theme.label}
                  />
                </li>
              ))}
            </ul>
          ) : null}
          <p className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {source?.url ? (
              <a href={source.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                {copy.readSource}
              </a>
            ) : null}
            <a href={`/map?entity=${row.mapEntityId}`} className="underline underline-offset-4">
              {copy.showOnMap}
            </a>
            {row.from ? (
              <a href={`/entity/${row.from.id}`} className="underline underline-offset-4">
                {fill(copy.openEntity, { name: row.from.name })}
              </a>
            ) : null}
            <FlagClaim
              claimId={row.claimId}
              claimText={[row.headline, row.body].filter((part) => part !== "").join(" ")}
              className="ms-auto"
            />
          </p>
          {source ? <p className="font-mono text-xs lg:hidden">{source.shortId || source.title}</p> : null}
        </>
      }
    />
  );
}
