"use client";

import { ThemeChip } from "@/components/theme-chip";
import { useMessages } from "@/components/messages-provider";
import { fill } from "@/lib/messages";
import type { ThemeInfo } from "@/lib/network";

function showThemes(event: React.MouseEvent<HTMLAnchorElement>, themes: string[]) {
  if (window.location.pathname !== "/") return;
  event.preventDefault();
  const url = new URL(window.location.href);
  if (themes.length === 0) url.searchParams.delete("theme");
  else url.searchParams.set("theme", themes.join(","));
  url.hash = "map";
  window.history.pushState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new CustomEvent("dlt-set-themes", { detail: { themes } }));
  window.dispatchEvent(new Event("dlt-map-url"));
  if (themes.length === 0) window.dispatchEvent(new Event("dlt-open-filters"));
}

export function ThemeShortcuts({ themes, total }: { themes: ThemeInfo[]; total: number }) {
  const copy = useMessages();
  if (themes.length === 0) return null;
  return (
    <div className="mt-6">
      <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{copy.home.themesStart}</p>
      <div className="mt-3">
        <nav aria-label={copy.home.themesNav} className="flex flex-wrap gap-2">
          {themes.map((theme) => (
            <ThemeChip
              key={theme.slug}
              href={`/?theme=${theme.slug}#map`}
              label={theme.label}
              groupSlug={theme.groupSlug}
              title={theme.description}
              onClick={(event) => showThemes(event, [theme.slug])}
            />
          ))}
          <a
            href="/#map"
            className="inline-flex h-8 items-center rounded-full bg-[var(--ink)] px-3 text-xs text-[var(--paper)]"
            onClick={(event) => showThemes(event, [])}
          >
            {fill(copy.home.themesAll, { count: total })}
          </a>
        </nav>
      </div>
    </div>
  );
}
