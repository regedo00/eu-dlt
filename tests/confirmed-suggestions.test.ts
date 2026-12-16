import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptFailureNotice,
  bulkAcceptNotice,
  bulkAcceptSomeOldNotice,
  buildConfirmedGatewayBody,
  confirmedAcceptIds,
  confirmedCandidatePayload,
  confirmedSuggestionsPath,
  DEFAULT_GATEWAY_MODEL,
  GATEWAY_CHAT_URL,
  gatewayModel,
  keepConfirmedSuggestions,
  parseConfirmedSuggestions,
  postGateway,
  runConfirmedSuggestions,
  singleClaimCandidates,
  type ConfirmedClaimCandidate,
  type ConfirmedRelationDraft,
} from "../lib/confirmed-suggestions";
import { loadPrompt } from "../lib/prompts";

const confirmedPrompt = loadPrompt("confirmed-relation");

const approved = "77777777-7777-4777-8777-777777777777";
const other = "99999999-9999-4999-8999-999999999999";
const draftId = "88888888-8888-4888-8888-888888888888";

const claims: ConfirmedClaimCandidate[] = [
  {
    id: approved,
    relation: "This deal is an example of a minibond.",
    fromName: "Suggestion From",
    toName: "Suggestion To",
    reviewStatus: "approved",
  },
  {
    id: other,
    relation: "cites",
    fromName: "Suggestion From",
    toName: "Suggestion To",
    reviewStatus: "approved",
  },
  {
    id: draftId,
    relation: "cites",
    fromName: "Suggestion From",
    toName: "Suggestion To",
    reviewStatus: "draft",
  },
];

function row(claimId: string, proposedValue: string): ConfirmedRelationDraft {
  return { claimId, proposedValue, reason: "The label is a sentence." };
}

test("the confirmed filter is relation and accept-all stays in it", () => {
  const rows = [
    { id: "a", job: "relation" },
    { id: "b", job: "relation" },
  ];
  assert.deepEqual(confirmedAcceptIds(rows, ""), ["a", "b"]);
  assert.deepEqual(confirmedAcceptIds(rows, "relation"), ["a", "b"]);
  assert.deepEqual(confirmedAcceptIds(rows, "kind"), ["a", "b"]);
  assert.equal(confirmedSuggestionsPath(""), "/confirmed?tab=suggestions");
  assert.equal(confirmedSuggestionsPath("relation"), "/confirmed?tab=suggestions&job=relation");
  assert.equal(
    confirmedSuggestionsPath("relation", "suggestions-ran"),
    "/confirmed?tab=suggestions&job=relation&notice=suggestions-ran",
  );
  assert.equal(confirmedSuggestionsPath("kind"), "/confirmed?tab=suggestions");
  assert.equal(confirmedSuggestionsPath("merge", "suggestion-failed"), "/confirmed?tab=suggestions&notice=suggestion-failed");
  assert.equal(confirmedSuggestionsPath("empty_field"), "/confirmed?tab=suggestions");
});

test("kind, merge, empty field, leave, and a draft claim are not kept", () => {
  const content = JSON.stringify({
    suggestions: [
      { job: "leave", claim_id: approved, proposed_value: "settles cash", reason: "No." },
      { action: "leave", job: "relation", claim_id: approved, proposed_value: "settles cash", reason: "No." },
      { job: "relation", claim_id: approved, proposed_value: "leave", reason: "No." },
      { job: "kind", entity_id: approved, proposed_value: "Central bank", reason: "Not this pass." },
      {
        job: "merge",
        entity_id: approved,
        survivor_entity_id: other,
        proposed_value: "Suggestion From",
        reason: "Not this pass.",
      },
      {
        job: "empty_field",
        source_id: draftId,
        field_name: "publisher",
        proposed_value: "Example Publisher",
        reason: "Not this pass.",
      },
      { job: "relation", claim_id: approved, proposed_value: "settles cash", reason: "The label is a sentence." },
      { job: "relation", claim_id: approved, proposed_value: "reports on", reason: "A second guess." },
      { job: "relation", claim_id: draftId, proposed_value: "reports on", reason: "Still a draft." },
      { claim_id: other, proposed_value: "reports on", reason: "A short verb." },
      { job: "relation", claim_id: other, proposed_value: "cites", reason: "Already the label." },
    ],
  });
  const parsed = parseConfirmedSuggestions(content);
  assert.equal(parsed.some((item) => item.proposedValue === "leave"), false);
  assert.equal(parsed.filter((item) => item.claimId === approved).length, 1);
  assert.equal(parsed.filter((item) => item.claimId === other).length, 1);
  const kept = keepConfirmedSuggestions(parsed, claims);
  assert.deepEqual(
    kept.map((item) => [item.claimId, item.proposedValue]),
    [
      [approved, "settles cash"],
      [other, "reports on"],
    ],
  );
  assert.equal(keepConfirmedSuggestions([row(approved, "This deal is an example of a minibond.")], claims).length, 0);
  assert.equal(keepConfirmedSuggestions([row(other, "cites")], claims).length, 0);
  assert.equal(keepConfirmedSuggestions([row(draftId, "reports on")], claims).length, 0);
});

