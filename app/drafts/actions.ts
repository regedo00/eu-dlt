"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ApprovalEntity, ApprovalInput, ApprovalStep, AttachTarget } from "@/lib/approval";
import { approvalPlan, attachEntityFailure, attachPlan, isSourceOpen, savePlan } from "@/lib/approval";
import { compareSources } from "@/lib/claim-rows";
import { dbMessage } from "@/lib/db-message";
import { deleteDraftCall } from "@/lib/delete-draft";
import type { DraftClaimsInsert } from "@/lib/draft-insert";
import {
  pickStoredSource,
  storedMessageStop,
  STORED_URL_ERROR,
  storedSourceStop,
  type StoredSource,
  type StoredSourceRow,
} from "@/lib/hot-article";
import {
  runHotArticleSuggest,
  saveAcceptedHotArticle,
  type HotArticleFields,
  type HotArticleSaveResult,
  type SuggestResult,
} from "@/lib/hot-article-suggest";
import { approveGroupRedirect, approveRedirect, attachRedirect } from "@/lib/draft-visit";
import type { EntityMatch } from "@/lib/entity-match";
import { isOpenEntity } from "@/lib/entity-review";
import { sha256OfUrl } from "@/lib/hash-url";
import { uploadHashSource as uploadHashSourceAction } from "@/lib/upload-source-hash";
import { requireAdmin } from "@/lib/auth";
import { gatewayModel, postGateway } from "@/lib/maintenance";
import { readPublicPage } from "@/lib/page-text";
import { loadPrompt } from "@/lib/prompts";
import { revalidatePublicMap } from "@/lib/public-map-cache";
import { createClient } from "@/lib/supabase/server";
import { normalizeUrl } from "@/lib/urls";

export type ActionState = { error: string; ok: boolean };

type SourceRow = {
  id: string;
  short_id: string | null;
  url: string;
  review_status: string;
  rights_class: string | null;
  content_hash: string | null;
  publication_date: string | null;
};

function first<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

async function applyStep(
  supabase: NonNullable<Awaited<ReturnType<typeof createClient>>>,
  step: ApprovalStep,
): Promise<string | null> {
  if (step.op === "update-source") {
    const patch: { rights_class?: string; content_hash?: string; publication_date?: string } = {};
    if (step.rightsClass !== "") patch.rights_class = step.rightsClass;
    if (step.contentHash !== "") patch.content_hash = step.contentHash;
    if (step.publicationDate !== "") patch.publication_date = step.publicationDate;
    if (Object.keys(patch).length === 0) return null;
    const { data, error } = await supabase
      .from("sources")
      .update(patch)
      .eq("id", step.sourceId)
      .select("id");
    if (error) return dbMessage(error, "The source was not saved.");
    if (!data || data.length === 0) return "The source was not saved.";
    return null;
  }
  if (step.op === "update-claim") {
    const patch: {
      legal_state?: string;
      body?: string;
      relation_label?: string;
      relationship_date?: string;
      body_ai_suggested?: boolean;
    } = {};
    if (step.legalState !== "") patch.legal_state = step.legalState;
    if (step.body !== "") patch.body = step.body;
    if (step.relation !== "") patch.relation_label = step.relation;
    if (step.relationshipDate !== "") patch.relationship_date = step.relationshipDate;
    if (step.clearBodyAiSuggested) patch.body_ai_suggested = false;
    if (Object.keys(patch).length === 0) return null;
    const { data, error } = await supabase
      .from("claims")
      .update(patch)
      .eq("id", step.claimId)
      .select("id");
    if (error) return dbMessage(error, "The claim was not saved.");
    if (!data || data.length === 0) return "The claim was not saved.";
    return null;
  }
  if (step.op === "update-locator") {
    const { data, error } = await supabase
      .from("claim_sources")
      .update({ quote_or_locator: step.locator })
      .eq("claim_id", step.claimId)
      .eq("source_id", step.sourceId)
      .select("claim_id");
    if (error) return dbMessage(error, "The locator was not saved.");
    if (!data || data.length === 0) return "The locator was not saved.";
    return null;
  }
  if (step.op === "promote-source") {
    const { error } = await supabase.rpc("admin_promote_source", { source_id: step.sourceId });
    if (error) return dbMessage(error, "The source was not approved.");
    return null;
  }
  if (step.op === "promote-entity") {
    const { error } = await supabase.rpc("admin_promote_entity", { p_id: step.entityId });
    if (error) return dbMessage(error, "The entity was not approved.");
    return null;
  }
  const { error } = await supabase.rpc("admin_promote_claim", { claim_id: step.claimId });
  if (error) return dbMessage(error, "The claim was not approved.");
  return null;
}

