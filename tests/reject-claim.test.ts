import assert from "node:assert/strict";
import test from "node:test";
import { rejectClaimCall } from "../lib/reject-claim";

test("reject calls admin_reject_claim and does not set review_status", () => {
  const call = rejectClaimCall(" 11111111-1111-4111-8111-111111111111 ");
  assert.equal("error" in call, false);
  if ("error" in call) return;
  assert.equal(call.rpc, "admin_reject_claim");
  assert.deepEqual(call.args, { claim_id: "11111111-1111-4111-8111-111111111111" });
  const packed = JSON.stringify(call);
  assert.equal(packed.includes("review_status"), false);
  assert.equal(packed.includes("last_verified_at"), false);
  assert.equal(packed.includes("rejected"), false);
});

test("a missing claim id is not sent", () => {
  assert.deepEqual(rejectClaimCall(""), { error: "This claim was not found." });
  assert.equal("error" in rejectClaimCall("not-a-uuid"), true);
});
