import { ConfirmedEdit } from "@/components/confirmed-edit";
import { DeleteDraftButton } from "@/components/delete-draft-button";
import { RejectClaimButton } from "@/components/reject-claim-button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { claimHeadline } from "@/lib/claim-headline";
import type { ClaimListRow } from "@/lib/claim-rows";
import { legalStateLabel, topicLabel } from "@/lib/console-labels";
import type { EditState } from "@/lib/confirmed-edit";
import { formatConsoleDate, sortHref, type ListFilters, type SortKey } from "@/lib/claim-list";
import { cn } from "@/lib/utils";

function SortHeader({
  label,
  sortKey,
  filters,
  base,
}: {
  label: string;
  sortKey: SortKey;
  filters: ListFilters;
  base: string;
}) {
  const active = filters.sort === sortKey;
  return (
    <TableHead>
      <a
        href={sortHref(base, filters, sortKey)}
        aria-current={active ? "true" : undefined}
        className={cn(
          "inline-flex items-center gap-1 underline-offset-4 hover:underline",
          active ? "font-medium text-foreground" : "font-normal text-muted-foreground",
        )}
      >
        {label}
        {active ? (filters.dir === "asc" ? " ↑" : " ↓") : ""}
      </a>
    </TableHead>
  );
}

export function ClaimTable({
  rows,
  filters,
  base,
  linkBase,
  showStatus,
  deleteAction,
  confirmDelete = false,
  editAction,
  parties = false,
}: {
  rows: ClaimListRow[];
  filters: ListFilters;
  base: string;
  linkBase: string;
  showStatus: boolean;
  deleteAction?: (formData: FormData) => void | Promise<void>;
  confirmDelete?: boolean;
  editAction?: (state: EditState, formData: FormData) => Promise<EditState>;
  parties?: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <Table className="min-w-[64rem]">
        <TableHeader>
          <TableRow>
            <TableHead>Title</TableHead>
            <TableHead>Source</TableHead>
            <SortHeader label="Created" sortKey="created" filters={filters} base={base} />
            <SortHeader label="Last verified" sortKey="verified" filters={filters} base={base} />
            {showStatus ? <TableHead>Status</TableHead> : null}
            <SortHeader label="Legal state" sortKey="legal" filters={filters} base={base} />
            <SortHeader label="Relation" sortKey="relation" filters={filters} base={base} />
            <SortHeader label="Weekly topic" sortKey="topic" filters={filters} base={base} />
            {editAction ? <TableHead>Edit</TableHead> : null}
            {deleteAction ? <TableHead>Delete</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const headline = claimHeadline(row.fromName, row.relation, row.toName);
            const title = parties ? headline : row.title || "Untitled";
            return (
            <TableRow key={row.claimId}>
              <TableCell className="whitespace-normal">
                <a
                  href={`${linkBase}/${row.claimId}`}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {title}
                </a>
              </TableCell>
              <TableCell className="whitespace-normal">
                {parties ? (
                  <>
                    <p>{row.title || row.publisher || "Not set"}</p>
                    {row.title !== "" && row.publisher !== "" && row.title !== row.publisher ? (
                      <p className="text-xs text-muted-foreground">{row.publisher}</p>
                    ) : null}
                  </>
                ) : (
                  row.publisher
                )}
              </TableCell>
              <TableCell className="tabular-nums">
                {formatConsoleDate(row.createdAt) || "—"}
              </TableCell>
              <TableCell className="tabular-nums">
                {row.lastVerifiedAt ? formatConsoleDate(row.lastVerifiedAt) : "Not verified"}
              </TableCell>
              {showStatus ? (
                <TableCell>
                  <Badge variant="secondary">{row.reviewStatus}</Badge>
                </TableCell>
              ) : null}
              <TableCell>
                {row.legalState ? (
                  <Badge variant="outline">{legalStateLabel(row.legalState)}</Badge>
                ) : (
                  <span className="text-muted-foreground">Not set</span>
                )}
              </TableCell>
              <TableCell className="whitespace-normal">
                {row.relation || <span className="text-muted-foreground">Not set</span>}
              </TableCell>
              <TableCell className="whitespace-normal">
                <Badge variant="outline">{topicLabel(row.topic)}</Badge>
              </TableCell>
              {editAction ? (
                <TableCell className="whitespace-normal align-top">
                  <ConfirmedEdit
                    label={title}
                    rowId={row.claimId}
                    action={editAction}
                    hidden={{ claim_id: row.claimId }}
                    fields={[{ name: "relation", label: "Relation", value: row.relation }]}
                  />
                </TableCell>
              ) : null}
              {deleteAction ? (
                <TableCell>
                  {confirmDelete ? (
                    <DeleteDraftButton
                      claimId={row.claimId}
                      title={row.title}
                      url={row.sourceUrl}
                      action={deleteAction}
                    />
                  ) : (
                    <RejectClaimButton claimId={row.claimId} label={title} action={deleteAction} />
                  )}
                </TableCell>
              ) : null}
            </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