type Supabase = NonNullable<Awaited<ReturnType<typeof createClient>>>;

const STORED_SOURCE_COLUMNS =
  "review_status, claim_sources(claims(id, review_status))";

async function findStoredSource(supabase: Supabase, url: string): Promise<StoredSource> {
  const { data, error } = await supabase
    .from("sources")
    .select(STORED_SOURCE_COLUMNS)
    .eq("url_normalized", normalizeUrl(url))
    .neq("review_status", "rejected");
  if (error) return { kind: "error", error: dbMessage(error, "The draft was not saved.") };
  return pickStoredSource((data ?? []) as StoredSourceRow[]);
}

async function matchEntity(supabase: Supabase, name: string): Promise<EntityMatch | null> {
  const { data, error } = await supabase.rpc("admin_match_entity", { p_name: name });
  if (error) return null;
  const row = (Array.isArray(data) ? data[0] : data) as Partial<EntityMatch> | null | undefined;
  if (!row || typeof row.id !== "string" || typeof row.name !== "string") return null;
  return {
    id: row.id,
    name: row.name,
    kind: typeof row.kind === "string" ? row.kind : "",
    jurisdiction: typeof row.jurisdiction === "string" ? row.jurisdiction : null,
  };
}

async function insertDraftClaims(
  supabase: Supabase,
  draft: Exclude<DraftClaimsInsert, { error: string }>,
): Promise<{ claimIds: string[] } | { error: string; href?: string }> {
  const { data, error } = await supabase.rpc(draft.rpc, draft.args);
  if (error) {
    if (error.code === "23505") {
      const found = await findStoredSource(supabase, draft.args.p_url);
      const stop = storedSourceStop(found);
      if (stop) return { error: stop.error, href: stop.href };
      return { error: STORED_URL_ERROR };
    }
    const message = dbMessage(error, "The draft was not saved.");
    const linked = storedMessageStop(message);
    if (linked) return linked;
    if (message.includes("entities_kind_canonical")) {
      return { error: "This page used a kind that cannot be stored. The draft was not saved." };
    }
    return { error: message };
  }
  const claimIds = Array.isArray(data) ? data.filter((id): id is string => typeof id === "string" && id !== "") : [];
  if (claimIds.length === 0) {
    const found = await findStoredSource(supabase, draft.args.p_url);
    const stop = storedSourceStop(found);
    if (stop) return { error: stop.error, href: stop.href };
    return { error: "The draft was not saved." };
  }
  revalidatePath("/drafts");
  for (const claimId of claimIds) revalidatePath(`/drafts/${claimId}`);
  return { claimIds };
}

export async function suggestHotArticle(url: string): Promise<SuggestResult> {
  await requireAdmin();
  const supabase = await createClient();
  if (!supabase) return { ok: false, error: "The server is not configured." };
  const apiKey = process.env.AI_GATEWAY_API_KEY ?? "";
  return runHotArticleSuggest({
    url,
    apiKey,
    model: gatewayModel(process.env.AI_GATEWAY_MODEL),
    prompt: loadPrompt("hot-article"),
    read: (pageUrl) => readPublicPage(pageUrl),
    post: (body) => postGateway(apiKey, body, fetch),
    findExisting: (sourceUrl) => findStoredSource(supabase, sourceUrl),
    matchEntity: (name) => matchEntity(supabase, name),
  });
}

export async function acceptHotArticle(fields: HotArticleFields): Promise<HotArticleSaveResult> {
  await requireAdmin();
  const supabase = await createClient();
  if (!supabase) return { ok: false, error: "The server is not configured." };
  return saveAcceptedHotArticle({
    fields,
    findExisting: (sourceUrl) => findStoredSource(supabase, sourceUrl),
    insert: (draft) => insertDraftClaims(supabase, draft),
  });
}

function revalidateDraft(claimId: string) {
  revalidatePath("/drafts");
  revalidatePath(`/drafts/${claimId}`);
  revalidatePath("/drafts/entities");
}

type OpenDraft = {
  claim: {
    id: string;
    review_status: string;
    body_ai_suggested: boolean | null;
    from_entity_id: string | null;
    to_entity_id: string | null;
    relationship_date: string | null;
    published_at: string | null;
    adopted_at: string | null;
    applicable_from: string | null;
    observed_at: string | null;
  };
  sources: SourceRow[];
  entities: ApprovalEntity[];
};

