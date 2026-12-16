"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type LoginState = { error: string };

export async function signIn(_state: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (email === "" || password === "") return { error: "Enter an email and a password." };

  const supabase = await createClient();
  if (!supabase) {
    return { error: "The server is missing its Supabase URL or publishable key." };
  }

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: "Email or password is wrong." };

  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (typeof userId !== "string" || userId === "") return { error: "Email or password is wrong." };

  const { data: row } = await supabase
    .from("admin_users")
    .select("role")
    .eq("user_id", userId)
    .maybeSingle();
  if (row?.role !== "super_admin" && row?.role !== "admin") {
    await supabase.auth.signOut();
    return { error: "This account is not an admin." };
  }

  redirect("/drafts");
}

export async function signOut() {
  const supabase = await createClient();
  if (supabase) await supabase.auth.signOut();
  redirect("/login");
}
