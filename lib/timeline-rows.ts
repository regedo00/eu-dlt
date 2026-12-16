import {
  httpUrl,
  isEntityId,
  linkDate,
  type NetworkGraph,
  type NetworkLink,
  type NetworkNode,
  type NetworkNote,
  type NetworkSource,
  type ThemeInfo,
} from "./network";
import { timelineClaimText } from "./timeline-copy";
import { compareTimelineDesc } from "./timeline-format";

export type TimelineEntity = {
  id: string;
  name: string;
  shortId: string;
};

export type TimelineSource = {
  id: string;
  url: string;
  shortId: string;
  title: string;
};

export type TimelineTheme = {
  slug: string;
  label: string;
  groupSlug: string;
};

export type TimelineRow = {
  claimId: string;
  claimKey: string;
  dateRaw: string;
  headline: string;
  body: string;
  from: TimelineEntity | null;
  to: TimelineEntity | null;
  themes: TimelineTheme[];
  sources: TimelineSource[];
  mapEntityId: string;
};

function toEntity(node: NetworkNode | undefined): TimelineEntity | null {
  if (!node) return null;
  return { id: node.id, name: node.name, shortId: node.shortId };
}

function toTimelineSource(source: NetworkSource): TimelineSource {
  return {
    id: source.id,
    url: httpUrl(source.url),
    shortId: source.shortId,
    title: source.title,
  };
}

function unionThemes(
  left: NetworkNode | undefined,
  right: NetworkNode | undefined,
  catalog: readonly ThemeInfo[],
): TimelineTheme[] {
  const bySlug = new Map(catalog.map((theme) => [theme.slug, theme]));
  const slugs = new Set<string>();
  for (const node of [left, right]) {
    if (!node) continue;
    for (const slug of node.themes) slugs.add(slug);
  }
  return [...slugs]
    .flatMap((slug) => {
      const theme = bySlug.get(slug);
      return theme ? [{ slug: theme.slug, label: theme.label, groupSlug: theme.groupSlug }] : [];
    })
    .sort((a, b) => a.label.localeCompare(b.label) || a.slug.localeCompare(b.slug));
}

function rowFromLink(
  link: NetworkLink,
  byId: Map<string, NetworkNode>,
  graph: NetworkGraph,
): TimelineRow {
  const fromNode = byId.get(link.source);
  const toNode = byId.get(link.target);
  const text = timelineClaimText(link.body);
  return {
    claimId: link.id,
    claimKey: link.claimKey,
    dateRaw: linkDate(link),
    headline: text.title,
    body: text.description,
    from: toEntity(fromNode),
    to: toEntity(toNode),
    themes: unionThemes(fromNode, toNode, graph.themes),
    sources: link.sources.map(toTimelineSource),
    mapEntityId: fromNode?.id ?? toNode?.id ?? link.source,
  };
}

function rowFromNote(
  note: NetworkNote,
  byId: Map<string, NetworkNode>,
  graph: NetworkGraph,
): TimelineRow {
  const node = byId.get(note.entityId);
  const text = timelineClaimText(note.body);
  return {
    claimId: note.id,
    claimKey: note.claimKey,
    dateRaw: linkDate(note),
    headline: text.title,
    body: text.description,
    from: toEntity(node),
    to: null,
    themes: unionThemes(node, undefined, graph.themes),
    sources: note.sources.map(toTimelineSource),
    mapEntityId: node?.id ?? note.entityId,
  };
}

export function buildTimelineRows(graph: NetworkGraph): TimelineRow[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const rows = [
    ...graph.links.map((link) => rowFromLink(link, byId, graph)),
    ...graph.notes.map((note) => rowFromNote(note, byId, graph)),
  ];
  return rows.sort((a, b) => {
    const byDate = compareTimelineDesc(a.dateRaw, b.dateRaw);
    if (byDate !== 0) return byDate;
    return a.claimKey.localeCompare(b.claimKey);
  });
}

/** Claim counts per theme slug when only that theme is selected (timeline chip labels). */
export function themeClaimCounts(
  rows: readonly TimelineRow[],
  graph: NetworkGraph,
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const theme of graph.themes) {
    const n = filterTimelineRows(rows, graph, [theme.slug], null).length;
    if (n > 0) counts[theme.slug] = n;
  }
  return counts;
}

export function filterTimelineRows(
  rows: readonly TimelineRow[],
  graph: NetworkGraph,
  themes: readonly string[],
  entityId: string | null,
): TimelineRow[] {
  const themeSet = new Set(themes);
  return rows.filter((row) => {
    if (entityId != null) {
      const hits = [row.from?.id, row.to?.id].some((id) => id === entityId);
      if (!hits) return false;
    }
    if (themeSet.size === 0) return true;
    // Chips list the union of the claim's entity themes. A claim matches when
    // one of those displayed themes is selected, not only when every entity has it.
    return row.themes.some((theme) => themeSet.has(theme.slug));
  });
}

export function parseTimelineEntityParam(
  value: string | string[] | undefined,
  graph: NetworkGraph,
): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || !isEntityId(raw)) return null;
  return graph.nodes.some((node) => node.id === raw) ? raw : null;
}