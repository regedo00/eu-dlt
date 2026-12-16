import { LoaderCircle } from "lucide-react";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { messages } from "@/lib/messages";

export function PageLoading() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6" aria-busy="true">
      <Empty className="flex-none">
        <EmptyHeader>
          <EmptyMedia>
            <LoaderCircle className="size-6 animate-spin text-muted-foreground" aria-hidden />
          </EmptyMedia>
          <EmptyTitle role="status">{messages().loading.label}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    </main>
  );
}
