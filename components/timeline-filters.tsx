"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  joinThemeParam,
  type TimelineFilterNode,
  type TimelineFilterThemeGroup,
} from "@/lib/timeline-filter-props";
import { useMessages } from "@/components/messages-provider";
import { fill } from "@/lib/messages";
import { ThemeChip } from "@/components/theme-chip";
import { cn } from "@/lib/utils";

export function TimelineFilters({
  themeGroups,
  themeOrder,
  showThemeFilter,
  nodes,
  initialThemes,
  initialEntityId,
  claimCountsByTheme,
}: {
  themeGroups: TimelineFilterThemeGroup[];
  themeOrder: string[];
  showThemeFilter: boolean;
  nodes: TimelineFilterNode[];
  initialThemes: string[];
  initialEntityId: string | null;
  claimCountsByTheme: Readonly<Record<string, number>>;
}) {
  const themeLabels = useMemo(() => {
    const labels = new Map<string, string>();
    for (const group of themeGroups) {
      for (const theme of group.themes) labels.set(theme.slug, theme.label);
    }
    return labels;
  }, [themeGroups]);
  const [pickedThemes, setPickedThemes] = useState<string[]>(initialThemes);
  const [themesOpen, setThemesOpen] = useState(initialThemes.length > 0);
  const [entityQuery, setEntityQuery] = useState(() => {
    if (!initialEntityId) return "";
    return nodes.find((node) => node.id === initialEntityId)?.name ?? "";
  });
  const [entityId, setEntityId] = useState<string | null>(initialEntityId);
  const themeSet = useMemo(() => new Set(pickedThemes), [pickedThemes]);

  const applySearch = (themes: string[], nextEntityId: string | null) => {
    const params = new URLSearchParams();
    const joined = joinThemeParam(themes, themeOrder);
    if (joined !== "") params.set("theme", joined);
    if (nextEntityId) params.set("entity", nextEntityId);
    const path = params.size > 0 ? `/timeline?${params.toString()}` : "/timeline";
    window.location.assign(path);
  };

  const applyThemes = (next: string[]) => {
    setPickedThemes(next);
    applySearch(next, entityId);
  };

  const pickEntity = (node: TimelineFilterNode | null) => {
    setEntityId(node?.id ?? null);
    setEntityQuery(node?.name ?? "");
    if (node) {
      applySearch(pickedThemes, node.id);
      return;
    }
    applySearch(pickedThemes, null);
  };

  const entityHits = useMemo(() => {
    const needle = entityQuery.trim().toLowerCase();
    if (needle === "") return [];
    if (entityId != null) {
      const pickedName = nodes.find((node) => node.id === entityId)?.name ?? "";
      if (pickedName.trim().toLowerCase() === needle) return [];
    }
    return nodes.filter((node) => node.name.toLowerCase().includes(needle)).slice(0, 8);
  }, [entityQuery, entityId, nodes]);

  const entityName = entityId ? nodes.find((node) => node.id === entityId)?.name ?? "" : "";
  const filtering = pickedThemes.length > 0 || entityId != null;
  const copy = useMessages().timeline;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      {showThemeFilter ? (
          <button
            type="button"
            aria-expanded={themesOpen}
            aria-controls="timeline-theme-filter"
            onClick={() => setThemesOpen((open) => !open)}
            className={cn(
              "inline-flex min-h-10 w-fit items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink,var(--border))] bg-[var(--surface,var(--card))] px-3 text-sm",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            )}
          >
            {pickedThemes.length > 0 ? fill(copy.themesCount, { count: pickedThemes.length }) : copy.themes}
          </button>
      ) : null}
        <label className="grid min-w-0 gap-1 sm:w-72">
          <span className="sr-only">{copy.entity}</span>
          <Input
            type="search"
            value={entityQuery}
            aria-label={copy.filterByEntity}
            placeholder={copy.searchEntity}
            onChange={(event) => {
              const value = event.target.value;
              setEntityQuery(value);
              if (value.trim() === "") pickEntity(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && entityHits.length === 1) {
                pickEntity(entityHits[0] ?? null);
              }
            }}
            className="min-h-10 rounded-full bg-[var(--surface,var(--card))]"
          />
        </label>
      </div>
      {showThemeFilter && themesOpen ? (
            <div id="timeline-theme-filter" className="grid min-w-0 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(260px,1fr))]">
              {themeGroups.map((group) => (
                <div key={group.group} role="group" aria-label={group.label} className="flex min-w-0 flex-wrap gap-1.5">
                  <p className="w-full font-mono text-[11px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
                    {group.label}
                  </p>
                  {group.themes.map((theme) => {
                    const on = themeSet.has(theme.slug);
                    return (
                      <ThemeChip
                        key={theme.slug}
                        label={theme.label}
                        groupSlug={group.group}
                        title={theme.description}
                        pressed={on}
                        dimmed={!on}
                        suffix={
                          <span className="shrink-0 text-muted-foreground tabular-nums">
                            {claimCountsByTheme[theme.slug] ?? 0}
                          </span>
                        }
                        suffixText={String(claimCountsByTheme[theme.slug] ?? 0)}
                        onPress={() =>
                          applyThemes(
                            on ? pickedThemes.filter((slug) => slug !== theme.slug) : [...pickedThemes, theme.slug],
                          )
                        }
                      />
                    );
                  })}
                </div>
              ))}
            </div>
      ) : null}
      {entityHits.length > 0 ? (
        <ul className="min-w-0 rounded-md border border-border bg-card p-1 text-sm sm:max-w-md">
          {entityHits.map((node) => (
            <li key={node.id}>
              <button
                type="button"
                className="block min-h-10 w-full rounded px-2 py-1.5 text-left hover:bg-muted"
                onClick={() => pickEntity(node)}
              >
                {node.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {filtering ? (
        <div className="flex flex-wrap items-center gap-2">
          {pickedThemes.map((slug) => {
            const label = themeLabels.get(slug) ?? slug;
            return (
              <button
                key={slug}
                type="button"
                onClick={() => applyThemes(pickedThemes.filter((item) => item !== slug))}
                className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-full bg-[var(--ink,var(--foreground))] px-3 text-xs text-[var(--paper,var(--background))]"
              >
                <span className="min-w-0 break-words">{label}</span>
                <span aria-hidden>×</span>
                <span className="sr-only">{fill(copy.remove, { label })}</span>
              </button>
            );
          })}
          {entityId && entityName !== "" ? (
            <button
              type="button"
              onClick={() => pickEntity(null)}
              className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-full bg-[var(--ink,var(--foreground))] px-3 text-xs text-[var(--paper,var(--background))]"
            >
              <span className="min-w-0 break-words">{entityName}</span>
              <span aria-hidden>×</span>
              <span className="sr-only">{fill(copy.remove, { label: entityName })}</span>
            </button>
          ) : null}
          <a href="/timeline" className="inline-flex min-h-10 items-center px-2 text-sm underline-offset-4 hover:underline">
            {copy.clearAll}
          </a>
        </div>
      ) : null}
    </div>
  );
}