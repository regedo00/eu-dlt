import { HAND_TOPIC, topicFromHits } from "./claim-list";
import { publisherLabel } from "./publisher";

export type HitRow = {
  query_name: string | null;
  disposition: string | null;
  created_at: string | null;
};

export type SourceRow = {
  id: string;
  short_id?: string | null;
  url: string;
  title: string | null;
  review_status: string;
  rights_class: string | null;
  content_hash: string | null;
  publisher?: string | null;
  publication_date?: string | null;
  draft_hits?: HitRow | HitRow[] | null;
};

export type LinkRow = {
  quote_or_locator: string | null;
  source_id: string;
  sources: SourceRow | SourceRow[] | null;
};

export type PartyRow = {
  name: string | null;
  short_id?: string | null;
  kind?: string | null;
  jurisdiction?: string | null;
  description?: string | null;
  review_status?: string | null;
};

export type ClaimRecord = {
  id: string;
  claim_key?: string | null;
  version?: number | null;
  relation_label: string | null;
  legal_state: string | null;
  body: string | null;
  review_status: string;
  created_at: string | null;
  last_verified_at: string | null;
  relationship_date?: string | null;
  published_at?: string | null;
  adopted_at?: string | null;
  applicable_from?: string | null;
  observed_at?: string | null;
  body_ai_suggested?: boolean | null;
  from_entity_id?: string | null;
  to_entity_id?: string | null;
  from_entity?: PartyRow | PartyRow[] | null;
  to_entity?: PartyRow | PartyRow[] | null;
  claim_sources: LinkRow[] | null;
};

export type ClaimSourceRow = {
  id: string;
  shortId: string;
  url: string;
  title: string;
  publisher: string;
  publicationDate: string;
  reviewStatus: string;
  rightsClass: string;
  contentHash: string;
  locator: string;
};

export type ClaimListRow = {
  claimId: string;
  claimKey: string;
  version: number;
  // title, publisher, and sourceUrl are the first source in display order.
  title: string;
  relation: string;
  legalState: string;
  body: string;
  reviewStatus: string;
  sourceUrl: string;
  sources: ClaimSourceRow[];
  createdAt: string;
  lastVerifiedAt: string;
  publisher: string;
  topic: string;
  fromEntityId: string;
  toEntityId: string;
  fromName: string;
  toName: string;
  fromShortId: string;
  toShortId: string;
  fromKind: string;
  toKind: string;
  fromJurisdiction: string;
  toJurisdiction: string;
  fromDescription: string;
  toDescription: string;
  fromStatus: string;
  toStatus: string;
  relationshipDate: string;
  publishedAt: string;
  adoptedAt: string;
  applicableFrom: string;
  observedAt: string;
  bodyAiSuggested: boolean;
};

export type DraftSourceGroup = {
  sourceId: string;
  title: string;
  url: string;
  shortId: string;
  sourceStatus: string;
  origin: string;
  openCount: number;
  approvedCount: number;
  claims: ClaimListRow[];
};

export const claimColumns =
  "id, claim_key, version, relation_label, legal_state, body, body_ai_suggested, review_status, created_at, last_verified_at, relationship_date, published_at, adopted_at, applicable_from, observed_at, from_entity_id, to_entity_id, from_entity:entities!claims_from_entity_id_fkey(name, short_id, kind, jurisdiction, description, review_status), to_entity:entities!claims_to_entity_id_fkey(name, short_id, kind, jurisdiction, description, review_status), claim_sources(quote_or_locator, source_id, sources(id, short_id, url, title, publisher, publication_date, review_status, rights_class, content_hash, draft_hits(query_name, disposition, created_at)))";

