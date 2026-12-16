// Draft maintenance suggestions. The model proposes. Accept is a separate step.
// This module does not call the network. The server passes a fetch function.

import type { GatewayPrompt } from "./prompts";

export const SUGGESTION_JOBS = ["kind", "merge", "relation", "empty_field", "match"] as const;

export type SuggestionJob = (typeof SUGGESTION_JOBS)[number];

export const EMPTY_FIELDS = ["publisher", "title", "jurisdiction", "source_type"] as const;

export type EmptyField = (typeof EMPTY_FIELDS)[number];

export const DEFAULT_GATEWAY_MODEL = "alibaba/qwen3.7-flash";

export const GATEWAY_CHAT_URL = "https://ai-gateway.vercel.sh/v1/chat/completions";

export const GATEWAY_REFUSED_ERROR = "The gateway refused the request. Nothing was saved.";
export const GATEWAY_VERIFY_ERROR =
  "The gateway needs a payment method on the team before it will answer. Nothing was saved.";
export const GATEWAY_TIER_ERROR =
  "The gateway will not serve this model on the free tier. Nothing was saved.";
export const GATEWAY_TEAM_ERROR =
  "The gateway will not serve this model for this team. Nothing was saved.";
export const GATEWAY_AUTH_ERROR = "The gateway did not accept the key. Nothing was saved.";
export const GATEWAY_CREDIT_ERROR = "The gateway has no credit left for this request. Nothing was saved.";
export const GATEWAY_MODEL_ERROR = "The gateway does not have this model. Nothing was saved.";

