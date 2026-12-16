import assert from "node:assert/strict";
import test from "node:test";
import {
  approvalPlan,
  approvedClaimDate,
  attachEntityFailure,
  attachPlan,
  dateFromSources,
  savePlan,
  type ApprovalInput,
  type ApprovalSource,
  type AttachDraft,
  type AttachTarget,
} from "../lib/approval";

const openSource: ApprovalSource = {
  sourceId: "source-1",
  shortId: "",
  sourceStatus: "draft",
  rightsClass: "summary_ok",
  contentHash: "b".repeat(64),
  publicationDate: "2026-11-11",
  locator: "Article 1",
};

const ready: ApprovalInput = {
  claimId: "claim-1",
  legalState: "guidance",
  body: "A short abstract.",
  relation: "reports on",
  relationshipDate: "",
  publishedAt: "",
  adoptedAt: "",
  applicableFrom: "",
  observedAt: "",
  sources: [openSource],
};

function withSource(patch: Partial<ApprovalSource>, base: ApprovalInput = ready): ApprovalInput {
  return { ...base, sources: [{ ...base.sources[0], ...patch }, ...base.sources.slice(1)] };
}

const undated = withSource({ publicationDate: "" });

// Two approved, dated sources, like S23 and S24 on the workbook claim
// COUNCIL>MISP.
const twoApproved: ApprovalInput = {
  ...ready,
  sources: [
    { ...openSource, sourceId: "s24", shortId: "S24", sourceStatus: "approved", publicationDate: "2026-10-05", locator: "Para 1" },
    { ...openSource, sourceId: "s23", shortId: "S23", sourceStatus: "approved", publicationDate: "2026-10-09", locator: "Para 2" },
  ],
};

function blockers(input: ApprovalInput): string[] {
  const plan = approvalPlan(input);
  assert.equal("blockers" in plan, true, JSON.stringify(input));
  return "blockers" in plan ? plan.blockers : [];
}

function ops(input: ApprovalInput): string[] {
  const plan = approvalPlan(input);
  assert.equal("steps" in plan, true, JSON.stringify(plan));
  if (!("steps" in plan)) return [];
  const packed = JSON.stringify(plan.steps);
  assert.equal(packed.includes("review_status"), false);
  assert.equal(packed.includes("last_verified_at"), false);
  return plan.steps.map((step) => step.op);
}

test("approval calls promote_source and then promote_claim", () => {
  assert.deepEqual(ops(ready), [
    "update-source",
    "update-claim",
    "update-locator",
    "promote-source",
    "promote-claim",
  ]);
});

test("an approved source is not edited, and the claim is still promoted", () => {
  assert.deepEqual(ops(withSource({ sourceStatus: "approved" })), [
    "update-claim",
    "update-locator",
    "promote-claim",
  ]);
});

test("the gate blocks approval before any promote call", () => {
  const cases: ApprovalInput[] = [
    withSource({ rightsClass: "" }),
    withSource({ rightsClass: "do_not_use" }),
    withSource({ contentHash: "" }),
    withSource({ contentHash: "abc" }),
    { ...ready, legalState: "" },
    { ...ready, body: "   " },
    withSource({ locator: "" }),
    withSource({ sourceStatus: "rejected" }),
    { ...ready, sources: [] },
  ];
  for (const input of cases) {
    const plan = approvalPlan(input);
    assert.equal("blockers" in plan, true, JSON.stringify(input));
    if ("steps" in plan) {
      assert.equal(plan.steps.some((step) => step.op.startsWith("promote")), false);
    }
  }
});

test("approval is blocked when the source has no publication date", () => {
  const found = blockers(undated);
  assert.equal(found.some((text) => text.includes("source publication date")), true, found.join(" "));
  const approved = blockers({ ...withSource({ sourceStatus: "approved" }, undated), relationshipDate: "2026-11-10" });
  assert.equal(approved.some((text) => text.includes("approved source has no publication date")), true);
});

test("approval is blocked when the claim would still have no date", () => {
  const found = blockers(undated);
  assert.equal(found.some((text) => text.includes("Set a claim date")), true, found.join(" "));
  assert.equal(approvedClaimDate(undated), "");
});

test("a source date dates the claim, and a claim date is kept before it", () => {
  assert.equal(approvedClaimDate(ready), "2026-11-11");
  assert.equal(approvedClaimDate({ ...ready, relationshipDate: "2026-11-10" }), "2026-11-10");
  assert.equal(approvedClaimDate({ ...undated, applicableFrom: "2023-03-23" }), "2023-03-23");
  const withOwnDate = blockers({ ...undated, applicableFrom: "2023-03-23" });
  assert.equal(withOwnDate.some((text) => text.includes("Set a claim date")), false);
  assert.equal(withOwnDate.some((text) => text.includes("source publication date")), true);
});

