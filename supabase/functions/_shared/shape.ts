import {
  BODY_CAP,
  LOCATOR_CAP,
  NOT_LEGAL_ADVICE,
  STRING_CAP,
  TITLE_CAP,
  UNTRUSTED_CONTENT_NOTICE,
} from "./constants.ts";

export function withNotices(
  dataAsOf: string | null,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return {
    not_legal_advice: NOT_LEGAL_ADVICE,
    untrusted_content_notice: UNTRUSTED_CONTENT_NOTICE,
    data_as_of: dataAsOf,
    ...payload,
  };
}

/** Strip control characters other than newline, collapse blank lines, and cap length. */
export function cleanString(value: unknown, cap: number): string | null {
  if (typeof value !== "string") return null;
  let text = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 10) {
      text += "\n";
      continue;
    }
    if (code <= 31 || (code >= 127 && code <= 159)) continue;
    text += ch;
  }
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  if (text === "") return null;
  if (text.length <= cap) return text;
  if (cap <= 1) return "…";
  return `${text.slice(0, cap - 1)}…`;
}

export function cleanInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  return null;
}

export function cleanBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function cleanTimestamp(value: unknown): string | null {
  const text = cleanString(value, STRING_CAP);
  if (text == null) return null;
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) return null;
  if (text.includes("T")) return new Date(parsed).toISOString();
  return text;
}

