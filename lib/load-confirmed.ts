import { confirmedEntityIds } from "./confirmed-entities";
import { loadThemeLabels } from "./load-entity-themes";
import { createClient } from "./supabase/server";

export type ConfirmedEntityRow = {
  id: string;
  name: string;
  kind: string;
  description: string;
  shortId: string;
  reviewStatus: string;
  themes: string[];
};

export type ConfirmedSourceRow = {
  id: string;
  title: string;
  publisher: string;
  jurisdiction: string;
  sourceType: string;
  url: string;
};

const missing = "The confirmed list could not be loaded.";

export async function loadConfirmedEntities(): Promise<{
  rows: ConfirmedEntityRow[];
  error: string;
}> {
  const supabase = await createClient();
  if (!supabase) return { rows: [], error: "The server is not configured." };
  const { data: claims, error: claimError } = await supabase
    .from("claims")
    .select("from_entity_id, to_entity_id")
    .eq("review_status", "approved");
  if (claimError) return { rows: [], error: missing };
  const ids = confirmedEntityIds(claims ?? []);
  if (ids.length === 0) return { rows: [], error: "" };
  const { data, error } = await supabase
    .from("entities")
    .select("id, name, kind, description, short_id, review_status")
    .in("id", ids)
    .order("name", { ascending: true });
  if (error) return { rows: [], error: missing };
  const themeLabels = await loadThemeLabels((data ?? []).map((row) => row.id));
  return {
    rows: (data ?? []).map((row) => ({
      id: row.id,
      name: row.name ?? "",
      kind: row.kind ?? "",
      description: row.description ?? "",
      shortId: row.short_id ?? "",
      reviewStatus: row.review_status ?? "",
      themes: themeLabels.labels.get(row.id) ?? [],
    })),
    error: "",
  };
}

export async function loadConfirmedSources(): Promise<{
  rows: ConfirmedSourceRow[];
  error: string;
}> {
  const supabase = await createClient();
  if (!supabase) return { rows: [], error: "The server is not configured." };
  const { data, error } = await supabase
    .from("sources")
    .select("id, title, publisher, jurisdiction, source_type, url")
    .eq("review_status", "approved")
    .order("title", { ascending: true });
  if (error) return { rows: [], error: missing };
  return {
    rows: (data ?? []).map((row) => ({
      id: row.id,
      title: row.title ?? "",
      publisher: row.publisher ?? "",
      jurisdiction: row.jurisdiction ?? "",
      sourceType: row.source_type ?? "",
      url: row.url ?? "",
    })),
    error: "",
  };
}
