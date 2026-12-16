import { themesIn, type NetworkGraph } from "./network";

export type TimelineFilterTheme = {
  slug: string;
  label: string;
  count: number;
  description: string;
};

export type TimelineFilterThemeGroup = {
  group: string;
  label: string;
  themes: TimelineFilterTheme[];
};

export type TimelineFilterNode = { id: string; name: string };

export function buildTimelineFilterProps(graph: NetworkGraph): {
  themeGroups: TimelineFilterThemeGroup[];
  themeOrder: string[];
  showThemeFilter: boolean;
  nodes: TimelineFilterNode[];
} {
  const descriptions = new Map(graph.themes.map((theme) => [theme.slug, theme.description ?? ""]));
  const themeGroups = themesIn(graph).map((group) => ({
    ...group,
    themes: group.themes.map((theme) => ({
      ...theme,
      description: descriptions.get(theme.slug) ?? "",
    })),
  }));
  return {
    themeGroups,
    themeOrder: themeGroups.flatMap((group) => group.themes.map((theme) => theme.slug)),
    showThemeFilter: themeGroups.length > 0,
    nodes: [...graph.nodes]
      .map((node) => ({ id: node.id, name: node.name }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
  };
}

export function joinThemeParam(slugs: readonly string[], themeOrder: readonly string[]): string {
  const picked = new Set(slugs);
  return themeOrder.filter((slug) => picked.has(slug)).join(",");
}
