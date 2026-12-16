import type { Metadata } from "next";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from "@/components/ui/empty";
import { PublicShell } from "@/components/public-shell";
import { loadMapCached } from "@/lib/load-map";
import { messages } from "@/lib/messages";

export const metadata: Metadata = {
  title: messages().notFound.title,
};

export default async function NotFound() {
  const map = await loadMapCached();
  const copy = messages().notFound;
  return (
    <PublicShell entities={map.graph.nodes.length} links={map.graph.links.length}>
      <main className="flex flex-1 items-center justify-center p-6">
        <Empty className="max-w-md flex-none border-0 bg-transparent">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX />
            </EmptyMedia>
            <h1 className="font-display text-4xl leading-none">{copy.heading}</h1>
            <EmptyDescription>{copy.body}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button nativeButton={false} render={<a href="/map" />}>
              {copy.back}
            </Button>
          </EmptyContent>
        </Empty>
      </main>
    </PublicShell>
  );
}
