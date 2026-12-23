"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import {
  confirmedClaimEdit,
  confirmedEntityEdit,
  confirmedListPath,
  confirmedSourceEdit,
  type ConfirmedEditCall,
  type EditState,
} from "@/lib/confirmed-edit";
import { dbMessage } from "@/lib/db-message";
import { newVersionCall, newVersionDraftHref } from "@/lib/new-claim-version";
import { revalidatePublicMap } from "@/lib/public-map-cache";
import { rejectClaimCall } from "@/lib/reject-claim";
import { createClient } from "@/lib/supabase/server";

async function saveEdit(
  call: { error: string } | ConfirmedEditCall,
  tab: string,
  detailPath = "",
): Promise<EditState> {
  if ("error" in call) return { error: call.error };
  const supabase = await createClient();
  if (!supabase) return { error: "The row was not saved." };
  const { error } = await supabase.rpc(call.rpc, call.args);
  if (error) return { error: dbMessage(error, "The row was not saved.") };
  revalidatePublicMap();
  revalidatePath("/confirmed");
  revalidatePath("/");
  if (detailPath !== "") revalidatePath(detailPath);
  redirect(confirmedListPath(tab, "saved"));
}

export async function startNewVersion(formData: FormData) {
  await requireAdmin();
  const claimId = String(formData.get("claim_id") ?? "");
  const call = newVersionCall(claimId);
  if ("error" in call) redirect(`/confirmed/${claimId.trim() || "invalid"}?notice=new-version-failed`);

  const supabase = await createClient();
  if (!supabase) redirect(`/confirmed/${call.args.p_claim_id}?notice=new-version-failed`);
  const { data, error } = await supabase.rpc(call.rpc, call.args);
  if (error || typeof data !== "string") {
    redirect(`/confirmed/${call.args.p_claim_id}?notice=new-version-failed`);
  }

  revalidatePath("/drafts");
  revalidatePath(`/confirmed/${call.args.p_claim_id}`);
  redirect(newVersionDraftHref(data));
}

export async function rejectClaim(formData: FormData) {
  await requireAdmin();
  const call = rejectClaimCall(String(formData.get("claim_id") ?? ""));
  if ("error" in call) redirect("/confirmed?notice=reject-failed");

  const supabase = await createClient();
  if (!supabase) redirect("/confirmed?notice=reject-failed");
  const { error } = await supabase.rpc(call.rpc, call.args);
  if (error) redirect("/confirmed?notice=reject-failed");

  revalidatePublicMap();
  revalidatePath("/confirmed");
  revalidatePath(`/confirmed/${call.args.claim_id}`);
  revalidatePath("/");
  redirect("/confirmed?notice=rejected");
}

export async function editConfirmedEntity(_state: EditState, formData: FormData): Promise<EditState> {
  await requireAdmin();
  return saveEdit(
    confirmedEntityEdit({
      id: String(formData.get("entity_id") ?? ""),
      name: String(formData.get("name") ?? ""),
      kind: String(formData.get("kind") ?? ""),
      description: String(formData.get("description") ?? ""),
    }),
    "entities",
  );
}

export async function editConfirmedClaim(_state: EditState, formData: FormData): Promise<EditState> {
  await requireAdmin();
  const claimId = String(formData.get("claim_id") ?? "");
  return saveEdit(
    confirmedClaimEdit(claimId, String(formData.get("relation") ?? "")),
    "claims",
    `/confirmed/${claimId}`,
  );
}

export async function editConfirmedSource(_state: EditState, formData: FormData): Promise<EditState> {
  await requireAdmin();
  return saveEdit(
    confirmedSourceEdit({
      id: String(formData.get("source_id") ?? ""),
      publisher: String(formData.get("publisher") ?? ""),
      title: String(formData.get("title") ?? ""),
      jurisdiction: String(formData.get("jurisdiction") ?? ""),
      sourceType: String(formData.get("source_type") ?? ""),
    }),
    "sources",
  );
}
