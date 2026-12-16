import { ThemeChip } from "@/components/theme-chip";
import { entityThemeGroups, type NetworkNode, type ThemeInfo } from "@/lib/network";

export function EntityThemesSection({ node, themes }: { node: NetworkNode; themes: ThemeInfo[] }) {
  const chips = entityThemeGroups(node, themes).flatMap((group) => group.themes);
  if (chips.length === 0) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-1.5">
      {chips.map((theme) => (
        <li key={theme.slug} className="max-w-full min-w-0">
          <ThemeChip href={`/?theme=${theme.slug}#map`} label={theme.label} groupSlug={theme.groupSlug} />
        </li>
      ))}
    </ul>
  );
}
