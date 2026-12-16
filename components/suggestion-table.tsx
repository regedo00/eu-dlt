import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { suggestionAction, suggestionDetail, type SuggestionView } from "@/lib/maintenance";

function SuggestionButtons({
  row,
  job,
  acceptAction,
  dismissAction,
}: {
  row: SuggestionView;
  job: string;
  acceptAction: (formData: FormData) => void | Promise<void>;
  dismissAction: (formData: FormData) => void | Promise<void>;
}) {
  const label = `${suggestionAction(row)}. ${suggestionDetail(row)}`;
  return (
    <div className="flex flex-wrap gap-2">
      <form action={acceptAction}>
        <input type="hidden" name="id" value={row.id} />
        <input type="hidden" name="job" value={job} />
        <Button type="submit" variant="outline" aria-label={`Accept ${label}`}>
          Accept
        </Button>
      </form>
      <form action={dismissAction}>
        <input type="hidden" name="id" value={row.id} />
        <input type="hidden" name="job" value={job} />
        <Button type="submit" variant="ghost" aria-label={`Dismiss ${label}`}>
          Dismiss
        </Button>
      </form>
    </div>
  );
}

function SuggestionCopy({ row }: { row: SuggestionView }) {
  return (
    <div className="grid gap-1">
      <p className="font-medium">{suggestionAction(row)}</p>
      <p className="text-sm">{suggestionDetail(row)}</p>
      <p className="text-sm text-muted-foreground">{row.reason}</p>
    </div>
  );
}

export function SuggestionTable({
  rows,
  job,
  acceptAction,
  dismissAction,
}: {
  rows: SuggestionView[];
  job: string;
  acceptAction: (formData: FormData) => void | Promise<void>;
  dismissAction: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <>
      <div className="grid gap-3 md:hidden">
        {rows.map((row) => (
          <article
            key={row.id}
            className="grid gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10"
          >
            <SuggestionCopy row={row} />
            <SuggestionButtons
              row={row}
              job={job}
              acceptAction={acceptAction}
              dismissAction={dismissAction}
            />
          </article>
        ))}
      </div>
      <div className="hidden overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Action</TableHead>
              <TableHead>Change</TableHead>
              <TableHead>Reason</TableHead>
              <TableHead>Review</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="whitespace-normal font-medium">
                  {suggestionAction(row)}
                </TableCell>
                <TableCell className="whitespace-normal">{suggestionDetail(row)}</TableCell>
                <TableCell className="whitespace-normal text-muted-foreground">
                  {row.reason}
                </TableCell>
                <TableCell>
                  <SuggestionButtons
                    row={row}
                    job={job}
                    acceptAction={acceptAction}
                    dismissAction={dismissAction}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
