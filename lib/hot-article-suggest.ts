import { LEGAL_STATES } from "./approval";
import {
  bodyIsExampleOnly,
  canonicalEntityKind,
  partyName,
  relationProblemIndexes,
  relationText,
  relationWordProblem,
  sentenceCount,
  titleText,
} from "./categorize-task";
import { draftClaimsInsert, type DraftClaimsInsert } from "./draft-insert";
import { defaultJurisdiction, stillMatches, type EntityMatch } from "./entity-match";
import type { FilledDraft, StoredSource } from "./hot-article";
import { storedSourceStop } from "./hot-article";
import {
  gatewayClientError,
  gatewayCompletion,
  messageContent,
  normalizeEntityName,
} from "./maintenance";
import { isPublicationDate, publicationDateText } from "./publication-date";
import type { GatewayPrompt } from "./prompts";
import { sourceUrlProblem } from "./urls";

export const SUGGEST_WAIT_MS = 150_000;

export const MODEL_SUGGESTION_ERROR =
  "The model did not return a suggestion. Nothing was saved.";

export const MODEL_SILENCE_ERROR = "The model did not answer. Nothing was saved.";

const PAGE_EMPTY_ERROR = "The page had no text to read. Nothing was saved.";

export type HotArticleClaim = {
  publisherName: string;
  publisherKind: string;
  subjectName: string;
  subjectKind: string;
  relation: string;
  legalState: string;
  body: string;
  locator: string;
  publisherJurisdiction: string;
  subjectJurisdiction: string;
  // Name of the existing entity the database proposed, or "" for a new one.
  publisherMatch: string;
  subjectMatch: string;
  bodyAiSuggested: boolean;
};

export type HotArticleFields = {
  url: string;
  title: string;
  publicationDate: string;
  claims: HotArticleClaim[];
  notice: string;
};

export type SuggestResult =
  | { ok: true; fields: HotArticleFields; notice: string }
  | { ok: false; error: string; href?: string };

export type HotArticleSaveResult =
  | { ok: true; drafts: FilledDraft[] }
  | { ok: false; error: string; href?: string };

const CLAIM_KEYS = [
  "publisher_name",
  "publisher_kind",
  "subject_name",
  "subject_kind",
  "relation",
  "legal_state",
  "body",
  "locator",
] as const;

function clean(value: unknown, limit: number): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/\u0000/g, "").trim().split(/\s+/).filter(Boolean).join(" ");
  return text.slice(0, limit);
}