export const GATEWAY_NOTICES: Record<string, string> = {
  "suggestions-refused": GATEWAY_REFUSED_ERROR,
  "suggestions-verify": GATEWAY_VERIFY_ERROR,
  "suggestions-tier": GATEWAY_TIER_ERROR,
  "suggestions-team": GATEWAY_TEAM_ERROR,
  "suggestions-auth": GATEWAY_AUTH_ERROR,
  "suggestions-credit": GATEWAY_CREDIT_ERROR,
  "suggestions-model": GATEWAY_MODEL_ERROR,
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const OPEN_REVIEW = new Set(["draft", "needs_review"]);

export type EntityCandidate = {
  id: string;
  name: string;
  kind: string;
  reviewStatus: string;
};

export type ClaimCandidate = {
  id: string;
  relation: string;
  fromName: string;
  toName: string;
  reviewStatus: string;
};

export type SourceCandidate = {
  id: string;
  title: string;
  url: string;
  publisher: string;
  jurisdiction: string;
  sourceType: string;
  reviewStatus: string;
};

export type Candidates = {
  entities: EntityCandidate[];
  claims: ClaimCandidate[];
  sources: SourceCandidate[];
};

export type SuggestionDraft = {
  job: SuggestionJob;
  entityId: string | null;
  survivorEntityId: string | null;
  claimId: string | null;
  sourceId: string | null;
  fieldName: EmptyField | null;
  proposedValue: string;
  reason: string;
};

export type SuggestionView = SuggestionDraft & {
  id: string;
  entityName: string;
  entityKind: string;
  survivorName: string;
  relationLabel: string;
  fromName: string;
  toName: string;
  sourceTitle: string;
  sourceUrl: string;
};

export function gatewayModel(value: string | undefined): string {
  const model = (value ?? "").trim();
  return model === "" ? DEFAULT_GATEWAY_MODEL : model;
}

export function parseSuggestionJob(value: string): SuggestionJob | "" {
  const job = value.trim().toLowerCase();
  if (job === "kind" || job === "merge" || job === "relation" || job === "empty_field" || job === "match") {
    return job;
  }
  return "";
}

export function filterSuggestions<T extends { job: string }>(rows: T[], job: string): T[] {
  const parsed = parseSuggestionJob(job);
  if (parsed === "") return rows;
  return rows.filter((row) => row.job === parsed);
}

export function acceptAllIds(rows: { id: string; job: string }[], job: string): string[] {
  return filterSuggestions(rows, job).map((row) => row.id);
}

export function suggestionsPath(job: string, notice = ""): string {
  const params = new URLSearchParams();
  params.set("tab", "suggestions");
  const parsed = parseSuggestionJob(job);
  if (parsed !== "") params.set("job", parsed);
  if (notice !== "") params.set("notice", notice);
  return `/drafts?${params.toString()}`;
}

export function fieldLabel(field: string): string {
  if (field === "source_type") return "source type";
  if (field === "publisher" || field === "title" || field === "jurisdiction") return field;
  return "field";
}

export function suggestionJobLabel(job: string): string {
  switch (parseSuggestionJob(job)) {
    case "kind":
      return "Kind";
    case "merge":
      return "Merge";
    case "relation":
      return "Relation";
    case "empty_field":
      return "Empty field";
    case "match":
      return "Match";
    default:
      return "All";
  }
}

function shown(value: string, fallback: string): string {
  const text = value.trim();
  return text === "" ? fallback : text;
}

export function suggestionAction(row: Pick<SuggestionView, "job" | "fieldName" | "survivorEntityId">): string {
  if (row.job === "kind") return "Change kind";
  if (row.job === "merge") return "Merge";
  if (row.job === "relation") return "Change relation";
  if (row.job === "match") return row.survivorEntityId ? "Keep name" : "Unknown kind";
  return `Fill ${fieldLabel(row.fieldName ?? "")}`;
}

export function suggestionDetail(row: SuggestionView): string {
  if (row.job === "kind") {
    return `${shown(row.entityName, "Unknown")}: ${shown(row.entityKind, "Unset")} → ${row.proposedValue}`;
  }
  if (row.job === "merge") {
    return `${shown(row.entityName, "Unknown")} into ${shown(row.survivorName, "Unknown")}`;
  }
  if (row.job === "relation") {
    const parties = `${shown(row.fromName, "Unknown")} → ${shown(row.toName, "Unknown")}`;
    return `${parties}: ${shown(row.relationLabel, "Unset")} → ${row.proposedValue}`;
  }
  if (row.job === "match") {
    const target = row.survivorName.trim() === "" ? "no new chip" : row.survivorName;
    return `${row.proposedValue} → ${target}`;
  }
  const source = shown(row.sourceTitle, shown(row.sourceUrl, "Unknown"));
  return `${source}: ${fieldLabel(row.fieldName ?? "")} → ${row.proposedValue}`;
}

export function oneLine(value: string, max: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function isCitation(inner: string): boolean {
  const folded = inner.trim().toLowerCase().replace(/\s+/g, " ");
  return (
    /^(commission\s+)?(delegated\s+|implementing\s+)?(reg(ulation)?|dir(ective)?|dec(ision)?)\.?\s*(\(eu\)|\(ec\)|eu|ec)?\s*(no\.?\s*)?(([0-9]{4}\s*\/\s*[0-9]{1,6}(\s*\/\s*(eu|ec))?)|([0-9]{1,4}\s*\/\s*[0-9]{4}))$/.test(
      folded,
    ) ||
    /^(celex\s*:?\s*)?[1-9][0-9]{4}[a-z]{1,2}[0-9]{3,6}(r\([0-9]{2}\))?$/.test(folded) ||
    /^(https?:\/\/data\.europa\.eu\/)?eli\/(reg|dir|dec|reco)(_[a-z]+)?\/[0-9]{4}\/[0-9]+(\/oj)?$/.test(
      folded,
    ) ||
    /^(reg|dir|dec|reco)(_[a-z]+)?\/[0-9]{4}\/[0-9]+$/.test(folded) ||
    /^[0-9]{4}\/[0-9]{1,6}$/.test(folded) ||
    /^[0-9]{1,4}\/[0-9]{4}$/.test(folded)
  );
}

export function normalizeEntityName(name: string): string {
  let raw = name.trim().replace(/\s+/g, " ");
  const match = raw.match(/^(.*\S)\s+\(([^()]*)\)\s*$/);
  if (match && isCitation(match[2])) raw = match[1].trim();
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function namesAreNarrower(a: string, b: string): boolean {
  const left = normalizeEntityName(a);
  const right = normalizeEntityName(b);
  if (left === "" || right === "") return true;
  if (left === right) return false;
  return right.startsWith(`${left} `) || left.startsWith(`${right} `);
}

export function relationPhraseProblem(value: string): string | null {
  const clean = value.trim().replace(/\s+/g, " ");
  const words = clean === "" ? [] : clean.split(" ");
  const first = (words[0] ?? "").toLowerCase();
  if (
    clean === "" ||
    clean.length > 300 ||
    /[.!?;:]/.test(clean) ||
    words.length < 1 ||
    words.length > 8 ||
    ["the", "a", "an", "this", "that", "these", "those"].includes(first) ||
    /[A-Z]/.test(clean.slice(1)) ||
    /\b(for example|for instance|one example|this example|an example|case study|this case|the case of|this deal|the deal|this transaction|the transaction|the first|minibonds?)\b/i.test(
      clean,
    )
  ) {
    return "a draft relation must be a short verb phrase for the document";
  }
  return null;
}

export function fieldProblem(field: string, value: string): string | null {
  if (
    field !== "publisher" &&
    field !== "title" &&
    field !== "jurisdiction" &&
    field !== "source_type"
  ) {
    return "a source field is required";
  }
  const clean = value.trim().replace(/\s+/g, " ");
  if (clean === "" || clean.length > 300) return "a source field is required";
  if (
    field === "title" &&
    (["untitled", "(none)", "none"].includes(clean.toLowerCase()) || /[.!?]$/.test(clean))
  ) {
    return "a source title must be the document title";
  }
  return null;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function uuidOf(value: unknown): string | null {
  const text = textOf(value).trim();
  return UUID_RE.test(text) ? text : null;
}

function isLeave(value: string): boolean {
  return value.trim().toLowerCase() === "leave";
}

function targetKey(row: SuggestionDraft): string {
  return [
    row.job,
    row.entityId ?? "",
    row.survivorEntityId ?? "",
    row.claimId ?? "",
    row.sourceId ?? "",
    row.fieldName ?? "",
  ].join(":");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function draftFromItem(item: unknown): SuggestionDraft | null {
  const record = asRecord(item);
  if (!record) return null;
  const action = textOf(record.action);
  const jobText = textOf(record.job).trim();
  if (isLeave(action) || isLeave(jobText)) return null;
  const job = parseSuggestionJob(jobText);
  if (job === "") return null;
  const proposedValue = oneLine(textOf(record.proposed_value ?? record.proposedValue), 300);
  const reason = oneLine(textOf(record.reason), 200);
  if (proposedValue === "" || reason === "" || isLeave(proposedValue)) return null;
  const fieldText = textOf(record.field_name ?? record.fieldName).trim().toLowerCase();
  const fieldName =
    fieldText === "publisher" ||
    fieldText === "title" ||
    fieldText === "jurisdiction" ||
    fieldText === "source_type"
      ? fieldText
      : null;
  return {
    job,
    entityId: uuidOf(record.entity_id ?? record.entityId),
    survivorEntityId: uuidOf(record.survivor_entity_id ?? record.survivorEntityId),
    claimId: uuidOf(record.claim_id ?? record.claimId),
    sourceId: uuidOf(record.source_id ?? record.sourceId),
    fieldName,
    proposedValue,
    reason,
  };
}

function readJsonObject(content: string): Record<string, unknown> | null {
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

export function suggestionDocument(content: string): boolean {
  const root = readJsonObject(content);
  return root !== null && Array.isArray(root.suggestions);
}

export function parseSuggestionPayload(content: string): SuggestionDraft[] {
  const root = readJsonObject(content);
  const list = root && Array.isArray(root.suggestions) ? root.suggestions : [];
  const seen = new Set<string>();
  const rows: SuggestionDraft[] = [];
  for (const item of list) {
    const draft = draftFromItem(item);
    if (!draft) continue;
    const key = targetKey(draft);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(draft);
  }
  return rows;
}

function partText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        const record = asRecord(part);
        if (!record) return "";
        const type = textOf(record.type).toLowerCase();
        if (type === "reasoning" || type === "thinking" || type === "redacted_reasoning") return "";
        return textOf(record.text);
      })
      .join("");
  }
  const record = asRecord(value);
  if (record && Array.isArray(record.suggestions)) return JSON.stringify(record);
  return "";
}

export function messageContent(payload: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return "";
  }
  const root = asRecord(parsed);
  const choices = root && Array.isArray(root.choices) ? root.choices : [];
  const first = asRecord(choices[0]);
  const message = first ? asRecord(first.message) : null;
  if (!message) return "";
  const content = partText(message.content).trim();
  if (content !== "") return content;
  return partText(message.reasoning).trim();
}

function blank(value: string): boolean {
  return value.trim() === "";
}

export function keepSuggestions(rows: SuggestionDraft[], candidates: Candidates): SuggestionDraft[] {
  const entities = new Map(candidates.entities.map((row) => [row.id, row]));
  const claims = new Map(candidates.claims.map((row) => [row.id, row]));
  const sources = new Map(candidates.sources.map((row) => [row.id, row]));
  return rows.filter((row) => {
    if (row.job === "match") return false;
    if (row.job === "kind") {
      const entity = row.entityId ? entities.get(row.entityId) : undefined;
      if (!entity || !OPEN_REVIEW.has(entity.reviewStatus)) return false;
      if (row.proposedValue.length > 80) return false;
      return row.proposedValue !== entity.kind.trim().replace(/\s+/g, " ");
    }
    if (row.job === "merge") {
      const dropped = row.entityId ? entities.get(row.entityId) : undefined;
      const survivor = row.survivorEntityId ? entities.get(row.survivorEntityId) : undefined;
      if (!dropped || !survivor || dropped.id === survivor.id) return false;
      if (!OPEN_REVIEW.has(dropped.reviewStatus)) return false;
      if (survivor.reviewStatus === "rejected") return false;
      if (survivor.reviewStatus !== "approved" && !OPEN_REVIEW.has(survivor.reviewStatus)) {
        return false;
      }
      return !namesAreNarrower(dropped.name, survivor.name);
    }
    if (row.job === "relation") {
      const claim = row.claimId ? claims.get(row.claimId) : undefined;
      if (!claim || !OPEN_REVIEW.has(claim.reviewStatus)) return false;
      if (relationPhraseProblem(row.proposedValue) !== null) return false;
      return row.proposedValue !== claim.relation.trim().replace(/\s+/g, " ");
    }
    const source = row.sourceId ? sources.get(row.sourceId) : undefined;
    if (!source || !OPEN_REVIEW.has(source.reviewStatus) || row.fieldName === null) return false;
    if (fieldProblem(row.fieldName, row.proposedValue) !== null) return false;
    const current =
      row.fieldName === "publisher"
        ? source.publisher
        : row.fieldName === "title"
          ? source.title
          : row.fieldName === "jurisdiction"
            ? source.jurisdiction
            : source.sourceType;
    return blank(current);
  });
}

export type GatewayPayload = {
  entities: { id: string; name: string; kind: string; review_status: string }[];
  claims: { id: string; relation_label: string; from: string; to: string }[];
  sources: {
    id: string;
    title: string | null;
    url: string;
    publisher: string | null;
    jurisdiction: string | null;
    source_type: string | null;
  }[];
};

function orNull(value: string): string | null {
  const text = value.trim();
  return text === "" ? null : text;
}

export function candidatePayload(candidates: Candidates): GatewayPayload {
  return {
    entities: candidates.entities
      .filter((row) => row.reviewStatus !== "rejected")
      .map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        review_status: row.reviewStatus,
      })),
    claims: candidates.claims
      .filter((row) => OPEN_REVIEW.has(row.reviewStatus))
      .map((row) => ({
        id: row.id,
        relation_label: row.relation,
        from: row.fromName,
        to: row.toName,
      })),
    sources: candidates.sources
      .filter((row) => OPEN_REVIEW.has(row.reviewStatus))
      .filter(
        (row) =>
          blank(row.publisher) || blank(row.title) || blank(row.jurisdiction) || blank(row.sourceType),
      )
      .map((row) => ({
        id: row.id,
        title: orNull(row.title),
        url: row.url,
        publisher: orNull(row.publisher),
        jurisdiction: orNull(row.jurisdiction),
        source_type: orNull(row.sourceType),
      })),
  };
}

