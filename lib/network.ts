import { CANONICAL_KIND_LABELS } from "./categorize-task";
import { fill, messages } from "./messages";
import { publisherLabel } from "./publisher";
import { linkDate } from "./timeline-date";

// Stop rule for the public map. A claim is drawn only when it would qualify
// for claims_current: approved, legal_state, last_verified_at, and body set,
// a non-empty locator, and every linked source approved with a content hash,
// last_verified_at, and a publishable rights class. Nodes come only from the
// entities on those claims.

export const PUBLISHABLE_RIGHTS = ["link_only", "summary_ok", "short_quote"] as const;

const PUBLISHABLE = new Set<string>(PUBLISHABLE_RIGHTS);

export type MapSourceInput = {
  id: string;
  url: string;
  title: string | null;
  publisher: string | null;
  shortId: string | null;
  reviewStatus: string;
  rightsClass: string | null;
  contentHash: string | null;
  lastVerifiedAt: string | null;
  quoteOrLocator: string | null;
};

export type MapEntityInput = {
  id: string;
  kind: string;
  name: string;
  jurisdiction: string | null;
  shortId: string | null;
  description: string | null;
  spellings?: string[];
};

export type MapClaimInput = {
  id: string;
  claimKey: string;
  version: number;
  reviewStatus: string;
  legalState: string | null;
  body: string | null;
  lastVerifiedAt: string | null;
  relationLabel: string | null;
  publishedAt: string | null;
  adoptedAt: string | null;
  applicableFrom: string | null;
  observedAt: string | null;
  relationshipDate: string | null;
  entity: MapEntityInput | null;
  otherEntity: MapEntityInput | null;
  sources: MapSourceInput[];
};

export type NetworkSource = {
  id: string;
  url: string;
  title: string;
  publisher: string;
  shortId: string;
  rightsClass: string;
  quoteOrLocator: string;
};

export type NetworkNode = {
  id: string;
  name: string;
  kind: string;
  jurisdiction: string;
  shortId: string;
  description: string;
  aliases: string[];
  themes: string[];
};

export type NetworkLink = {
  id: string;
  claimKey: string;
  source: string;
  target: string;
  relation: string;
  legalState: string;
  body: string;
  publishedAt: string;
  adoptedAt: string;
  applicableFrom: string;
  observedAt: string;
  relationshipDate: string;
  sources: NetworkSource[];
};

export type NetworkNote = {
  id: string;
  claimKey: string;
  entityId: string;
  relation: string;
  legalState: string;
  body: string;
  publishedAt: string;
  adoptedAt: string;
  applicableFrom: string;
  observedAt: string;
  relationshipDate: string;
  sources: NetworkSource[];
};

export type ThemeInfo = {
  slug: string;
  label: string;
  description: string;
  groupSlug: string;
  groupLabel: string;
  groupSort: number;
  sort: number;
};

export type NetworkGraph = {
  nodes: NetworkNode[];
  links: NetworkLink[];
  notes: NetworkNote[];
  themes: ThemeInfo[];
};

export type NodeDetail = {
  node: NetworkNode;
  links: Array<NetworkLink & { other: NetworkNode | null; direction: "out" | "in" }>;
  notes: NetworkNote[];
};

// Colors follow the same 14 labels as CANONICAL_KIND_LABELS. A kind that does
// not match a reference type keeps its own label and uses the muted color,
// so the map does not rename it.
const KIND_COLORS: Record<(typeof CANONICAL_KIND_LABELS)[number], string> = {
  Regulation: "var(--c-reg)",
  Policy: "var(--c-pol)",
  "EU institution": "var(--c-eu)",
  "National authority": "var(--c-nca)",
  "Central bank": "var(--c-cb)",
  "Eurosystem project": "var(--c-proj)",
  "DLT market infrastructure": "var(--c-dlt)",
  "Market platform": "var(--c-mkt)",
  Issuer: "var(--c-iss)",
  "Industry association": "var(--c-ind)",
  "EU digital infrastructure": "var(--c-ebsi)",
  Jurisdiction: "var(--c-jur)",
  "International body": "var(--c-int)",
  Topic: "var(--c-top)",
};

