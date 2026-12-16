import type { Metadata } from "next";
import { NetworkMap } from "@/components/network-map";
import { loadMapCached } from "@/lib/load-map";
import { parseLabelsParam } from "@/lib/network-layout";
import { initialShownEntity, parseThemeParam } from "@/lib/network";
import { messages } from "@/lib/messages";
import { MAP_DESCRIPTION, MAP_TITLE, publicPageMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = publicPageMetadata({
  title: MAP_TITLE,
  description: MAP_DESCRIPTION,
  path: "/map",
});

export default async function MapPage({
  searchParams,
}: {
  searchParams: Promise<{ entity?: string | string[]; theme?: string | string[]; labels?: string | string[] }>;
}) {
  const map = await loadMapCached();
  if (map.notice) throw new Error(map.notice);
  const query = await searchParams;
  const initialThemes = parseThemeParam(query.theme, map.graph);
  const initialSelected = initialShownEntity(query.entity, map.graph, initialThemes);
  const initialLabelMode = parseLabelsParam(query.labels);
  return (
    <div className="flex min-h-0 flex-col gap-3 px-3 py-4 lg:h-[calc(100svh-8.5rem)] lg:overflow-hidden lg:px-4">
      <div className="min-w-0">
        <h1 className="font-display text-[44px] leading-none">{messages().map.title}</h1>
        <p className="mt-2 max-w-3xl text-sm leading-5 text-[var(--ink-soft)]">
          {messages().map.lede}
        </p>
      </div>
      <NetworkMap
        variant="full"
        graph={map.graph}
        notice={map.notice}
        initialSelected={initialSelected}
        initialThemes={initialThemes}
        initialLabelMode={initialLabelMode}
      />
    </div>
  );
}
