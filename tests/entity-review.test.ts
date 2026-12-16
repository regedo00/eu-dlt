import assert from "node:assert/strict";
import test from "node:test";
import {
  APPROVE_ENTITY_DESCRIPTION,
  approveSelectedResult,
  draftEntityEdit,
  entityApprovalProblems,
  entityApproveState,
  normalizeJurisdiction,
  reviewActorLabel,
} from "../lib/entity-review";

const complete = {
  name: "ESMA",
  kind: "EU institution",
  jurisdiction: "EU",
  description: "The EU securities regulator.",
};

test("approval problems match the database messages", () => {
  assert.equal(entityApprovalProblems(complete), null);
  assert.equal(
    entityApprovalProblems({ ...complete, kind: "policy package" }),
    "an entity kind must be one of the 14 canonical kinds",
  );
  assert.equal(
    entityApprovalProblems({ ...complete, kind: " regulation " }),
    "an entity kind must be one of the 14 canonical kinds",
  );
  assert.equal(entityApprovalProblems({ ...complete, name: "  " }), "an entity name is required");
  assert.equal(entityApprovalProblems({ ...complete, jurisdiction: "  " }), "a jurisdiction is required");
  assert.equal(entityApprovalProblems({ ...complete, jurisdiction: "GB" }), "Use UK, not GB.");
  assert.equal(entityApprovalProblems({ ...complete, jurisdiction: "EU / GB" }), "Use UK, not GB.");
  assert.equal(entityApprovalProblems({ ...complete, jurisdiction: "Global" }), "Use International, not Global.");
  assert.equal(entityApprovalProblems({ ...complete, description: "" }), APPROVE_ENTITY_DESCRIPTION);
  assert.equal(entityApprovalProblems({ ...complete, description: "a".repeat(401) }), APPROVE_ENTITY_DESCRIPTION);
  assert.equal(entityApprovalProblems({ ...complete, description: "a".repeat(400) }), null);
});

test("a jurisdiction token is rewritten and other codes stay", () => {
  assert.equal(normalizeJurisdiction("GB"), "UK");
  assert.equal(normalizeJurisdiction("EU / GB"), "EU / UK");
  assert.equal(normalizeJurisdiction("Global"), "International");
  assert.equal(normalizeJurisdiction("EU / CH"), "EU / CH");
  assert.equal(normalizeJurisdiction("GBR"), "GBR");
});

test("a draft edit builds the call and refuses a bad short ID or a long description", () => {
  const call = draftEntityEdit({
    id: "11111111-1111-4111-8111-111111111111",
    name: "  ESMA  ",
    kind: "EU institution",
    jurisdiction: "EU / GB",
    description: "The EU securities regulator.",
    shortId: "ESMA",
  });
  assert.equal("error" in call, false);
  if ("error" in call) return;
  assert.equal(call.rpc, "admin_update_draft_entity");
  assert.equal(call.args.p_name, "ESMA");
  assert.equal(call.args.p_jurisdiction, "EU / UK");
  assert.equal(call.args.p_short_id, "ESMA");
  assert.equal(
    "error" in
      draftEntityEdit({
        id: "11111111-1111-4111-8111-111111111111",
        name: "ESMA",
        kind: "EU institution",
        jurisdiction: "EU",
        description: "x".repeat(401),
        shortId: "",
      }),
    true,
  );
  const bad = draftEntityEdit({
    id: "11111111-1111-4111-8111-111111111111",
    name: "ESMA",
    kind: "EU institution",
    jurisdiction: "EU",
    description: "The EU securities regulator.",
    shortId: "esma",
  });
  assert.equal("error" in bad, true);
  if (!("error" in bad)) return;
  assert.equal(bad.error, "A short ID is 2 to 24 characters: A-Z, 0-9, and underscore.");
});

test("the detail page disables Approve when the entity has a problem", () => {
  const blocked = entityApproveState({ ...complete, description: "" });
  assert.equal(blocked.disabled, true);
  assert.equal(blocked.reason, APPROVE_ENTITY_DESCRIPTION);
  const ready = entityApproveState(complete);
  assert.equal(ready.disabled, false);
  assert.equal(ready.reason, null);
});

test("approve selected lines use names", () => {
  const mixed = approveSelectedResult([
    { name: "European Union", approved: true, problem: null },
    { name: "IOSCO", approved: false, problem: APPROVE_ENTITY_DESCRIPTION },
  ]);
  assert.equal(mixed.ok, false);
  assert.equal(mixed.detail, `European Union approved\nIOSCO: ${APPROVE_ENTITY_DESCRIPTION}`);
  assert.equal(mixed.detail.includes("00000000"), false);
  assert.equal(mixed.summary, "");

  const done = approveSelectedResult([
    { name: "European Union", approved: true, problem: null },
    { name: "IOSCO", approved: true, problem: null },
  ]);
  assert.equal(done.ok, true);
  assert.equal(done.error, "");
  assert.equal(done.summary, "2 approved: European Union, IOSCO");
  assert.equal(done.detail, "European Union approved\nIOSCO approved");
});

test("a log row names the person, the migration, or ingest", () => {
  assert.equal(reviewActorLabel(null, "postgres", null), "migration");
  assert.equal(reviewActorLabel(null, "ingest", null), "ingest");
  assert.equal(reviewActorLabel("user-1", "authenticated", "edoardo@example.com"), "edoardo@example.com");
  assert.equal(reviewActorLabel("user-1", "authenticated", null), "user-1");
});
