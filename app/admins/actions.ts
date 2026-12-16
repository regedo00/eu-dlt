"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createSecretClient } from "@/lib/supabase/secret";

export type AdminState = { error: string; ok: boolean };

export async function createAdmin(_state: AdminState, formData: FormData): Promise<AdminState> {
  const me = await requireAdmin();
  if (me.role !== "super_admin") {
    return { error: "Only a super admin can add an admin.", ok: false };
  }

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter an email address.", ok: false };
  }
  if (password.length < 8) {
    return { error: "Use a password of at least 8 characters.", ok: false };
  }
  if (password !== confirm) return { error: "The passwords do not match.", ok: false };

  let secret: ReturnType<typeof createSecretClient>;
  try {
    secret = createSecretClient();
  } catch {
    return { error: "SUPABASE_SECRET_KEY is not set on the server.", ok: false };
  }

  const { data, error } = await secret.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) return { error: "The admin was not created.", ok: false };

  const supabase = await createClient();
  if (!supabase) {
    await secret.auth.admin.deleteUser(data.user.id);
    return { error: "The server is not configured.", ok: false };
  }

  const { error: insertError } = await supabase.from("admin_users").insert({
    user_id: data.user.id,
    role: "admin",
  });
  if (insertError) {
    await secret.auth.admin.deleteUser(data.user.id);
    return { error: "The admin was not created.", ok: false };
  }

  revalidatePath("/admins");
  return { error: "", ok: true };
}

export async function removeAdmin(formData: FormData) {
  const me = await requireAdmin();
  if (me.role !== "super_admin") redirect("/drafts");

  const userId = String(formData.get("user_id") ?? "");
  if (userId === "" || userId === me.userId) redirect("/admins?notice=remove-failed");

  const supabase = await createClient();
  if (!supabase) redirect("/admins?notice=remove-failed");
  const { data: row } = await supabase
    .from("admin_users")
    .select("role")
    .eq("user_id", userId)
    .maybeSingle();
  if (row?.role !== "admin") redirect("/admins?notice=remove-failed");

  let secret: ReturnType<typeof createSecretClient>;
  try {
    secret = createSecretClient();
  } catch {
    redirect("/admins?notice=remove-failed");
  }

  const { error } = await secret.auth.admin.deleteUser(userId);
  if (error) redirect("/admins?notice=remove-failed");
  await supabase.from("admin_users").delete().eq("user_id", userId);
  revalidatePath("/admins");
  redirect("/admins?notice=removed");
}
