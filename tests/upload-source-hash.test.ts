import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { MAX_BYTES, sha256Hex } from "../lib/hash-url";
import { uploadHashSource } from "../lib/upload-source-hash";

function stubSupabase() {
  let updateCalls = 0;
  let lastUpdate: { content_hash: string; retrieved_at: string } | null = null;
  const supabase = {
    from(table: string) {
      assert.equal(table, "sources");
      return {
        update(values: { content_hash: string; retrieved_at: string }) {
          updateCalls += 1;
          lastUpdate = values;
          return {
            eq(column: string, value: string) {
              assert.equal(column, "id");
              return {
                async select() {
                  return { data: [{ id: value }], error: null };
                },
              };
            },
          };
        },
      };
    },
    updateCalls: () => updateCalls,
    lastUpdate: () => lastUpdate,
  };
  return supabase;
}

test("uploadHashSource refuses an approved source and does not update", async () => {
  const supabase = stubSupabase();
  const file = new File([new Uint8Array([1, 2, 3])], "doc.pdf");
  const result = await uploadHashSource(
    supabase,
    { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", review_status: "approved" },
    file,
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error, "An approved source is not edited.");
  assert.equal(supabase.updateCalls(), 0);
});

test("uploadHashSource refuses an empty file and does not update", async () => {
  const supabase = stubSupabase();
  const result = await uploadHashSource(
    supabase,
    { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", review_status: "draft" },
    new File([], "empty.pdf"),
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error, "Choose a file to hash.");
  assert.equal(supabase.updateCalls(), 0);
});

test("uploadHashSource refuses file.size above 20 MB without reading", async () => {
  const supabase = stubSupabase();
  const file = new File([new Uint8Array([1])], "huge.pdf");
  Object.defineProperty(file, "size", { value: MAX_BYTES + 1 });
  const result = await uploadHashSource(
    supabase,
    { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", review_status: "draft" },
    file,
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error, "The page is too large to hash.");
  assert.equal(supabase.updateCalls(), 0);
});

test("uploadHashSource saves sha256 and retrieved_at for a valid file", async () => {
  const supabase = stubSupabase();
  const bytes = new TextEncoder().encode("fixture-upload");
  const file = new File([bytes], "doc.pdf");
  const result = await uploadHashSource(
    supabase,
    { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", review_status: "draft" },
    file,
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(supabase.updateCalls(), 1);
  const saved = supabase.lastUpdate();
  assert.equal(saved?.content_hash, sha256Hex(bytes));
  assert.equal(result.hash, saved?.content_hash);
  assert.equal(saved?.retrieved_at, result.retrievedAt);
  assert.equal(typeof saved?.retrieved_at, "string");
});

test("updateDraft calls requireAdmin before reading formData", () => {
  const action = readFileSync(new URL("../app/drafts/actions.ts", import.meta.url), "utf8");
  const adminIndex = action.indexOf("await requireAdmin()");
  const intentIndex = action.indexOf('formData.get("intent")');
  assert.equal(adminIndex >= 0, true);
  assert.equal(intentIndex >= 0, true);
  assert.equal(adminIndex < intentIndex, true);
});