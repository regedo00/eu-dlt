import { isSourceOpen } from "@/lib/approval";
import { hashUploadedBytes, MAX_BYTES } from "@/lib/hash-url";

export type UploadHashSourceRow = {
  id: string;
  review_status: string;
};

export type UploadHashSupabase = {
  from(table: string): {
    update(values: { content_hash: string; retrieved_at: string }): {
      eq(column: string, value: string): {
        select(columns: string): PromiseLike<{
          data: { id: string }[] | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
};

export async function uploadHashSource(
  supabase: UploadHashSupabase,
  source: UploadHashSourceRow | undefined,
  file: File | null,
): Promise<{ ok: true; hash: string; retrievedAt: string } | { ok: false; error: string }> {
  if (!source) return { ok: false, error: "The source was not found." };
  if (!isSourceOpen(source.review_status)) {
    return { ok: false, error: "An approved source is not edited." };
  }
  if (!(file instanceof File)) {
    return { ok: false, error: "Choose a file to hash." };
  }
  if (file.size === 0) {
    return { ok: false, error: "Choose a file to hash." };
  }
  if (file.size > MAX_BYTES) {
    return { ok: false, error: "The page is too large to hash." };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const hashed = hashUploadedBytes(bytes);
  if ("error" in hashed) return { ok: false, error: hashed.error };
  const retrievedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from("sources")
    .update({ content_hash: hashed.hash, retrieved_at: retrievedAt })
    .eq("id", source.id)
    .select("id");
  if (error) return { ok: false, error: "The hash was not saved." };
  if (!data || data.length === 0) return { ok: false, error: "The hash was not saved." };
  return { ok: true, hash: hashed.hash, retrievedAt };
}