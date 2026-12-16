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
import { draftDeleteName } from "@/lib/delete-draft";

export function DeleteDraftButton({
  claimId,
  title,
  url,
  action,
}: {
  claimId: string;
  title: string;
  url: string;
  action: (formData: FormData) => void | Promise<void>;
}) {
  const name = draftDeleteName(title, url);
  return (
    <AlertDialog>
      <AlertDialogTrigger
        type="button"
        className={buttonVariants({ variant: "outline" })}
        aria-label={`Delete ${name}`}
      >
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this draft?</AlertDialogTitle>
          <AlertDialogDescription>
            <span className="font-medium break-all text-foreground">{name}</span> will be removed.
            The same English URL can be entered again.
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
