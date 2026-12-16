"use client";

import { useActionState, useState } from "react";
import { saveDraftEntity, type EntityActionState } from "@/app/drafts/entities/actions";
import { FormField } from "@/components/form-field";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { entityKindOptions } from "@/lib/confirmed-edit";
import { ENTITY_DESCRIPTION_HINT, ENTITY_DESCRIPTION_LIMIT } from "@/lib/entity-review";

const start: EntityActionState = { error: "", ok: false, detail: "", summary: "" };

export function EntityDraftForm({
  id,
  name,
  kind,
  jurisdiction,
  description,
  shortId,
}: {
  id: string;
  name: string;
  kind: string;
  jurisdiction: string;
  description: string;
  shortId: string;
}) {
  const [state, action, pending] = useActionState(saveDraftEntity, start);
  const [text, setText] = useState(description);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="entity_id" value={id} />
      <FormField label="Name" htmlFor="entity-name">
        <Input id="entity-name" name="name" defaultValue={name} />
      </FormField>
      <FormField label="Kind" htmlFor="entity-kind">
        <select
          id="entity-kind"
          name="kind"
          defaultValue={kind}
          className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm"
        >
          {entityKindOptions(kind).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Jurisdiction" htmlFor="entity-jurisdiction">
        <Input id="entity-jurisdiction" name="jurisdiction" defaultValue={jurisdiction} />
      </FormField>
      <FormField label="Short ID" htmlFor="entity-short-id">
        <Input id="entity-short-id" name="short_id" defaultValue={shortId} className="font-mono" />
        <p className="text-sm text-muted-foreground">Optional. 2 to 24 characters: A-Z, 0-9, and underscore.</p>
      </FormField>
      <FormField label="Description" htmlFor="entity-description">
        <Textarea
          id="entity-description"
          name="description"
          className="min-h-28"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <p className="text-sm text-muted-foreground">{ENTITY_DESCRIPTION_HINT}</p>
        <p className="text-sm text-muted-foreground">
          {text.trim().length}/{ENTITY_DESCRIPTION_LIMIT}
        </p>
      </FormField>
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      {state.ok ? <Notice tone="ok">Saved.</Notice> : null}
      <Button type="submit" disabled={pending}>
        Save
      </Button>
    </form>
  );
}
