import { DeleteDraftButton } from "@/components/delete-draft-button";
import { Badge } from "@/components/ui/badge";
import { claimHeadline } from "@/lib/claim-headline";
import type { DraftSourceGroup } from "@/lib/claim-rows";
import { legalStateLabel } from "@/lib/console-labels";

export function DraftGroups({
  groups,
  deleteAction,
}: {
  groups: DraftSourceGroup[];
  deleteAction: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <div className="grid gap-6">
      {groups.map((group) => {
        const meta = [group.shortId, group.sourceStatus, group.origin].filter((part) => part !== "");
        const counts = [`${group.openCount} open claims`];
        if (group.approvedCount > 0) counts.push(`${group.approvedCount} already approved`);
        return (
          <section
            key={group.sourceId}
            id={`group-${group.sourceId}`}
            className="grid gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10"
          >
            <header className="grid gap-1">
              <h2 className="text-base font-semibold break-words">{group.title || "Untitled"}</h2>
              <a
                className="font-mono text-sm break-all text-primary underline-offset-4 hover:underline"
                href={group.url}
                rel="noreferrer"
                target="_blank"
              >
                {group.url}
              </a>
              <p className="text-sm text-muted-foreground">{meta.join(" · ")}</p>
              <p className="text-sm text-muted-foreground">{counts.join(" · ")}</p>
            </header>
            <ul className="grid gap-3">
              {group.claims.map((claim) => {
                const headline = claimHeadline(claim.fromName, claim.relation, claim.toName);
                return (
                  <li key={claim.claimId} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                    <div className="grid gap-1">
                      <a
                        href={`/drafts/${claim.claimId}`}
                        className="font-medium break-words text-primary underline-offset-4 hover:underline"
                      >
                        {headline}
                      </a>
                      <div className="flex flex-wrap gap-2">
                        {claim.legalState ? (
                          <Badge variant="outline">{legalStateLabel(claim.legalState)}</Badge>
                        ) : (
                          <span className="text-sm text-muted-foreground">No legal state</span>
                        )}
                        {claim.bodyAiSuggested ? <Badge variant="secondary">AI text</Badge> : null}
                        {claim.fromStatus === "draft" ||
                        claim.fromStatus === "needs_review" ||
                        claim.toStatus === "draft" ||
                        claim.toStatus === "needs_review" ? (
                          <Badge variant="outline">New entity</Badge>
                        ) : null}
                      </div>
                    </div>
                    <DeleteDraftButton
                      claimId={claim.claimId}
                      title={claim.title || headline}
                      url={claim.sourceUrl}
                      action={deleteAction}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
