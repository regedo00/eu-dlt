import { CopyUrlButton } from "@/components/copy-url-button";
import { Readout } from "@/components/readout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { submissionTime, type SubmissionFilters, type SubmissionRow } from "@/lib/submissions";

type Action = (formData: FormData) => void | Promise<void>;

const KIND_LABEL = { source_suggestion: "Source suggestion", claim_flag: "Claim flag" } as const;

// Every value here was typed by a stranger. It is shown as text, and only an
// https URL becomes a link.
export function SubmissionList({
  rows,
  filters,
  reviewAction,
  dismissAction,
}: {
  rows: SubmissionRow[];
  filters: SubmissionFilters;
  reviewAction: Action;
  dismissAction: Action;
}) {
  return (
    <ul className="grid gap-3">
      {rows.map((row) => (
        <li key={row.id} className="grid min-w-0 gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-medium">{KIND_LABEL[row.kind]}</h2>
            <Badge variant={row.status === "pending" ? "default" : "secondary"}>{row.status}</Badge>
            <p className="ml-auto text-xs text-muted-foreground tabular-nums">{submissionTime(row.createdAt)}</p>
          </div>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {row.sourceUrl !== "" ? (
              <div className="min-w-0 sm:col-span-2">
                <Readout label={row.kind === "claim_flag" ? "Suggested source" : "Source"}>
                  <a
                    href={row.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all text-primary underline underline-offset-4"
                  >
                    {row.sourceUrl}
                  </a>
                </Readout>
              </div>
            ) : null}
            {row.kind === "claim_flag" ? (
              <div className="min-w-0 sm:col-span-2">
                <Readout label="Claim">
                  {row.claimId !== "" ? (
                    <a href={`/confirmed/${row.claimId}`} className="text-primary underline underline-offset-4">
                      {row.claimText || "Open the claim"}
                    </a>
                  ) : (
                    "The claim was deleted."
                  )}
                </Readout>
              </div>
            ) : null}
            {row.note !== "" ? (
              <div className="min-w-0 sm:col-span-2">
                <Readout label="Note">
                  <span className="whitespace-pre-wrap">{row.note}</span>
                </Readout>
              </div>
            ) : null}
            {row.entityHint !== "" ? <Readout label="Entity or topic">{row.entityHint}</Readout> : null}
            {row.pagePath !== "" ? <Readout label="Sent from">{row.pagePath}</Readout> : null}
            {row.reviewedAt !== "" ? <Readout label="Handled">{submissionTime(row.reviewedAt)}</Readout> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {row.sourceUrl !== "" ? <CopyUrlButton url={row.sourceUrl} /> : null}
            {row.kind === "source_suggestion" ? (
              <Button nativeButton={false} variant="outline" render={<a href="/drafts/new" />}>
                New draft
              </Button>
            ) : null}
            {row.status === "pending" ? (
              <>
                <ReviewButton row={row} filters={filters} action={reviewAction} label="Mark reviewed" primary />
                <ReviewButton row={row} filters={filters} action={dismissAction} label="Dismiss" />
              </>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function ReviewButton({
  row,
  filters,
  action,
  label,
  primary = false,
}: {
  row: SubmissionRow;
  filters: SubmissionFilters;
  action: Action;
  label: string;
  primary?: boolean;
}) {
  const subject = row.sourceUrl || row.claimText || KIND_LABEL[row.kind];
  return (
    <form action={action}>
      <input type="hidden" name="id" value={row.id} />
      <input type="hidden" name="status" value={filters.status} />
      <input type="hidden" name="kind" value={filters.kind} />
      <input type="hidden" name="page" value={filters.page} />
      <Button type="submit" variant={primary ? "default" : "ghost"} aria-label={`${label}: ${subject}`}>
        {label}
      </Button>
    </form>
  );
}