function shownKind(value: unknown): string {
  const text = clean(value, 80);
  if (text === "") return "";
  return canonicalEntityKind(text) ?? text;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readObject(content: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    const start = content.indexOf("{");
    const end = content.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      parsed = JSON.parse(content.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return asRecord(parsed);
}

function looksLikeClaim(record: Record<string, unknown>): boolean {
  return CLAIM_KEYS.some((key) => key in record);
}

export function blankClaim(): HotArticleClaim {
  return {
    publisherName: "",
    publisherKind: "",
    subjectName: "",
    subjectKind: "",
    relation: "",
    legalState: "",
    body: "",
    locator: "",
    publisherJurisdiction: "",
    subjectJurisdiction: "",
    publisherMatch: "",
    subjectMatch: "",
    bodyAiSuggested: false,
  };
}

export function blankSuggestion(page: { url: string; title: string }): HotArticleFields {
  return {
    url: page.url,
    title: clean(page.title, 300),
    publicationDate: "",
    claims: [blankClaim()],
    notice: "",
  };
}

function claimFromRecord(record: Record<string, unknown>): HotArticleClaim {
  const legal = clean(record.legal_state, 40);
  const publisherKind = shownKind(record.publisher_kind);
  const subjectKind = shownKind(record.subject_kind);
  const body = clean(record.body, 4000);
  return {
    publisherName: clean(record.publisher_name, 200),
    publisherKind,
    subjectName: clean(record.subject_name, 200),
    subjectKind,
    relation: clean(record.relation, 300),
    legalState: LEGAL_STATES.includes(legal as (typeof LEGAL_STATES)[number]) ? legal : "",
    body,
    locator: clean(record.locator, 500),
    publisherJurisdiction: defaultJurisdiction(publisherKind),
    subjectJurisdiction: defaultJurisdiction(subjectKind),
    publisherMatch: "",
    subjectMatch: "",
    bodyAiSuggested: body !== "",
  };
}

function duplicateKey(claim: HotArticleClaim): string {
  return [
    normalizeEntityName(claim.publisherName),
    normalizeEntityName(claim.subjectName),
    claim.relation.trim().toLowerCase(),
    claim.legalState.trim(),
  ].join("\n");
}

function readClaims(record: Record<string, unknown>): HotArticleClaim[] | null {
  if (Array.isArray(record.claims)) {
    const claims: HotArticleClaim[] = [];
    for (const item of record.claims) {
      const claim = asRecord(item);
      if (!claim || !looksLikeClaim(claim)) continue;
      claims.push(claimFromRecord(claim));
    }
    return claims;
  }
  if (looksLikeClaim(record)) return [claimFromRecord(record)];
  return null;
}

export function suggestionFromContent(
  content: string,
  page: { url: string; title: string; publicationDate?: string },
): HotArticleFields | null {
  const record = readObject(content);
  if (!record) return null;
  const read = readClaims(record);
  if (!read || read.length === 0) return null;
  const capped = read.slice(0, 3);
  const seen = new Set<string>();
  const claims: HotArticleClaim[] = [];
  let dropped = 0;
  for (const claim of capped) {
    const key = duplicateKey(claim);
    if (seen.has(key)) {
      dropped += 1;
      continue;
    }
    seen.add(key);
    claims.push(claim);
  }
  if (claims.length === 0) return null;
  const modelTitle = clean(record.title, 300);
  const modelDate = publicationDateText(
    typeof record.publication_date === "string" ? record.publication_date : "",
  );
  return {
    url: page.url,
    title: modelTitle !== "" ? modelTitle : clean(page.title, 300),
    publicationDate: modelDate || publicationDateText(page.publicationDate ?? ""),
    claims,
    notice:
      dropped > 0
        ? "A duplicate claim was dropped. Two claims had the same parties, relation, and legal state."
        : "",
  };
}

export function isNewParty(name: string, match: string): boolean {
  return !stillMatches(name, match);
}

function claimGapList(claim: HotArticleClaim): string[] {
  const gaps: string[] = [];
  if (partyName(claim.publisherName) === null) gaps.push("a publisher");
  if (canonicalEntityKind(claim.publisherKind) === null) gaps.push("a publisher kind");
  if (partyName(claim.subjectName) === null) gaps.push("a subject");
  if (canonicalEntityKind(claim.subjectKind) === null) gaps.push("a subject kind");
  if (claim.relation.trim() === "") gaps.push("a short relation");
  if (!LEGAL_STATES.includes(claim.legalState as (typeof LEGAL_STATES)[number])) {
    gaps.push("a legal state");
  }
  const body = claim.body.trim();
  if (
    body === "" ||
    body.length > 4000 ||
    (sentenceCount(body) !== 2 && sentenceCount(body) !== 3) ||
    bodyIsExampleOnly(body)
  ) {
    gaps.push("an abstract");
  }
  if (claim.locator.trim() === "" || claim.locator.trim().length > 500) gaps.push("a locator");
  if (
    partyName(claim.publisherName) !== null &&
    isNewParty(claim.publisherName, claim.publisherMatch) &&
    claim.publisherJurisdiction.trim() === ""
  ) {
    gaps.push("a publisher jurisdiction");
  }
  if (
    partyName(claim.subjectName) !== null &&
    isNewParty(claim.subjectName, claim.subjectMatch) &&
    claim.subjectJurisdiction.trim() === ""
  ) {
    gaps.push("a subject jurisdiction");
  }
  return gaps;
}

export function suggestionGaps(fields: HotArticleFields): string[] {
  const gaps: string[] = [];
  if (titleText(fields.title) === null) gaps.push("a document title");
  if (!isPublicationDate(fields.publicationDate)) gaps.push("a publication date");
  fields.claims.forEach((claim, index) => {
    const missing = claimGapList(claim);
    if (missing.length > 0) {
      gaps.push(`Claim ${index + 1}: still missing ${joinGaps(missing)}`);
    }
  });
  if (fields.claims.length === 0) gaps.push("Claim 1: still missing a claim");
  return gaps;
}

export function joinGaps(gaps: readonly string[]): string {
  if (gaps.length <= 1) return gaps[0] ?? "";
  if (gaps.length === 2) return `${gaps[0]} and ${gaps[1]}`;
  return `${gaps.slice(0, -1).join(", ")}, and ${gaps[gaps.length - 1]}`;
}

export function acceptGapError(gaps: readonly string[]): string {
  const claimGaps = gaps.filter((gap) => gap.startsWith("Claim "));
  const sourceGaps = gaps.filter((gap) => !gap.startsWith("Claim "));
  const parts: string[] = [];
  if (sourceGaps.length > 0) parts.push(`Still missing ${joinGaps(sourceGaps)}`);
  if (claimGaps.length > 0) parts.push(claimGaps.join(" "));
  return `${parts.join(". ")}. The draft was not saved.`;
}

export function pageMessage(page: { url: string; title: string; text: string }): string {
  return `${page.url}\n\n${page.title}\n\n${page.text}`;
}

export function hotArticleGatewayBody(
  model: string,
  page: { url: string; title: string; text: string },
  prompt: GatewayPrompt,
): string {
  return JSON.stringify(gatewayCompletion(model, pageMessage(page), prompt));
}

export function relationRetryFeedback(word: string, claimNumber = 1): string {
  const which = claimNumber > 1 ? ` of claim ${claimNumber}` : "";
  return `The word "${word}" cannot be in the relation${which}. Return the same JSON with a relation that does not repeat the publisher or the subject. Keep the subject, the subject kind, and every other field.`;
}

export function relationRepairHint(word: string): string {
  return `The word "${word}" cannot be in the relation. Write the verb phrase between the publisher and the subject, such as "accepts as eligible collateral".`;
}

export function hotArticleRetryBody(
  model: string,
  page: { url: string; title: string; text: string },
  prompt: GatewayPrompt,
  previous: string,
  word: string,
  claimNumber = 1,
): string {
  const body = gatewayCompletion(model, pageMessage(page), prompt);
  const messages = body.messages;
  if (Array.isArray(messages)) {
    messages.push(
      { role: "assistant", content: previous },
      { role: "user", content: relationRetryFeedback(word, claimNumber) },
    );
  }
  return JSON.stringify(body);
}

function overlayStrings(
  base: Record<string, unknown>,
  extra: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };
  for (const key of keys) {
    const value = extra[key];
    if (typeof value !== "string") continue;
    if (value.replace(/\u0000/g, "").trim() === "") continue;
    merged[key] = value;
  }
  return merged;
}

function mergeSuggestion(
  first: Record<string, unknown>,
  retry: Record<string, unknown>,
): Record<string, unknown> {
  const merged = overlayStrings(first, retry, ["title", "publication_date"]);
  const firstClaims = Array.isArray(first.claims) ? first.claims : null;
  const retryClaims = Array.isArray(retry.claims) ? retry.claims : null;
  if (firstClaims && retryClaims) {
    merged.claims = firstClaims.map((item, index) => {
      const base = asRecord(item) ?? {};
      const extra = asRecord(retryClaims[index]) ?? {};
      return overlayStrings(base, extra, CLAIM_KEYS);
    });
    return merged;
  }
  if (firstClaims && isFlatClaim(retry)) {
    merged.claims = firstClaims.map((item, index) => {
      if (index !== 0) return item;
      return overlayStrings(asRecord(item) ?? {}, retry, CLAIM_KEYS);
    });
    return merged;
  }
  if (!firstClaims && retryClaims) {
    merged.claims = retryClaims;
    return merged;
  }
  return overlayStrings(merged, retry, CLAIM_KEYS);
}

function isFlatClaim(record: Record<string, unknown>): boolean {
  return looksLikeClaim(record) && !Array.isArray(record.claims);
}

// A retry fixes the relation. An empty field in that reply is the model
// dropping a value, not a new fact, so the first reply keeps it.
export function keptSuggestion(
  firstContent: string,
  retryContent: string,
  page: { url: string; title: string; publicationDate?: string },
): HotArticleFields | null {
  const first = readObject(firstContent);
  const retry = readObject(retryContent);
  if (!first || !retry) return null;
  return suggestionFromContent(JSON.stringify(mergeSuggestion(first, retry)), page);
}

export function repairedRelation(
  relation: string,
  publisher: string,
  subject: string,
): string | null {
  let current = relation.trim().split(/\s+/).filter(Boolean).join(" ");
  for (let guard = 0; guard < 8; guard += 1) {
    if (relationWordProblem(current, publisher, subject) === null) {
      return relationText(current);
    }
    const indexes = relationProblemIndexes(current, publisher, subject);
    if (!indexes || indexes.length === 0) return null;
    const next = current
      .split(" ")
      .filter((_, index) => !indexes.includes(index))
      .join(" ");
    if (next === current) return null;
    current = next;
  }
  return null;
}

export function packAcceptedDraft(fields: HotArticleFields): DraftClaimsInsert {
  const gaps = suggestionGaps(fields);
  if (gaps.length > 0) return { error: acceptGapError(gaps) };
  return draftClaimsInsert({
    url: fields.url,
    title: fields.title,
    publicationDate: fields.publicationDate,
    claims: fields.claims.map((claim) => ({
      relation: claim.relation,
      legalState: claim.legalState,
      body: claim.body,
      locator: claim.locator,
      entityName: claim.publisherName,
      entityKind: claim.publisherKind,
      otherEntityName: claim.subjectName,
      otherEntityKind: claim.subjectKind,
      entityJurisdiction: isNewParty(claim.publisherName, claim.publisherMatch)
        ? claim.publisherJurisdiction
        : "",
      otherEntityJurisdiction: isNewParty(claim.subjectName, claim.subjectMatch)
        ? claim.subjectJurisdiction
        : "",
      bodyAiSuggested: claim.bodyAiSuggested,
    })),
  });
}

async function findMatch(
  name: string,
  matchEntity: (name: string) => Promise<EntityMatch | null>,
): Promise<EntityMatch | null> {
  if (partyName(name) === null) return null;
  try {
    return await matchEntity(name);
  } catch {
    return null;
  }
}

// When a party is already an entity, the form shows that entity, so accept
// links to it instead of creating a second node. The jurisdiction field keeps
// its new-entity value: renaming the party must not carry the match's value.
export async function proposeExistingEntities(
  fields: HotArticleFields,
  matchEntity: (name: string) => Promise<EntityMatch | null>,
): Promise<HotArticleFields> {
  const claims = await Promise.all(
    fields.claims.map(async (claim) => {
      const [publisher, subject] = await Promise.all([
        findMatch(claim.publisherName, matchEntity),
        findMatch(claim.subjectName, matchEntity),
      ]);
      const next = { ...claim, publisherMatch: "", subjectMatch: "" };
      if (publisher) {
        next.publisherName = publisher.name;
        next.publisherKind = canonicalEntityKind(publisher.kind) ?? publisher.kind;
        next.publisherMatch = publisher.name;
      }
      if (subject && subject.id !== publisher?.id) {
        next.subjectName = subject.name;
        next.subjectKind = canonicalEntityKind(subject.kind) ?? subject.kind;
        next.subjectMatch = subject.name;
      }
      return next;
    }),
  );
  return { ...fields, claims };
}

function modelText(raw: string): string {
  const extracted = messageContent(raw);
  return extracted.trim() !== "" ? extracted : raw.trim();
}

function joinNotice(left: string, right: string): string {
  return [left.trim(), right.trim()].filter((part) => part !== "").join(" ");
}

type SuggestInput = {
  url: string;
  apiKey: string;
  model: string;
  prompt: GatewayPrompt;
  read: (url: string) => Promise<{ title: string; text: string; publicationDate?: string } | { error: string }>;
  post: (body: string) => Promise<string>;
  findExisting?: (url: string) => Promise<StoredSource>;
  matchEntity?: (name: string) => Promise<EntityMatch | null>;
};

export async function runHotArticleSuggest(input: SuggestInput): Promise<SuggestResult> {
  const result = await suggestFields(input);
  if (!result.ok || !input.matchEntity) return result;
  return { ...result, fields: await proposeExistingEntities(result.fields, input.matchEntity) };
}

function relationProblems(fields: HotArticleFields): { index: number; word: string }[] {
  const found: { index: number; word: string }[] = [];
  fields.claims.forEach((claim, index) => {
    const word = relationWordProblem(claim.relation, claim.publisherName, claim.subjectName);
    if (word !== null) found.push({ index, word });
  });
  return found;
}

function repairClaimRelations(fields: HotArticleFields): { fields: HotArticleFields; notice: string } {
  const notices: string[] = [];
  const claims = fields.claims.map((claim) => {
    const word = relationWordProblem(claim.relation, claim.publisherName, claim.subjectName);
    if (word === null) return claim;
    const repaired = repairedRelation(claim.relation, claim.publisherName, claim.subjectName);
    if (repaired !== null) return { ...claim, relation: repaired };
    notices.push(relationRepairHint(word));
    return { ...claim, relation: "" };
  });
  return { fields: { ...fields, claims }, notice: notices.join(" ") };
}

async function suggestFields(input: SuggestInput): Promise<SuggestResult> {
  const url = input.url.trim();
  const problem = sourceUrlProblem(url);
  if (problem) return { ok: false, error: problem };
  if (input.findExisting) {
    const existing = await input.findExisting(url);
    const stop = storedSourceStop(existing);
    if (stop) return { ok: false, error: stop.error, href: stop.href };
  }
  if (input.apiKey.trim() === "") {
    return { ok: false, error: "AI_GATEWAY_API_KEY is not set. Nothing was saved." };
  }
  let page: { title: string; text: string; publicationDate?: string };
  try {
    const read = await input.read(url);
    if ("error" in read) return { ok: false, error: read.error };
    page = read;
  } catch {
    return { ok: false, error: "The page could not be read. Nothing was saved." };
  }
  if (page.text.trim() === "") return { ok: false, error: PAGE_EMPTY_ERROR };
  let raw: string;
  try {
    raw = await input.post(
      hotArticleGatewayBody(input.model, { url, title: page.title, text: page.text }, input.prompt),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return { ok: false, error: gatewayClientError(message) ?? MODEL_SILENCE_ERROR };
  }
  const content = modelText(raw);
  const pageFields = {
    url,
    title: page.title,
    publicationDate: page.publicationDate,
  };
  let fields = suggestionFromContent(content, pageFields);
  if (!fields) {
    return {
      ok: true,
      fields: {
        ...blankSuggestion({ url, title: page.title }),
        publicationDate: publicationDateText(page.publicationDate ?? ""),
      },
      notice: MODEL_SUGGESTION_ERROR,
    };
  }
  let problems = relationProblems(fields);
  if (problems.length > 0) {
    const first = problems[0];
    try {
      const retryRaw = await input.post(
        hotArticleRetryBody(
          input.model,
          { url, title: page.title, text: page.text },
          input.prompt,
          content,
          first.word,
          first.index + 1,
        ),
      );
      const kept = keptSuggestion(content, modelText(retryRaw), pageFields);
      if (kept) fields = { ...kept, notice: joinNotice(fields.notice, kept.notice) };
    } catch {
      // The first suggestion remains. The repair below still runs.
    }
    problems = relationProblems(fields);
  }
  if (problems.length > 0) {
    const repaired = repairClaimRelations(fields);
    return {
      ok: true,
      fields: repaired.fields,
      notice: joinNotice(repaired.fields.notice, repaired.notice),
    };
  }
  return { ok: true, fields, notice: fields.notice };
}

export async function saveAcceptedHotArticle(input: {
  fields: HotArticleFields;
  findExisting: (url: string) => Promise<StoredSource>;
  insert: (
    draft: Exclude<DraftClaimsInsert, { error: string }>,
  ) => Promise<{ claimIds: string[] } | { error: string; href?: string }>;
}): Promise<HotArticleSaveResult> {
  const url = input.fields.url.trim();
  const problem = sourceUrlProblem(url);
  if (problem) return { ok: false, error: problem };
  const existing = await input.findExisting(url);
  const stop = storedSourceStop(existing);
  if (stop) return { ok: false, error: stop.error, href: stop.href };

  const packed = packAcceptedDraft({ ...input.fields, url });
  if ("error" in packed) return { ok: false, error: packed.error };
  const written = await input.insert(packed);
  if ("error" in written) return { ok: false, error: written.error, href: written.href };
  if (written.claimIds.length !== packed.args.p_claims.length) {
    return { ok: false, error: "The draft was not saved." };
  }
  return {
    ok: true,
    drafts: written.claimIds.map((claimId, index) => {
      const claim = packed.args.p_claims[index];
      return {
        claimId,
        url,
        relation: claim?.relation ?? "",
        legalState: claim?.legal_state ?? "",
        body: claim?.body ?? "",
        locator: claim?.locator ?? "",
        reviewStatus: "draft" as const,
        duplicated: false,
      };
    }),
  };
}

export function settleSuggest(
  work: Promise<SuggestResult>,
  waitMs = SUGGEST_WAIT_MS,
): Promise<SuggestResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<SuggestResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, error: MODEL_SILENCE_ERROR }), waitMs);
  });
  return Promise.race([work, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}
