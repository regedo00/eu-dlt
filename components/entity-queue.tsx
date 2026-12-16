"use client";

import { useActionState, useState } from "react";
import { approveSelectedEntities, type EntityActionState } from "@/app/drafts/entities/actions";
import { EntityStatusBadge } from "@/components/entity-status-badge";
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
import { formatConsoleDate } from "@/lib/claim-list";
import type { EntityQueueRow } from "@/lib/load-entities";

const start: EntityActionState = { error: "", ok: false, detail: "", summary: "" };

export function EntityQueue({ rows }: { rows: EntityQueueRow[] }) {
  const [state, action, pending] = useActionState(approveSelectedEntities, start);
  const [picked, setPicked] = useState<string[]>([]);
  const selectable = rows.filter((row) => row.problem === null && row.reviewStatus !== "approved" && row.reviewStatus !== "rejected");
  const chosen = rows.filter((row) => picked.includes(row.id));

  function toggle(id: string, on: boolean) {
    setPicked((current) => (on ? [...current, id] : current.filter((item) => item !== id)));
  }

  return (
    <form id="entity-approve" action={action} className="grid gap-4">
      {chosen.map((row) => (
        <input key={row.id} type="hidden" name="entity_id" value={row.id} />
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <AlertDialog>
          <AlertDialogTrigger
            type="button"
            disabled={chosen.length === 0 || pending}
            className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            Approve selected ({chosen.length})
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Approve {chosen.length} entities?</AlertDialogTitle>
              <AlertDialogDescription>
                <span className="block text-foreground">
                  {chosen.map((row) => row.name).join(", ")}
                </span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
              <Button type="submit" form="entity-approve" disabled={pending}>
                Approve
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      {state.ok ? <Notice tone="ok">{state.summary || "Approved."}</Notice> : null}
      {state.detail ? (
        <pre className="whitespace-pre-wrap text-sm text-muted-foreground">{state.detail}</pre>
      ) : null}
      <ul className="grid gap-3">
        {rows.map((row) => {
          const canTick = selectable.some((item) => item.id === row.id);
          return (
            <li key={row.id} className="grid gap-2 rounded-xl bg-card p-3 ring-1 ring-foreground/10">
              <div className="flex flex-wrap items-start gap-2">
                {canTick ? (
                  <input
                    type="checkbox"
                    className="mt-1"
                    aria-label={`Select ${row.name}`}
                    checked={picked.includes(row.id)}
                    onChange={(event) => toggle(row.id, event.target.checked)}
                  />
                ) : null}
                <div className="grid min-w-0 flex-1 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      className="font-medium break-words underline-offset-4 hover:underline"
                      href={`/drafts/entities/${row.id}`}
                    >
                      {row.name}
                    </a>
                    <EntityStatusBadge status={row.reviewStatus} />
                  </div>
                  {row.aliases.length > 0 ? (
                    <p className="text-xs break-words text-muted-foreground">Also {row.aliases.join(", ")}</p>
                  ) : null}
                  <p className="text-sm break-words text-muted-foreground">
                    {[row.shortId || "No short ID", row.kind, row.jurisdiction || "No jurisdiction"].join(" · ")}
                  </p>
                  <p className="text-sm break-words">{row.description === "" ? "Missing" : row.description}</p>
                  {row.themes.length > 0 ? (
                    <p className="flex flex-wrap gap-1">
                      {row.themes.map((theme) => (
                        <span
                          key={theme}
                          className="inline-flex max-w-full items-center rounded-full border border-border px-1.5 py-0.5 text-[11px] break-words"
                        >
                          {theme}
                        </span>
                      ))}
                    </p>
                  ) : null}
                  <p className="text-sm text-muted-foreground">
                    Used by {row.approvedClaims} approved {row.approvedClaims === 1 ? "claim" : "claims"},{" "}
                    {row.draftClaims} draft {row.draftClaims === 1 ? "claim" : "claims"}
                    {row.createdAt ? ` · ${formatConsoleDate(row.createdAt)}` : ""}
                  </p>
                  {row.problem ? <p className="text-sm text-destructive">{row.problem}</p> : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </form>
  );
}