async function loadOpenDraft(supabase: Supabase, claimId: string): Promise<OpenDraft | { error: string }> {
  const { data: claim, error: claimError } = await supabase
    .from("claims")
    .select(
      "id, review_status, body_ai_suggested, from_entity_id, to_entity_id, relationship_date, published_at, adopted_at, applicable_from, observed_at",
    )
    .eq("id", claimId)
    .maybeSingle();
  if (claimError || !claim) return { error: "The draft was not found." };
  if (!isSourceOpen(claim.review_status)) return { error: "This claim is not an open draft." };

  const { data: links, error: linkError } = await supabase
    .from("claim_sources")
    .select("source_id, sources(id, short_id, url, review_status, rights_class, content_hash, publication_date)")
    .eq("claim_id", claimId);
  if (linkError || !links) return { error: "The draft was not found." };

  const sources = links
    .map((link) => first(link.sources as SourceRow | SourceRow[] | null))
    .filter((source): source is SourceRow => source !== null)
    .sort((a, b) =>
      compareSources(
        { id: a.id, publicationDate: a.publication_date?.trim() ?? "" },
        { id: b.id, publicationDate: b.publication_date?.trim() ?? "" },
      ),
    );
  const entityIds = [claim.from_entity_id, claim.to_entity_id].filter(
    (id): id is string => typeof id === "string" && id !== "",
  );
  const entities: ApprovalEntity[] = [];
  if (entityIds.length > 0) {
    const { data: entityRows, error: entityError } = await supabase
      .from("entities")
      .select("id, name, kind, jurisdiction, description, review_status")
      .in("id", entityIds);
    if (entityError || !entityRows) return { error: "The draft was not found." };
    for (const id of entityIds) {
      const row = entityRows.find((entity) => entity.id === id);
      if (!row) continue;
      entities.push({
        entityId: row.id,
        name: row.name ?? "",
        kind: row.kind ?? "",
        jurisdiction: row.jurisdiction ?? "",
        description: row.description ?? "",
        reviewStatus: row.review_status ?? "",
      });
    }
  }
  return { claim, sources, entities };
}

function draftInput(draft: OpenDraft, formData: FormData): ApprovalInput {
  const field = (name: string) => String(formData.get(name) ?? "");
  const { claim } = draft;
  return {
    claimId: claim.id,
    legalState: field("legal_state"),
    body: field("body"),
    relation: field("relation"),
    relationshipDate: field("relationship_date").trim() || (claim.relationship_date ?? ""),
    publishedAt: claim.published_at ?? "",
    adoptedAt: claim.adopted_at ?? "",
    applicableFrom: claim.applicable_from ?? "",
    observedAt: claim.observed_at ?? "",
    bodyAiSuggested: claim.body_ai_suggested === true,
    confirmBody: field("confirm_body") === "yes",
    entities: draft.entities,
    confirmEntities: field("confirm_entities") === "yes",
    sources: draft.sources.map((source) => {
      const open = isSourceOpen(source.review_status);
      return {
        sourceId: source.id,
        shortId: source.short_id ?? "",
        sourceStatus: source.review_status,
        rightsClass: open ? field(`rights_class:${source.id}`) : (source.rights_class ?? ""),
        contentHash: open ? field(`content_hash:${source.id}`) : (source.content_hash ?? ""),
        publicationDate:
          (open ? field(`publication_date:${source.id}`).trim() : "") || (source.publication_date ?? ""),
        locator: field(`locator:${source.id}`),
      };
    }),
  };
}

// `promoted` is true when an entity or source was approved before a later
// step failed, so the caller can expire the public map.
async function applySteps(
  supabase: Supabase,
  steps: ApprovalStep[],
): Promise<{ error: string | null; promoted: boolean }> {
  let sourcePromoted = false;
  let entityPromoted = false;
  for (const step of steps) {
    const failure = await applyStep(supabase, step);
    if (failure) {
      const parts: string[] = [];
      if (entityPromoted) parts.push("An entity was approved.");
      if (sourcePromoted) parts.push("A source was approved.");
      if (parts.length > 0) parts.push("The claim was not.");
      const prefix = parts.length > 0 ? `${parts.join(" ")} ` : "";
      return { error: prefix + failure, promoted: entityPromoted || sourcePromoted };
    }
    if (step.op === "promote-source") sourcePromoted = true;
    if (step.op === "promote-entity") entityPromoted = true;
  }
  return { error: null, promoted: entityPromoted || sourcePromoted };
}

