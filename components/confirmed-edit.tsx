"use client";

import { useActionState, useState } from "react";
import { FormField } from "@/components/form-field";
import { NamedSelect } from "@/components/named-select";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { EditState } from "@/lib/confirmed-edit";

const start: EditState = { error: "" };

function CountedText({
  id,
  name,
  defaultValue,
  limit,
  hint,
}: {
  id: string;
  name: string;
  defaultValue: string;
  limit: number;
  hint?: string;
}) {
  const [text, setText] = useState(defaultValue);
  return (
    <>
      <Textarea id={id} name={name} rows={4} value={text} onChange={(event) => setText(event.target.value)} />
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      <p className="text-sm text-muted-foreground">
        {text.trim().length}/{limit}
      </p>
    </>
  );
}

function EditForm({
  rowId,
  action,
  hidden,
  fields,
  onCancel,
}: {
  rowId: string;
  action: (state: EditState, formData: FormData) => Promise<EditState>;
  hidden: Record<string, string>;
  fields: {
    name: string;
    label: string;
    value: string;
    long?: boolean;
    limit?: number;
    hint?: string;
    options?: { value: string; label: string }[];
  }[];
  onCancel: () => void;
}) {
  const [state, formAction, pending] = useActionState(action, start);
  return (
    <form action={formAction} className="grid min-w-72 gap-3">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {fields.map((field) => {
        const id = `${rowId}-${field.name}`;
        return (
          <FormField key={field.name} label={field.label} htmlFor={id}>
            {field.options ? (
              <NamedSelect
                id={id}
                name={field.name}
                defaultValue={field.value}
                options={field.options}
              />
            ) : field.limit ? (
              <CountedText
                id={id}
                name={field.name}
                defaultValue={field.value}
                limit={field.limit}
                hint={field.hint}
              />
            ) : field.long ? (
              <Textarea id={id} name={field.name} defaultValue={field.value} rows={4} />
            ) : (
              <Input id={id} name={field.name} defaultValue={field.value} autoComplete="off" />
            )}
          </FormField>
        );
      })}
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          Save
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function ConfirmedEdit({
  label,
  rowId,
  action,
  hidden,
  fields,
}: {
  label: string;
  rowId: string;
  action: (state: EditState, formData: FormData) => Promise<EditState>;
  hidden: Record<string, string>;
  fields: {
    name: string;
    label: string;
    value: string;
    long?: boolean;
    limit?: number;
    hint?: string;
    options?: { value: string; label: string }[];
  }[];
}) {
  const [open, setOpen] = useState(false);
  const [epoch, setEpoch] = useState(0);

  if (!open) {
    return (
      <Button
        type="button"
        variant="outline"
        aria-label={`Edit ${label}`}
        onClick={() => setOpen(true)}
      >
        Edit
      </Button>
    );
  }

  return (
    <EditForm
      key={epoch}
      rowId={rowId}
      action={action}
      hidden={hidden}
      fields={fields}
      onCancel={() => {
        setEpoch((value) => value + 1);
        setOpen(false);
      }}
    />
  );
}
