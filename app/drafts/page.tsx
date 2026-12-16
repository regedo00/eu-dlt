import { ClaimFilters } from "@/components/claim-filters";
import { DraftGroups } from "@/components/draft-groups";
import { ConsoleFrame } from "@/components/console-frame";
import { Notice } from "@/components/notice";
import { SuggestionConfirm } from "@/components/suggestion-confirm";
import { SuggestionTable } from "@/components/suggestion-table";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { requireAdmin } from "@/lib/auth";
import { applyListFilters, parseListFilters, type ListQuery } from "@/lib/claim-list";
import { groupBySource } from "@/lib/claim-rows";
import { approveGroupNotice } from "@/lib/draft-visit";
import { loadClaimsOnSources, loadDrafts } from "@/lib/load-drafts";
import { countEntitiesToReview } from "@/lib/load-entities";
import { loadSuggestionRows } from "@/lib/load-suggestions";
import {
  filterSuggestions,
  parseSuggestionJob,
  suggestionJobLabel,
  suggestionsPath,
  SUGGESTION_JOBS,
  GATEWAY_NOTICES,
} from "@/lib/maintenance";
import { deleteDraft } from "./actions";
import {
  acceptFilteredSuggestions,
  acceptSuggestion,
  dismissSuggestion,
  runSuggestions,
} from "./suggestion-actions";

const notices: Record<string, { tone: "ok" | "error"; text: string }> = {
  deleted: {
    tone: "ok",
    text: "The draft was deleted. The same English URL can be entered again.",
  },
  "deleted-kept": {
    tone: "ok",
    text: "The draft was deleted. The source stays because other claims use it.",
  },
  "delete-failed": { tone: "error", text: "The draft was not deleted." },
  "suggestions-ran": { tone: "ok", text: "Suggestions were saved." },
  "suggestions-none": { tone: "ok", text: "No new suggestions were saved." },
  "suggestions-failed": { tone: "error", text: "The model was not run. Nothing was saved." },
  "suggestions-shape": {
    tone: "error",
    text: "The model did not return suggestions. Nothing was saved.",
  },
  "suggestions-partial": { tone: "error", text: "A suggestion was not saved." },
  "suggestions-key": {
    tone: "error",
    text: "AI_GATEWAY_API_KEY is not set. Nothing was saved.",
  },
  ...Object.fromEntries(
    Object.entries(GATEWAY_NOTICES).map(([code, text]) => [code, { tone: "error" as const, text }]),
  ),
  "suggestion-accepted": { tone: "ok", text: "The suggestion was accepted." },
  "suggestion-dismissed": { tone: "ok", text: "The suggestion was dismissed." },
  "suggestions-accepted": { tone: "ok", text: "The suggestions in this filter were accepted." },
  "suggestion-failed": { tone: "error", text: "The suggestion was not changed." },
};

function one(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value ?? "").trim();
}