test("approval writes both dates before any promote call", () => {
  const plan = approvalPlan({ ...withSource({ publicationDate: " 2026-11 " }), relationshipDate: "2026-11-10" });
  assert.equal("steps" in plan, true);
  if (!("steps" in plan)) return;
  const source = plan.steps.find((step) => step.op === "update-source");
  const claim = plan.steps.find((step) => step.op === "update-claim");
  assert.equal(source?.op === "update-source" && source.publicationDate, "2026-11");
  assert.equal(claim?.op === "update-claim" && claim.relationshipDate, "2026-11-10");
  const order = plan.steps.map((step) => step.op);
  assert.ok(order.indexOf("update-source") < order.indexOf("promote-source"));
});

test("a malformed date blocks approval and save", () => {
  for (const bad of ["2026-13", "2026-02-30", "11/11/2026", "2026-11-11T10:00", "26"]) {
    assert.equal(blockers(withSource({ publicationDate: bad })).length > 0, true, bad);
    assert.equal(blockers({ ...ready, relationshipDate: bad }).length > 0, true, bad);
    assert.equal("blockers" in savePlan(withSource({ publicationDate: bad })), true, bad);
    assert.equal("blockers" in savePlan({ ...ready, relationshipDate: bad }), true, bad);
  }
  for (const good of ["2026", "2026-11", "2024-02-29"]) {
    assert.equal("steps" in approvalPlan(withSource({ publicationDate: good })), true, good);
  }
});

test("save keeps an undated draft, and does not write the date of an approved source", () => {
  const plan = savePlan(withSource({ rightsClass: "", contentHash: "" }, undated));
  assert.equal("steps" in plan, true);
  const approved = savePlan(withSource({ sourceStatus: "approved", publicationDate: "2020" }));
  assert.equal("steps" in approved, true);
  if (!("steps" in approved)) return;
  assert.equal(approved.steps.some((step) => step.op === "update-source"), false);
});

test("two approved, dated sources: one locator step each and no blocker", () => {
  const plan = approvalPlan(twoApproved);
  assert.equal("steps" in plan, true, JSON.stringify(plan));
  if (!("steps" in plan)) return;
  assert.deepEqual(
    plan.steps.map((step) => step.op),
    ["update-claim", "update-locator", "update-locator", "promote-claim"],
  );
  const locators = plan.steps.flatMap((step) => (step.op === "update-locator" ? [`${step.sourceId}=${step.locator}`] : []));
  assert.deepEqual(locators, ["s24=Para 1", "s23=Para 2"]);
});

test("an open second source gets its own update and promote steps", () => {
  const input: ApprovalInput = { ...twoApproved, sources: [twoApproved.sources[0], { ...openSource, sourceId: "new" }] };
  const plan = approvalPlan(input);
  assert.equal("steps" in plan, true, JSON.stringify(plan));
  if (!("steps" in plan)) return;
  assert.deepEqual(
    plan.steps.map((step) => `${step.op}${"sourceId" in step ? `:${step.sourceId}` : ""}`),
    ["update-source:new", "update-claim", "update-locator:s24", "update-locator:new", "promote-source:new", "promote-claim"],
  );
});

test("an open source missing its hash or date is named in the blocker", () => {
  const input: ApprovalInput = {
    ...twoApproved,
    sources: [twoApproved.sources[0], { ...openSource, sourceId: "new", contentHash: "", publicationDate: "" }],
  };
  const found = blockers(input);
  assert.equal(found.some((text) => text.startsWith("Source 2: set a sha256 content hash")), true, found.join(" | "));
  assert.equal(found.some((text) => text.startsWith("Source 2: set the source publication date")), true, found.join(" | "));
  assert.equal(found.some((text) => text.startsWith("S24")), false, found.join(" | "));
});

test("an approved source with no date (like S3 or S66) blocks, naming it", () => {
  const input: ApprovalInput = {
    ...twoApproved,
    sources: [twoApproved.sources[0], { ...twoApproved.sources[1], shortId: "S66", publicationDate: "" }],
  };
  const found = blockers(input);
  assert.equal(found.some((text) => text.startsWith("S66: the approved source has no publication date")), true, found.join(" | "));
});

test("a rejected source blocks", () => {
  const input: ApprovalInput = {
    ...twoApproved,
    sources: [twoApproved.sources[0], { ...twoApproved.sources[1], sourceStatus: "rejected" }],
  };
  assert.equal(blockers(input).some((text) => text.includes("S23 is rejected")), true);
});

