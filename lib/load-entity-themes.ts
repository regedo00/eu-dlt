import "server-only";
import type { CatalogTheme } from "./entity-themes";
import { groupThemes } from "./entity-themes";
import { createClient } from "./supabase/server";

export const THEMES_NOT_READY = "Themes are not set up on this database yet.";

export type ThemeCatalogRow = CatalogTheme & { tagged: number };

export type ThemeCatalog = {
  unavailable: boolean;
  error: string;
  untagged: number;
  groups: { slug: string; label: string; themes: ThemeCatalogRow[] }[];
};

export type EntityThemeSelection = {
  unavailable: boolean;
  error: string;
  slugs: string[];
  catalog: ThemeCatalogRow[];
};

export function themeTablesMissing(message: string): boolean {
  const text = message.toLowerCase();
  const missing =
    text.includes("does not exist") ||
    text.includes("schema cache") ||
    text.includes("could not find");
  return missing && text.includes("theme");
}

export async function loadThemeCatalog(): Promise<ThemeCatalog> {
  const empty: ThemeCatalog = { unavailable: false, error: "", untagged: 0, groups: [] };
  const supabase = await createClient();
  if (!supabase) return { ...empty, error: "The server is not configured." };
  const [groups, themes, tags, entities] = await Promise.all([
    supabase.from("theme_groups").select("slug, label, sort_order").order("sort_order"),
    supabase.from("themes").select("slug, label, description, group_slug, sort_order, active").order("sort_order"),
    supabase.from("entity_themes").select("entity_id, theme_slug"),
    supabase.from("entities").select("id"),
  ]);
  const failure = groups.error ?? themes.error ?? tags.error ?? entities.error;
  if (failure) {
    if (themeTablesMissing(failure.message)) return { ...empty, unavailable: true };
    return { ...empty, error: "The theme list could not be loaded." };
  }
  const tagged = new Map<string, number>();
  const taggedEntities = new Set<string>();
  for (const row of tags.data ?? []) {
    tagged.set(row.theme_slug, (tagged.get(row.theme_slug) ?? 0) + 1);
    if (row.entity_id) taggedEntities.add(row.entity_id);
  }
  const groupBySlug = new Map((groups.data ?? []).map((group) => [group.slug, group]));
  const rows: ThemeCatalogRow[] = (themes.data ?? []).map((theme) => {
    const group = groupBySlug.get(theme.group_slug);
    return {
      slug: theme.slug,
      label: theme.label ?? theme.slug,
      description: theme.description ?? "",
      groupSlug: theme.group_slug ?? "",
      groupLabel: group?.label ?? "",
      groupSort: group?.sort_order ?? 0,
      sort: theme.sort_order ?? 0,
      active: theme.active !== false,
      tagged: tagged.get(theme.slug) ?? 0,
    };
  });
  const entityCount = (entities.data ?? []).length;
  return {
    unavailable: false,
    error: "",
    untagged: Math.max(0, entityCount - taggedEntities.size),
    groups: groupThemes(rows),
  };
}

export async function loadEntityThemeSelection(entityId: string): Promise<EntityThemeSelection> {
  const empty: EntityThemeSelection = { unavailable: false, error: "", slugs: [], catalog: [] };
  const supabase = await createClient();
  if (!supabase) return { ...empty, error: "The server is not configured." };
  const [themes, tags, groups] = await Promise.all([
    supabase.from("themes").select("slug, label, description, group_slug, sort_order, active"),
    supabase.from("entity_themes").select("theme_slug").eq("entity_id", entityId),
    supabase.from("theme_groups").select("slug, label, sort_order"),
  ]);
  const failure = themes.error ?? tags.error ?? groups.error;
  if (failure) {
    if (themeTablesMissing(failure.message)) return { ...empty, unavailable: true };
    return { ...empty, error: "The themes could not be loaded." };
  }
  const groupBySlug = new Map((groups.data ?? []).map((group) => [group.slug, group]));
  const slugs = (tags.data ?? []).map((row) => row.theme_slug).filter((slug): slug is string => Boolean(slug));
  return {
    unavailable: false,
    error: "",
    slugs,
    catalog: (themes.data ?? []).map((theme) => {
      const group = groupBySlug.get(theme.group_slug);
      return {
        slug: theme.slug,
        label: theme.label ?? theme.slug,
        description: theme.description ?? "",
        groupSlug: theme.group_slug ?? "",
        groupLabel: group?.label ?? "",
        groupSort: group?.sort_order ?? 0,
        sort: theme.sort_order ?? 0,
        active: theme.active !== false,
        tagged: 0,
      };
    }),
  };
}

export async function loadThemeLabels(
  ids: readonly string[],
): Promise<{ labels: Map<string, string[]>; unavailable: boolean; error: string }> {
  const labels = new Map<string, string[]>();
  if (ids.length === 0) return { labels, unavailable: false, error: "" };
  const supabase = await createClient();
  if (!supabase) return { labels, unavailable: false, error: "The server is not configured." };
  const [tags, themes, groups] = await Promise.all([
    supabase.from("entity_themes").select("entity_id, theme_slug").in("entity_id", [...ids]),
    supabase.from("themes").select("slug, label, sort_order, group_slug"),
    supabase.from("theme_groups").select("slug, sort_order"),
  ]);
  const failure = tags.error ?? themes.error ?? groups.error;
  if (failure) {
    if (themeTablesMissing(failure.message)) return { labels, unavailable: true, error: "" };
    return { labels, unavailable: false, error: failure.message };
  }
  const groupSort = new Map((groups.data ?? []).map((group) => [group.slug, group.sort_order ?? 0]));
  const themeBySlug = new Map(
    (themes.data ?? []).map((theme) => [
      theme.slug,
      {
        label: theme.label ?? theme.slug,
        sort: theme.sort_order ?? 0,
        groupSort: groupSort.get(theme.group_slug) ?? 0,
      },
    ]),
  );
  const gathered = new Map<string, { label: string; sort: number; groupSort: number }[]>();
  for (const row of tags.data ?? []) {
    if (!row.entity_id || !row.theme_slug) continue;
    const theme = themeBySlug.get(row.theme_slug);
    if (!theme) continue;
    const list = gathered.get(row.entity_id) ?? [];
    list.push(theme);
    gathered.set(row.entity_id, list);
  }
  for (const [id, list] of gathered) {
    labels.set(
      id,
      list
        .sort((a, b) => a.groupSort - b.groupSort || a.sort - b.sort || a.label.localeCompare(b.label))
        .map((item) => item.label),
    );
  }
  return { labels, unavailable: false, error: "" };
}
