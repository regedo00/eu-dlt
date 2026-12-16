import { MapWindowBar } from "@/components/map-window-bar";
import { NetworkMap } from "@/components/network-map";
import { ThemeShortcuts } from "@/components/theme-shortcuts";
import { messages } from "@/lib/messages";
import type { NetworkGraph, ThemeInfo } from "@/lib/network";

export function HomeMapSection({
  graph,
  notice,
  initialSelected,
  initialThemes,
  initialLabelMode,
  themes,
  themeTotal,
}: {
  graph: NetworkGraph;
  notice: string;
  initialSelected: string | null;
  initialThemes: string[];
  initialLabelMode: "auto" | "all";
  themes: ThemeInfo[];
  themeTotal: number;
}) {
  const copy = messages().home;
  return (
    <section id="map" className="scroll-mt-4 border-t-[1.5px] border-[var(--ink)] px-4 py-8 lg:px-8">
      <div className="grid items-end gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div>
          <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{copy.mapKicker}</p>
          <h2 className="mt-2 font-display text-[clamp(38px,4.4vw,68px)] leading-[0.95] text-balance">
            {copy.mapHeading}
          </h2>
        </div>
        <p className="max-w-md text-sm leading-6 text-[var(--ink-soft)] lg:pb-2">
          {copy.mapLede}
        </p>
      </div>
      <ThemeShortcuts themes={themes} total={themeTotal} />
      <div className="mt-6 border-[1.5px] border-[var(--ink)] bg-[var(--surface)]">
        <MapWindowBar />
        <div className="p-3">
          <NetworkMap
            variant="embedded"
            graph={graph}
            notice={notice}
            initialSelected={initialSelected}
            initialThemes={initialThemes}
            initialLabelMode={initialLabelMode}
          />
        </div>
      </div>
    </section>
  );
}