test("a blank locator on the second link blocks", () => {
  const input: ApprovalInput = {
    ...twoApproved,
    sources: [twoApproved.sources[0], { ...twoApproved.sources[1], locator: "  " }],
  };
  assert.equal(blockers(input).some((text) => text === "S23: the locator is empty."), true);
});

test("the claim date from several sources: most precise, then earliest, and the claim's own date wins", () => {
  const pair = (a: string, b: string): ApprovalInput => ({
    ...twoApproved,
    sources: [
      { ...twoApproved.sources[0], publicationDate: a },
      { ...twoApproved.sources[1], publicationDate: b },
    ],
  });
  assert.equal(approvedClaimDate(pair("2026-10", "2026-10-22")), "2026-10-22");
  assert.equal(approvedClaimDate(pair("2024-05-14", "2024-12-04")), "2024-05-14");
  assert.equal(approvedClaimDate(pair("2024-12-04", "2024-05-14")), "2024-05-14");
  assert.equal(approvedClaimDate(pair("2021", "2021-04")), "2021-04");
  assert.equal(approvedClaimDate({ ...pair("2026-10", "2026-10-22"), relationshipDate: "2026-06-11" }), "2026-06-11");
  assert.equal(approvedClaimDate({ ...pair("2024-05-14", "2024-12-04"), publishedAt: "2024-05-13" }), "2024-05-13");
  assert.equal(
    dateFromSources([
      { sourceId: "b", sourceStatus: "approved", publicationDate: "2025-01-01" },
      { sourceId: "a", sourceStatus: "rejected", publicationDate: "2020-01-01" },
      { sourceId: "c", sourceStatus: "draft", publicationDate: "2026-13" },
    ]),
    "2025-01-01",
  );
});

const draft: AttachDraft = {
  claimId: "draft-1",
  reviewStatus: "draft",
  fromEntityId: "bafin",
  toEntityId: "setur",
  sources: [{ ...openSource, sourceId: "new" }],
};

const target: AttachTarget = {
  claimId: "claim-v1",
  reviewStatus: "approved",
  fromEntityId: "bafin",
  toEntityId: "setur",
  isCurrent: true,
  sourceIds: ["s7"],
};

function attachBlockers(d: AttachDraft, t: AttachTarget): string[] {
  const plan = attachPlan(d, t);
  return "blockers" in plan ? plan.blockers : [];
}

test("attachPlan calls admin_attach_draft_source when everything is ready", () => {
  assert.deepEqual(attachPlan(draft, target), {
    rpc: "admin_attach_draft_source",
    args: { p_draft_claim_id: "draft-1", p_target_claim_id: "claim-v1" },
  });
  assert.equal("rpc" in attachPlan({ ...draft, sources: [{ ...openSource, sourceStatus: "approved" }] }, target), true);
});

test("attachPlan blocks a different to-entity, or the other direction", () => {
  assert.equal(attachBlockers(draft, { ...target, toEntityId: "esma" }).some((text) => text.includes("same two entities")), true);
  assert.equal(
    attachBlockers({ ...draft, fromEntityId: "setur", toEntityId: "bafin" }, target).some((text) => text.includes("same two entities")),
    true,
  );
  assert.equal(attachBlockers({ ...draft, toEntityId: "" }, { ...target, toEntityId: "" }).length > 0, true);
});

test("attachPlan blocks a target that is not current or not approved", () => {
  assert.equal(attachBlockers(draft, { ...target, isCurrent: false }).some((text) => text.includes("current version")), true);
  assert.equal(attachBlockers(draft, { ...target, reviewStatus: "rejected" }).some((text) => text.includes("not approved")), true);
});

test("attachPlan blocks a source the target already cites", () => {
  assert.equal(attachBlockers(draft, { ...target, sourceIds: ["s7", "new"] }).some((text) => text.includes("already cites")), true);
});

test("attachPlan blocks a draft with two sources", () => {
  const two = { ...draft, sources: [draft.sources[0], { ...openSource, sourceId: "other" }] };
  assert.equal(attachBlockers(two, target).some((text) => text.includes("exactly one source")), true);
});

