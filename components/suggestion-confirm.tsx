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

export function SuggestionConfirm({
  label,
  title,
  description,
  confirm,
  action,
  job,
  claimId = "",
  variant = "outline",
}: {
  label: string;
  title: string;
  description: string;
  confirm: string;
  action: (formData: FormData) => void | Promise<void>;
  job: string;
  claimId?: string;
  variant?: "outline" | "default";
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger type="button" className={buttonVariants({ variant })}>
        {label}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <form action={action} className="grid grid-cols-2 gap-2">
            <AlertDialogCancel type="button" className="w-full">
              Cancel
            </AlertDialogCancel>
            <input type="hidden" name="job" value={job} />
            {claimId ? <input type="hidden" name="claim_id" value={claimId} /> : null}
            <Button type="submit" className="w-full">
              {confirm}
            </Button>
          </form>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