export const CANONICAL_ENTITY_KINDS: readonly string[] = CANONICAL_KIND_LABELS;

function normalizeKind(kind: string): string {
  return kind.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.\s]+$/g, "");
}

const REFERENCE_TYPE_COLORS: Record<string, string> = Object.fromEntries(
  CANONICAL_KIND_LABELS.map((kind) => [normalizeKind(kind), KIND_COLORS[kind]]),
);

const KIND_ALIASES: Record<string, string> = {
  regulations: "regulation",
  policies: "policy",
  directive: "regulation",
  legislation: "regulation",
  law: "regulation",
  "eu institutions": "eu institution",
  "european institution": "eu institution",
  "european institutions": "eu institution",
  "national authorities": "national authority",
  "national competent authority": "national authority",
  "competent authority": "national authority",
  nca: "national authority",
  "central banks": "central bank",
  "eurosystem projects": "eurosystem project",
  "dlt market infrastructures": "dlt market infrastructure",
  "market infrastructures": "dlt market infrastructure",
  "market platforms": "market platform",
  issuers: "issuer",
  "industry associations": "industry association",
  "trade association": "industry association",
  "eu digital infrastructures": "eu digital infrastructure",
  "digital infrastructure": "eu digital infrastructure",
  "eu authority": "eu institution",
  "policy package": "policy",
  "dlt market infrastructure operator": "dlt market infrastructure",
  "sovereign state": "jurisdiction",
  jurisdictions: "jurisdiction",
  "international organization": "international body",
  "international organisation": "international body",
  "international organizations": "international body",
  "international organisations": "international body",
  "financial-market activity": "topic",
  "financial market activity": "topic",
  "financial instrument": "topic",
  "financial instruments": "topic",
};

export function emptyNetwork(): NetworkGraph {
  return { nodes: [], links: [], notes: [], themes: [] };
}

function blank(value: string | null | undefined): boolean {
  return value == null || value.trim() === "";
}

