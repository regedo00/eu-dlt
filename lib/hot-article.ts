import {
  draftFromContent,
  kindStoreError,
  missingRequired,
  requiredFieldError,
  unmappedKinds,
  type TaskProcessor,
} from "./categorize-task";
import { draftInsert, type DraftInsert } from "./draft-insert";
import { redactSecret } from "./parallel-task";
import { sourceUrlProblem } from "./urls";

export type FilledDraft = {
  claimId: string;
  url: string;
  relation: string;
  legalState: string;
  body: string;
  locator: string;
  reviewStatus: "draft";
  duplicated: boolean;
};

export type HotArticleResult =
  | { ok: true; draft: FilledDraft }
  | { ok: false; error: string; href?: string };

export type StoredSource =
  | { kind: "none" }
  | { kind: "error"; error: string }
  | { kind: "approved"; claimId: string }
  | { kind: "draft"; claimId: string }
  | { kind: "stored" };

export const CONFIRMED_URL_ERROR = "This URL is already confirmed.";
export const OPEN_URL_ERROR = "This URL already has an open draft.";
export const STORED_URL_ERROR = "This URL is already stored. Nothing was saved.";

type StoredClaim = { id?: string; review_status?: string };

type StoredLink = { claims?: StoredClaim | StoredClaim[] | null };

export type StoredSourceRow = {
  review_status?: string;
  claim_sources?: StoredLink | StoredLink[] | null;
};

function claimIdFor(row: StoredSourceRow, preferred: readonly string[]): string {
  const claims: StoredClaim[] = [];
  for (const link of asList(row.claim_sources)) {
    claims.push(...asList(link.claims));
  }
  for (const status of preferred) {
    const match = claims.find(
      (claim) => claim.review_status === status && typeof claim.id === "string" && claim.id !== "",
    );
    if (match?.id) return match.id;
  }
  const any = claims.find(
    (claim) =>
      claim.review_status !== "rejected" && typeof claim.id === "string" && claim.id !== "",
  );
  return any?.id ?? "";
}

export function pickStoredSource(rows: readonly StoredSourceRow[]): StoredSource {
  const live = rows.filter((row) => row.review_status !== undefined && row.review_status !== "rejected");
  const approved = live.find((row) => row.review_status === "approved");
  const open = live.find(
    (row) => row.review_status === "draft" || row.review_status === "needs_review",
  );
  const chosen = approved ?? open;
  if (!chosen) return { kind: "none" };
  if (chosen.review_status === "approved") {
    const claimId = claimIdFor(chosen, ["approved", "draft", "needs_review"]);
    return claimId === "" ? { kind: "stored" } : { kind: "approved", claimId };
  }
  const claimId = claimIdFor(chosen, ["draft", "needs_review", "approved"]);
  return claimId === "" ? { kind: "stored" } : { kind: "draft", claimId };
}

export function storedSourceStop(match: StoredSource): { error: string; href: string } | null {
  if (match.kind === "none") return null;
  if (match.kind === "error") return { error: match.error, href: "" };
  if (match.kind === "approved") {
    return { error: CONFIRMED_URL_ERROR, href: `/confirmed/${match.claimId}` };
  }
  if (match.kind === "draft") {
    return { error: OPEN_URL_ERROR, href: `/drafts/${match.claimId}` };
  }
  return { error: STORED_URL_ERROR, href: "" };
}

export function storedMessageStop(message: string): { error: string; href: string } | null {
  const confirmed = message.match(/Open (\/confirmed\/[0-9a-f-]{36})/i);
  if (confirmed?.[1]) return { error: CONFIRMED_URL_ERROR, href: confirmed[1] };
  const draft = message.match(/Open (\/drafts\/[0-9a-f-]{36})/i);
  if (draft?.[1]) return { error: OPEN_URL_ERROR, href: draft[1] };
  if (message.startsWith("This URL is already stored.")) {
    return { error: STORED_URL_ERROR, href: "" };
  }
  return null;
}

// Longer than the Parallel budget in lib/parallel-task.ts, shorter than the
// 300s page limit. If the function is killed and the browser fetch never
// settles, the form still leaves "Reading the page."
export const HOT_ARTICLE_WAIT_MS = 260_000;

export const HOT_ARTICLE_SLOW_ERROR =
  "The page was not categorized. The read took too long. Try the URL again.";

export const HOT_ARTICLE_DROPPED_ERROR =
  "The page was not categorized. The read did not finish. Try the URL again.";

