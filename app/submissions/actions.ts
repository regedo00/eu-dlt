"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { parseSubmissionFilters, submissionReview, submissionsHref } from "@/lib/submissions";
import { createClient } from "@/lib/supabase/server";

async function review(formData: FormData, status: "reviewed" | "dismissed") {
  const { userId } = await requireAdmin();
  const field = (name: string) => String(formData.get(name) ?? "");
  const filters = parseSubmissionFilters({ status: field("status"), kind: field("kind"), page: field("page") });
  const call = submissionReview(field("id"), status, userId, new Date());
  const supabase = call ? await createClient() : null;
  if (!call || !supabase) redirect(submissionsHref(filters, "failed"));

  const { data, error } = await supabase
    .from("public_submissions")
    .update(call.values)
    .eq("id", call.id)
    .eq("status", "pending")
    .select("id");
  if (error) redirect(submissionsHref(filters, "failed"));
  revalidatePath("/submissions");
  redirect(submissionsHref(filters, data.length === 0 ? "handled" : status));
}

export async function markSubmissionReviewed(formData: FormData) {
  await review(formData, "reviewed");
}

export async function dismissSubmission(formData: FormData) {
  await review(formData, "dismissed");
}