export function gatewayCompletion(model: string, user: string, prompt: GatewayPrompt): Record<string, unknown> {
  return {
    model,
    messages: [
      { role: "system", content: prompt.system },
      { role: "user", content: user },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: prompt.id,
        schema: prompt.schema,
      },
    },
    reasoning: { effort: "low", exclude: true },
    providerOptions: { gateway: { tags: [prompt.id] } },
  };
}

export function buildGatewayBody(model: string, candidates: Candidates, prompt: GatewayPrompt): string {
  return JSON.stringify(gatewayCompletion(model, JSON.stringify(candidatePayload(candidates)), prompt));
}

function gatewayErrorFields(body: string): { type: string; message: string } {
  try {
    const parsed = JSON.parse(body) as unknown;
    if (typeof parsed !== "object" || parsed === null) return { type: "", message: "" };
    const error = (parsed as { error?: unknown }).error;
    if (typeof error !== "object" || error === null) return { type: "", message: "" };
    const record = error as { type?: unknown; code?: unknown; message?: unknown };
    const type = typeof record.type === "string" ? record.type : typeof record.code === "string" ? record.code : "";
    const message = typeof record.message === "string" ? record.message : "";
    return { type, message };
  } catch {
    return { type: "", message: "" };
  }
}

export function gatewayRefusalMessage(status: number, body: string): string {
  const detail = gatewayErrorFields(body);
  const kind = detail.type.toLowerCase();
  const text = detail.message.toLowerCase();
  if (status === 401 || kind === "authentication_error") return GATEWAY_AUTH_ERROR;
  if (status === 402 || kind === "quota_for_entity_exceeded") return GATEWAY_CREDIT_ERROR;
  if (status === 404) return GATEWAY_MODEL_ERROR;
  if (kind === "customer_verification_required" || text.includes("payment method")) return GATEWAY_VERIFY_ERROR;
  if (text.includes("free tier") || text.includes("free-tier")) return GATEWAY_TIER_ERROR;
  if (text.includes("allowlist") || text.includes("team restriction") || text.includes("routing rule")) {
    return GATEWAY_TEAM_ERROR;
  }
  if (status === 403) return GATEWAY_REFUSED_ERROR;
  return "The model did not answer. Nothing was saved.";
}