test("approval is blocked while AI text is unconfirmed and a ticked box clears the flag", () => {
  const blocked = approvalPlan({ ...ready, bodyAiSuggested: true });
  assert.equal("blockers" in blocked, true);
  if (!("blockers" in blocked)) return;
  assert.equal(
    blocked.blockers.includes("Check the claim text against the source and tick the box before approving."),
    true,
  );
  const approved = approvalPlan({
    ...ready,
    bodyAiSuggested: true,
    confirmBody: true,
    sources: [{ ...openSource, sourceStatus: "approved" }],
  });
  assert.equal("steps" in approved, true);
  if (!("steps" in approved)) return;
  assert.equal(approved.steps.some((step) => step.op === "promote-source"), false);
  assert.equal(approved.steps.some((step) => step.op === "update-source"), false);
  const claim = approved.steps.find((step) => step.op === "update-claim");
  assert.equal(claim?.op === "update-claim" && claim.clearBodyAiSuggested, true);
  const saved = savePlan({
    ...ready,
    legalState: "",
    body: "",
    relation: "",
    confirmBody: true,
    sources: [{ ...openSource, rightsClass: "", contentHash: "", publicationDate: "", locator: "" }],
  });
  assert.equal("steps" in saved, true);
  if (!("steps" in saved)) return;
  const savedClaim = saved.steps.find((step) => step.op === "update-claim");
  assert.equal(savedClaim?.op === "update-claim" && savedClaim.clearBodyAiSuggested, true);
});

test("attachPlan blocks a source that is not ready to approve", () => {
  const notReady = (patch: Partial<ApprovalSource>) => attachBlockers({ ...draft, sources: [{ ...draft.sources[0], ...patch }] }, target);
  assert.equal(notReady({ publicationDate: "" }).length > 0, true);
  assert.equal(notReady({ contentHash: "" }).length > 0, true);
  assert.equal(notReady({ rightsClass: "do_not_use" }).length > 0, true);
  assert.equal(notReady({ locator: "" }).length > 0, true);
  assert.equal(notReady({ sourceStatus: "rejected" }).length > 0, true);
  assert.equal(attachBlockers({ ...draft, reviewStatus: "approved" }, target).length > 0, true);
});

const left = {
  entityId: "left",
  name: "Ws3a Left",
  kind: "National authority",
  jurisdiction: "EU",
  description: "The authority on the claim.",
  reviewStatus: "draft",
};

const right = {
  ...left,
  entityId: "right",
  name: "Ws3a Right",
  reviewStatus: "approved",
};

test("a draft entity blocks approval until the tickbox, then is promoted first", () => {
  const blocked = blockers({ ...ready, entities: [left, right] });
  assert.equal(
    blocked.some((text) => text.includes("Tick 'Also approve the new entities'")),
    true,
  );
  assert.equal(blocked.some((text) => text.includes("Ws3a Right")), false);
  const problem = blockers({
    ...ready,
    confirmEntities: true,
    entities: [{ ...left, description: "" }, right],
  });
  assert.equal(problem.some((text) => text.includes("Fix it in Entities first.")), true);
  const rejected = blockers({
    ...ready,
    confirmEntities: true,
    entities: [{ ...left, reviewStatus: "rejected" }],
  });
  assert.equal(rejected.some((text) => text.includes("is rejected")), true);
  assert.deepEqual(ops({ ...ready, confirmEntities: true, entities: [left, right, left] }), [
    "update-source",
    "update-claim",
    "update-locator",
    "promote-source",
    "promote-entity",
    "promote-claim",
  ]);
});

test("attach is blocked by the same entity rules", () => {
  const withEntities = { ...draft, entities: [left], confirmEntities: false };
  assert.equal(
    attachBlockers(withEntities, target).some((text) => text.includes("Tick 'Also approve the new entities'")),
    true,
  );
  assert.equal("rpc" in attachPlan({ ...withEntities, confirmEntities: true }, target), true);
});

test("a failed attach names the entity that was already approved", () => {
  assert.equal(
    attachEntityFailure(["European Union"], "a short ID is already in use"),
    "An entity was approved (European Union). It stays approved. The source was not added. a short ID is already in use",
  );
  assert.equal(
    attachEntityFailure(["European Union"], "The source was not added."),
    "An entity was approved (European Union). It stays approved. The source was not added.",
  );
  assert.equal(attachEntityFailure([], "The source was not added."), "The source was not added.");
  assert.equal(
    attachEntityFailure(["North issuer", "South venue"], "the claim was not found"),
    "An entity was approved (North issuer, South venue). It stays approved. The source was not added. the claim was not found",
  );
});

test("approvalPlan blocks internal notes in the abstract and in a locator", () => {
  assert.ok(
    blockers({ ...ready, body: "Distinct from earlier approvals (S83)." }).some((line) =>
      line.includes("internal note"),
    ),
  );
  const locatorLeak = withSource({ locator: "Paragraph citing S12" });
  assert.ok(blockers(locatorLeak).some((line) => line.includes("internal note")));
  assert.ok("steps" in approvalPlan(ready));
});

test("savePlan does not block internal notes in the abstract", () => {
  const plan = savePlan({ ...ready, body: "Distinct from earlier approvals (S83)." });
  assert.equal("steps" in plan, true);
});
