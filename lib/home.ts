import type { NetworkGraph, ThemeInfo } from "./network";

const GROUP_TAG: Record<string, string> = {
  regulation: "REG",
  "market-infrastructure": "INFRA",
  "asset-types": "ASSETS",
  "use-cases": "USE",
};

export function themeGroupTag(groupSlug: string): string {
  return GROUP_TAG[groupSlug] ?? groupSlug.slice(0, 4).toUpperCase();
}

const GROUP_COLOR: Record<string, string> = {
  regulation: "var(--c-reg)",
  "market-infrastructure": "var(--c-dlt)",
  "asset-types": "var(--c-cb)",
  "use-cases": "var(--c-pol)",
};

export function themeGroupColor(groupSlug: string): string {
  return GROUP_COLOR[groupSlug] ?? "var(--c-other)";
}

const NOT_A_COUNTRY = new Set(["eu", "eea", "international", "euro area", "global", "worldwide"]);

/** Distinct countries named in entity jurisdictions. EU-wide labels and Jurisdiction entities are left out. */
export function countriesInvolved(nodes: readonly { jurisdiction: string; kind?: string }[]): number {
  const countries = new Set<string>();
  for (const node of nodes) {
    if (node.kind === "Jurisdiction") continue;
    for (const part of node.jurisdiction.split("/")) {
      const country = part.trim().toLowerCase();
      if (country === "" || NOT_A_COUNTRY.has(country)) continue;
      countries.add(country);
    }
  }
  return countries.size;
}

/** Themes with the most map entities, ties broken by label. */
export function topThemes(graph: NetworkGraph, n: number): ThemeInfo[] {
  const limit = Math.max(0, Math.floor(n));
  const counts = new Map<string, number>();
  for (const node of graph.nodes) {
    for (const slug of node.themes) counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  return [...graph.themes]
    .filter((theme) => (counts.get(theme.slug) ?? 0) > 0)
    .sort((a, b) => {
      const byCount = (counts.get(b.slug) ?? 0) - (counts.get(a.slug) ?? 0);
      if (byCount !== 0) return byCount;
      return a.label.localeCompare(b.label) || a.slug.localeCompare(b.slug);
    })
    .slice(0, limit);
}
