import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EntityAliasLine, EntityAskAi } from "@/components/entity-ask-ai";
import { EntityLinksList, EntitySources, type EntityLinkItem } from "@/components/entity-links-list";
import { EntityThemesSection } from "@/components/entity-themes-section";
import { PublicShell } from "@/components/public-shell";
import { legalStateLabel } from "@/lib/console-labels";
import { fill, messages } from "@/lib/messages";
import { loadMapCached } from "@/lib/load-map";
import { entityJsonLd, jsonLdScript, publicPageMetadata } from "@/lib/seo";
import { formatTimelineDate } from "@/lib/timeline-format";
import {
  entityMetaLine,
  entityPage,
  entityPageMetadata,
  httpUrl,
  isEntityId,
  kindColor,
  kindLabel,
  linkDate,
  orderedLinks,
  sourceChipText,
  type NetworkSource,
  type EntityPageModel,
  type ThemeInfo,
} from "@/lib/network";

export const dynamic = "force-dynamic";

async function loadEntity(
  id: string,
): Promise<{ page: EntityPageModel; themes: ThemeInfo[]; entities: number; links: number } | null> {
  if (!isEntityId(id)) return null;
  const map = await loadMapCached();
  if (map.notice) throw new Error(map.notice);
  const page = entityPage(map.graph, id);
  if (!page) return null;
  return {
    page,
    themes: map.graph.themes,
    entities: map.graph.nodes.length,
    links: map.graph.links.length,
  };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const loaded = await loadEntity(id);
  // A missing entity uses app/not-found.tsx, including its title.
  if (!loaded) notFound();
  const meta = entityPageMetadata(loaded.page.node);
  return publicPageMetadata({
    title: meta.title,
    description: meta.description,
    path: `/entity/${id}`,
  });
}

export default async function PublicEntityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loaded = await loadEntity(id);
  if (!loaded) notFound();
  const page = loaded.page;
  const { node, sources } = page;
  const meta = entityMetaLine(node);
  const copy = messages().entity;
  const undated = messages().timeline.undated;
  const links = orderedLinks(page.links).map((link) => toItem(link, sources, undated, link.direction, link.other));
  const notes = orderedLinks(page.notes).map((note) => toItem(note, sources, undated, null, null));
  const latestRaw = [...page.links, ...page.notes]
    .map((item) => linkDate(item))
    .filter((value) => value !== "")
    .sort()
    .at(-1);
  const latestLabel = latestRaw ? formatTimelineDate(latestRaw) : "—";
  const year = latestRaw && /^\d{4}/.test(latestRaw) ? latestRaw.slice(0, 4) : "";
  const question = askQuestion(node.name, node.kind, year);

  return (
    <PublicShell entities={loaded.entities} links={loaded.links}>
      <main className="min-w-0 px-4 py-6 lg:px-8">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdScript(entityJsonLd(node)) }}
        />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div className="min-w-0">
            <a
              href={`/map?entity=${id}`}
              className="inline-flex min-h-10 items-center text-sm underline-offset-4 hover:underline"
            >
              {copy.back}
            </a>
            <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase">
              <span className="size-[9px] rounded-full" style={{ background: kindColor(node.kind) }} aria-hidden />
              <span className="text-[var(--ink)]">{kindLabel(node.kind)}</span>
              {meta !== "" ? <span>· {meta}</span> : null}
            </p>
            <h1 className="mt-2 font-display text-[clamp(40px,5vw,72px)] leading-[0.95] text-balance break-words">
              {node.name}
            </h1>
            {node.description !== "" ? (
              <p className="mt-3 max-w-3xl text-[17px] leading-7 break-words">{node.description}</p>
            ) : null}
            {node.aliases.length > 0 ? <EntityAliasLine aliases={node.aliases} /> : null}
            <EntityThemesSection node={node} themes={loaded.themes} />
          </div>
          <dl className="flex flex-wrap gap-x-6 gap-y-3 lg:justify-end">
            <SummaryFigure value={String(page.links.length)} label={copy.summaryLinks} />
            <SummaryFigure value={String(sources.length)} label={copy.summarySources} />
            <SummaryFigure value={latestLabel} label={copy.summaryLatest} />
          </dl>
        </div>
        <div className="mt-8 flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-8">
          <div className="order-last min-w-0 lg:order-none">
            <EntityLinksList
              links={links}
              notes={notes}
              total={page.links.length}
              notesLabel={notes.length > 0 ? (fill(copy.notesCount, { count: notes.length })) : ""}
            />
            <EntitySources count={sources.length} empty={sources.length === 0}>
              <ul className="grid gap-2">
                {sources.map((source) => (
                  <SourceRow key={source.id} source={source} />
                ))}
              </ul>
            </EntitySources>
          </div>
          <aside className="order-first border-b-[1.5px] border-[var(--ink)] pb-6 lg:order-none lg:sticky lg:top-4 lg:self-start lg:border-b-0 lg:border-l-[1.5px] lg:pb-0 lg:pl-6">
            <div className="grid gap-2">
              <a
                href={`/map?entity=${id}`}
                className="inline-flex min-h-12 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)] px-5 text-sm"
              >
                {copy.showOnMap}
              </a>
              <a
                href={`/timeline?entity=${id}`}
                className="inline-flex min-h-12 items-center justify-center rounded-full border-[1.5px] border-[var(--ink)] px-5 text-sm"
              >
                {copy.timeline}
              </a>
            </div>
            <EntityAskAi name={node.name} question={question} failed={messages().home.mcpCopyFailed} />
          </aside>
        </div>
      </main>
    </PublicShell>
  );
}