function clean(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

export function httpUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function sourcePublishable(source: MapSourceInput): boolean {
  return (
    !blank(source.id) &&
    source.reviewStatus === "approved" &&
    !blank(source.contentHash) &&
    !blank(source.lastVerifiedAt) &&
    source.rightsClass != null &&
    PUBLISHABLE.has(source.rightsClass)
  );
}

export function claimQualifies(claim: MapClaimInput): boolean {
  if (claim.reviewStatus !== "approved") return false;
  if (blank(claim.legalState)) return false;
  if (blank(claim.lastVerifiedAt)) return false;
  if (blank(claim.body)) return false;
  if (blank(claim.id) || blank(claim.claimKey)) return false;
  if (claim.claimKey.startsWith("fixture-")) return false;
  if (!Number.isInteger(claim.version) || claim.version < 1) return false;
  if (claim.sources.length === 0) return false;
  if (!claim.sources.some((source) => !blank(source.quoteOrLocator))) return false;
  if (claim.sources.some((source) => !sourcePublishable(source))) return false;
  return true;
}

function entityOk(entity: MapEntityInput | null): entity is MapEntityInput {
  return entity != null && !blank(entity.id) && !blank(entity.name);
}

function toNode(entity: MapEntityInput): NetworkNode {
  return {
    id: entity.id.trim(),
    name: entity.name.trim(),
    kind: entity.kind.trim(),
    jurisdiction: clean(entity.jurisdiction),
    shortId: clean(entity.shortId),
    description: clean(entity.description),
    aliases: (entity.spellings ?? []).map((item) => item.trim()).filter((item) => item !== ""),
    themes: [],
  };
}

function toSource(source: MapSourceInput): NetworkSource {
  const url = httpUrl(source.url);
  const title = clean(source.title) || url || "Source";
  const named = clean(source.publisher);
  return {
    id: source.id.trim(),
    url,
    title,
    publisher: named || (url ? publisherLabel(url) : ""),
    shortId: clean(source.shortId),
    rightsClass: source.rightsClass ?? "",
    quoteOrLocator: clean(source.quoteOrLocator),
  };
}

function sourcesOf(claim: MapClaimInput): NetworkSource[] {
  return claim.sources
    .filter(sourcePublishable)
    .map(toSource)
    .sort((a, b) => a.id.localeCompare(b.id));
}

function dates(claim: MapClaimInput) {
  return {
    publishedAt: clean(claim.publishedAt),
    adoptedAt: clean(claim.adoptedAt),
    applicableFrom: clean(claim.applicableFrom),
    observedAt: clean(claim.observedAt),
    relationshipDate: clean(claim.relationshipDate),
  };
}

export function buildNetwork(claims: MapClaimInput[]): NetworkGraph {
  const best = new Map<string, MapClaimInput>();
  for (const claim of claims) {
    if (!claimQualifies(claim)) continue;
    const current = best.get(claim.claimKey);
    if (!current || claim.version > current.version) best.set(claim.claimKey, claim);
  }

  const nodes = new Map<string, NetworkNode>();
  const links: NetworkLink[] = [];
  const notes: NetworkNote[] = [];

  for (const claim of best.values()) {
    const left = entityOk(claim.entity) ? claim.entity : null;
    const right = entityOk(claim.otherEntity) ? claim.otherEntity : null;
    if (left) nodes.set(left.id.trim(), toNode(left));
    if (right) nodes.set(right.id.trim(), toNode(right));

    const shared = {
      id: claim.id.trim(),
      claimKey: clean(claim.claimKey),
      relation: clean(claim.relationLabel),
      legalState: clean(claim.legalState),
      body: clean(claim.body),
      ...dates(claim),
      sources: sourcesOf(claim),
    };

    if (left && right && left.id.trim() !== right.id.trim()) {
      links.push({ ...shared, source: left.id.trim(), target: right.id.trim() });
    } else if (left) {
      notes.push({ ...shared, entityId: left.id.trim() });
    } else if (right) {
      notes.push({ ...shared, entityId: right.id.trim() });
    }
  }

  return {
    nodes: [...nodes.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    links: links.sort((a, b) => a.id.localeCompare(b.id)),
    notes: notes.sort((a, b) => a.id.localeCompare(b.id)),
    themes: [],
  };
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function requiredString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function sourceList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function spellingList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim());
}

function optionalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function entityFrom(
  id: unknown,
  kind: unknown,
  name: unknown,
  jurisdiction: unknown,
  spellings: unknown,
  shortId: unknown,
  description: unknown,
): MapEntityInput | null {
  if (typeof id !== "string" || id.trim() === "") return null;
  if (typeof name !== "string" || name.trim() === "") return null;
  return {
    id,
    kind: requiredString(kind),
    name,
    jurisdiction: optionalString(jurisdiction),
    shortId: optionalText(shortId),
    description: optionalText(description),
    spellings: spellingList(spellings),
  };
}

function toSourceInput(value: unknown): MapSourceInput | null {
  if (value == null || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  return {
    id: requiredString(row.id),
    url: requiredString(row.url),
    title: optionalString(row.title),
    publisher: optionalString(row.publisher),
    shortId: optionalString(row.short_id),
    reviewStatus: requiredString(row.review_status),
    rightsClass: optionalString(row.rights_class),
    contentHash: optionalString(row.content_hash),
    lastVerifiedAt: optionalString(row.last_verified_at),
    quoteOrLocator: optionalString(row.quote_or_locator),
  };
}

export function toMapClaim(row: Record<string, unknown>): MapClaimInput {
  const version = typeof row.version === "number" ? row.version : Number(row.version);
  return {
    id: requiredString(row.id),
    claimKey: requiredString(row.claim_key),
    version: Number.isFinite(version) ? version : 0,
    reviewStatus: requiredString(row.review_status),
    legalState: optionalString(row.legal_state),
    body: optionalString(row.body),
    lastVerifiedAt: optionalString(row.last_verified_at),
    relationLabel: optionalString(row.relation_label),
    publishedAt: optionalString(row.published_at),
    adoptedAt: optionalString(row.adopted_at),
    applicableFrom: optionalString(row.applicable_from),
    observedAt: optionalString(row.observed_at),
    relationshipDate: optionalString(row.relationship_date),
    entity: entityFrom(
      row.from_entity_id,
      row.from_entity_kind,
      row.from_entity_name,
      row.from_entity_jurisdiction,
      row.from_spellings,
      row.from_entity_short_id,
      row.from_entity_description,
    ),
    otherEntity: entityFrom(
      row.to_entity_id,
      row.to_entity_kind,
      row.to_entity_name,
      row.to_entity_jurisdiction,
      row.to_spellings,
      row.to_entity_short_id,
      row.to_entity_description,
    ),
    sources: sourceList(row.sources).flatMap((item) => {
      const source = toSourceInput(item);
      return source ? [source] : [];
    }),
  };
}

export function nodeDetail(graph: NetworkGraph, nodeId: string | null): NodeDetail | null {
  if (nodeId == null || nodeId === "") return null;
  const node = graph.nodes.find((item) => item.id === nodeId);
  if (!node) return null;
  const byId = new Map(graph.nodes.map((item) => [item.id, item]));
  const links = graph.links
    .filter((link) => link.source === nodeId || link.target === nodeId)
    .map((link) => {
      const outbound = link.source === nodeId;
      const otherId = outbound ? link.target : link.source;
      return {
        ...link,
        other: byId.get(otherId) ?? null,
        direction: outbound ? ("out" as const) : ("in" as const),
      };
    });
  return {
    node,
    links,
    notes: graph.notes.filter((note) => note.entityId === nodeId),
  };
}

export function kindsIn(graph: NetworkGraph): { kind: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const node of graph.nodes) counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.count - b.count);
}

