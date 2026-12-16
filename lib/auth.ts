import { redirect } from "next/navigation";
import { createClient } from "./supabase/server";

export type ConsoleRole = "super_admin" | "admin";

export async function requireAdmin(): Promise<{ userId: string; role: ConsoleRole }> {
  const supabase = await createClient();
  if (!supabase) redirect("/login?notice=config");
  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (error || typeof userId !== "string" || userId === "") redirect("/login");
  const { data: row, error: roleError } = await supabase
    .from("admin_users")
    .select("role")
    .eq("user_id", userId)
    .maybeSingle();
  if (roleError) redirect("/login?notice=schema");
  if (row?.role !== "super_admin" && row?.role !== "admin") {
    await supabase.auth.signOut();
    redirect("/login?notice=not-admin");
  }
  return { userId, role: row.role };
}