function SummaryFigure({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <dt className="font-display text-[clamp(18px,4.2vw,40px)] leading-none whitespace-nowrap">{value}</dt>
      <dd className="mt-1 font-mono text-[11px] tracking-[0.06em] text-[var(--ink-muted)] uppercase">{label}</dd>
    </div>
  );
}

function askQuestion(name: string, kind: string, year: string): string {
  const when = year !== "" ? ` in ${year}` : "";
  if (kind.toLowerCase().includes("regulation")) {
    return `What changed for ${name}${when}, and who is authorised under it?`;
  }
  return `What is ${name}, and what changed for it${when}?`;
}

function toItem(
  link: {
    id: string;
    relation: string;
    legalState: string;
    body: string;
    sources: NetworkSource[];
  } & Parameters<typeof linkDate>[0],
  sources: NetworkSource[],
  undated: string,
  direction: "out" | "in" | null,
  other: { id: string; name: string } | null,
): EntityLinkItem {
  const dateRaw = linkDate(link);
  return {
    id: link.id,
    dateRaw,
    dateLabel: formatTimelineDate(dateRaw) || "—",
    year: /^\d{4}/.test(dateRaw) ? dateRaw.slice(0, 4) : undated,
    direction,
    other,
    relation: link.relation,
    legalState: link.legalState,
    stateLabel: legalStateLabel(link.legalState),
    body: link.body,
    sources: link.sources.map((source) => ({
      id: source.id,
      href: httpUrl(source.url),
      label: sourceChipText(source, sources),
    })),
  };
}

function SourceRow({ source }: { source: NetworkSource }) {
  const href = httpUrl(source.url);
  return (
    <li className="min-w-0 border-t border-[var(--rule-soft)] pt-2 text-sm">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium break-all underline-offset-4 hover:underline"
        >
          {source.title}
        </a>
      ) : (
        <span className="font-medium break-words">{source.title}</span>
      )}
      {source.publisher ? (
        <div className="font-mono text-xs break-words text-[var(--ink-muted)]">{source.publisher}</div>
      ) : null}
      {source.quoteOrLocator ? <p className="mt-1 leading-5 break-words">{source.quoteOrLocator}</p> : null}
    </li>
  );
}
