import { ConsoleFrame } from "@/components/console-frame";
import { Notice } from "@/components/notice";
import { SubmissionList } from "@/components/submission-list";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { requireAdmin } from "@/lib/auth";
import { loadSubmissions } from "@/lib/load-submissions";
import { parseSubmissionFilters, SUBMISSION_PAGE_SIZE, submissionsHref, type SubmissionFilters } from "@/lib/submissions";
import { dismissSubmission, markSubmissionReviewed } from "./actions";

const NOTICES: Record<string, { tone: "ok" | "error"; text: string }> = {
  reviewed: { tone: "ok", text: "Marked reviewed." },
  dismissed: { tone: "ok", text: "Dismissed." },
  handled: { tone: "error", text: "That submission was already handled. Nothing was changed." },
  failed: { tone: "error", text: "The submission was not changed." },
};

const STATUS_TABS = [
  { value: "pending", label: "Pending" },
  { value: "reviewed", label: "Reviewed" },
  { value: "dismissed", label: "Dismissed" },
  { value: "all", label: "All" },
] as const;

const KIND_TABS = [
  { value: "all", label: "All kinds" },
  { value: "source_suggestion", label: "Source suggestions" },
  { value: "claim_flag", label: "Claim flags" },
] as const;

type Query = Partial<Record<"status" | "kind" | "page" | "notice", string | string[]>>;

function FilterLink({ filters, current, children }: { filters: SubmissionFilters; current: boolean; children: React.ReactNode }) {
  return (
    <Button
      nativeButton={false}
      variant={current ? "secondary" : "ghost"}
      render={<a href={submissionsHref(filters)} aria-current={current ? "true" : undefined} />}
    >
      {children}
    </Button>
  );
}

export default async function SubmissionsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const { role } = await requireAdmin();
  const params = await searchParams;
  const filters = parseSubmissionFilters(params);
  const notice = typeof params.notice === "string" ? NOTICES[params.notice] : undefined;
  const { rows, total, pending, error } = await loadSubmissions(filters);
  const pages = Math.ceil(total / SUBMISSION_PAGE_SIZE);
  const from = (filters.page - 1) * SUBMISSION_PAGE_SIZE;
  return (
    <ConsoleFrame role={role} wide>
      <div className="grid gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">Submissions</h1>
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          Sources and claim flags sent by readers. Nobody has checked this text or these links. Marking a row does not
          change a claim or a source.
        </p>
      </div>
      <div className="grid gap-2">
        <nav aria-label="Status" className="flex flex-wrap gap-2">
          {STATUS_TABS.map((tab) => (
            <FilterLink
              key={tab.value}
              filters={{ ...filters, status: tab.value, page: 1 }}
              current={filters.status === tab.value}
            >
              {tab.value === "pending" && error === "" ? `${tab.label} (${pending})` : tab.label}
            </FilterLink>
          ))}
        </nav>
        <nav aria-label="Kind" className="flex flex-wrap gap-2">
          {KIND_TABS.map((tab) => (
            <FilterLink
              key={tab.value}
              filters={{ ...filters, kind: tab.value, page: 1 }}
              current={filters.kind === tab.value}
            >
              {tab.label}
            </FilterLink>
          ))}
        </nav>
      </div>
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      {error !== "" ? (
        <Notice tone="error">{error}</Notice>
      ) : rows.length === 0 ? (
        <Empty className="border border-solid bg-card">
          <EmptyHeader>
            <EmptyTitle>{filters.page > 1 ? "Nothing on this page." : "No submissions here."}</EmptyTitle>
          </EmptyHeader>
          {filters.page > 1 ? (
            <Button nativeButton={false} variant="outline" render={<a href={submissionsHref({ ...filters, page: 1 })} />}>
              First page
            </Button>
          ) : null}
        </Empty>
      ) : (
        <>
          <SubmissionList
            rows={rows}
            filters={filters}
            reviewAction={markSubmissionReviewed}
            dismissAction={dismissSubmission}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground tabular-nums">
              {from + 1}–{from + rows.length} of {total}
            </p>
            <div className="flex gap-2">
              {filters.page > 1 ? (
                <Button
                  nativeButton={false}
                  variant="outline"
                  render={<a href={submissionsHref({ ...filters, page: filters.page - 1 })} />}
                >
                  Previous
                </Button>
              ) : null}
              {filters.page < pages ? (
                <Button
                  nativeButton={false}
                  variant="outline"
                  render={<a href={submissionsHref({ ...filters, page: filters.page + 1 })} />}
                >
                  Next
                </Button>
              ) : null}
            </div>
          </div>
        </>
      )}
    </ConsoleFrame>
  );
}