async function promoteOpenEntities(
  supabase: Supabase,
  entities: ApprovalEntity[],
): Promise<{ approvedNames: string[]; error: string | null }> {
  const seen = new Set<string>();
  const approvedNames: string[] = [];
  for (const entity of entities) {
    if (seen.has(entity.entityId) || !isOpenEntity(entity.reviewStatus)) continue;
    seen.add(entity.entityId);
    const failure = await applyStep(supabase, { op: "promote-entity", entityId: entity.entityId });
    if (failure) return { approvedNames, error: failure };
    approvedNames.push(entity.name);
  }
  return { approvedNames, error: null };
}

async function saveSourceHash(
  supabase: Supabase,
  claimId: string,
  source: SourceRow,
  hash: string,
): Promise<ActionState> {
  const { data, error } = await supabase
    .from("sources")
    .update({ content_hash: hash, retrieved_at: new Date().toISOString() })
    .eq("id", source.id)
    .select("id");
  if (error) return { error: dbMessage(error, "The hash was not saved."), ok: false };
  if (!data || data.length === 0) return { error: "The hash was not saved.", ok: false };
  revalidateDraft(claimId);
  return { error: "", ok: true };
}

async function hashSource(supabase: Supabase, claimId: string, source: SourceRow | undefined): Promise<ActionState> {
  if (!source) return { error: "The source was not found.", ok: false };
  if (!isSourceOpen(source.review_status)) {
    return { error: "An approved source is not edited.", ok: false };
  }
  const hashed = await sha256OfUrl(source.url);
  if ("error" in hashed) return { error: hashed.error, ok: false };
  return saveSourceHash(supabase, claimId, source, hashed.hash);
}

async function uploadHashSource(
  supabase: Supabase,
  claimId: string,
  source: SourceRow | undefined,
  file: File | null,
): Promise<ActionState> {
  const result = await uploadHashSourceAction(supabase, source, file);
  if (!result.ok) return { error: result.error, ok: false };
  revalidateDraft(claimId);
  return { error: "", ok: true };
}

export async function updateDraft(_state: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  const intent = String(formData.get("intent") ?? "");
  const claimId = String(formData.get("claim_id") ?? "");
  const supabase = await createClient();
  if (!supabase) return { error: "The server is not configured.", ok: false };

  const draft = await loadOpenDraft(supabase, claimId);
  if ("error" in draft) return { error: draft.error, ok: false };

  if (intent.startsWith("hash:")) {
    const sourceId = intent.slice("hash:".length);
    return hashSource(supabase, claimId, draft.sources.find((source) => source.id === sourceId));
  }

  if (intent.startsWith("upload-hash:")) {
    const sourceId = intent.slice("upload-hash:".length);
    const file = formData.get(`upload_file:${sourceId}`);
    return uploadHashSource(
      supabase,
      claimId,
      draft.sources.find((source) => source.id === sourceId),
      file instanceof File ? file : null,
    );
  }

  const input = draftInput(draft, formData);
  const plan = intent === "approve" ? approvalPlan(input) : savePlan(input);
  if ("blockers" in plan) return { error: plan.blockers.join(" "), ok: false };

  const result = await applySteps(supabase, plan.steps);
  if (result.error) {
    if (result.promoted) revalidatePublicMap();
    return { error: result.error, ok: false };
  }

  revalidateDraft(claimId);
  if (intent === "approve") {
    revalidatePublicMap();
    revalidatePath("/confirmed");
    revalidatePath(`/confirmed/${claimId}`);
    const sourceId = draft.sources[0]?.id ?? "";
    const remaining = sourceId === "" ? 0 : await countOpenOnSource(supabase, sourceId);
    if (remaining > 0 && sourceId !== "") redirect(approveGroupRedirect(sourceId, remaining));
    redirect(approveRedirect(claimId));
  }
  return { error: "", ok: true };
}

async function countOpenOnSource(supabase: Supabase, sourceId: string): Promise<number> {
  const { data: links, error } = await supabase
    .from("claim_sources")
    .select("claim_id")
    .eq("source_id", sourceId);
  if (error || !links) return 0;
  const ids = [...new Set(links.map((link) => link.claim_id).filter((id): id is string => typeof id === "string"))];
  if (ids.length === 0) return 0;
  const { count, error: claimError } = await supabase
    .from("claims")
    .select("id", { count: "exact", head: true })
    .in("id", ids)
    .in("review_status", ["draft", "needs_review"]);
  if (claimError || count === null) return 0;
  return count;
}

type TargetRow = {
  id: string;
  claim_key: string;
  version: number;
  review_status: string;
  from_entity_id: string | null;
  to_entity_id: string | null;
  claim_sources: { source_id: string }[] | null;
};

