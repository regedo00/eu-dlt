import { LEGAL_STATES } from "./approval";

export const HAND_TOPIC = "Added by hand";

export const WEEKLY_TOPICS = ["dltpr", "misp", "pontes-appia"] as const;

export const SORT_KEYS = ["created", "verified", "legal", "relation", "topic"] as const;

export type SortKey = (typeof SORT_KEYS)[number];

export const CONFIRMED_PAGE_SIZE = 20;

export type ListFilters = {
  sort: SortKey;
  dir: "asc" | "desc";
  created: string;
  verified: string;
  legal: string;
  relation: string;
  topic: string;
  q: string;
};

export type ClaimListFields = {
  claimId: string;
  createdAt: string;
  lastVerifiedAt: string;
  legalState: string;
  relation: string;
  topic: string;
  title?: string;
  publisher?: string;
  fromName?: string;
  toName?: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type QueryValue = string | string[] | undefined;

export type ListQuery = {
  sort?: QueryValue;
  dir?: QueryValue;
  created?: QueryValue;
  verified?: QueryValue;
  legal?: QueryValue;
  relation?: QueryValue;
  topic?: QueryValue;
  q?: QueryValue;
};

function one(value: QueryValue): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw ?? "").trim();
}

function defaultDir(sort: SortKey): "asc" | "desc" {
  return sort === "created" || sort === "verified" ? "desc" : "asc";
}

function validDay(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "";
  }
  return value;
}

export function utcDay(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return "";
  return new Date(parsed).toISOString().slice(0, 10);
}

export function formatConsoleDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return "";
  const date = new Date(parsed);
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${day} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function topicFromHits(
  hits: { queryName: string; disposition: string; createdAt: string }[],
): string {
  const inserted = hits
    .filter((hit) => hit.disposition === "inserted" && hit.queryName.trim() !== "")
    .map((hit) => ({ queryName: hit.queryName.trim(), createdAt: hit.createdAt }))
    .sort((a, b) => {
      const aTime = Date.parse(a.createdAt);
      const bTime = Date.parse(b.createdAt);
      const aOk = !Number.isNaN(aTime);
      const bOk = !Number.isNaN(bTime);
      if (aOk && bOk && aTime !== bTime) return aTime - bTime;
      if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
      return a.queryName.localeCompare(b.queryName);
    });
  return inserted[0]?.queryName ?? HAND_TOPIC;
}

export function parseListFilters(input: ListQuery): ListFilters {
  const rawSort = one(input.sort);
  const sort = SORT_KEYS.includes(rawSort as SortKey) ? (rawSort as SortKey) : "created";
  const rawDir = one(input.dir);
  const dir = rawDir === "asc" || rawDir === "desc" ? rawDir : defaultDir(sort);
  const legal = one(input.legal);
  const topic = one(input.topic);
  const relation = one(input.relation);
  const q = one(input.q);
  return {
    sort,
    dir,
    created: validDay(one(input.created)),
    verified: validDay(one(input.verified)),
    legal: LEGAL_STATES.includes(legal as (typeof LEGAL_STATES)[number]) ? legal : "",
    relation: relation.length > 300 ? "" : relation,
    topic: topic.length > 80 ? "" : topic,
    q: q.length > 200 ? q.slice(0, 200) : q,
  };
}

export function nextSort(current: ListFilters, key: SortKey): { sort: SortKey; dir: "asc" | "desc" } {
  if (current.sort === key) {
    return { sort: key, dir: current.dir === "asc" ? "desc" : "asc" };
  }
  return { sort: key, dir: defaultDir(key) };
}

function timeValue(iso: string): number | null {
  if (iso === "") return null;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : parsed;
}

function compareRows(a: ClaimListFields, b: ClaimListFields, filters: ListFilters): number {
  const dir = filters.dir === "asc" ? 1 : -1;
  let result = 0;
  if (filters.sort === "created") {
    result = ((timeValue(a.createdAt) ?? 0) - (timeValue(b.createdAt) ?? 0)) * dir;
  } else if (filters.sort === "verified") {
    const aTime = timeValue(a.lastVerifiedAt);
    const bTime = timeValue(b.lastVerifiedAt);
    if (aTime === null && bTime === null) result = 0;
    else if (aTime === null) return 1;
    else if (bTime === null) return -1;
    else result = (aTime - bTime) * dir;
  } else if (filters.sort === "legal") {
    result = a.legalState.localeCompare(b.legalState) * dir;
  } else if (filters.sort === "relation") {
    result = a.relation.localeCompare(b.relation) * dir;
  } else {
    result = a.topic.localeCompare(b.topic) * dir;
  }
  if (result !== 0) return result;
  return a.claimId.localeCompare(b.claimId);
}

function searchHaystack(row: ClaimListFields): string {
  return [row.fromName, row.toName, row.title, row.publisher, row.relation]
    .map((part) => part ?? "")
    .join("\n")
    .toLowerCase();
}

export function applyListFilters<T extends ClaimListFields>(rows: T[], filters: ListFilters): T[] {
  const relation = filters.relation.toLowerCase();
  const q = filters.q.toLowerCase();
  const matched = rows.filter((row) => {
    if (filters.created !== "" && utcDay(row.createdAt) !== filters.created) return false;
    if (filters.verified !== "" && utcDay(row.lastVerifiedAt) !== filters.verified) return false;
    if (filters.legal !== "" && row.legalState !== filters.legal) return false;
    if (relation !== "" && !row.relation.toLowerCase().includes(relation)) return false;
    if (filters.topic !== "" && row.topic !== filters.topic) return false;
    if (q !== "" && !searchHaystack(row).includes(q)) return false;
    return true;
  });
  return [...matched].sort((a, b) => compareRows(a, b, filters));
}

export function parsePage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const page = Number((raw ?? "").trim());
  if (!Number.isInteger(page) || page < 1) return 1;
  return page;
}

export function slicePage<T>(
  rows: T[],
  page: number,
  size = CONFIRMED_PAGE_SIZE,
): { rows: T[]; page: number; pages: number; total: number; from: number; to: number } {
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(page, 1), pages);
  const start = (current - 1) * size;
  const window = rows.slice(start, start + size);
  return {
    rows: window,
    page: current,
    pages,
    total,
    from: total === 0 ? 0 : start + 1,
    to: start + window.length,
  };
}

export function listHref(base: string, filters: ListFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.sort !== "created" || filters.dir !== "desc") {
    params.set("sort", filters.sort);
    params.set("dir", filters.dir);
  }
  if (filters.created !== "") params.set("created", filters.created);
  if (filters.verified !== "") params.set("verified", filters.verified);
  if (filters.legal !== "") params.set("legal", filters.legal);
  if (filters.relation !== "") params.set("relation", filters.relation);
  if (filters.topic !== "") params.set("topic", filters.topic);
  if (filters.q !== "") params.set("q", filters.q);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query === "" ? base : `${base}?${query}`;
}

export function sortHref(base: string, filters: ListFilters, key: SortKey): string {
  return listHref(base, { ...filters, ...nextSort(filters, key) });
}
