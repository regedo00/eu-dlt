import { ConsoleFrame } from "@/components/console-frame";
import { HotArticleForm } from "@/components/hot-article-form";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth";

// The page read and the model stay inside this limit. A read that runs past
// it is killed with no response, and the form never leaves "Reading the page."
export const maxDuration = 300;

export default async function NewDraftPage() {
  const { role } = await requireAdmin();
  return (
    <ConsoleFrame role={role}>
      <div>
        <Button
          nativeButton={false}
          variant="link"
          className="h-auto px-0"
          render={<a href="/drafts" />}
        >
          Drafts
        </Button>
      </div>
      <div className="grid gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">Hot article</h1>
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          Enter an English https URL. A suggestion can propose 1 to 3 claims from that
          page. Nothing is saved until you save them. The drafts are not approved.
        </p>
      </div>
      <HotArticleForm />
    </ConsoleFrame>
  );
}
