"use client";

import { useActionState, useState } from "react";
import {
  addTheme,
  setThemeActive,
  updateTheme,
  type ThemeActionState,
} from "@/app/drafts/entities/themes/actions";
import { Notice } from "@/components/notice";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { slugFromLabel, themeInputProblems, type CatalogTheme } from "@/lib/entity-themes";
import type { ThemeCatalogRow } from "@/lib/load-entity-themes";

const start: ThemeActionState = { error: "", ok: false };

export function EntityThemeCatalog({
  groups,
}: {
  groups: { slug: string; label: string; themes: ThemeCatalogRow[] }[];
}) {
  return (
    <div className="grid gap-8">
      <AddTheme groups={groups.map((group) => ({ slug: group.slug, label: group.label }))} />
      {groups.map((group) => (
        <section key={group.slug} className="grid gap-2">
          <h2 className="text-lg font-semibold">{group.label}</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3 font-medium">Label</th>
                  <th className="py-1 pr-3 font-medium">Slug</th>
                  <th className="py-1 pr-3 font-medium">Description</th>
                  <th className="py-1 pr-3 font-medium">Entities</th>
                  <th className="py-1 pr-3 font-medium">Status</th>
                  <th className="py-1 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {group.themes.map((theme) => (
                  <ThemeRow key={theme.slug} theme={theme} groups={groups} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

function AddTheme({ groups }: { groups: { slug: string; label: string }[] }) {
  const [state, action, pending] = useActionState(addTheme, start);
  const [label, setLabel] = useState("");
  const [slug, setSlug] = useState("");
  const [touchedSlug, setTouchedSlug] = useState(false);
  const [description, setDescription] = useState("");
  const problems = themeInputProblems({ slug, label, description });
  const started = label.trim() !== "" || slug.trim() !== "";
  return (
    <form action={action} className="grid max-w-xl gap-3">
      <h2 className="text-lg font-semibold">Add theme</h2>
      <p className="text-sm text-muted-foreground">
        Adding a theme needs no migration. Its slug can&apos;t be changed later.
      </p>
      <label className="grid gap-1 text-sm">
        Group
        <select name="group" className="min-h-10 rounded-lg border border-input bg-transparent px-2" defaultValue={groups[0]?.slug ?? ""}>
          {groups.map((group) => (
            <option key={group.slug} value={group.slug}>
              {group.label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        Label
        <Input
          name="label"
          value={label}
          maxLength={60}
          onChange={(event) => {
            const next = event.target.value;
            setLabel(next);
            if (!touchedSlug) setSlug(slugFromLabel(next));
          }}
        />
      </label>
      <label className="grid gap-1 text-sm">
        Slug
        <Input
          name="slug"
          value={slug}
          className="font-mono"
          onChange={(event) => {
            setTouchedSlug(true);
            setSlug(event.target.value);
          }}
        />
      </label>
      <label className="grid gap-1 text-sm">
        Description
        <Textarea
          name="description"
          value={description}
          maxLength={200}
          onChange={(event) => setDescription(event.target.value)}
        />
        <span className="text-xs text-muted-foreground tabular-nums">{description.trim().length}/200</span>
      </label>
      {started
        ? problems.map((problem) => (
            <p key={problem} className="text-sm text-destructive">
              {problem}
            </p>
          ))
        : null}
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      {state.ok ? <Notice tone="ok">Theme added.</Notice> : null}
      <div>
        <Button type="submit" disabled={pending || problems.length > 0 || label.trim() === ""}>
          Add theme
        </Button>
      </div>
    </form>
  );
}

function ThemeRow({
  theme,
  groups,
}: {
  theme: ThemeCatalogRow;
  groups: { slug: string; label: string; themes: CatalogTheme[] }[];
}) {
  const [editing, setEditing] = useState(false);
  const [activeState, setActive, pendingActive] = useActionState(setThemeActive, start);
  return (
    <tr className="border-t border-border align-top">
      <td className="py-2 pr-3 break-words">{theme.label}</td>
      <td className="py-2 pr-3 font-mono text-xs break-all">{theme.slug}</td>
      <td className="py-2 pr-3 break-words text-muted-foreground">{theme.description || "—"}</td>
      <td className="py-2 pr-3 tabular-nums">{theme.tagged}</td>
      <td className="py-2 pr-3">{theme.active ? "On" : "Off"}</td>
      <td className="py-2">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={() => setEditing((open) => !open)}>
            Edit
          </Button>
          <form id={`theme-active-${theme.slug}`} action={setActive}>
            <input type="hidden" name="slug" value={theme.slug} />
            <input type="hidden" name="active" value={theme.active ? "false" : "true"} />
            {theme.active ? (
              <AlertDialog>
                <AlertDialogTrigger
                  type="button"
                  className="inline-flex min-h-10 items-center rounded-lg border border-border px-2.5 text-sm"
                >
                  Turn off
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Turn off {theme.label}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {theme.tagged} {theme.tagged === 1 ? "entity keeps" : "entities keep"} this theme, but it is
                      hidden on the public map and can&apos;t be added again until you turn it back on.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
                    <Button type="submit" form={`theme-active-${theme.slug}`} disabled={pendingActive}>
                      Turn off
                    </Button>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              <Button type="submit" variant="outline" size="sm" className="min-h-10" disabled={pendingActive}>
                Turn on
              </Button>
            )}
          </form>
        </div>
        {activeState.error ? <Notice tone="error">{activeState.error}</Notice> : null}
        {editing ? (
          <EditTheme
            theme={theme}
            groups={groups.map((group) => ({ slug: group.slug, label: group.label }))}
            onClose={() => setEditing(false)}
          />
        ) : null}
      </td>
    </tr>
  );
}

function EditTheme({
  theme,
  groups,
  onClose,
}: {
  theme: ThemeCatalogRow;
  groups: { slug: string; label: string }[];
  onClose: () => void;
}) {
  const [state, action, pending] = useActionState(updateTheme, start);
  const [label, setLabel] = useState(theme.label);
  const [description, setDescription] = useState(theme.description);
  const problems = themeInputProblems({ slug: theme.slug, label, description });
  return (
    <form action={action} className="mt-2 grid min-w-64 gap-2">
      <input type="hidden" name="slug" value={theme.slug} />
      <label className="grid gap-1 text-xs">
        Label
        <Input name="label" value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} />
      </label>
      <label className="grid gap-1 text-xs">
        Description
        <Textarea
          name="description"
          value={description}
          maxLength={200}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <label className="grid gap-1 text-xs">
        Group
        <select name="group" className="min-h-10 rounded-lg border border-input bg-transparent px-2" defaultValue={theme.groupSlug}>
          {groups.map((group) => (
            <option key={group.slug} value={group.slug}>
              {group.label}
            </option>
          ))}
        </select>
      </label>
      <p className="font-mono text-[11px] text-muted-foreground">Slug {theme.slug} stays.</p>
      {problems.map((problem) => (
        <p key={problem} className="text-xs text-destructive">
          {problem}
        </p>
      ))}
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      {state.ok ? <Notice tone="ok">Theme saved.</Notice> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending || problems.length > 0}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    </form>
  );
}