function first<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function many<T>(value: T | T[] | null | undefined): T[] {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

// Earliest publication_date first, undated last, then by id.
export function compareSources(
  a: Pick<ClaimSourceRow, "id" | "publicationDate">,
  b: Pick<ClaimSourceRow, "id" | "publicationDate">,
): number {
  if (a.publicationDate !== b.publicationDate) {
    if (a.publicationDate === "") return 1;
    if (b.publicationDate === "") return -1;
    return a.publicationDate < b.publicationDate ? -1 : 1;
  }
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

function toSourceRow(link: LinkRow, source: SourceRow): ClaimSourceRow {
  return {
    id: source.id,
    shortId: source.short_id?.trim() ?? "",
    url: source.url,
    title: source.title?.trim() ?? "",
    publisher: source.publisher?.trim() || publisherLabel(source.url),
    publicationDate: source.publication_date?.trim() ?? "",
    reviewStatus: source.review_status,
    rightsClass: source.rights_class ?? "",
    contentHash: source.content_hash ?? "",
    locator: link.quote_or_locator ?? "",
  };
}

export function toClaimRow(claim: ClaimRecord): ClaimListRow | null {
  const linked = (claim.claim_sources ?? [])
    .map((link) => ({ link, source: first(link.sources) }))
    .filter((item): item is { link: LinkRow; source: SourceRow } => item.source !== null);
  if (linked.length === 0) return null;
  const sources = linked.map((item) => toSourceRow(item.link, item.source)).sort(compareSources);
  const primary = sources[0];
  const hits = linked.flatMap((item) =>
    many(item.source.draft_hits).map((hit) => ({
      queryName: hit.query_name ?? "",
      disposition: hit.disposition ?? "",
      createdAt: hit.created_at ?? "",
    })),
  );
  return {
    claimId: claim.id,
    claimKey: claim.claim_key ?? "",
    version: claim.version ?? 1,
    title: primary.title,
    relation: claim.relation_label ?? "",
    legalState: claim.legal_state ?? "",
    body: claim.body ?? "",
    reviewStatus: claim.review_status,
    sourceUrl: primary.url,
    sources,
    createdAt: claim.created_at ?? "",
    lastVerifiedAt: claim.last_verified_at ?? "",
    publisher: primary.publisher,
    topic: topicFromHits(hits),
    fromEntityId: claim.from_entity_id ?? "",
    toEntityId: claim.to_entity_id ?? "",
    fromName: first(claim.from_entity)?.name?.trim() ?? "",
    toName: first(claim.to_entity)?.name?.trim() ?? "",
    fromShortId: first(claim.from_entity)?.short_id?.trim() ?? "",
    toShortId: first(claim.to_entity)?.short_id?.trim() ?? "",
    fromKind: first(claim.from_entity)?.kind?.trim() ?? "",
    toKind: first(claim.to_entity)?.kind?.trim() ?? "",
    fromJurisdiction: first(claim.from_entity)?.jurisdiction?.trim() ?? "",
    toJurisdiction: first(claim.to_entity)?.jurisdiction?.trim() ?? "",
    fromDescription: first(claim.from_entity)?.description?.trim() ?? "",
    toDescription: first(claim.to_entity)?.description?.trim() ?? "",
    fromStatus: first(claim.from_entity)?.review_status ?? "",
    toStatus: first(claim.to_entity)?.review_status ?? "",
    relationshipDate: claim.relationship_date?.trim() ?? "",
    publishedAt: claim.published_at ?? "",
    adoptedAt: claim.adopted_at ?? "",
    applicableFrom: claim.applicable_from ?? "",
    observedAt: claim.observed_at ?? "",
    bodyAiSuggested: claim.body_ai_suggested === true,
  };
}

function isOpenStatus(status: string): boolean {
  return status === "draft" || status === "needs_review";
}

function sourceOrigin(row: ClaimListRow): string {
  return row.topic === HAND_TOPIC ? "Hot article" : row.topic;
}

// Open drafts from one source stay together, in the order they were given.
// A claim with several links is filed under its first source. An approved
// row is counted on every source it cites, and is not listed as an open claim.
export function groupBySource(rows: ClaimListRow[]): DraftSourceGroup[] {
  const groups: DraftSourceGroup[] = [];
  const bySource = new Map<string, DraftSourceGroup>();
  for (const row of rows) {
    if (!isOpenStatus(row.reviewStatus)) continue;
    const source = row.sources[0];
    if (!source) continue;
    let group = bySource.get(source.id);
    if (!group) {
      group = {
        sourceId: source.id,
        title: source.title,
        url: source.url,
        shortId: source.shortId,
        sourceStatus: source.reviewStatus,
        origin: sourceOrigin(row),
        openCount: 0,
        approvedCount: 0,
        claims: [],
      };
      bySource.set(source.id, group);
      groups.push(group);
    }
    group.claims.push(row);
    group.openCount += 1;
  }
  for (const row of rows) {
    if (row.reviewStatus !== "approved") continue;
    const counted = new Set<string>();
    for (const source of row.sources) {
      const group = bySource.get(source.id);
      if (!group || counted.has(source.id)) continue;
      counted.add(source.id);
      group.approvedCount += 1;
    }
  }
  return groups;
}

export type VersionRow = { id: string; version: number; reviewStatus: string };

// The newest approved version above this one, the one the map shows instead.
// Null when this version is the one on the map.
export function replacedByVersion(
  row: Pick<ClaimListRow, "version">,
  versions: VersionRow[],
): { claimId: string; version: number } | null {
  const newer = versions
    .filter((item) => item.reviewStatus === "approved" && item.version > row.version)
    .sort((a, b) => b.version - a.version)[0];
  return newer ? { claimId: newer.id, version: newer.version } : null;
}

// The same rule as admin_attach_draft_source: no higher version that is not
// rejected. A rejected newer version does not count.
// This is stricter than replacedByVersion, which only counts a newer approved
// version. A newer draft or needs_review version means a reviewer is already
// working on the claim, and adding a source here would skip that work.
export function isOpenVersion(row: Pick<ClaimListRow, "version">, versions: VersionRow[]): boolean {
  return !versions.some((item) => item.version > row.version && item.reviewStatus !== "rejected");
}

// Open draft or needs_review above this row. A rejected higher version is ignored.
export function openVersionAbove(
  row: Pick<ClaimListRow, "version">,
  versions: VersionRow[],
): { claimId: string; version: number } | null {
  const open = versions
    .filter(
      (item) =>
        item.version > row.version &&
        item.reviewStatus !== "rejected" &&
        (item.reviewStatus === "draft" || item.reviewStatus === "needs_review"),
    )
    .sort((a, b) => b.version - a.version)[0];
  return open ? { claimId: open.id, version: open.version } : null;
}

// Only the newest version of each claim_key. Rows without a key are kept.
export function currentVersions<T extends Pick<ClaimListRow, "claimKey" | "version">>(rows: T[]): T[] {
  const newest = new Map<string, number>();
  for (const row of rows) {
    if (row.claimKey === "") continue;
    newest.set(row.claimKey, Math.max(newest.get(row.claimKey) ?? 0, row.version));
  }
  return rows.filter((row) => row.claimKey === "" || newest.get(row.claimKey) === row.version);
}