/** Latest last_verified_at among the values, as ISO 8601, or null. */
export function latestVerified(values: readonly unknown[]): string | null {
  let best: number | null = null;
  for (const value of values) {
    const text = typeof value === "string" ? value : null;
    if (text == null) continue;
    const parsed = Date.parse(text);
    if (Number.isNaN(parsed)) continue;
    if (best == null || parsed > best) best = parsed;
  }
  return best == null ? null : new Date(best).toISOString();
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function strings(value: unknown): string[] {
  const out: string[] = [];
  for (const item of asArray(value)) {
    const text = cleanString(item, STRING_CAP);
    if (text != null) out.push(text);
  }
  return out;
}

export type Citation = {
  source_short_id: string | null;
  title: string | null;
  publisher: string | null;
  url: string | null;
  publication_date: string | null;
  locator: string | null;
  rights_class: string | null;
};

export function shapeCitation(value: unknown): Citation | null {
  const row = asRecord(value);
  if (!row) return null;
  return {
    source_short_id: cleanString(row.short_id, STRING_CAP),
    title: cleanString(row.title, TITLE_CAP),
    publisher: cleanString(row.publisher, STRING_CAP),
    url: cleanString(row.url, STRING_CAP),
    publication_date: cleanString(row.publication_date, STRING_CAP),
    locator: cleanString(row.quote_or_locator, LOCATOR_CAP),
    rights_class: cleanString(row.rights_class, STRING_CAP),
  };
}

export type Party = {
  id: string | null;
  short_id: string | null;
  name: string | null;
  kind: string | null;
};

function party(row: Record<string, unknown>, prefix: "from" | "to"): Party {
  return {
    id: cleanString(row[`${prefix}_entity_id`], STRING_CAP),
    short_id: cleanString(row[`${prefix}_entity_short_id`], STRING_CAP),
    name: cleanString(row[`${prefix}_entity_name`], STRING_CAP),
    kind: cleanString(row[`${prefix}_entity_kind`], STRING_CAP),
  };
}

export type ShapedClaim = {
  claim_id: string | null;
  claim_key: string | null;
  version: number | null;
  legal_state: string | null;
  relation_label: string | null;
  body: string | null;
  timeline_date: string | null;
  date_field: string | null;
  date_precision: string | null;
  is_future: boolean | null;
  last_verified_at: string | null;
  from: Party;
  to: Party;
  themes: string[];
  citations: Citation[];
};

export function shapeClaim(value: unknown): { claim: ShapedClaim } | { warning: string } {
  const row = asRecord(value);
  if (!row) return { warning: "A claim was omitted because it has no source citation." };
  const citations = asArray(row.sources).map(shapeCitation).filter((item): item is Citation => item != null);
  const key = cleanString(row.claim_key, STRING_CAP) ?? cleanString(row.claim_id, STRING_CAP) ?? "unknown";
  if (citations.length === 0) {
    return { warning: `Claim ${key} was omitted because it has no source citation.` };
  }
  return {
    claim: {
      claim_id: cleanString(row.claim_id, STRING_CAP),
      claim_key: cleanString(row.claim_key, STRING_CAP),
      version: cleanInteger(row.version),
      legal_state: cleanString(row.legal_state, STRING_CAP),
      relation_label: cleanString(row.relation_label, STRING_CAP),
      body: cleanString(row.body, BODY_CAP),
      timeline_date: cleanString(row.timeline_date, STRING_CAP),
      date_field: cleanString(row.date_field, STRING_CAP),
      date_precision: cleanString(row.date_precision, STRING_CAP),
      is_future: cleanBoolean(row.is_future),
      last_verified_at: cleanTimestamp(row.last_verified_at),
      from: party(row, "from"),
      to: party(row, "to"),
      themes: strings(row.theme_slugs),
      citations,
    },
  };
}

export type ShapedSource = {
  id: string | null;
  short_id: string | null;
  url: string | null;
  title: string | null;
  publisher: string | null;
  publication_date: string | null;
  source_type: string | null;
  topic: string | null;
  jurisdiction: string | null;
  relevance: string | null;
  key_point: string | null;
  rights_class: string | null;
  last_verified_at: string | null;
  celex: string | null;
  procedure_number: string | null;
  language_pages: Array<{
    language_code: string | null;
    url: string | null;
    title: string | null;
  }>;
  claim_count: number | null;
};

export function shapeSource(value: unknown): ShapedSource {
  const row = asRecord(value) ?? {};
  return {
    id: cleanString(row.id, STRING_CAP),
    short_id: cleanString(row.short_id, STRING_CAP),
    url: cleanString(row.url, STRING_CAP),
    title: cleanString(row.title, TITLE_CAP),
    publisher: cleanString(row.publisher, STRING_CAP),
    publication_date: cleanString(row.publication_date, STRING_CAP),
    source_type: cleanString(row.source_type, STRING_CAP),
    topic: cleanString(row.topic, STRING_CAP),
    jurisdiction: cleanString(row.jurisdiction, STRING_CAP),
    relevance: cleanString(row.relevance, STRING_CAP),
    key_point: cleanString(row.key_point, STRING_CAP),
    rights_class: cleanString(row.rights_class, STRING_CAP),
    last_verified_at: cleanTimestamp(row.last_verified_at),
    celex: cleanString(row.celex, STRING_CAP),
    procedure_number: cleanString(row.procedure_number, STRING_CAP),
    language_pages: asArray(row.language_pages).map((item) => {
      const page = asRecord(item) ?? {};
      return {
        language_code: cleanString(page.language_code, STRING_CAP),
        url: cleanString(page.url, STRING_CAP),
        title: cleanString(page.title, TITLE_CAP),
      };
    }),
    claim_count: cleanInteger(row.claim_count),
  };
}

export type ShapedThemeLink = {
  slug: string | null;
  label: string | null;
  group_slug: string | null;
};

export function shapeThemeLinks(value: unknown): ShapedThemeLink[] {
  const out: ShapedThemeLink[] = [];
  for (const item of asArray(value)) {
    const row = asRecord(item);
    if (!row) continue;
    out.push({
      slug: cleanString(row.slug, STRING_CAP),
      label: cleanString(row.label, STRING_CAP),
      group_slug: cleanString(row.group_slug, STRING_CAP),
    });
  }
  return out;
}

export type ShapedEntity = {
  id: string | null;
  short_id: string | null;
  name: string | null;
  kind: string | null;
  jurisdiction: string | null;
  description: string | null;
  aliases: string[];
  themes: ShapedThemeLink[];
  claim_count: number | null;
};

export function shapeEntity(value: unknown): ShapedEntity {
  const row = asRecord(value) ?? {};
  return {
    id: cleanString(row.id, STRING_CAP),
    short_id: cleanString(row.short_id, STRING_CAP),
    name: cleanString(row.name, STRING_CAP),
    kind: cleanString(row.kind, STRING_CAP),
    jurisdiction: cleanString(row.jurisdiction, STRING_CAP),
    description: cleanString(row.description, STRING_CAP),
    aliases: strings(row.aliases),
    themes: shapeThemeLinks(row.themes),
    claim_count: cleanInteger(row.claim_count),
  };
}

export type ProvenanceSource = {
  id: string | null;
  short_id: string | null;
  title: string | null;
  publisher: string | null;
  url: string | null;
  publication_date: string | null;
  source_type: string | null;
  jurisdiction: string | null;
  celex: string | null;
  procedure_number: string | null;
  rights_class: string | null;
  key_point: string | null;
  last_verified_at: string | null;
  language_pages: ShapedSource["language_pages"];
  locator: string | null;
};

export function shapeProvenanceSource(full: unknown, locator: unknown): ProvenanceSource {
  const row = asRecord(full) ?? {};
  const source = shapeSource(row);
  return {
    id: source.id,
    short_id: source.short_id,
    title: source.title,
    publisher: source.publisher,
    url: source.url,
    publication_date: source.publication_date,
    source_type: source.source_type,
    jurisdiction: source.jurisdiction,
    celex: source.celex,
    procedure_number: source.procedure_number,
    rights_class: source.rights_class,
    key_point: source.key_point,
    last_verified_at: source.last_verified_at,
    language_pages: source.language_pages,
    locator: cleanString(locator, LOCATOR_CAP),
  };
}

export function sourceIdFromClaimSource(value: unknown): string | null {
  const row = asRecord(value);
  if (!row) return null;
  const id = cleanString(row.id, STRING_CAP);
  if (id == null) return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
}

export type ClaimHeader = {
  claim_id: string | null;
  claim_key: string | null;
  last_verified_at: string | null;
  date_field: string | null;
  date_precision: string | null;
  timeline_date: string | null;
  is_future: boolean | null;
};

export function shapeClaimHeader(value: unknown): ClaimHeader | null {
  const row = asRecord(value);
  if (!row) return null;
  return {
    claim_id: cleanString(row.claim_id, STRING_CAP),
    claim_key: cleanString(row.claim_key, STRING_CAP),
    last_verified_at: cleanTimestamp(row.last_verified_at),
    date_field: cleanString(row.date_field, STRING_CAP),
    date_precision: cleanString(row.date_precision, STRING_CAP),
    timeline_date: cleanString(row.timeline_date, STRING_CAP),
    is_future: cleanBoolean(row.is_future),
  };
}

export function pageInfo(
  count: number | null,
  limit: number,
  offset: number,
  rowCount: number,
): { total: number; limit: number; offset: number; has_more: boolean } {
  const total = count ?? offset + rowCount;
  const hasMore = count == null ? rowCount >= limit : offset + limit < count;
  return { total, limit, offset, has_more: hasMore };
}

export function pageRange(limit: number, offset: number): { from: number; to: number } {
  return { from: offset, to: offset + limit - 1 };
}

export function sameName(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

export function entityMatchesName(value: unknown, name: string): boolean {
  const row = asRecord(value);
  if (!row) return false;
  const entityName = typeof row.name === "string" ? row.name : "";
  if (entityName !== "" && sameName(entityName, name)) return true;
  return asArray(row.aliases).some((alias) => typeof alias === "string" && sameName(alias, name));
}

export type EntityMatchType = "exact" | "name_or_alias" | "description";

const NAME_MATCH_FIELDS = ["short_id", "name", "aliases_text"] as const;

function rawText(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : "";
}

function escapeRegExp(value: string): string {
  return value.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

/** Substring match. Short queries use a Unicode word boundary so "SEC" misses "securities". */
function matchesText(haystack: string, needle: string, wordBoundary: boolean): boolean {
  if (haystack === "" || needle === "") return false;
  if (!wordBoundary) return haystack.toLowerCase().includes(needle.toLowerCase());
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(needle)}(?![\\p{L}\\p{N}_])`, "iu").test(haystack);
}

function exactIdentity(row: Record<string, unknown>, query: string): boolean {
  const shortId = rawText(row, "short_id");
  if (shortId.trim() !== "" && sameName(shortId, query)) return true;
  const name = rawText(row, "name");
  if (name.trim() !== "" && sameName(name, query)) return true;
  return asArray(row.aliases).some(
    (alias) => typeof alias === "string" && alias.trim() !== "" && sameName(alias, query),
  );
}

function nameFieldsMatch(row: Record<string, unknown>, needle: string, wordBoundary: boolean): boolean {
  return NAME_MATCH_FIELDS.some((key) => matchesText(rawText(row, key), needle, wordBoundary));
}

/**
 * Rank tier for one search_entities hit.
 * Substring checks use the sanitized terms. Exact also accepts the trimmed raw query.
 * wordBoundary is for a single sanitized term of at most 3 characters.
 * Returns null when that boundary removes a false positive.
 * A longer query that is not one phrase still counts when every term hits.
 */
export function classifyEntityMatch(
  value: unknown,
  query: string,
  terms: readonly string[],
  wordBoundary: boolean,
): EntityMatchType | null {
  const row = asRecord(value);
  if (!row) return null;
  const trimmed = query.trim();
  const phrase = terms.join(" ");
  if (trimmed === "" && phrase === "") return null;
  if (trimmed !== "" && exactIdentity(row, trimmed)) return "exact";
  if (phrase !== "" && exactIdentity(row, phrase)) return "exact";
  if (phrase === "") return null;
  if (nameFieldsMatch(row, phrase, wordBoundary)) return "name_or_alias";
  const description = rawText(row, "description");
  if (matchesText(description, phrase, wordBoundary)) return "description";
  if (wordBoundary || terms.length <= 1) return null;
  const inName = (term: string) => nameFieldsMatch(row, term, false);
  const inDescription = (term: string) => matchesText(description, term, false);
  if (terms.every(inName)) return "name_or_alias";
  if (terms.every((term) => inName(term) || inDescription(term))) return "description";
  return null;
}
