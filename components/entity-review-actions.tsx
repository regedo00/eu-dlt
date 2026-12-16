"use client";

import { useActionState } from "react";
import { approveEntity, rejectEntity, type EntityActionState } from "@/app/drafts/entities/actions";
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
import { Button, buttonVariants } from "@/components/ui/button";

const start: EntityActionState = { error: "", ok: false, detail: "", summary: "" };

export function EntityReviewActions({
  id,
  name,
  approveReason,
  rejectBlocked,
}: {
  id: string;
  name: string;
  approveReason: string | null;
  rejectBlocked: boolean;
}) {
  const [approveState, approveAction, approvePending] = useActionState(approveEntity, start);
  const [rejectState, rejectAction, rejectPending] = useActionState(rejectEntity, start);
  const approveDisabled = approveReason !== null || approvePending;

  return (
    <div className="grid gap-3">
      {approveReason ? <Notice tone="error">{approveReason}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        <form action={approveAction}>
          <input type="hidden" name="entity_id" value={id} />
          <Button type="submit" disabled={approveDisabled}>
            Approve
          </Button>
        </form>
        {approveReason ? <p className="text-sm text-muted-foreground">{approveReason}</p> : null}
        {rejectBlocked ? (
          <Button type="button" variant="destructive" disabled>
            Reject
          </Button>
        ) : (
          <AlertDialog>
            <AlertDialogTrigger
              type="button"
              disabled={rejectPending}
              className={buttonVariants({ variant: "destructive" })}
            >
              Reject
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Reject {name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  The entity leaves the review list. A claim cannot use a rejected entity.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <form action={rejectAction} className="grid grid-cols-2 gap-2">
                  <AlertDialogCancel type="button" className="w-full">
                    Cancel
                  </AlertDialogCancel>
                  <input type="hidden" name="entity_id" value={id} />
                  <Button type="submit" variant="destructive" className="w-full" disabled={rejectPending}>
                    Reject
                  </Button>
                </form>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
        {rejectBlocked ? (
          <p className="w-full text-sm text-muted-foreground">Approved claims use this entity.</p>
        ) : null}
      </div>
      {approveState.error ? <Notice tone="error">{approveState.error}</Notice> : null}
      {rejectState.error ? <Notice tone="error">{rejectState.error}</Notice> : null}
    </div>
  );
}