test("the payload is approved claims and one gateway call", async () => {
  const payload = confirmedCandidatePayload(claims);
  assert.deepEqual(Object.keys(payload), ["claims"]);
  assert.deepEqual(
    payload.claims.map((item) => item.id),
    [approved, other],
  );
  const packed = JSON.stringify(payload);
  assert.equal(packed.includes("legal_state"), false);
  assert.equal(packed.includes("rights_class"), false);
  assert.equal(packed.includes("review_status"), false);
  assert.equal(packed.includes("last_verified_at"), false);
  assert.equal(packed.includes("empty_field"), false);
  assert.equal(packed.includes(draftId), false);

  const body = buildConfirmedGatewayBody(gatewayModel(undefined), claims, confirmedPrompt);
  assert.equal(gatewayModel(undefined), DEFAULT_GATEWAY_MODEL);
  assert.match(body, /alibaba\/qwen3\.7-flash/);
  assert.match(confirmedPrompt.system, /Do not propose a kind, a merge, or an empty field/);
  assert.match(confirmedPrompt.system, /relation_label/);
  assert.equal(body.includes("gateway-secret-value"), false);

  let posts = 0;
  const recorded: string[] = [];
  const result = await runConfirmedSuggestions({
    apiKey: "gateway-secret-value",
    model: "reflection/beam-free",
    prompt: confirmedPrompt,
    claims,
    post: async () => {
      posts += 1;
      return JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                suggestions: [
                  { job: "kind", proposed_value: "Central bank", reason: "No." },
                  { job: "relation", claim_id: approved, proposed_value: "settles cash", reason: "The label is a sentence." },
                  { job: "relation", claim_id: draftId, proposed_value: "reports on", reason: "Draft." },
                ],
              }),
            },
          },
        ],
      });
    },
    record: async (item) => {
      recorded.push(item.claimId);
      return "inserted";
    },
  });
  assert.equal(posts, 1);
  assert.deepEqual(result, { ok: true, recorded: 1 });
  assert.deepEqual(recorded, [approved]);
});

test("a missing gateway key writes nothing and the request does not carry the key", async () => {
  let posted = false;
  let recorded = false;
  const missing = await runConfirmedSuggestions({
    apiKey: "",
    model: gatewayModel("  "),
    prompt: confirmedPrompt,
    claims,
    post: async () => {
      posted = true;
      return "";
    },
    record: async () => {
      recorded = true;
      return "inserted";
    },
  });
  assert.equal(missing.ok, false);
  if (missing.ok) return;
  assert.match(missing.error, /AI_GATEWAY_API_KEY is not set/);
  assert.equal(posted, false);
  assert.equal(recorded, false);

  const body = buildConfirmedGatewayBody(DEFAULT_GATEWAY_MODEL, claims, confirmedPrompt);
  const secret = "gateway-secret-value";
  let called = false;
  await assert.rejects(
    () =>
      postGateway("", body, async () => {
        called = true;
        return new Response("");
      }),
    /AI_GATEWAY_API_KEY is not set/,
  );
  assert.equal(called, false);

  let seenUrl = "";
  let seenBody = "";
  await postGateway(secret, body, async (url, init) => {
    seenUrl = String(url);
    seenBody = String(init?.body ?? "");
    return new Response(JSON.stringify({ choices: [{ message: { content: "{\"suggestions\":[]}" } }] }));
  });
  assert.equal(seenUrl, GATEWAY_CHAT_URL);
  assert.equal(seenBody.includes(secret), false);
});

