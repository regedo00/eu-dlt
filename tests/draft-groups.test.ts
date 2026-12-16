import assert from "node:assert/strict";
import test from "node:test";
import { HAND_TOPIC } from "../lib/claim-list";
import { groupBySource, type ClaimListRow, type ClaimSourceRow } from "../lib/claim-rows";

function source(id: string, title: string, status = "draft"): ClaimSourceRow {
  return {
    id,
    shortId: id.slice(0, 4),
    url: `https://example.test/${id}`,
    title,
    publisher: "Example",
    publicationDate: "2026-11-24",
    reviewStatus: status,
    rightsClass: "",
    contentHash: "",
    locator: "Article 1",
  };
}

function claim(patch: Partial<ClaimListRow> & Pick<ClaimListRow, "claimId" | "reviewStatus" | "sources">): ClaimListRow {
  return {
    claimKey: patch.claimId,
    version: 1,
    title: patch.sources[0]?.title ?? "",
    relation: "reports on",
    legalState: "guidance",
    body: "",
    sourceUrl: patch.sources[0]?.url ?? "",
    createdAt: "",
    lastVerifiedAt: "",
    publisher: "",
    topic: "dltpr",
    fromEntityId: "",
    toEntityId: "",
    fromName: "ESMA",
    toName: "DLT Pilot Regime",
    fromShortId: "",
    toShortId: "",
    fromKind: "",
    toKind: "",
    fromJurisdiction: "",
    toJurisdiction: "",
    fromDescription: "",
    toDescription: "",
    fromStatus: "",
    toStatus: "",
    relationshipDate: "",
    publishedAt: "",
    adoptedAt: "",
    applicableFrom: "",
    observedAt: "",
    bodyAiSuggested: false,
    ...patch,
  };
}

test("open drafts group by their first source and approved rows are only counted", () => {
  const shared = source("source-a", "Shared article");
  const other = source("source-b", "Other article");
  const approvedSource = source("source-a", "Shared article", "approved");
  const rows = [
    claim({ claimId: "open-2", reviewStatus: "needs_review", sources: [shared], topic: HAND_TOPIC, fromName: "ECB" }),
    claim({ claimId: "open-1", reviewStatus: "draft", sources: [shared, other], topic: "dltpr" }),
    claim({ claimId: "approved-1", reviewStatus: "approved", sources: [approvedSource, other] }),
    claim({ claimId: "rejected-1", reviewStatus: "rejected", sources: [shared] }),
    claim({ claimId: "open-b", reviewStatus: "draft", sources: [other], topic: "misp" }),
  ];
  const groups = groupBySource(rows);
  assert.deepEqual(
    groups.map((group) => group.sourceId),
    ["source-a", "source-b"],
  );
  assert.equal(groups[0]?.origin, "Hot article");
  assert.equal(groups[0]?.openCount, 2);
  assert.equal(groups[0]?.approvedCount, 1);
  assert.deepEqual(
    groups[0]?.claims.map((row) => row.claimId),
    ["open-2", "open-1"],
  );
  assert.equal(groups[1]?.origin, "misp");
  assert.equal(groups[1]?.openCount, 1);
  assert.equal(groups[1]?.approvedCount, 1);
  assert.equal(groups.some((group) => group.claims.some((row) => row.reviewStatus === "approved")), false);
});
