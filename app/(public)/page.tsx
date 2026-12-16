import type { Metadata } from "next";
import { ContourArt } from "@/components/contour-art";
import { HomeBasics } from "@/components/home-basics";
import { HomeMapSection } from "@/components/home-map-section";
import { HomeMcp } from "@/components/home-mcp";
// import { HomeSupporters } from "@/components/home-supporters";
import { HomeTimelinePreview } from "@/components/home-timeline-preview";
import { ScrollToMap } from "@/components/scroll-to-map";
import { countriesInvolved, topThemes } from "@/lib/home";
import { messages } from "@/lib/messages";
import { loadMapCached } from "@/lib/load-map";
import { loadTimeline } from "@/lib/load-timeline";
import { parseLabelsParam } from "@/lib/network-layout";
import { initialShownEntity, parseThemeParam } from "@/lib/network";
import { HOME_DESCRIPTION, HOME_TITLE, homeJsonLd, jsonLdScript, publicPageMetadata } from "@/lib/seo";
import { timelineRowsForQuery } from "@/lib/timeline-query";

export const dynamic = "force-dynamic";

export const metadata: Metadata = publicPageMetadata({
  title: HOME_TITLE,
  description: HOME_DESCRIPTION,
  path: "/",
});

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ entity?: string | string[]; theme?: string | string[]; labels?: string | string[] }>;
}) {
  const map = await loadMapCached();
  if (map.notice) throw new Error(map.notice);
  const timeline = await loadTimeline();
  if (timeline.notice) throw new Error(timeline.notice);
  const query = await searchParams;
  const initialThemes = parseThemeParam(query.theme, map.graph);
  const initialSelected = initialShownEntity(query.entity, map.graph, initialThemes);
  const initialLabelMode = parseLabelsParam(query.labels);
  const { allThroughToday } = timelineRowsForQuery(map.graph, { themes: [], entityId: null });
  const themes = topThemes(map.graph, 7);
  const preview = allThroughToday.slice(0, 8);
  const countries = countriesInvolved(map.graph.nodes);
  const copy = messages().home;

  return (
    <main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdScript(homeJsonLd({ entities: map.graph.nodes.length, links: map.graph.links.length })),
        }}
      />
      <ScrollToMap active={initialSelected != null || initialThemes.length > 0} />
      <section className="grid lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)]">
        <div className="px-4 py-8 lg:px-8 lg:py-10">
          <h1 className="max-w-4xl font-display text-[clamp(46px,7.2vw,120px)] leading-[0.95] text-balance">
            {copy.title} <em className="text-primary italic">{copy.titleEmphasis}</em>
          </h1>
          <p className="mt-4 max-w-2xl font-sans text-[clamp(19px,1.7vw,24px)] font-medium leading-tight">
            {copy.tagline}
          </p>
          <p className="mt-4 max-w-xl text-sm leading-6 text-[var(--ink-soft)]">
            {copy.lede}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a
              href="#mcp"
              className="inline-flex min-h-12 items-center rounded-full bg-[var(--ink)] px-5 text-sm text-[var(--paper)]"
            >
              {copy.mcpCta}
            </a>
            <a
              href="#map"
              className="inline-flex min-h-12 items-center rounded-full border-[1.5px] border-[var(--ink)] px-5 text-sm"
            >
              {copy.exploreMap}
            </a>
          </div>
          <p className="mt-3 text-sm text-[var(--ink-soft)]">{copy.worksWith}</p>
          <dl className="mt-8 grid grid-cols-3 gap-3 border-t-[1.5px] border-[var(--ink)] pt-4">
            <div>
              <dt className="sr-only">{copy.entitiesLabel}</dt>
              <dd>
                <span className="font-display text-4xl tabular-nums">{map.graph.nodes.length}</span>
                <span className="mt-1 block text-xs leading-4 text-[var(--ink-soft)]">{copy.entitiesCaption}</span>
              </dd>
            </div>
            <div>
              <dt className="sr-only">{copy.linksLabel}</dt>
              <dd>
                <span className="font-display text-4xl tabular-nums">{map.graph.links.length}</span>
                <span className="mt-1 block text-xs leading-4 text-[var(--ink-soft)]">{copy.linksCaption}</span>
              </dd>
            </div>
            <div>
              <dt className="sr-only">{copy.countriesLabel}</dt>
              <dd>
                <span className="font-display text-4xl tabular-nums">{countries}</span>
                <span className="mt-1 block text-xs leading-4 text-[var(--ink-soft)]">
                  {countries === 1 ? copy.countryCaption : copy.countriesCaption}
                </span>
              </dd>
            </div>
          </dl>
        </div>
        <ContourArt />
      </section>
      <HomeBasics />
      <HomeMcp />
      <HomeTimelinePreview rows={preview} total={allThroughToday.length} />
      <HomeMapSection
        graph={map.graph}
        notice={map.notice}
        initialSelected={initialSelected}
        initialThemes={initialThemes}
        initialLabelMode={initialLabelMode}
        themes={themes}
        themeTotal={map.graph.themes.length}
      />
      {/* <HomeSupporters /> */}
    </main>
  );
}
