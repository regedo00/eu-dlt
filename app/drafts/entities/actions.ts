"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { dbMessage } from "@/lib/db-message";
import { approveSelectedResult, draftEntityEdit } from "@/lib/entity-review";
import { revalidatePublicMap } from "@/lib/public-map-cache";
import { createClient } from "@/lib/supabase/server";

export type EntityActionState = { error: string; ok: boolean; detail: string; summary: string };

const start: EntityActionState = { error: "", ok: false, detail: "", summary: "" };

function refresh(id = "") {
  revalidatePublicMap();
  revalidatePath("/drafts/entities");
  revalidatePath("/drafts/entities/themes");
  revalidatePath("/drafts");
  revalidatePath("/confirmed");
  if (id !== "") revalidatePath(`/drafts/entities/${id}`);
}

export async function approveSelectedEntities(
  _state: EntityActionState,
  formData: FormData,
): Promise<EntityActionState> {
  await requireAdmin();
  const ids = formData.getAll("entity_id").map((value) => String(value)).filter((id) => id !== "");
  if (ids.length === 0) return { ...start, error: "Select an entity first." };
  const supabase = await createClient();
  if (!supabase) return { ...start, error: "The server is not configured." };
  const { data, error } = await supabase.rpc("admin_promote_entities", { p_ids: ids });
  if (error) return { ...start, error: dbMessage(error, "The entities were not approved.") };
  const rows = (data ?? []) as { entity_id: string; approved: boolean; problem: string | null }[];
  const { data: named } = await supabase.from("entities").select("id, name").in(
    "id",
    rows.map((row) => row.entity_id),
  );
  const names = new Map<string, string>();
  for (const row of (named ?? []) as { id: string; name: string | null }[]) {
    if (typeof row.name === "string" && row.name.trim() !== "") names.set(row.id, row.name.trim());
  }
  refresh();
  const result = approveSelectedResult(
    rows.map((row) => ({
      name: names.get(row.entity_id) ?? row.entity_id,
      approved: row.approved,
      problem: row.problem,
    })),
  );
  return { error: result.error, ok: result.ok, detail: result.detail, summary: result.summary };
}

export async function saveDraftEntity(
  _state: EntityActionState,
  formData: FormData,
): Promise<EntityActionState> {
  await requireAdmin();
  const id = String(formData.get("entity_id") ?? "");
  const call = draftEntityEdit({
    id,
    name: String(formData.get("name") ?? ""),
    kind: String(formData.get("kind") ?? ""),
    jurisdiction: String(formData.get("jurisdiction") ?? ""),
    description: String(formData.get("description") ?? ""),
    shortId: String(formData.get("short_id") ?? ""),
  });
  if ("error" in call) return { ...start, error: call.error };
  const supabase = await createClient();
  if (!supabase) return { ...start, error: "The server is not configured." };
  const { error } = await supabase.rpc(call.rpc, call.args);
  if (error) return { ...start, error: dbMessage(error, "The entity was not saved.") };
  refresh(id);
  return { error: "", ok: true, detail: "Saved.", summary: "" };
}

export async function approveEntity(
  _state: EntityActionState,
  formData: FormData,
): Promise<EntityActionState> {
  await requireAdmin();
  const id = String(formData.get("entity_id") ?? "");
  const supabase = await createClient();
  if (!supabase) return { ...start, error: "The server is not configured." };
  const { error } = await supabase.rpc("admin_promote_entity", { p_id: id });
  if (error) return { ...start, error: dbMessage(error, "The entity was not approved.") };
  refresh(id);
  redirect(`/drafts/entities/${id}?notice=approved`);
}

export async function rejectEntity(
  _state: EntityActionState,
  formData: FormData,
): Promise<EntityActionState> {
  await requireAdmin();
  const id = String(formData.get("entity_id") ?? "");
  const supabase = await createClient();
  if (!supabase) return { ...start, error: "The server is not configured." };
  const { error } = await supabase.rpc("admin_reject_entity", { p_id: id });
  if (error) return { ...start, error: dbMessage(error, "The entity was not rejected.") };
  refresh(id);
  redirect(`/drafts/entities/${id}?notice=rejected`);
}

export async function saveEntityThemes(
  _state: EntityActionState,
  formData: FormData,
): Promise<EntityActionState> {
  await requireAdmin();
  const id = String(formData.get("entity_id") ?? "");
  const themes = formData.getAll("theme").map((value) => String(value)).filter((slug) => slug !== "");
  const supabase = await createClient();
  if (!supabase) return { ...start, error: "The server is not configured." };
  const { error } = await supabase.rpc("admin_set_entity_themes", {
    p_entity_id: id,
    p_themes: themes,
  });
  if (error) return { ...start, error: dbMessage(error, "The themes were not saved.") };
  refresh(id);
  return { error: "", ok: true, detail: "Themes saved.", summary: "" };
}
