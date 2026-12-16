"use client";

import { useActionState, useState } from "react";
import { saveEntityThemes, type EntityActionState } from "@/app/drafts/entities/actions";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { MAX_THEMES_PER_ENTITY, groupThemes, type CatalogTheme } from "@/lib/entity-themes";

const start: EntityActionState = { error: "", ok: false, detail: "", summary: "" };

export function EntityThemePicker({
  entityId,
  catalog,
  selected,
}: {
  entityId: string;
  catalog: CatalogTheme[];
  selected: string[];
}) {
  const [state, action, pending] = useActionState(saveEntityThemes, start);
  const [picked, setPicked] = useState<string[]>(selected);
  const visible = catalog.filter((theme) => theme.active || selected.includes(theme.slug));
  const groups = groupThemes(visible);

  function toggle(slug: string, on: boolean) {
    setPicked((current) => {
      if (on) {
        if (current.includes(slug) || current.length >= MAX_THEMES_PER_ENTITY) return current;
        return [...current, slug];
      }
      return current.filter((item) => item !== slug);
    });
  }

  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="entity_id" value={entityId} />
      {picked.map((slug) => (
        <input key={slug} type="hidden" name="theme" value={slug} />
      ))}
      <p className="text-sm text-muted-foreground tabular-nums">
        {picked.length} of {MAX_THEMES_PER_ENTITY}
      </p>
      {groups.map((group) => (
        <fieldset key={group.slug} className="grid gap-1">
          <legend className="text-sm font-medium">{group.label}</legend>
          {group.themes.map((theme) => {
            const on = picked.includes(theme.slug);
            const turnedOff = !theme.active;
            const disabled = pending || (turnedOff && !on) || (!on && picked.length >= MAX_THEMES_PER_ENTITY);
            return (
              <label key={theme.slug} className="flex min-h-10 items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={on}
                  disabled={disabled}
                  onChange={(event) => toggle(theme.slug, event.target.checked)}
                />
                <span className="break-words">
                  {theme.label}
                  {turnedOff ? " (turned off)" : ""}
                </span>
              </label>
            );
          })}
        </fieldset>
      ))}
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      {state.ok ? <Notice tone="ok">Themes saved.</Notice> : null}
      <div>
        <Button type="submit" disabled={pending}>
          Save themes
        </Button>
      </div>
    </form>
  );
}
