import "server-only";
import { dbMessage } from "./db-message";
import { SUBMISSION_COLUMNS, SUBMISSION_PAGE_SIZE, toSubmissionRow, type SubmissionFilters, type SubmissionRow } from "./submissions";
import { createClient } from "./supabase/server";

const FAILED = "The submissions could not be read.";

// Reads with the signed-in admin's session, under row level security.
export async function loadSubmissions(
  filters: SubmissionFilters,
): Promise<{ rows: SubmissionRow[]; total: number; pending: number; error: string }> {
  const none = { rows: [], total: 0, pending: 0 };
  const supabase = await createClient();
  if (!supabase) return { ...none, error: FAILED };
  const from = (filters.page - 1) * SUBMISSION_PAGE_SIZE;
  let list = supabase
    .from("public_submissions")
    .select(SUBMISSION_COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + SUBMISSION_PAGE_SIZE - 1);
  if (filters.status !== "all") list = list.eq("status", filters.status);
  if (filters.kind !== "all") list = list.eq("kind", filters.kind);
  const [page, pending] = await Promise.all([
    list,
    supabase.from("public_submissions").select("id", { count: "exact", head: true }).eq("status", "pending"),
  ]);
  // PGRST103: the page is past the last row, for example after the last one on it was dismissed.
  if (page.error?.code === "PGRST103") return { ...none, pending: pending.count ?? 0, error: "" };
  if (page.error) return { ...none, error: dbMessage(page.error, FAILED) };
  const rows = (page.data as Record<string, unknown>[]).flatMap((row) => toSubmissionRow(row) ?? []);
  return { rows, total: page.count ?? rows.length, pending: pending.count ?? 0, error: "" };
}
