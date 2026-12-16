import assert from "node:assert/strict";
import test from "node:test";
import { draftClaimsInsert, draftInsert } from "../lib/draft-insert";

const ready = {
  url: "https://www.esma.europa.eu/sites/default/files/hot-article.pdf",
  title: "Hot article",
  relation: "reports on",
  legalState: "guidance",
  body: "ESMA described the pilot. The abstract is not a quotation.",
  locator: "1 Executive Summary",
  entityName: "ESMA",
  entityKind: "EU institution",
  otherEntityName: "DLT Pilot Regime",
  otherEntityKind: "Regulation",
};

test("a hot article is a draft insert and does not approve", () => {
  const draft = draftInsert(ready);
  assert.equal("error" in draft, false);
  if ("error" in draft) return;
  assert.equal(draft.rpc, "admin_insert_draft");
  assert.deepEqual(Object.keys(draft.args).sort(), [
    "p_body",
    "p_from_entity_jurisdiction",
    "p_from_entity_kind",
    "p_from_entity_name",
    "p_legal_state",
    "p_locator",
    "p_publication_date",
    "p_relation",
    "p_title",
    "p_to_entity_jurisdiction",
    "p_to_entity_kind",
    "p_to_entity_name",
    "p_url",
  ]);
  assert.equal(draft.args.p_from_entity_name, "ESMA");
  assert.equal(draft.args.p_to_entity_name, "DLT Pilot Regime");
  assert.equal(draft.args.p_title, "Hot article");
  const packed = JSON.stringify(draft);
  assert.equal(packed.includes("review_status"), false);
  assert.equal(packed.includes("last_verified_at"), false);
  assert.equal(packed.includes("rights_class"), false);
  assert.equal(draft.args.p_legal_state, "guidance");
  assert.equal(draft.args.p_body, ready.body);
  assert.equal(draft.args.p_locator, ready.locator);
  assert.equal(draft.args.p_publication_date, null);
});

test("a non-English URL is not inserted as a source", () => {
  const draft = draftInsert({
    ...ready,
    url: "https://finance.ec.europa.eu/news/example_de",
  });
  assert.deepEqual(draft, { error: "Use the English page. A non-English URL is not a source." });
});

test("a sentence about an example is not inserted", () => {
  const example =
    "UniCredit and Cassa Depositi e Prestiti structured the first Italian minibond fully tokenised on a public blockchain.";
  const draft = draftInsert({
    ...ready,
    relation: example,
    title: example,
  });
  assert.equal("error" in draft, true);
  if (!("error" in draft)) return;
  assert.equal(draft.error, 'The word "blockchain." cannot be in the relation. Nothing was saved.');
});

test("an http URL is refused", () => {
  const draft = draftInsert({ ...ready, url: "http://www.esma.europa.eu/example" });
  assert.equal("error" in draft, true);
});

function manyClaim(patch: Record<string, string | boolean> = {}) {
  return {
    relation: ready.relation,
    legalState: ready.legalState,
    body: ready.body,
    locator: ready.locator,
    entityName: ready.entityName,
    entityKind: ready.entityKind,
    otherEntityName: ready.otherEntityName,
    otherEntityKind: ready.otherEntityKind,
    bodyAiSuggested: true,
    ...patch,
  };
}

test("one source packs 1 to 3 claims and refuses an empty, a fourth, or a duplicate", () => {
  const base = { url: ready.url, title: ready.title, publicationDate: "2026-11-24" };
  const empty = draftClaimsInsert({ ...base, claims: [] });
  const four = draftClaimsInsert({
    ...base,
    claims: [manyClaim(), manyClaim(), manyClaim(), manyClaim({ relation: "records" })],
  });
  assert.equal("error" in empty && empty.error, "A hot article saves 1 to 3 claims. Nothing was saved.");
  assert.equal("error" in four && four.error, "A hot article saves 1 to 3 claims. Nothing was saved.");
  const duplicate = draftClaimsInsert({ ...base, claims: [manyClaim(), manyClaim()] });
  assert.equal("error" in duplicate && duplicate.error, "Two claims are the same. Nothing was saved.");
  const packed = draftClaimsInsert({
    ...base,
    claims: [manyClaim(), manyClaim({ relation: "records", otherEntityName: "MiCA" })],
  });
  assert.equal("error" in packed, false);
  if ("error" in packed) return;
  assert.equal(packed.rpc, "admin_insert_draft_claims");
  assert.equal(packed.args.p_claims.length, 2);
  assert.equal(packed.args.p_claims[0].body_ai_suggested, true);
  assert.equal(packed.args.p_claims[0].from_entity_name, "ESMA");
  assert.equal(packed.args.p_claims[1].relation, "records");
  assert.equal(packed.args.p_publication_date, "2026-11-24");
  const packedText = JSON.stringify(packed);
  assert.equal(packedText.includes("review_status"), false);
  assert.equal(packedText.includes("last_verified_at"), false);
  assert.equal(packedText.includes("rights_class"), false);
});
