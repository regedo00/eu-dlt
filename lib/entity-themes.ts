// Entity themes. Not the colour scheme (that lives in theme-provider).

export const THEME_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const MAX_THEMES_PER_ENTITY = 6;

export const THEME_SLUG_PROBLEM =
  "A theme slug uses lowercase letters, digits and single dashes, 2–40 characters.";

export const THEME_LABEL_PROBLEM = "A theme label is 1–60 characters.";

export const THEME_DESCRIPTION_PROBLEM = "A theme description is at most 200 characters.";

const THEME_DESCRIPTION_LIMIT = 200;
const THEME_LABEL_LIMIT = 60;

export type CatalogTheme = {
  slug: string;
  label: string;
  description: string;
  groupSlug: string;
  groupLabel: string;
  groupSort: number;
  sort: number;
  active: boolean;
};

export function slugFromLabel(label: string): string {
  const folded = label.normalize("NFD").replace(/\p{M}+/gu, "");
  let slug = folded
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length > 40) slug = slug.slice(0, 40).replace(/-+$/g, "");
  return slug;
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function themeInputProblems(input: {
  slug: string;
  label: string;
  description: string;
}): string[] {
  const problems: string[] = [];
  const slug = collapse(input.slug);
  const label = collapse(input.label);
  const description = collapse(input.description);
  if (!THEME_SLUG.test(slug) || slug.length < 2 || slug.length > 40) problems.push(THEME_SLUG_PROBLEM);
  if (label.length < 1 || label.length > THEME_LABEL_LIMIT) problems.push(THEME_LABEL_PROBLEM);
  if (description.length > THEME_DESCRIPTION_LIMIT) problems.push(THEME_DESCRIPTION_PROBLEM);
  return problems;
}

export function groupThemes<T extends Pick<CatalogTheme, "groupSlug" | "groupLabel" | "groupSort" | "sort" | "label">>(
  themes: readonly T[],
): { slug: string; label: string; themes: T[] }[] {
  const groups = new Map<string, { slug: string; label: string; sort: number; themes: T[] }>();
  for (const theme of themes) {
    const group = groups.get(theme.groupSlug) ?? {
      slug: theme.groupSlug,
      label: theme.groupLabel,
      sort: theme.groupSort,
      themes: [],
    };
    group.themes.push(theme);
    groups.set(theme.groupSlug, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label))
    .map((group) => ({
      slug: group.slug,
      label: group.label,
      themes: [...group.themes].sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label)),
    }));
}

export function themeChanges(
  before: readonly string[],
  after: readonly string[],
): { added: string[]; removed: string[] } {
  const previous = new Set(before);
  const next = new Set(after);
  return {
    added: [...new Set(after.filter((slug) => !previous.has(slug)))],
    removed: [...new Set(before.filter((slug) => !next.has(slug)))],
  };
}
