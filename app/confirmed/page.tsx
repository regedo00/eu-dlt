import { ClaimFilters } from "@/components/claim-filters";
import { ClaimTable } from "@/components/claim-table";
import { ConfirmedEntityTable, ConfirmedSourceTable } from "@/components/confirmed-lists";
import { ConsoleFrame } from "@/components/console-frame";
import { Notice } from "@/components/notice";
import { SuggestionConfirm } from "@/components/suggestion-confirm";
import { SuggestionTable } from "@/components/suggestion-table";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { requireAdmin } from "@/lib/auth";
import { applyListFilters, listHref, parseListFilters, parsePage, slicePage, type ListQuery } from "@/lib/claim-list";
import { confirmedList } from "@/lib/confirmed-edit";
import {
  bulkAcceptSomeOldNotice,
  confirmedSuggestionJob,
  confirmedSuggestionsPath,
  filterConfirmedSuggestions,
} from "@/lib/confirmed-suggestions";
import { loadConfirmed } from "@/lib/load-claims";
import { loadConfirmedEntities, loadConfirmedSources } from "@/lib/load-confirmed";
import { loadConfirmedSuggestions } from "@/lib/load-confirmed-suggestions";
import { GATEWAY_NOTICES, suggestionJobLabel } from "@/lib/maintenance";
import { editConfirmedClaim, editConfirmedEntity, editConfirmedSource, rejectClaim } from "./actions";
import {
  acceptConfirmedSuggestion,
  acceptFilteredConfirmedSuggestions,
  dismissConfirmedSuggestion,
  runConfirmedRelationSuggestions,
} from "./suggestion-actions";

const notices: Record<string, { tone: "ok" | "error"; text: string }> = {
  saved: { tone: "ok", text: "Saved. The row stays confirmed." },
  rejected: {
    tone: "ok",
    text: "Marked rejected. The claim left this list and stays in the history.",
  },
  "reject-failed": { tone: "error", text: "The claim was not marked rejected." },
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
  "suggestion-old-version": {
    tone: "error",
    text: "This suggestion is for an old version of the claim, kept as history. Nothing was changed. Dismiss it, and run a suggestion from the current version.",
  },
  "suggestions-some-old": {
    tone: "ok",
    text: "N suggestions were accepted. M are for an old version of a claim and were left open. Dismiss them, and run a suggestion from the current version.",
  },
  "suggestion-not-current": {
    tone: "error",
    text: "That claim is not the current confirmed version. Nothing was run. Open the current version and run it there.",
  },
};

function one(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value ?? "").trim();
}

function noticeFor(
  key: string,
  accepted: string,
  left: string,
): { tone: "ok" | "error"; text: string } | undefined {
  const notice = notices[key];
  if (!notice) return undefined;
  if (key !== "suggestions-some-old") return notice;
  if (!/^\d+$/.test(accepted) || !/^\d+$/.test(left)) {
    return { tone: "error", text: notice.text };
  }
  return bulkAcceptSomeOldNotice(Number(accepted), Number(left));
}

