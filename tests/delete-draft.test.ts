import assert from "node:assert/strict";
import test from "node:test";
import { applyDraftDelete, deleteDraftCall, draftDeleteName, type DraftWorld } from "../lib/delete-draft";

const claimId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const sourceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const entityId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const url = "https://www.esma.europa.eu/sites/default/files/hot-article.pdf";

function draftWorld(): DraftWorld {
  return {
    claims: [
      { id: claimId, reviewStatus: "draft", entityId, otherEntityId: null },
    ],
    links: [{ claimId, sourceId }],
    sources: [{ id: sourceId, url, reviewStatus: "draft" }],
    entities: [{ id: entityId }],
  };
}

test("confirming deletes a draft and frees the URL", () => {
  const world = draftWorld();
  const call = deleteDraftCall(claimId, "draft");
  assert.equal("error" in call, false);
  if ("error" in call) return;
  assert.equal(call.rpc, "admin_delete_draft");
  assert.deepEqual(call.args, { claim_id: claimId });
  const packed = JSON.stringify(call);
  assert.equal(packed.includes("review_status"), false);
  assert.equal(packed.includes("rejected"), false);
  assert.equal(packed.includes("last_verified_at"), false);

  const result = applyDraftDelete(world, { claimId, confirmed: true });
  assert.equal(result.removed, true);
  assert.deepEqual(result.freedUrls, [url]);
  assert.equal(result.world.claims.some((claim) => claim.id === claimId), false);
  assert.equal(result.world.links.length, 0);
  assert.equal(result.world.sources.some((source) => source.url === url), false);
  assert.deepEqual(result.world.entities, world.entities);
  assert.deepEqual(world, draftWorld());
});

test("cancel does not delete the draft", () => {
  const world = draftWorld();
  const result = applyDraftDelete(world, { claimId, confirmed: false });
  assert.equal(result.removed, false);
  assert.deepEqual(result.freedUrls, []);
  assert.deepEqual(result.world, world);
  assert.deepEqual(world, draftWorld());
});

test("an approved claim is refused", () => {
  const world = draftWorld();
  world.claims[0].reviewStatus = "approved";
  world.sources[0].reviewStatus = "approved";
  const before = structuredClone(world);
  assert.deepEqual(deleteDraftCall(claimId, "approved"), {
    error: "An approved claim is not deleted.",
  });
  const result = applyDraftDelete(world, { claimId, confirmed: true });
  assert.equal(result.removed, false);
  assert.deepEqual(result.freedUrls, []);
  assert.deepEqual(result.world, before);
  assert.equal(result.world.claims[0].reviewStatus, "approved");
  assert.equal(result.world.sources[0].reviewStatus, "approved");
});

test("a source or entity another claim uses is kept", () => {
  const world: DraftWorld = {
    claims: [
      { id: claimId, reviewStatus: "draft", entityId, otherEntityId: null },
      { id: otherId, reviewStatus: "needs_review", entityId, otherEntityId: null },
    ],
    links: [
      { claimId, sourceId },
      { claimId: otherId, sourceId },
    ],
    sources: [{ id: sourceId, url, reviewStatus: "draft" }],
    entities: [{ id: entityId }],
  };
  const result = applyDraftDelete(world, { claimId, confirmed: true });
  assert.equal(result.removed, true);
  assert.deepEqual(result.freedUrls, []);
  assert.deepEqual(result.world.sources, world.sources);
  assert.deepEqual(result.world.entities, world.entities);
  assert.equal(
    result.world.claims.some((claim) => claim.id === otherId && claim.entityId === entityId),
    true,
  );
  assert.equal(result.world.links.some((link) => link.claimId === otherId), true);
  const openCall = deleteDraftCall(otherId, "needs_review");
  assert.equal("error" in openCall, false);
  if ("error" in openCall) return;
  assert.equal(openCall.rpc, "admin_delete_draft");
});

test("an approved source stays when its draft claim is deleted", () => {
  const world = draftWorld();
  world.sources[0].reviewStatus = "approved";
  const result = applyDraftDelete(world, { claimId, confirmed: true });
  assert.equal(result.removed, true);
  assert.deepEqual(result.freedUrls, []);
  assert.equal(result.world.sources[0].reviewStatus, "approved");
  assert.equal(result.world.sources[0].url, url);
});

test("the dialog names the title, or the URL when the title is empty", () => {
  assert.equal(draftDeleteName("  ESMA note  ", url), "ESMA note");
  assert.equal(draftDeleteName("   ", `  ${url}  `), url);
  assert.equal(draftDeleteName("", url), url);
});

test("deleting one of three sibling drafts keeps the shared source", () => {
  const thirdId = "33333333-3333-4333-8333-333333333333";
  const world: DraftWorld = {
    claims: [
      { id: claimId, reviewStatus: "draft", entityId, otherEntityId: null },
      { id: otherId, reviewStatus: "draft", entityId, otherEntityId: null },
      { id: thirdId, reviewStatus: "needs_review", entityId, otherEntityId: null },
    ],
    links: [
      { claimId, sourceId },
      { claimId: otherId, sourceId },
      { claimId: thirdId, sourceId },
    ],
    sources: [{ id: sourceId, url, reviewStatus: "draft" }],
    entities: [{ id: entityId }],
  };
  const result = applyDraftDelete(world, { claimId, confirmed: true });
  assert.equal(result.removed, true);
  assert.deepEqual(result.freedUrls, []);
  assert.equal(result.world.sources.length, 1);
  assert.equal(result.world.sources[0]?.url, url);
  assert.deepEqual(
    result.world.claims.map((item) => item.id).sort(),
    [otherId, thirdId].sort(),
  );
  assert.equal(result.world.links.length, 2);
});

test("a missing claim id is not sent", () => {
  assert.deepEqual(deleteDraftCall("", "draft"), { error: "This claim was not found." });
  assert.equal("error" in deleteDraftCall("not-a-uuid", "draft"), true);
  assert.deepEqual(deleteDraftCall(claimId, "rejected"), {
    error: "This claim is not an open draft.",
  });
});
