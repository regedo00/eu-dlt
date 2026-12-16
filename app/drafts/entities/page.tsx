import { EntityQueue } from "@/components/entity-queue";
import { ConsoleFrame } from "@/components/console-frame";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { requireAdmin } from "@/lib/auth";
import { entityQueueHref, loadEntityQueue, parseEntityQueueFilter, type EntityQueueFilter } from "@/lib/load-entities";
import { THEMES_NOT_READY } from "@/lib/load-entity-themes";

const tabs: { id: EntityQueueFilter; label: string }[] = [
  { id: "review", label: "To review" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
];

function one(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value ?? "").trim();
}

export default async function EntityQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[]; filter?: string | string[] }>;
}) {
  const { role } = await requireAdmin();
  const params = await searchParams;
  const requested = one(params.filter) || one(params.status);
  const filter = parseEntityQueueFilter(requested);
  const queue = await loadEntityQueue(filter);
  return (
    <ConsoleFrame role={role} wide>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">Entities</h1>
          <p className="max-w-prose text-sm leading-6 text-muted-foreground">
            A new entity stays a draft until it is approved here, or with the claim that uses it.
            Only a complete entity can be ticked.
          </p>
        </div>
        <Button nativeButton={false} variant="outline" className="min-h-10" render={<a href="/drafts/entities/themes" />}>
          Themes
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <Button
            key={tab.id}
            nativeButton={false}
            variant={filter === tab.id ? "secondary" : "ghost"}
            render={<a href={entityQueueHref(tab.id)} />}
          >
            {tab.label}
          </Button>
        ))}
        <Button
          nativeButton={false}
          variant={filter === "untagged" ? "secondary" : "ghost"}
          render={<a href={entityQueueHref("untagged")} />}
        >
          No themes
        </Button>
      </div>
      {queue.themesUnavailable ? <Notice tone="error">{THEMES_NOT_READY}</Notice> : null}
      {queue.error ? <Notice tone="error">{queue.error}</Notice> : null}
      {queue.rows.length === 0 && queue.error === "" ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No entities in this list.</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <EntityQueue rows={queue.rows} />
      )}
    </ConsoleFrame>
  );
}
