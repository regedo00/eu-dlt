import { rejectClaim } from "@/app/confirmed/actions";
import { runConfirmedRelationSuggestionForClaim } from "@/app/confirmed/suggestion-actions";
import { RejectClaimButton } from "@/components/reject-claim-button";
import { SuggestionConfirm } from "@/components/suggestion-confirm";
import { Readout } from "@/components/readout";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { claimHeadline, pinpointReadout, showClaimAbstract } from "@/lib/claim-headline";
import { formatConsoleDate } from "@/lib/claim-list";
import { legalStateLabel, rightsClassLabel, topicLabel } from "@/lib/console-labels";
import type { ClaimListRow, ClaimSourceRow } from "@/lib/claim-rows";
import { NewVersionButton } from "@/components/new-version-button";
import type { ReplacedBy } from "@/lib/load-claims";

function SourceEntry({ source, label }: { source: ClaimSourceRow; label: string }) {
  const pinpoint = pinpointReadout(source.locator);
  return (
    <div className="grid gap-3 rounded-lg border p-3">
      <div className="text-sm font-medium">{label}</div>
      <Readout label="Publisher">{source.publisher}</Readout>
      <Readout label="Title">
        <a
          className="text-primary underline-offset-4 hover:underline"
          href={source.url}
          rel="noreferrer"
          target="_blank"
        >
          {source.title || source.url}
        </a>
        {source.title ? (
          <span className="block font-mono text-xs break-all text-muted-foreground">{source.url}</span>
        ) : null}
      </Readout>
      <Readout label="Publication date">{source.publicationDate || "Not set"}</Readout>
      {pinpoint ? <Readout label={pinpoint.label}>{pinpoint.text}</Readout> : null}
      <Readout label="Rights class">{rightsClassLabel(source.rightsClass) || "Not set"}</Readout>
    </div>
  );
}

export function ConfirmedClaim({
  row,
  replacedBy = null,
  openVersion = null,
}: {
  row: ClaimListRow;
  replacedBy?: ReplacedBy | null;
  openVersion?: { claimId: string; version: number } | null;
}) {
  const headline = claimHeadline(row.fromName, row.relation, row.toName);
  const count = row.sources.length;
  return (
    <Card>
      <CardContent className="grid gap-4">
        <Readout label="Created">{formatConsoleDate(row.createdAt) || "—"}</Readout>
        <Readout label="Last verified">
          {row.lastVerifiedAt ? formatConsoleDate(row.lastVerifiedAt) : "Not verified"}
        </Readout>
        <Readout label="Weekly topic">
          <Badge variant="outline">{topicLabel(row.topic)}</Badge>
        </Readout>
        <Readout label="Relation">{row.relation || "Not set"}</Readout>
        <Readout label="Legal state">
          {row.legalState ? <Badge variant="outline">{legalStateLabel(row.legalState)}</Badge> : "Not set"}
        </Readout>
        {showClaimAbstract(row.body, row.relation) ? <Readout label="Abstract">{row.body}</Readout> : null}
        <section className="grid gap-3" aria-label="Sources">
          <h2 className="text-sm font-semibold">{count === 1 ? "Source" : `Sources (${count})`}</h2>
          {row.sources.map((source, index) => (
            <SourceEntry
              key={source.id}
              source={source}
              label={source.shortId || (count === 1 ? "Source" : `Source ${index + 1}`)}
            />
          ))}
        </section>
        <details className="rounded-lg bg-muted px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">Technical details</summary>
          <div className="grid gap-3 pt-3">
            <Readout label="Version">{row.version}</Readout>
            {row.sources.map((source, index) => (
              <Readout
                key={source.id}
                label={`Content hash, ${source.shortId || (count === 1 ? "source" : `source ${index + 1}`)}`}
              >
                <span className="font-mono text-sm break-all">{source.contentHash || "Not set"}</span>
              </Readout>
            ))}
          </div>
        </details>
        {replacedBy ? null : (
          <>
            <NewVersionButton claimId={row.claimId} openVersion={openVersion} />
            <p className="text-sm leading-6 text-muted-foreground">
              Edit the relation from the confirmed list. The claim stays confirmed.
            </p>
            <p className="text-sm leading-6 text-muted-foreground">
              Suggest a relation asks the model about this claim only. The suggestion waits on the
              Suggestions tab until you accept or dismiss it.
            </p>
            <SuggestionConfirm
              label="Suggest a relation"
              title="Suggest a relation for this claim?"
              description="This sends this claim, with its two entities and current relation, to the model once. Nothing changes until you accept the suggestion."
              confirm="Run it"
              action={runConfirmedRelationSuggestionForClaim}
              job="relation"
              claimId={row.claimId}
            />
            <p className="text-sm leading-6 text-muted-foreground">
              Delete marks this claim rejected. The row stays in the history.
            </p>
            <RejectClaimButton claimId={row.claimId} label={headline} action={rejectClaim} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
