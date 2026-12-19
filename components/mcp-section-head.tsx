import { cn } from "@/lib/utils";

/** Kicker, h2 and lede for one /mcp section. No hooks, so server and client components can both use it. */
export function McpSectionHead({
  id,
  kicker,
  heading,
  emphasis,
  lede,
  band = false,
}: {
  id: string;
  kicker: string;
  heading: string;
  emphasis?: string;
  lede?: string;
  band?: boolean;
}) {
  return (
    <>
      <p
        className={cn(
          "font-mono text-xs tracking-[0.08em] uppercase",
          band ? "text-[var(--on-ink-accent)]" : "text-[var(--ink-muted)]",
        )}
      >
        {kicker}
      </p>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-x-12 gap-y-4">
        <h2 id={id} className="font-display text-[clamp(38px,4.4vw,68px)] leading-[0.95] text-balance">
          {heading}
          {emphasis ? (
            <>
              {" "}
              <em className="italic">{emphasis}</em>
            </>
          ) : null}
        </h2>
        {lede ? (
          <p
            className={cn(
              "max-w-[440px] text-sm leading-[1.7]",
              band ? "text-[var(--paper)]/80" : "text-[var(--ink-soft)]",
            )}
          >
            {lede}
          </p>
        ) : null}
      </div>
    </>
  );
}
