"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RotateCw, TriangleAlert } from "lucide-react";
import { useMessages } from "@/components/messages-provider";
import { fill } from "@/lib/messages";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  const copy = useMessages();

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Empty className="max-w-md flex-none">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <TriangleAlert />
          </EmptyMedia>
          <EmptyTitle role="alert">{copy.errors.pageTitle}</EmptyTitle>
          <EmptyDescription>
            {copy.errors.pageBody}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            disabled={retrying}
            onClick={() =>
              // refresh() refetches the server components; reset() clears the boundary.
              startRetry(() => {
                router.refresh();
                reset();
              })
            }
          >
            <RotateCw className={retrying ? "animate-spin" : undefined} />
            {retrying ? copy.errors.retrying : copy.errors.retry}
          </Button>
          {error.digest ? (
            <p className="text-xs text-muted-foreground">{fill(copy.errors.reference, { digest: error.digest })}</p>
          ) : null}
        </EmptyContent>
      </Empty>
    </main>
  );
}
