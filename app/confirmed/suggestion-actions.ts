"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { loadPrompt } from "@/lib/prompts";
import {
  acceptFailureNotice,
  bulkAcceptNotice,
  confirmedAcceptIds,
  confirmedSuggestionsPath,
  gatewayModel,
  postGateway,
  runConfirmedSuggestions,
  singleClaimCandidates,
  type ConfirmedClaimCandidate,
  type ConfirmedRelationDraft,
} from "@/lib/confirmed-suggestions";
import { suggestionRunNotice } from "@/lib/maintenance";
import { loadConfirmedClaimCandidates, loadConfirmedSuggestions } from "@/lib/load-confirmed-suggestions";
import { revalidatePublicMap } from "@/lib/public-map-cache";
import { createClient } from "@/lib/supabase/server";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jobOf(formData: FormData): string {
  return String(formData.get("job") ?? "");
}

function refreshConfirmed() {
  revalidatePublicMap();
  revalidatePath("/confirmed", "layout");
  revalidatePath("/");
}

export async function runConfirmedRelationSuggestions(formData: FormData) {
  await requireAdmin();
  await runForClaims(jobOf(formData), (claims) => claims);
}

// One claim, from its confirmed page. Only the current version is a
// candidate, so a claim that was just given another source is run as itself.
export async function runConfirmedRelationSuggestionForClaim(formData: FormData) {
  await requireAdmin();
  const claimId = String(formData.get("claim_id") ?? "");
  const job = "relation";
  if (!UUID_RE.test(claimId)) redirect(confirmedSuggestionsPath(job, "suggestion-not-current"));
  await runForClaims(job, (claims) => {
    const one = singleClaimCandidates(claims, claimId);
    if (one.length === 0) redirect(confirmedSuggestionsPath(job, "suggestion-not-current"));
    return one;
  });
}

async function runForClaims(
  job: string,
  pick: (claims: ConfirmedClaimCandidate[]) => ConfirmedClaimCandidate[],
) {
  const apiKey = process.env.AI_GATEWAY_API_KEY ?? "";
  if (apiKey.trim() === "") redirect(confirmedSuggestionsPath(job, "suggestions-key"));

  const supabase = await createClient();
  if (!supabase) redirect(confirmedSuggestionsPath(job, "suggestions-failed"));

  const loaded = await loadConfirmedClaimCandidates();
  if (loaded.error !== "") redirect(confirmedSuggestionsPath(job, "suggestions-failed"));

  const model = gatewayModel(process.env.AI_GATEWAY_MODEL);
  const prompt = loadPrompt("confirmed-relation");
  const result = await runConfirmedSuggestions({
    apiKey,
    model,
    prompt,
    claims: pick(loaded.claims),
    post: (body) => postGateway(apiKey, body, fetch),
    record: (row) => recordSuggestion(supabase, row, model),
  });

  refreshConfirmed();
  if (!result.ok) {
    const notice = suggestionRunNotice(result.error);
    redirect(confirmedSuggestionsPath(job, notice));
  }
  redirect(
    confirmedSuggestionsPath(job, result.recorded === 0 ? "suggestions-none" : "suggestions-ran"),
  );
}

async function recordSuggestion(
  supabase: NonNullable<Awaited<ReturnType<typeof createClient>>>,
  row: ConfirmedRelationDraft,
  model: string,
): Promise<"inserted" | "duplicate" | "skipped"> {
  const { data, error } = await supabase.rpc("record_confirmed_relation_suggestion", {
    p_claim_id: row.claimId,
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

export async function acceptConfirmedSuggestion(formData: FormData) {
  await requireAdmin();
  const job = jobOf(formData);
  const id = String(formData.get("id") ?? "");
  if (!UUID_RE.test(id)) redirect(confirmedSuggestionsPath(job, "suggestion-failed"));
  const supabase = await createClient();
  if (!supabase) redirect(confirmedSuggestionsPath(job, "suggestion-failed"));
  const { error } = await supabase.rpc("accept_confirmed_relation_suggestion", { p_id: id });
  if (error) redirect(confirmedSuggestionsPath(job, acceptFailureNotice(error.message)));
  refreshConfirmed();
  redirect(confirmedSuggestionsPath(job, "suggestion-accepted"));
}

export async function dismissConfirmedSuggestion(formData: FormData) {
  await requireAdmin();
  const job = jobOf(formData);
  const id = String(formData.get("id") ?? "");
  if (!UUID_RE.test(id)) redirect(confirmedSuggestionsPath(job, "suggestion-failed"));
  const supabase = await createClient();
  if (!supabase) redirect(confirmedSuggestionsPath(job, "suggestion-failed"));
  const { error } = await supabase.rpc("dismiss_confirmed_relation_suggestion", { p_id: id });
  if (error) redirect(confirmedSuggestionsPath(job, "suggestion-failed"));
  refreshConfirmed();
  redirect(confirmedSuggestionsPath(job, "suggestion-dismissed"));
}

export async function acceptFilteredConfirmedSuggestions(formData: FormData) {
  await requireAdmin();
  const job = jobOf(formData);
  const supabase = await createClient();
  if (!supabase) redirect(confirmedSuggestionsPath(job, "suggestion-failed"));
  const loaded = await loadConfirmedSuggestions();
  if (loaded.error !== "") redirect(confirmedSuggestionsPath(job, "suggestion-failed"));
  const ids = confirmedAcceptIds(loaded.rows, job);
  if (ids.length === 0) redirect(confirmedSuggestionsPath(job));
  const { data, error } = await supabase.rpc("accept_confirmed_relation_suggestions", { p_ids: ids });
  if (error) redirect(confirmedSuggestionsPath(job, acceptFailureNotice(error.message)));
  const accepted = typeof data === "number" ? data : Number(data);
  if (!Number.isInteger(accepted) || accepted < 0) {
    redirect(confirmedSuggestionsPath(job, "suggestion-failed"));
  }
  refreshConfirmed();
  const notice = bulkAcceptNotice(ids.length, accepted);
  if (notice === "suggestions-some-old") {
    redirect(
      `${confirmedSuggestionsPath(job, notice)}&accepted=${accepted}&left=${ids.length - accepted}`,
    );
  }
  redirect(confirmedSuggestionsPath(job, notice));
}