export function settleHotArticle(
  work: Promise<HotArticleResult>,
  waitMs = HOT_ARTICLE_WAIT_MS,
): Promise<HotArticleResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<HotArticleResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, error: HOT_ARTICLE_SLOW_ERROR }), waitMs);
  });
  return Promise.race([work, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export type OpenDraftLookup =
  | { kind: "none" }
  | { kind: "blocked" }
  | { kind: "error"; error: string }
  | { kind: "draft"; draft: FilledDraft };

type ClaimEmbed = {
  id?: string;
  relation_label?: string | null;
  legal_state?: string | null;
  body?: string | null;
  review_status?: string;
};

type LinkEmbed = {
  quote_or_locator?: string | null;
  claims?: ClaimEmbed | ClaimEmbed[] | null;
};

export type OpenSourceRow = {
  url?: string;
  review_status?: string;
  claim_sources?: LinkEmbed | LinkEmbed[] | null;
};

type InsertResult = { claimId: string } | { existing: FilledDraft } | { error: string };

function asList<T>(value: T | T[] | null | undefined): T[] {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

export function pickOpenDraft(rows: OpenSourceRow[], url: string): OpenDraftLookup {
  const open = rows.filter(
    (row) => row.review_status === "draft" || row.review_status === "needs_review",
  );
  if (open.length === 0) return { kind: "none" };
  for (const source of open) {
    for (const link of asList(source.claim_sources)) {
      const locator = typeof link.quote_or_locator === "string" ? link.quote_or_locator.trim() : "";
      for (const claim of asList(link.claims)) {
        const relation = typeof claim.relation_label === "string" ? claim.relation_label.trim() : "";
        const legalState = typeof claim.legal_state === "string" ? claim.legal_state.trim() : "";
        const body = typeof claim.body === "string" ? claim.body.trim() : "";
        if (
          claim.review_status === "draft" &&
          typeof claim.id === "string" &&
          claim.id !== "" &&
          relation !== "" &&
          legalState !== "" &&
          body !== "" &&
          locator !== ""
        ) {
          return {
            kind: "draft",
            draft: {
              claimId: claim.id,
              url: typeof source.url === "string" && source.url !== "" ? source.url : url,
              relation,
              legalState,
              body,
              locator,
              reviewStatus: "draft",
              duplicated: true,
            },
          };
        }
      }
    }
  }
  return { kind: "blocked" };
}

function failureText(error: unknown, apiKey: string): string {
  const message = error instanceof Error && error.message.trim() !== ""
    ? error.message.trim()
    : "The page was not categorized.";
  const redacted = redactSecret(message, apiKey).slice(0, 500);
  if (redacted === "task-timeout") return HOT_ARTICLE_SLOW_ERROR;
  if (redacted === "task-network") return HOT_ARTICLE_DROPPED_ERROR;
  return `The page was not categorized. ${redacted}`;
}

export async function categorizeAndSaveHotArticle(input: {
  url: string;
  apiKey: string | null | undefined;
  complete: (processor: TaskProcessor, url: string) => Promise<unknown>;
  findExisting: (url: string) => Promise<OpenDraftLookup>;
  insert: (draft: Exclude<DraftInsert, { error: string }>) => Promise<InsertResult>;
}): Promise<HotArticleResult> {
  const url = input.url.trim();
  const problem = sourceUrlProblem(url);
  if (problem) return { ok: false, error: problem };

  const existing = await input.findExisting(url);
  if (existing.kind === "error") return { ok: false, error: existing.error };
  if (existing.kind === "blocked") return { ok: false, error: "This URL already has an open draft." };
  if (existing.kind === "draft") return { ok: true, draft: existing.draft };

  const apiKey = typeof input.apiKey === "string" ? input.apiKey : "";
  if (apiKey.trim() === "") return { ok: false, error: "PARALLEL_API_KEY is not set." };

  let content: unknown;
  try {
    content = await input.complete("base", url);
  } catch (error) {
    return { ok: false, error: failureText(error, apiKey) };
  }

  if (missingRequired(content).length > 0 || unmappedKinds(content).length > 0) {
    try {
      content = await input.complete("core", url);
    } catch (error) {
      return { ok: false, error: failureText(error, apiKey) };
    }
    const missing = missingRequired(content);
    if (missing.length > 0) {
      return { ok: false, error: requiredFieldError(missing) };
    }
    const unmapped = unmappedKinds(content);
    if (unmapped.length > 0) {
      return { ok: false, error: kindStoreError(unmapped) };
    }
  }

  let draft: ReturnType<typeof draftFromContent>;
  try {
    draft = draftFromContent(content);
  } catch {
    return { ok: false, error: "A required field is still missing. The draft was not saved." };
  }

  const packed = draftInsert({
    url,
    title: draft.sourceTitle,
    relation: draft.relation,
    legalState: draft.legalState,
    body: draft.body,
    locator: draft.locator,
    entityName: draft.entityAName,
    entityKind: draft.entityAKind,
    otherEntityName: draft.entityBName,
    otherEntityKind: draft.entityBKind,
  });
  if ("error" in packed) return { ok: false, error: packed.error };

  const written = await input.insert(packed);
  if ("error" in written) return { ok: false, error: written.error };
  if ("existing" in written) return { ok: true, draft: written.existing };
  return {
    ok: true,
    draft: {
      claimId: written.claimId,
      url,
      relation: packed.args.p_relation,
      legalState: packed.args.p_legal_state,
      body: packed.args.p_body,
      locator: packed.args.p_locator,
      reviewStatus: "draft",
      duplicated: false,
    },
  };
}