export function gatewayClientError(message: string): string | null {
  const text = message.trim();
  if (text.startsWith("The model did not answer") || text.startsWith("The gateway ")) return text;
  return null;
}

export function suggestionRunNotice(error: string): string {
  if (error.includes("AI_GATEWAY_API_KEY")) return "suggestions-key";
  if (error === "A suggestion was not saved.") return "suggestions-partial";
  if (error.includes("did not return suggestions")) return "suggestions-shape";
  for (const [code, text] of Object.entries(GATEWAY_NOTICES)) {
    if (error === text) return code;
  }
  return "suggestions-failed";
}

export async function postGateway(
  apiKey: string,
  body: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const key = apiKey.trim();
  if (key === "") throw new Error("AI_GATEWAY_API_KEY is not set");
  if (body.includes(key) || GATEWAY_CHAT_URL.includes(key)) {
    throw new Error("refusing to send the API key");
  }
  let response: Response;
  try {
    response = await fetchImpl(GATEWAY_CHAT_URL, {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
      },
      body,
    });
  } catch {
    throw new Error("The model did not answer. Nothing was saved.");
  }
  if (!response.ok) {
    let bodyText = "";
    try {
      bodyText = await response.text();
    } catch {
      bodyText = "";
    }
    throw new Error(gatewayRefusalMessage(response.status, bodyText.slice(0, 2000)));
  }
  return response.text();
}

