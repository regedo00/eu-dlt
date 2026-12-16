import { ConsoleFrame } from "@/components/console-frame";
import { DraftEditor } from "@/components/draft-editor";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth";
import { loadAttachCandidates, loadClaimsOnSources, loadDraft } from "@/lib/load-drafts";

export default async function DraftPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { role } = await requireAdmin();
  const { id } = await params;
  const draft = await loadDraft(id);
  const candidates = draft.row ? await loadAttachCandidates(draft.row) : [];
  const sourceIds = draft.row?.sources.map((source) => source.id) ?? [];
  const related = draft.row ? await loadClaimsOnSources(sourceIds) : [];
  const siblings = related
    .filter((row) => row.claimId !== draft.row?.claimId)
    .map((row) => ({
      claimId: row.claimId,
      reviewStatus: row.reviewStatus,
      fromName: row.fromName,
      relation: row.relation,
      toName: row.toName,
    }));
  const sharedCount = related.length;
  return (
    <ConsoleFrame role={role} wide>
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
      {draft.row ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight text-balance break-words">
            {draft.row.title || "Untitled"}
          </h1>
          <DraftEditor
            key={draft.row.sources.map((source) => source.contentHash).join(",")}
            row={draft.row}
            candidates={candidates}
            siblings={siblings}
            sharedCount={sharedCount}
          />
        </>
      ) : draft.confirmedHref ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Draft</h1>
          <p className="text-sm text-muted-foreground">This claim is confirmed.</p>
          <Button
            nativeButton={false}
            variant="link"
            className="h-auto px-0"
            render={<a href={draft.confirmedHref} />}
          >
            Open confirmed claim
          </Button>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Draft</h1>
          <Notice tone="error">{draft.error}</Notice>
        </>
      )}
    </ConsoleFrame>
  );
}