export function kindColor(kind: string): string {
  const key = normalizeKind(kind);
  if (key === "") return "var(--c-other)";
  const direct = REFERENCE_TYPE_COLORS[key] ?? REFERENCE_TYPE_COLORS[KIND_ALIASES[key] ?? ""];
  if (direct) return direct;
  if (key.includes("digital infrastructure")) return REFERENCE_TYPE_COLORS["eu digital infrastructure"];
  if (key.includes("market infrastructure") || key.includes("dlt mi")) {
    return REFERENCE_TYPE_COLORS["dlt market infrastructure"];
  }
  if (key.includes("eurosystem") && key.includes("project")) return REFERENCE_TYPE_COLORS["eurosystem project"];
  if (key.includes("central bank") || key === "eurosystem") return REFERENCE_TYPE_COLORS["central bank"];
  if (
    key.includes("competent authority") ||
    (key.includes("national") && key.includes("authority"))
  ) {
    return REFERENCE_TYPE_COLORS["national authority"];
  }
  if (key.includes("eu institution") || key.includes("european institution")) {
    return REFERENCE_TYPE_COLORS["eu institution"];
  }
  if (key.includes("association")) return REFERENCE_TYPE_COLORS["industry association"];
  if (key.includes("platform") || key.includes("trading venue")) return REFERENCE_TYPE_COLORS["market platform"];
  if (key.includes("issuer")) return REFERENCE_TYPE_COLORS["issuer"];
  if (key === "sovereign state" || key.includes("jurisdiction")) return REFERENCE_TYPE_COLORS.jurisdiction;
  if (key.includes("international") && (key.includes("organi") || key.includes("body"))) {
    return REFERENCE_TYPE_COLORS["international body"];
  }
  if (
    key.includes("financial instrument") ||
    key.includes("financial-market") ||
    key === "topic"
  ) {
    return REFERENCE_TYPE_COLORS.topic;
  }
  if (key.includes("policy")) return REFERENCE_TYPE_COLORS["policy"];
  if (key.includes("regulation") || key.includes("directive") || key.includes("legislation")) {
    return REFERENCE_TYPE_COLORS["regulation"];
  }
  return "var(--c-other)";
}

