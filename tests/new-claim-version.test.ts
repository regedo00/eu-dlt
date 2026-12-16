import assert from "node:assert/strict";
import test from "node:test";
import { newVersionCall, newVersionDraftHref } from "../lib/new-claim-version";

const id = "11111111-1111-4111-8111-111111111111";

test("newVersionCall accepts a trimmed uuid", () => {
  assert.deepEqual(newVersionCall(`  ${id} `), {
    rpc: "admin_new_claim_version",
    args: { p_claim_id: id },
  });
});

test("newVersionCall rejects bad ids", () => {
  assert.deepEqual(newVersionCall(""), { error: "This claim was not found." });
  assert.deepEqual(newVersionCall("not-a-uuid"), { error: "This claim was not found." });
  assert.deepEqual(newVersionCall("  \n  "), { error: "This claim was not found." });
});

test("newVersionDraftHref points at the draft editor", () => {
  assert.equal(newVersionDraftHref(id), `/drafts/${id}`);
  assert.equal(newVersionDraftHref(` ${id} `), `/drafts/${id}`);
});