export default async function ConfirmedPage({
  searchParams,
}: {
  searchParams: Promise<
    ListQuery & {
      notice?: string | string[];
      tab?: string | string[];
      job?: string | string[];
      page?: string | string[];
      accepted?: string | string[];
      left?: string | string[];
    }
  >;
}) {
  const { role } = await requireAdmin();
  const params = await searchParams;
  const noticeKey = one(params.notice);
  const notice = noticeFor(noticeKey, one(params.accepted), one(params.left));
  const suggestionsTab = one(params.tab) === "suggestions";
  const tab = suggestionsTab ? "suggestions" : confirmedList(one(params.tab));
  const job = confirmedSuggestionJob(one(params.job));
  const filters = parseListFilters(params);
  const confirmed = tab === "claims" ? await loadConfirmed() : null;
  const entities = tab === "entities" ? await loadConfirmedEntities() : null;
  const sources = tab === "sources" ? await loadConfirmedSources() : null;
  const suggestions = suggestionsTab ? await loadConfirmedSuggestions() : null;
  const filtered = confirmed ? applyListFilters(confirmed.rows, filters) : [];
  const claimPage = slicePage(filtered, parsePage(params.page));
  const rows = claimPage.rows;
  const suggestionRows = suggestions ? filterConfirmedSuggestions(suggestions.rows, job) : [];
  const filterLabel = suggestionJobLabel(job === "" ? "relation" : job);
  const intro = suggestionsTab
    ? "Suggestions are proposals for a confirmed relation. Accept writes that relation on the approved claim. Dismiss leaves the claim. Run now asks the model. It does not approve, reject, or delete a row."
    : tab === "entities"
      ? "Every entity on a confirmed claim. Edit changes the name, kind, and description."
      : tab === "sources"
        ? "Every approved source. Edit changes the publisher, title, jurisdiction, and source type. The source stays confirmed."
        : "Every approved claim. Open a row to read it. Edit changes the relation and the claim stays confirmed. Delete marks the claim rejected, so it leaves this list. The history stays.";
  const showHotArticle = tab === "claims";
  return (
    <ConsoleFrame role={role} wide>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">
            {tab === "entities" ? "Confirmed entities" : tab === "sources" ? "Confirmed sources" : "Confirmed claims"}
          </h1>
          <p className="max-w-prose text-sm leading-6 text-muted-foreground">{intro}</p>
        </div>
        {showHotArticle ? (
          <Button nativeButton={false} variant="outline" render={<a href="/drafts/new" />}>
            Add a hot article
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          nativeButton={false}
          variant={tab === "claims" ? "secondary" : "ghost"}
          render={<a href="/confirmed" aria-current={tab === "claims" ? "page" : undefined} />}
        >
          Claims
        </Button>
        <Button
          nativeButton={false}
          variant={tab === "entities" ? "secondary" : "ghost"}
          render={
            <a href="/confirmed?tab=entities" aria-current={tab === "entities" ? "page" : undefined} />
          }
        >
          Entities
        </Button>
        <Button
          nativeButton={false}
          variant={tab === "sources" ? "secondary" : "ghost"}
          render={
            <a href="/confirmed?tab=sources" aria-current={tab === "sources" ? "page" : undefined} />
          }
        >
          Sources
        </Button>
        <Button
          nativeButton={false}
          variant={suggestionsTab ? "secondary" : "ghost"}
          render={
            <a
              href="/confirmed?tab=suggestions"
              aria-current={suggestionsTab ? "page" : undefined}
            />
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
              description="The model only writes suggestions. Accept writes the relation on the confirmed claim."
              confirm="Run now"
              action={runConfirmedRelationSuggestions}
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
                action={acceptFilteredConfirmedSuggestions}
                job={job}
              />
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              nativeButton={false}
              variant={job === "" ? "secondary" : "outline"}
              render={<a href={confirmedSuggestionsPath("")} />}
            >
              All
            </Button>
            <Button
              nativeButton={false}
              variant={job === "relation" ? "secondary" : "outline"}
              render={<a href={confirmedSuggestionsPath("relation")} />}
            >
              Relation
            </Button>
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
              acceptAction={acceptConfirmedSuggestion}
              dismissAction={dismissConfirmedSuggestion}
            />
          )}
        </>
      ) : tab === "entities" ? (
        entities?.error ? (
          <Notice tone="error">{entities.error}</Notice>
        ) : entities && entities.rows.length === 0 ? (
          <Empty className="border border-solid bg-card">
            <EmptyHeader>
              <EmptyTitle>No confirmed entities.</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : entities ? (
          <ConfirmedEntityTable rows={entities.rows} editAction={editConfirmedEntity} />
        ) : null
      ) : tab === "sources" ? (
        sources?.error ? (
          <Notice tone="error">{sources.error}</Notice>
        ) : sources && sources.rows.length === 0 ? (
          <Empty className="border border-solid bg-card">
            <EmptyHeader>
              <EmptyTitle>No confirmed sources.</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : sources ? (
          <ConfirmedSourceTable rows={sources.rows} editAction={editConfirmedSource} />
        ) : null
      ) : confirmed?.error ? (
        <Notice tone="error">{confirmed.error}</Notice>
      ) : (
        <>
          <ClaimFilters action="/confirmed" filters={filters} search />
          <p className="text-sm text-muted-foreground">
            Dates are UTC. Source is the document title.
          </p>
          {confirmed && confirmed.rows.length === 0 ? (
            <Empty className="border border-solid bg-card">
              <EmptyHeader>
                <EmptyTitle>No confirmed claims.</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : filtered.length === 0 ? (
            <Empty className="border border-solid bg-card">
              <EmptyHeader>
                <EmptyTitle>No claims match these filters.</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              <ClaimTable
                rows={rows}
                filters={filters}
                base="/confirmed"
                linkBase="/confirmed"
                showStatus={false}
                deleteAction={rejectClaim}
                editAction={editConfirmedClaim}
                parties
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  {claimPage.from}–{claimPage.to} of {claimPage.total}
                </p>
                {claimPage.pages > 1 ? (
                  <div className="flex gap-2">
                    {claimPage.page > 1 ? (
                      <Button
                        nativeButton={false}
                        variant="outline"
                        render={<a href={listHref("/confirmed", filters, claimPage.page - 1)} />}
                      >
                        Previous
                      </Button>
                    ) : (
                      <Button variant="outline" disabled>
                        Previous
                      </Button>
                    )}
                    {claimPage.page < claimPage.pages ? (
                      <Button
                        nativeButton={false}
                        variant="outline"
                        render={<a href={listHref("/confirmed", filters, claimPage.page + 1)} />}
                      >
                        Next
                      </Button>
                    ) : (
                      <Button variant="outline" disabled>
                        Next
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>
            </>
          )}
        </>
      )}
    </ConsoleFrame>
  );
}