async function loadTarget(supabase: Supabase, targetId: string): Promise<AttachTarget | null> {
  const { data, error } = await supabase
    .from("claims")
    .select("id, claim_key, version, review_status, from_entity_id, to_entity_id, claim_sources(source_id)")
    .eq("id", targetId)
    .maybeSingle();
  if (error || !data) return null;
  const target = data as TargetRow;
  const { data: newer, error: newerError } = await supabase
    .from("claims")
    .select("id")
    .eq("claim_key", target.claim_key)
    .gt("version", target.version)
    .neq("review_status", "rejected")
    .limit(1);
  if (newerError) return null;
  return {
    claimId: target.id,
    reviewStatus: target.review_status,
    fromEntityId: target.from_entity_id ?? "",
    toEntityId: target.to_entity_id ?? "",
    isCurrent: (newer ?? []).length === 0,
    sourceIds: (target.claim_sources ?? []).map((link) => link.source_id),
  };
}

export async function attachDraftToClaim(_state: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  const claimId = String(formData.get("claim_id") ?? "");
  const targetId = String(formData.get("target_claim_id") ?? "");
  const supabase = await createClient();
  if (!supabase) return { error: "The server is not configured.", ok: false };

  const draft = await loadOpenDraft(supabase, claimId);
  if ("error" in draft) return { error: draft.error, ok: false };

  const input = draftInput(draft, formData);
  const saved = savePlan(input);
  if ("blockers" in saved) return { error: saved.blockers.join(" "), ok: false };
  const applied = await applySteps(supabase, saved.steps);
  if (applied.error) return { error: applied.error, ok: false };
  revalidateDraft(claimId);

  const target = await loadTarget(supabase, targetId);
  if (!target) return { error: "The existing claim was not found.", ok: false };

  const call = attachPlan(
    {
      claimId,
      reviewStatus: draft.claim.review_status,
      fromEntityId: draft.claim.from_entity_id ?? "",
      toEntityId: draft.claim.to_entity_id ?? "",
      sources: input.sources,
      entities: input.entities,
      confirmEntities: input.confirmEntities,
    },
    target,
  );
  if ("blockers" in call) return { error: call.blockers.join(" "), ok: false };

  const promoted = input.confirmEntities
    ? await promoteOpenEntities(supabase, input.entities ?? [])
    : { approvedNames: [], error: null };
  if (promoted.error) {
    if (promoted.approvedNames.length > 0) revalidatePublicMap();
    return { error: attachEntityFailure(promoted.approvedNames, promoted.error), ok: false };
  }

  const { data, error } = await supabase.rpc(call.rpc, call.args);
  if (error) {
    if (promoted.approvedNames.length > 0) revalidatePublicMap();
    return {
      error: attachEntityFailure(promoted.approvedNames, dbMessage(error, "The source was not added.")),
      ok: false,
    };
  }
  revalidatePublicMap();
  const newId = typeof data === "string" ? data : "";
  if (newId === "") {
    return { error: attachEntityFailure(promoted.approvedNames, "The source was not added."), ok: false };
  }

  revalidateDraft(claimId);
  revalidatePath("/confirmed");
  revalidatePath(`/confirmed/${targetId}`);
  revalidatePath(`/confirmed/${newId}`);
  redirect(attachRedirect(newId));
}

export async function deleteDraft(formData: FormData) {
  await requireAdmin();
  const claimId = String(formData.get("claim_id") ?? "");
  const supabase = await createClient();
  if (!supabase) redirect("/drafts?notice=delete-failed");

  const { data: claim, error: claimError } = await supabase
    .from("claims")
    .select("id, review_status")
    .eq("id", claimId)
    .maybeSingle();
  if (claimError || !claim) redirect("/drafts?notice=delete-failed");

  const call = deleteDraftCall(claim.id, claim.review_status);
  if ("error" in call) redirect("/drafts?notice=delete-failed");

  const { data: links } = await supabase
    .from("claim_sources")
    .select("source_id")
    .eq("claim_id", claim.id);
  const sourceIds = [...new Set((links ?? []).map((link) => link.source_id).filter((id): id is string => typeof id === "string"))];

  const { error } = await supabase.rpc(call.rpc, call.args);
  if (error) redirect("/drafts?notice=delete-failed");

  let sourceStays = false;
  if (sourceIds.length > 0) {
    const { data: still, error: stillError } = await supabase.from("sources").select("id").in("id", sourceIds);
    sourceStays = !stillError && (still ?? []).length > 0;
  }

  revalidatePath("/drafts");
  revalidatePath(`/drafts/${call.args.claim_id}`);
  redirect(sourceStays ? "/drafts?notice=deleted-kept" : "/drafts?notice=deleted");
}
