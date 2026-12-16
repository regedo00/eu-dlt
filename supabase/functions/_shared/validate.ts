import {
  DEFAULT_LIMIT,
  LEGAL_STATES,
  MAX_LIMIT,
  MAX_OFFSET,
  type LegalState,
} from "./constants.ts";

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string };

export type DateWindow = {
  raw: string;
  start: string;
  end: string;
};

export type SearchSourcesInput = {
  query: string;
  publisher: string | null;
  jurisdiction: string | null;
  sourceType: string | null;
  limit: number;
  offset: number;
};

export type GetEntityInput = {
  id: string | null;
  shortId: string | null;
  name: string | null;
  claimsLimit: number;
  includeFuture: boolean;
};

export type ListTimelineInput = {
  from: DateWindow | null;
  to: DateWindow | null;
  entityId: string | null;
  theme: string | null;
  legalState: LegalState | null;
  query: string | null;
  includeFuture: boolean;
  limit: number;
  offset: number;
};

export type GetClaimInput = {
  id: string | null;
  claimKey: string | null;
};

export type SearchEntitiesInput = {
  query: string;
  kind: string | null;
  jurisdiction: string | null;
  limit: number;
  offset: number;
};

export type ListThemesInput = {
  group: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function fail(message: string): ParseResult<never> {
  return { ok: false, message };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function unknownField(input: Record<string, unknown>, allowed: readonly string[]): string | null {
  const extra = Object.keys(input).filter((key) => !allowed.includes(key));
  if (extra.length === 0) return null;
  const names = extra.map((key) => key.slice(0, 40)).join(", ");
  return `Unknown field: ${names}.`;
}

function requireObject(
  input: unknown,
  allowed: readonly string[],
): ParseResult<Record<string, unknown>> {
  if (!isPlainObject(input)) return fail("Input must be an object.");
  const unknown = unknownField(input, allowed);
  if (unknown) return fail(unknown);
  return { ok: true, value: input };
}

function integer(
  value: unknown,
  label: string,
  min: number,
  max: number,
  fallback: number,
): ParseResult<number> {
  if (value === undefined) return { ok: true, value: fallback };
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    return fail(`${label} must be an integer from ${min} to ${max}.`);
  }
  return { ok: true, value };
}

function booleanFlag(value: unknown, label: string, fallback: boolean): ParseResult<boolean> {
  if (value === undefined) return { ok: true, value: fallback };
  if (typeof value !== "boolean") return fail(`${label} must be a boolean.`);
  return { ok: true, value };
}

function optionalString(
  value: unknown,
  label: string,
  min: number,
  max: number,
): ParseResult<string | null> {
  if (value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return fail(`${label} must be a string from ${min} to ${max} characters.`);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    return fail(`${label} must be a string from ${min} to ${max} characters.`);
  }
  return { ok: true, value: trimmed };
}

function requiredString(
  value: unknown,
  label: string,
  min: number,
  max: number,
): ParseResult<string> {
  const parsed = optionalString(value, label, min, max);
  if (!parsed.ok) return parsed;
  if (parsed.value === null) return fail(`${label} must be a string from ${min} to ${max} characters.`);
  return { ok: true, value: parsed.value };
}

function optionalUuid(value: unknown, label: string): ParseResult<string | null> {
  if (value === undefined) return { ok: true, value: null };
  if (typeof value !== "string" || !UUID.test(value.trim())) return fail(`${label} must be a UUID.`);
  return { ok: true, value: value.trim() };
}

function optionalSlug(value: unknown, label: string): ParseResult<string | null> {
  if (value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return fail(`${label} must be a ${label.includes("group") ? "group" : "theme"} slug.`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 80 || !SLUG.test(trimmed)) {
    return fail(`${label} must be a ${label === "group" ? "group" : "theme"} slug.`);
  }
  return { ok: true, value: trimmed };
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isRealDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** First and last calendar day of a year, month, or day. Null when the text is not that shape. */
export function periodBounds(raw: string): DateWindow | null {
  if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(raw)) return null;
  const year = Number(raw.slice(0, 4));
  if (year < 1000 || year > 9999) return null;
  if (raw.length === 4) {
    return { raw, start: `${raw}-01-01`, end: `${raw}-12-31` };
  }
  const month = Number(raw.slice(5, 7));
  if (month < 1 || month > 12) return null;
  if (raw.length === 7) {
    const endDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { raw, start: `${raw}-01`, end: `${raw.slice(0, 4)}-${pad(month)}-${pad(endDay)}` };
  }
  const day = Number(raw.slice(8, 10));
  if (!isRealDay(year, month, day)) return null;
  return { raw, start: raw, end: raw };
}

function optionalDate(value: unknown, label: string): ParseResult<DateWindow | null> {
  if (value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return fail(`${label} must be YYYY, YYYY-MM, or YYYY-MM-DD.`);
  const bounds = periodBounds(value.trim());
  if (!bounds) return fail(`${label} must be YYYY, YYYY-MM, or YYYY-MM-DD.`);
  return { ok: true, value: bounds };
}

export function parseSearchSources(input: unknown): ParseResult<SearchSourcesInput> {
  const object = requireObject(input, ["query", "publisher", "jurisdiction", "source_type", "limit", "offset"]);
  if (!object.ok) return object;
  const query = requiredString(object.value.query, "query", 2, 200);
  if (!query.ok) return query;
  const publisher = optionalString(object.value.publisher, "publisher", 1, 100);
  if (!publisher.ok) return publisher;
  const jurisdiction = optionalString(object.value.jurisdiction, "jurisdiction", 1, 100);
  if (!jurisdiction.ok) return jurisdiction;
  const sourceType = optionalString(object.value.source_type, "source_type", 1, 100);
  if (!sourceType.ok) return sourceType;
  const limit = integer(object.value.limit, "limit", 1, MAX_LIMIT, DEFAULT_LIMIT);
  if (!limit.ok) return limit;
  const offset = integer(object.value.offset, "offset", 0, MAX_OFFSET, 0);
  if (!offset.ok) return offset;
  return {
    ok: true,
    value: {
      query: query.value,
      publisher: publisher.value,
      jurisdiction: jurisdiction.value,
      sourceType: sourceType.value,
      limit: limit.value,
      offset: offset.value,
    },
  };
}

export function parseGetEntity(input: unknown): ParseResult<GetEntityInput> {
  const object = requireObject(input, ["id", "short_id", "name", "claims_limit", "include_future"]);
  if (!object.ok) return object;
  const present = ["id", "short_id", "name"].filter((key) => object.value[key] !== undefined);
  if (present.length !== 1) return fail("Provide exactly one of id, short_id, or name.");
  const id = optionalUuid(object.value.id, "id");
  if (!id.ok) return id;
  const shortId = optionalString(object.value.short_id, "short_id", 1, 40);
  if (!shortId.ok) return shortId;
  const name = optionalString(object.value.name, "name", 1, 200);
  if (!name.ok) return name;
  const claimsLimit = integer(object.value.claims_limit, "claims_limit", 1, MAX_LIMIT, DEFAULT_LIMIT);
  if (!claimsLimit.ok) return claimsLimit;
  const includeFuture = booleanFlag(object.value.include_future, "include_future", false);
  if (!includeFuture.ok) return includeFuture;
  return {
    ok: true,
    value: {
      id: id.value,
      shortId: shortId.value,
      name: name.value,
      claimsLimit: claimsLimit.value,
      includeFuture: includeFuture.value,
    },
  };
}

export function parseListTimeline(input: unknown): ParseResult<ListTimelineInput> {
  const object = requireObject(input, [
    "from",
    "to",
    "entity_id",
    "theme",
    "legal_state",
    "query",
    "include_future",
    "limit",
    "offset",
  ]);
  if (!object.ok) return object;
  const from = optionalDate(object.value.from, "from");
  if (!from.ok) return from;
  const to = optionalDate(object.value.to, "to");
  if (!to.ok) return to;
  if (from.value && to.value && from.value.start > to.value.end) return fail("from is after to.");
  const entityId = optionalUuid(object.value.entity_id, "entity_id");
  if (!entityId.ok) return entityId;
  const theme = optionalSlug(object.value.theme, "theme");
  if (!theme.ok) return theme;
  let legalState: LegalState | null = null;
  if (object.value.legal_state !== undefined) {
    if (
      typeof object.value.legal_state !== "string" ||
      !(LEGAL_STATES as readonly string[]).includes(object.value.legal_state)
    ) {
      return fail(`legal_state must be one of: ${LEGAL_STATES.join(", ")}.`);
    }
    legalState = object.value.legal_state as LegalState;
  }
  const query = optionalString(object.value.query, "query", 2, 200);
  if (!query.ok) return query;
  const includeFuture = booleanFlag(object.value.include_future, "include_future", false);
  if (!includeFuture.ok) return includeFuture;
  const limit = integer(object.value.limit, "limit", 1, MAX_LIMIT, DEFAULT_LIMIT);
  if (!limit.ok) return limit;
  const offset = integer(object.value.offset, "offset", 0, MAX_OFFSET, 0);
  if (!offset.ok) return offset;
  return {
    ok: true,
    value: {
      from: from.value,
      to: to.value,
      entityId: entityId.value,
      theme: theme.value,
      legalState,
      query: query.value,
      includeFuture: includeFuture.value,
      limit: limit.value,
      offset: offset.value,
    },
  };
}

function parseClaimLookup(input: unknown): ParseResult<GetClaimInput> {
  const object = requireObject(input, ["id", "claim_key"]);
  if (!object.ok) return object;
  const present = ["id", "claim_key"].filter((key) => object.value[key] !== undefined);
  if (present.length !== 1) return fail("Provide exactly one of id or claim_key.");
  const id = optionalUuid(object.value.id, "id");
  if (!id.ok) return id;
  const claimKey = optionalString(object.value.claim_key, "claim_key", 1, 200);
  if (!claimKey.ok) return claimKey;
  return { ok: true, value: { id: id.value, claimKey: claimKey.value } };
}

export function parseGetClaim(input: unknown): ParseResult<GetClaimInput> {
  return parseClaimLookup(input);
}

export function parseGetClaimProvenance(input: unknown): ParseResult<GetClaimInput> {
  return parseClaimLookup(input);
}

export function parseSearchEntities(input: unknown): ParseResult<SearchEntitiesInput> {
  const object = requireObject(input, ["query", "kind", "jurisdiction", "limit", "offset"]);
  if (!object.ok) return object;
  const query = requiredString(object.value.query, "query", 2, 200);
  if (!query.ok) return query;
  const kind = optionalString(object.value.kind, "kind", 1, 100);
  if (!kind.ok) return kind;
  const jurisdiction = optionalString(object.value.jurisdiction, "jurisdiction", 1, 100);
  if (!jurisdiction.ok) return jurisdiction;
  const limit = integer(object.value.limit, "limit", 1, MAX_LIMIT, DEFAULT_LIMIT);
  if (!limit.ok) return limit;
  const offset = integer(object.value.offset, "offset", 0, MAX_OFFSET, 0);
  if (!offset.ok) return offset;
  return {
    ok: true,
    value: {
      query: query.value,
      kind: kind.value,
      jurisdiction: jurisdiction.value,
      limit: limit.value,
      offset: offset.value,
    },
  };
}

export function parseListThemes(input: unknown): ParseResult<ListThemesInput> {
  const object = requireObject(input, ["group"]);
  if (!object.ok) return object;
  const group = optionalSlug(object.value.group, "group");
  if (!group.ok) return group;
  return { ok: true, value: { group: group.value } };
}
