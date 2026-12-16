import { ConfirmedEdit } from "@/components/confirmed-edit";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EntityStatusBadge } from "@/components/entity-status-badge";
import { entityKindOptions, type EditState } from "@/lib/confirmed-edit";
import { ENTITY_DESCRIPTION_HINT, ENTITY_DESCRIPTION_LIMIT, isOpenEntity } from "@/lib/entity-review";
import type { ConfirmedEntityRow, ConfirmedSourceRow } from "@/lib/load-confirmed";

function shown(value: string): string {
  return value === "" ? "Not set" : value;
}

export function ConfirmedEntityTable({
  rows,
  editAction,
}: {
  rows: ConfirmedEntityRow[];
  editAction: (state: EditState, formData: FormData) => Promise<EditState>;
}) {
  return (
    <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <Table className="min-w-[48rem]">
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Kind</TableHead>
            <TableHead>Description</TableHead>
            <TableHead>Edit</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="whitespace-normal">
                {isOpenEntity(row.reviewStatus) ? (
                  <a className="font-medium underline-offset-4 hover:underline" href={`/drafts/entities/${row.id}`}>
                    {row.name}
                  </a>
                ) : (
                  <p className="font-medium">{row.name}</p>
                )}
                {row.shortId ? (
                  <p className="text-xs text-muted-foreground">{row.shortId}</p>
                ) : null}
                {row.themes.length > 0 ? (
                  <p className="mt-1 flex flex-wrap gap-1">
                    {row.themes.map((theme) => (
                      <span
                        key={theme}
                        className="inline-flex max-w-full items-center rounded-full border border-border px-1.5 py-0.5 text-[11px] break-words"
                      >
                        {theme}
                      </span>
                    ))}
                  </p>
                ) : null}
                <a
                  className="mt-1 inline-block text-xs underline-offset-4 hover:underline"
                  href={`/drafts/entities/${row.id}#themes`}
                >
                  Edit themes
                </a>
              </TableCell>
              <TableCell className="whitespace-normal">
                <EntityStatusBadge status={row.reviewStatus} />
              </TableCell>
              <TableCell className="whitespace-normal">{row.kind}</TableCell>
              <TableCell className="whitespace-normal">{shown(row.description)}</TableCell>
              <TableCell className="whitespace-normal align-top">
                <ConfirmedEdit
                  label={row.name}
                  rowId={row.id}
                  action={editAction}
                  hidden={{ entity_id: row.id }}
                  fields={[
                    { name: "name", label: "Name", value: row.name },
                    { name: "kind", label: "Kind", value: row.kind, options: entityKindOptions(row.kind) },
                    {
                      name: "description",
                      label: "Description",
                      value: row.description,
                      long: true,
                      limit: ENTITY_DESCRIPTION_LIMIT,
                      hint: ENTITY_DESCRIPTION_HINT,
                    },
                  ]}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function ConfirmedSourceTable({
  rows,
  editAction,
}: {
  rows: ConfirmedSourceRow[];
  editAction: (state: EditState, formData: FormData) => Promise<EditState>;
}) {
  return (
    <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <Table className="min-w-[64rem]">
        <TableHeader>
          <TableRow>
            <TableHead>Title</TableHead>
            <TableHead>Publisher</TableHead>
            <TableHead>Jurisdiction</TableHead>
            <TableHead>Source type</TableHead>
            <TableHead>URL</TableHead>
            <TableHead>Edit</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="whitespace-normal">{shown(row.title)}</TableCell>
              <TableCell className="whitespace-normal">{shown(row.publisher)}</TableCell>
              <TableCell className="whitespace-normal">{shown(row.jurisdiction)}</TableCell>
              <TableCell className="whitespace-normal">{shown(row.sourceType)}</TableCell>
              <TableCell className="whitespace-normal">
                {row.url ? (
                  <a
                    href={row.url}
                    className="font-mono text-xs break-all text-primary underline-offset-4 hover:underline"
                    rel="noreferrer"
                    target="_blank"
                  >
                    {row.url}
                  </a>
                ) : (
                  <span className="text-muted-foreground">Not set</span>
                )}
              </TableCell>
              <TableCell className="whitespace-normal align-top">
                <ConfirmedEdit
                  label={row.title || row.url || "Source"}
                  rowId={row.id}
                  action={editAction}
                  hidden={{ source_id: row.id }}
                  fields={[
                    { name: "publisher", label: "Publisher", value: row.publisher },
                    { name: "title", label: "Title", value: row.title },
                    { name: "jurisdiction", label: "Jurisdiction", value: row.jurisdiction },
                    { name: "source_type", label: "Source type", value: row.sourceType },
                  ]}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
