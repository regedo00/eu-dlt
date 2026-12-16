"use client";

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

export function RejectClaimButton({
  claimId,
  label,
  action,
}: {
  claimId: string;
  label: string;
  action: (formData: FormData) => void | Promise<void>;
}) {
  const name = label.trim() || "This claim";
  return (
    <AlertDialog>
      <AlertDialogTrigger
        type="button"
        className={buttonVariants({ variant: "destructive" })}
        aria-label={`Delete ${name}`}
      >
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this claim?</AlertDialogTitle>
          <AlertDialogDescription>
            <span className="font-medium break-words text-foreground">{name}</span> will be marked
            rejected. It leaves this list. The history stays.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <form action={action} className="grid grid-cols-2 gap-2">
            <AlertDialogCancel type="button" className="w-full">
              Cancel
            </AlertDialogCancel>
            <input type="hidden" name="claim_id" value={claimId} />
            <Button type="submit" variant="destructive" className="w-full">
              Delete
            </Button>
          </form>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