export function kindLabel(kind: string): string {
  return kind || messages().labels.other;
}

export { linkDate };

export function orderedLinks<T extends Parameters<typeof linkDate>[0] & { id: string }>(links: T[]): T[] {
  return [...links].sort((a, b) => {
    const left = linkDate(a);
    const right = linkDate(b);
    if (left !== right) {
      if (left === "") return 1;
      if (right === "") return -1;
      return left < right ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function sourcesForNode(graph: NetworkGraph, nodeId: string): NetworkSource[] {
  const detail = nodeDetail(graph, nodeId);
  if (!detail) return [];
  const byId = new Map<string, NetworkSource>();
  for (const link of detail.links) {
    for (const source of link.sources) byId.set(source.id, source);
  }
  for (const note of detail.notes) {
    for (const source of note.sources) byId.set(source.id, source);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function sourceChipText(source: NetworkSource, sources: readonly NetworkSource[]): string {
  const publisher = source.publisher.trim();
  if (publisher !== "") return publisher;
  const index = sources.findIndex((item) => item.id === source.id);
  return String(index >= 0 ? index + 1 : sources.length + 1);
}

const ENTITY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isEntityId(value: string): boolean {
  return ENTITY_ID.test(value);
}

export type EntityPageModel = {
  node: NetworkNode;
  links: NodeDetail["links"];
  notes: NetworkNote[];
  sources: NetworkSource[];
};

// The public entity page is the same graph as the map. An id that is not a
// node here is not on the map, so the page is a 404.
export function entityPage(graph: NetworkGraph, id: string): EntityPageModel | null {
  const detail = nodeDetail(graph, id);
  if (!detail) return null;
  return {
    node: detail.node,
    links: orderedLinks(detail.links),
    notes: detail.notes,
    sources: sourcesForNode(graph, id),
  };
}

export function entityMetaLine(node: Pick<NetworkNode, "shortId" | "jurisdiction">): string {
  return [node.shortId, node.jurisdiction].filter((part) => part.trim() !== "").join(" · ");
}

const META_DESCRIPTION_LIMIT = 160;

function metaText(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= META_DESCRIPTION_LIMIT) return text;
  const room = META_DESCRIPTION_LIMIT - 1; // leave space for "…"
  const cut = text.slice(0, room + 1);
  const space = cut.lastIndexOf(" ");
  const head = (space > 0 ? cut.slice(0, space) : text.slice(0, room)).replace(/[\s,;:.\-–—]+$/, "");
  return `${head}…`;
}

export function entityPageMetadata(
  node: Pick<NetworkNode, "name" | "kind" | "jurisdiction" | "description">,
): { title: string; description: string } {
  const description = node.description.trim();
  const lead = [node.kind.trim(), node.jurisdiction.trim()].filter((part) => part !== "").join(" · ");
  const copy = messages().entity;
  const fallback = lead === "" ? copy.fallbackDescription : fill(copy.fallbackWithLead, { lead });
  return {
    title: fill(copy.title, { name: node.name.trim() }),
    description: metaText(description !== "" ? description : fallback),
  };
}

export function initialSelectedEntity(
  value: string | string[] | undefined,
  nodeIds: readonly string[],
): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || !isEntityId(raw)) return null;
  return nodeIds.includes(raw) ? raw : null;
}

type ThemeAttach = ThemeInfo & { entityId: string };

function themeOrder(a: Pick<ThemeInfo, "groupSort" | "sort" | "slug">, b: Pick<ThemeInfo, "groupSort" | "sort" | "slug">): number {
  return a.groupSort - b.groupSort || a.sort - b.sort || a.slug.localeCompare(b.slug);
}

function readThemeRow(row: Record<string, unknown>): ThemeAttach | null {
  const entityId = typeof row.entity_id === "string" ? row.entity_id : "";
  const slug = typeof row.theme_slug === "string" ? row.theme_slug.trim() : "";
  if (entityId === "" || slug === "") return null;
  const sort = typeof row.theme_sort === "number" ? row.theme_sort : Number(row.theme_sort);
  const groupSort = typeof row.group_sort === "number" ? row.group_sort : Number(row.group_sort);
  return {
    entityId,
    slug,
    label: typeof row.theme_label === "string" && row.theme_label.trim() !== "" ? row.theme_label : slug,
    description: typeof row.theme_description === "string" ? row.theme_description : "",
    groupSlug: typeof row.group_slug === "string" ? row.group_slug : "",
    groupLabel: typeof row.group_label === "string" ? row.group_label : "",
    groupSort: Number.isFinite(groupSort) ? groupSort : 0,
    sort: Number.isFinite(sort) ? sort : 0,
  };
}

export function withThemes(graph: NetworkGraph, rows: readonly Record<string, unknown>[]): NetworkGraph {
  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  const byEntity = new Map<string, ThemeAttach[]>();
  const catalog = new Map<string, ThemeInfo>();
  for (const row of rows) {
    const theme = readThemeRow(row);
    if (!theme || !nodeIds.has(theme.entityId)) continue;
    const list = byEntity.get(theme.entityId) ?? [];
    if (!list.some((item) => item.slug === theme.slug)) list.push(theme);
    byEntity.set(theme.entityId, list);
    if (!catalog.has(theme.slug)) {
      catalog.set(theme.slug, {
        slug: theme.slug,
        label: theme.label,
        description: theme.description,
        groupSlug: theme.groupSlug,
        groupLabel: theme.groupLabel,
        groupSort: theme.groupSort,
        sort: theme.sort,
      });
    }
  }
  return {
    ...graph,
    nodes: graph.nodes.map((node) => ({
      ...node,
      themes: (byEntity.get(node.id) ?? []).sort(themeOrder).map((theme) => theme.slug),
    })),
    themes: [...catalog.values()].sort(themeOrder),
  };
}

export function hasThemeFilter(graph: NetworkGraph): boolean {
  return themesIn(graph).length > 0;
}

export function themesIn(
  graph: NetworkGraph,
): { group: string; label: string; themes: { slug: string; label: string; count: number }[] }[] {
  const counts = new Map<string, number>();
  for (const node of graph.nodes) {
    for (const slug of node.themes) counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  const groups = new Map<
    string,
    { group: string; label: string; sort: number; themes: { slug: string; label: string; count: number; sort: number }[] }
  >();
  for (const theme of graph.themes) {
    const count = counts.get(theme.slug) ?? 0;
    if (count < 1) continue;
    const group = groups.get(theme.groupSlug) ?? {
      group: theme.groupSlug,
      label: theme.groupLabel,
      sort: theme.groupSort,
      themes: [],
    };
    group.themes.push({ slug: theme.slug, label: theme.label, count, sort: theme.sort });
    groups.set(theme.groupSlug, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label))
    .map((group) => ({
      group: group.group,
      label: group.label,
      themes: group.themes
        .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label))
        .map(({ slug, label, count }) => ({ slug, label, count })),
    }));
}

export function entityThemeGroups(
  node: NetworkNode,
  catalog: readonly ThemeInfo[],
): { label: string; themes: { slug: string; label: string; groupSlug: string }[] }[] {
  const bySlug = new Map(catalog.map((theme) => [theme.slug, theme]));
  const present = node.themes.flatMap((slug) => {
    const theme = bySlug.get(slug);
    return theme ? [theme] : [];
  });
  const groups = new Map<string, { label: string; sort: number; themes: ThemeInfo[] }>();
  for (const theme of present) {
    const group = groups.get(theme.groupSlug) ?? { label: theme.groupLabel, sort: theme.groupSort, themes: [] };
    group.themes.push(theme);
    groups.set(theme.groupSlug, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label))
    .map((group) => ({
      label: group.label,
      themes: group.themes
        .sort(themeOrder)
        .map((theme) => ({ slug: theme.slug, label: theme.label, groupSlug: theme.groupSlug })),
    }));
}

const THEME_PARAM_CAP = 24;

export function parseThemeParam(value: string | string[] | undefined, graph: NetworkGraph): string[] {
  const raw = Array.isArray(value) ? value : value == null ? [] : [value];
  const pieces = raw.flatMap((item) => item.split(",")).map((item) => item.trim()).filter((item) => item !== "");
  const order = themesIn(graph).flatMap((group) => group.themes.map((theme) => theme.slug));
  const allowed = new Set(order);
  const picked = new Set(pieces.filter((slug) => allowed.has(slug)));
  return order.filter((slug) => picked.has(slug)).slice(0, THEME_PARAM_CAP);
}

export function themeParam(slugs: readonly string[], graph: NetworkGraph): string {
  const picked = new Set(slugs);
  return themesIn(graph)
    .flatMap((group) => group.themes.map((theme) => theme.slug))
    .filter((slug) => picked.has(slug))
    .join(",");
}

export function nodeShown(
  node: NetworkNode,
  activeKinds: ReadonlySet<string>,
  themes: ReadonlySet<string>,
): boolean {
  if (!activeKinds.has(node.kind)) return false;
  if (themes.size === 0) return true;
  return node.themes.some((slug) => themes.has(slug));
}

export function initialShownEntity(
  value: string | string[] | undefined,
  graph: NetworkGraph,
  themes: readonly string[],
): string | null {
  const id = initialSelectedEntity(
    value,
    graph.nodes.map((node) => node.id),
  );
  if (id == null) return null;
  const node = graph.nodes.find((item) => item.id === id);
  if (!node) return null;
  const kinds = new Set(graph.nodes.map((item) => item.kind));
  return nodeShown(node, kinds, new Set(themes)) ? id : null;
}

function haystack(graph: NetworkGraph, node: NetworkNode): string {
  const parts = [node.name, node.kind, node.jurisdiction, ...node.aliases];
  for (const link of graph.links) {
    if (link.source === node.id || link.target === node.id) {
      parts.push(link.relation, link.body, link.legalState);
    }
  }
  for (const note of graph.notes) {
    if (note.entityId === node.id) parts.push(note.relation, note.body, note.legalState);
  }
  return parts.join(" ").toLowerCase();
}

export function matchingNodeIds(
  graph: NetworkGraph,
  query: string,
  kinds: ReadonlySet<string>,
  themes: ReadonlySet<string> = new Set(),
): Set<string> {
  const needle = query.trim().toLowerCase();
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (!nodeShown(node, kinds, themes)) continue;
    if (needle !== "" && !haystack(graph, node).includes(needle)) continue;
    ids.add(node.id);
  }
  return ids;
}

export function claimDateLabels(row: {
  publishedAt: string;
  adoptedAt: string;
  applicableFrom: string;
  observedAt: string;
}): { label: string; value: string }[] {
  return [
    { label: "Published", value: row.publishedAt },
    { label: "Adopted", value: row.adoptedAt },
    { label: "Applicable", value: row.applicableFrom },
    { label: "Observed", value: row.observedAt },
  ].filter((item) => item.value !== "");
}
