import { messages } from "./messages";

// Column list for public.map_claims. Spellings were added with the QA data
// migration. A deploy that reaches production first must still load the map.

export const MAP_CLAIM_COLUMNS = [
  "id",
  "claim_key",
  "version",
  "review_status",
  "legal_state",
  "body",
  "relation_label",
  "published_at",
  "adopted_at",
  "applicable_from",
  "observed_at",
  "relationship_date",
  "last_verified_at",
  "from_entity_id",
  "from_entity_short_id",
  "from_entity_kind",
  "from_entity_name",
  "from_entity_description",
  "from_entity_jurisdiction",
  "from_spellings",
  "to_entity_id",
  "to_entity_short_id",
  "to_entity_kind",
  "to_entity_name",
  "to_entity_description",
  "to_entity_jurisdiction",
  "to_spellings",
  "sources",
] as const;

const MAP_LOAD_NOTICE = messages().errors.mapLoad;

export function mapClaimColumnList(includeSpellings: boolean): string {
  const columns = includeSpellings
    ? MAP_CLAIM_COLUMNS
    : MAP_CLAIM_COLUMNS.filter((column) => column !== "from_spellings" && column !== "to_spellings");
  return columns.join(", ");
}

export function spellingColumnsMissing(message: string): boolean {
  const text = message.toLowerCase();
  return text.includes("from_spellings") || text.includes("to_spellings");
}

export const MAP_THEME_COLUMNS = [
  "entity_id",
  "theme_slug",
  "theme_label",
  "theme_description",
  "theme_sort",
  "group_slug",
  "group_label",
  "group_sort",
].join(", ");

export type MapRowSelect = (columns: string) => Promise<{
  data: Record<string, unknown>[] | null;
  error: { message: string } | null;
}>;

// A failed theme read still lets the map load, with no themes. `ok` says
// whether the read worked, so a map without themes is not cached.
export async function selectMapThemeRows(
  select: MapRowSelect,
): Promise<{ rows: Record<string, unknown>[]; ok: boolean }> {
  try {
    const result = await select(MAP_THEME_COLUMNS);
    if (result.error || !result.data) return { rows: [], ok: false };
    return { rows: result.data, ok: true };
  } catch {
    return { rows: [], ok: false };
  }
}

export async function selectMapClaimRows(select: MapRowSelect): Promise<{
  rows: Record<string, unknown>[] | null;
  notice: string;
}> {
  const first = await select(mapClaimColumnList(true));
  if (!first.error && first.data) return { rows: first.data, notice: "" };
  if (first.error && spellingColumnsMissing(first.error.message)) {
    const second = await select(mapClaimColumnList(false));
    if (second.error || !second.data) return { rows: null, notice: MAP_LOAD_NOTICE };
    return {
      rows: second.data.map((row) => ({ ...row, from_spellings: [], to_spellings: [] })),
      notice: "",
    };
  }
  return { rows: null, notice: MAP_LOAD_NOTICE };
}