export default async function DraftsPage({
  searchParams,
}: {
  searchParams: Promise<
    ListQuery & {
      notice?: string | string[];
      tab?: string | string[];
      job?: string | string[];
      source?: string | string[];
      left?: string | string[];
    }
  >;
}) {
  const { role } = await requireAdmin();
  const params = await searchParams;
  const noticeKey = one(params.notice);
  const left = Number(one(params.left));
  const notice =
    noticeKey === "approved-open" && Number.isInteger(left) && left > 0
      ? { tone: "ok" as const, text: approveGroupNotice(left) }
      : notices[noticeKey];
  const suggestionsTab = one(params.tab) === "suggestions";
  const job = parseSuggestionJob(one(params.job));
  const filters = parseListFilters(params);
  const drafts = suggestionsTab ? null : await loadDrafts();
  const entityCount = suggestionsTab ? 0 : await countEntitiesToReview();
  const suggestions = suggestionsTab ? await loadSuggestionRows() : null;
  const rows = drafts ? applyListFilters(drafts.rows, filters) : [];
  const sourceIds = rows.flatMap((row) => row.sources.map((source) => source.id));
  const related = rows.length === 0 ? [] : await loadClaimsOnSources(sourceIds);
  const approved = related.filter((row) => row.reviewStatus === "approved");
  const groups = groupBySource([...rows, ...approved]);
  const suggestionRows = suggestions ? filterSuggestions(suggestions.rows, job) : [];
  const filterLabel = suggestionJobLabel(job);
  return (
    <ConsoleFrame role={role} wide>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">Draft claims</h1>
          <p className="max-w-prose text-sm leading-6 text-muted-foreground">
            {suggestionsTab
              ? "Suggestions are proposals. Accept applies one change. Dismiss leaves the data. Run now asks the model. It does not approve a row."
              : "Open drafts from the weekly search and from a hot article. Approval checks the source, then the claim."}
          </p>
          {suggestionsTab ? null : (
            <p className="text-sm">
              <a className="underline-offset-4 hover:underline" href="/drafts/entities">
                {entityCount} {entityCount === 1 ? "entity" : "entities"} to review
              </a>
            </p>
          )}
        </div>
        {suggestionsTab ? null : (
          <Button nativeButton={false} variant="outline" render={<a href="/drafts/new" />}>
            Add a hot article
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          nativeButton={false}
          variant={suggestionsTab ? "ghost" : "secondary"}
          render={<a href="/drafts" aria-current={suggestionsTab ? undefined : "page"} />}
        >
          Drafts
        </Button>
        <Button
          nativeButton={false}
          variant={suggestionsTab ? "secondary" : "ghost"}
          render={
            <a href="/drafts?tab=suggestions" aria-current={suggestionsTab ? "page" : undefined} />
          }
        >
          Suggestions
        </Button>
      </div>
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      {suggestionsTab ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <SuggestionConfirm
              label="Run now"
              title="Run the model now?"
              description="The model only writes suggestions. Nothing in the register changes until you accept."
              confirm="Run now"
              action={runSuggestions}
              job={job}
            />
            {suggestionRows.length > 0 ? (
              <SuggestionConfirm
                label={job === "" ? "Accept all" : `Accept all ${filterLabel}`}
                title={
                  job === ""
                    ? "Accept every open suggestion?"
                    : `Accept every ${filterLabel} suggestion?`
                }
                description="This applies the suggestions in the current filter. Other filters are left open."
                confirm="Accept"
                action={acceptFilteredSuggestions}
                job={job}
              />
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              nativeButton={false}
              variant={job === "" ? "secondary" : "outline"}
              render={<a href={suggestionsPath("")} />}
            >
              All
            </Button>
            {SUGGESTION_JOBS.map((value) => (
              <Button
                key={value}
                nativeButton={false}
                variant={job === value ? "secondary" : "outline"}
                render={<a href={suggestionsPath(value)} />}
              >
                {suggestionJobLabel(value)}
              </Button>
            ))}
          </div>
          {suggestions?.error ? (
            <Notice tone="error">{suggestions.error}</Notice>
          ) : suggestionRows.length === 0 ? (
            <Empty className="border border-solid bg-card">
              <EmptyHeader>
                <EmptyTitle>No suggestions.</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <SuggestionTable
              rows={suggestionRows}
              job={job}
              acceptAction={acceptSuggestion}
              dismissAction={dismissSuggestion}
            />
          )}
        </>
      ) : (
        <>
          {drafts?.error ? <Notice tone="error">{drafts.error}</Notice> : (
            <>
              <ClaimFilters action="/drafts" filters={filters} />
              <p className="text-sm text-muted-foreground">
                Dates are UTC. Source is the publisher of the page.
              </p>
              {drafts && drafts.rows.length === 0 ? (
                <Empty className="border border-solid bg-card">
                  <EmptyHeader>
                    <EmptyTitle>No open drafts.</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : rows.length === 0 ? (
                <Empty className="border border-solid bg-card">
                  <EmptyHeader>
                    <EmptyTitle>No drafts match these filters.</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                <DraftGroups groups={groups} deleteAction={deleteDraft} />
              )}
            </>
          )}
        </>
      )}
    </ConsoleFrame>
  );
}
