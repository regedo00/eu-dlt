import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  APPROVED_NOTICE,
  approveRedirect,
  draftVisit,
} from "../lib/draft-visit";

test("an approved claim leaves the draft page for its confirmed page", () => {
  const id = "59e95764-91da-4411-9671-65f980e8d03a";
  assert.deepEqual(draftVisit("approved", id), {
    confirmedHref: `/confirmed/${id}`,
    error: "",
  });
  assert.equal(approveRedirect(id), `/confirmed/${id}?notice=approved`);
  assert.deepEqual(draftVisit("draft", id), { confirmedHref: "", error: "" });
  assert.deepEqual(draftVisit("needs_review", id), { confirmedHref: "", error: "" });
  assert.deepEqual(draftVisit("rejected", id), {
    confirmedHref: "",
    error: "This claim is not an open draft.",
  });
  const page = readFileSync(new URL("../app/drafts/[id]/page.tsx", import.meta.url), "utf8");
  const confirmed = readFileSync(new URL("../app/confirmed/[id]/page.tsx", import.meta.url), "utf8");
  const action = readFileSync(new URL("../app/drafts/actions.ts", import.meta.url), "utf8");
  assert.equal(page.includes("draft.confirmedHref"), true);
  assert.equal(page.includes("Open confirmed claim"), true);
  assert.equal(confirmed.includes("{APPROVED_NOTICE}"), true);
  assert.equal(APPROVED_NOTICE, "Approved. The claim is confirmed.");
  assert.equal(action.includes("redirect(approveRedirect(claimId))"), true);
});
