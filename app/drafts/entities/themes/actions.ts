"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { dbMessage } from "@/lib/db-message";
import { themeInputProblems } from "@/lib/entity-themes";
import { revalidatePublicMap } from "@/lib/public-map-cache";
import { createClient } from "@/lib/supabase/server";

export type ThemeActionState = { error: string; ok: boolean };

const start: ThemeActionState = { error: "", ok: false };

function refresh() {
  revalidatePublicMap();
  revalidatePath("/drafts/entities/themes");
  revalidatePath("/drafts/entities");
  revalidatePath("/confirmed");
}

export async function addTheme(_state: ThemeActionState, formData: FormData): Promise<ThemeActionState> {
  await requireAdmin();
  const group = String(formData.get("group") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const label = String(formData.get("label") ?? "");
  const description = String(formData.get("description") ?? "");
  const problem = themeInputProblems({ slug, label, description })[0];
  if (problem) return { error: problem, ok: false };
  const supabase = await createClient();
  if (!supabase) return { ...start, error: "The server is not configured." };
  const { error } = await supabase.rpc("admin_add_theme", {
    p_group: group,
    p_slug: slug,
    p_label: label,
    p_description: description,
  });
  if (error) return { ...start, error: dbMessage(error, "The theme was not added.") };
  refresh();
  return { error: "", ok: true };
}

export async function updateTheme(_state: ThemeActionState, formData: FormData): Promise<ThemeActionState> {
  await requireAdmin();
  const slug = String(formData.get("slug") ?? "");
  const label = String(formData.get("label") ?? "");
  const description = String(formData.get("description") ?? "");
  const group = String(formData.get("group") ?? "");
  const problem = themeInputProblems({ slug, label, description })[0];
  if (problem) return { error: problem, ok: false };
  const supabase = await createClient();
  if (!supabase) return { ...start, error: "The server is not configured." };
  const { error } = await supabase.rpc("admin_update_theme", {
    p_slug: slug,
    p_label: label,
    p_description: description,
    p_group: group,
  });
  if (error) return { ...start, error: dbMessage(error, "The theme was not saved.") };
  refresh();
  return { error: "", ok: true };
}

export async function setThemeActive(_state: ThemeActionState, formData: FormData): Promise<ThemeActionState> {
  await requireAdmin();
  const slug = String(formData.get("slug") ?? "");
  const active = String(formData.get("active") ?? "") === "true";
  const supabase = await createClient();
  if (!supabase) return { ...start, error: "The server is not configured." };
  const { error } = await supabase.rpc("admin_set_theme_active", {
    p_slug: slug,
    p_active: active,
  });
  if (error) return { ...start, error: dbMessage(error, "The theme was not changed.") };
  refresh();
  return { error: "", ok: true };
}
