"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { loadMaintenanceCandidates, loadSuggestionRows } from "@/lib/load-suggestions";
import { loadPrompt } from "@/lib/prompts";
import {
  acceptAllIds,
  gatewayModel,
  postGateway,
  runMaintenance,
  suggestionRunNotice,
  suggestionsPath,
  type SuggestionDraft,
} from "@/lib/maintenance";
import { createClient } from "@/lib/supabase/server";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jobOf(formData: FormData): string {
  return String(formData.get("job") ?? "");
}

export async function runSuggestions(formData: FormData) {
  await requireAdmin();
  const job = jobOf(formData);
  const apiKey = process.env.AI_GATEWAY_API_KEY ?? "";
  if (apiKey.trim() === "") redirect(suggestionsPath(job, "suggestions-key"));

  const supabase = await createClient();
  if (!supabase) redirect(suggestionsPath(job, "suggestions-failed"));

  const loaded = await loadMaintenanceCandidates();
  if (loaded.error !== "") redirect(suggestionsPath(job, "suggestions-failed"));

  const model = gatewayModel(process.env.AI_GATEWAY_MODEL);
  const prompt = loadPrompt("draft-maintenance");
  const result = await runMaintenance({
    apiKey,
    model,
    prompt,
    candidates: loaded.candidates,
    post: (body) => postGateway(apiKey, body, fetch),
    record: (row) => recordSuggestion(supabase, row, model),
  });

  revalidatePath("/drafts");
  if (!result.ok) {
    const notice = suggestionRunNotice(result.error);
    redirect(suggestionsPath(job, notice));
  }
  redirect(suggestionsPath(job, result.recorded === 0 ? "suggestions-none" : "suggestions-ran"));
}

async function recordSuggestion(
  supabase: NonNullable<Awaited<ReturnType<typeof createClient>>>,
  row: SuggestionDraft,
  model: string,
): Promise<"inserted" | "duplicate" | "skipped"> {
  const { data, error } = await supabase.rpc("record_maintenance_suggestion", {
    p_job: row.job,
    p_entity_id: row.entityId,
    p_survivor_entity_id: row.survivorEntityId,
    p_claim_id: row.claimId,
    p_source_id: row.sourceId,
    p_field_name: row.fieldName,
    p_proposed_value: row.proposedValue,
    p_reason: row.reason,
    p_model_id: model,
  });
  if (error) {
    if (error.code === "55000" || error.code === "23514" || error.code === "P0002") {
      return "skipped";
    }
    throw new Error("A suggestion was not saved.");
  }
  return typeof data === "string" && data !== "" ? "inserted" : "duplicate";
}

export async function acceptSuggestion(formData: FormData) {
  await requireAdmin();
  const job = jobOf(formData);
  const id = String(formData.get("id") ?? "");
  if (!UUID_RE.test(id)) redirect(suggestionsPath(job, "suggestion-failed"));
  const supabase = await createClient();
  if (!supabase) redirect(suggestionsPath(job, "suggestion-failed"));
  const { error } = await supabase.rpc("accept_maintenance_suggestion", { p_id: id });
  if (error) redirect(suggestionsPath(job, "suggestion-failed"));
  revalidatePath("/drafts");
  redirect(suggestionsPath(job, "suggestion-accepted"));
}

export async function dismissSuggestion(formData: FormData) {
  await requireAdmin();
  const job = jobOf(formData);
  const id = String(formData.get("id") ?? "");
  if (!UUID_RE.test(id)) redirect(suggestionsPath(job, "suggestion-failed"));
  const supabase = await createClient();
  if (!supabase) redirect(suggestionsPath(job, "suggestion-failed"));
  const { error } = await supabase.rpc("dismiss_maintenance_suggestion", { p_id: id });
  if (error) redirect(suggestionsPath(job, "suggestion-failed"));
  revalidatePath("/drafts");
  redirect(suggestionsPath(job, "suggestion-dismissed"));
}

export async function acceptFilteredSuggestions(formData: FormData) {
  await requireAdmin();
  const job = jobOf(formData);
  const supabase = await createClient();
  if (!supabase) redirect(suggestionsPath(job, "suggestion-failed"));
  const loaded = await loadSuggestionRows();
  if (loaded.error !== "") redirect(suggestionsPath(job, "suggestion-failed"));
  const ids = acceptAllIds(loaded.rows, job);
  if (ids.length === 0) redirect(suggestionsPath(job));
  const { error } = await supabase.rpc("accept_maintenance_suggestions", { p_ids: ids });
  if (error) redirect(suggestionsPath(job, "suggestion-failed"));
  revalidatePath("/drafts");
  redirect(suggestionsPath(job, "suggestions-accepted"));
}
