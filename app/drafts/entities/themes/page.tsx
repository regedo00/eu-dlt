import { EntityThemeCatalog } from "@/components/entity-theme-catalog";
import { ConsoleFrame } from "@/components/console-frame";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth";
import { entityQueueHref } from "@/lib/load-entities";
import { THEMES_NOT_READY, loadThemeCatalog } from "@/lib/load-entity-themes";

export default async function ThemeCatalogPage() {
  const { role } = await requireAdmin();
  const catalog = await loadThemeCatalog();
  return (
    <ConsoleFrame role={role} wide>
      <div>
        <Button nativeButton={false} variant="link" className="h-auto px-0" render={<a href="/drafts/entities" />}>
          Entities
        </Button>
      </div>
      <div className="grid gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">Themes</h1>
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          Themes describe an entity. Node colours stay by kind.
        </p>
        {catalog.unavailable ? null : (
          <p className="text-sm">
            <a className="underline-offset-4 hover:underline" href={entityQueueHref("untagged")}>
              Entities without a theme: {catalog.untagged}
            </a>
          </p>
        )}
      </div>
      {catalog.unavailable ? <Notice tone="error">{THEMES_NOT_READY}</Notice> : null}
      {catalog.error ? <Notice tone="error">{catalog.error}</Notice> : null}
      {catalog.unavailable ? null : <EntityThemeCatalog groups={catalog.groups} />}
    </ConsoleFrame>
  );
}