export async function runMaintenance(input: {
  apiKey: string;
  model: string;
  prompt: GatewayPrompt;
  candidates: Candidates;
  post: (body: string) => Promise<string>;
  record: (row: SuggestionDraft) => Promise<"inserted" | "duplicate" | "skipped">;
}): Promise<{ ok: true; recorded: number } | { ok: false; error: string }> {
  if (input.apiKey.trim() === "") {
    return { ok: false, error: "AI_GATEWAY_API_KEY is not set. Nothing was saved." };
  }
  let raw: string;
  try {
    raw = await input.post(buildGatewayBody(input.model, input.candidates, input.prompt));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return { ok: false, error: gatewayClientError(message) ?? "The model did not answer. Nothing was saved." };
  }
  const extracted = messageContent(raw);
  const content = extracted.trim() !== "" ? extracted : raw;
  if (!suggestionDocument(content)) {
    return { ok: false, error: "The model did not return suggestions. Nothing was saved." };
  }
  const parsed = parseSuggestionPayload(content);
  const kept = keepSuggestions(parsed, input.candidates);
  let recorded = 0;
  for (const row of kept) {
    try {
      const result = await input.record(row);
      if (result === "inserted") recorded += 1;
    } catch {
      return { ok: false, error: "A suggestion was not saved." };
    }
  }
  return { ok: true, recorded };
}