test("a reply that only reasoned still records a relation and does not write the claim itself", async () => {
  const recorded: string[] = [];
  const result = await runConfirmedSuggestions({
    apiKey: "gateway-secret-value",
    model: DEFAULT_GATEWAY_MODEL,
    prompt: confirmedPrompt,
    claims,
    post: async () =>
      JSON.stringify({
        choices: [
          {
            message: {
              content: null,
              reasoning: JSON.stringify({
                suggestions: [
                  {
                    job: "Relation",
                    claim_id: approved,
                    proposed_value: "settles cash",
                    reason: "The label is a sentence.",
                  },
                  {
                    job: "kind",
                    claim_id: other,
                    proposed_value: "Central bank",
                    reason: "Not a relation.",
                  },
                ],
              }),
            },
          },
        ],
      }),
    record: async (item) => {
      recorded.push(item.claimId);
      return "inserted";
    },
  });
  assert.deepEqual(result, { ok: true, recorded: 1 });
  assert.deepEqual(recorded, [approved]);
});

test("a run for one claim sends only that claim, and nothing for a claim that is not a candidate", async () => {
  const claims: ConfirmedClaimCandidate[] = [
    { id: "current", relation: "authorised", fromName: "A", toName: "B", reviewStatus: "approved" },
    { id: "other", relation: "licensed", fromName: "C", toName: "D", reviewStatus: "approved" },
  ];
  const one = singleClaimCandidates(claims, "current");
  assert.deepEqual(one.map((row) => row.id), ["current"]);
  assert.deepEqual(singleClaimCandidates(claims, "old-version"), []);

  const bodies: string[] = [];
  const result = await runConfirmedSuggestions({
    apiKey: "key",
    model: DEFAULT_GATEWAY_MODEL,
    prompt: confirmedPrompt,
    claims: one,
    post: async (body) => {
      bodies.push(JSON.stringify(body));
      return JSON.stringify({ choices: [{ message: { content: JSON.stringify({ suggestions: [] }) } }] });
    },
    record: async () => "inserted",
  });
  assert.equal(result.ok, true);
  assert.equal(bodies.length, 1);
  assert.match(bodies[0], /current/);
  assert.doesNotMatch(bodies[0], /"other"/);
});

test("bulk accept says when some suggestions were for an old version", () => {
  assert.equal(bulkAcceptNotice(3, 3), "suggestions-accepted");
  assert.equal(bulkAcceptNotice(1, 1), "suggestions-accepted");
  assert.equal(bulkAcceptNotice(3, 2), "suggestions-some-old");
  assert.equal(bulkAcceptNotice(2, 0), "suggestions-some-old");

  const one = bulkAcceptSomeOldNotice(1, 2);
  assert.equal(one.tone, "ok");
  assert.equal(
    one.text,
    "1 suggestion was accepted. 2 are for an old version of a claim and were left open. Dismiss them, and run a suggestion from the current version.",
  );
  const many = bulkAcceptSomeOldNotice(3, 1);
  assert.equal(many.tone, "ok");
  assert.match(many.text, /^3 suggestions were accepted\./);
  const none = bulkAcceptSomeOldNotice(0, 2);
  assert.equal(none.tone, "error");
  assert.match(none.text, /^0 suggestions were accepted\./);
});

test("accepting a suggestion for an old version says so", () => {
  assert.equal(
    acceptFailureNotice("This is an old version of the claim, kept as history. Edit the current version."),
    "suggestion-old-version",
  );
  assert.equal(acceptFailureNotice("permission denied"), "suggestion-failed");
  assert.equal(acceptFailureNotice(undefined), "suggestion-failed");
});
