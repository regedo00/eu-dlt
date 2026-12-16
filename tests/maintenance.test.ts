import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptAllIds,
  buildGatewayBody,
  candidatePayload,
  DEFAULT_GATEWAY_MODEL,
  filterSuggestions,
  GATEWAY_CHAT_URL,
  GATEWAY_REFUSED_ERROR,
  GATEWAY_VERIFY_ERROR,
  gatewayModel,
  keepSuggestions,
  suggestionRunNotice,
  messageContent,
  namesAreNarrower,
  parseSuggestionPayload,
  postGateway,
  relationPhraseProblem,
  runMaintenance,
  suggestionAction,
  suggestionDetail,
  suggestionsPath,
  type Candidates,
  type SuggestionDraft,
  type SuggestionView,
} from "../lib/maintenance";
import { runConfirmedSuggestions } from "../lib/confirmed-suggestions";
import { runHotArticleSuggest } from "../lib/hot-article-suggest";
import { loadPrompt } from "../lib/prompts";

const maintenancePrompt = loadPrompt("draft-maintenance");

const candidates: Candidates = {
  entities: [
    { id: "11111111-1111-4111-8111-111111111111", name: "Bank of Lithuania", kind: "National authority", reviewStatus: "draft" },
    { id: "22222222-2222-4222-8222-222222222222", name: "CNB", kind: "National authority", reviewStatus: "draft" },
    { id: "33333333-3333-4333-8333-333333333333", name: "Czech National Bank", kind: "National authority", reviewStatus: "draft" },
    { id: "44444444-4444-4444-8444-444444444444", name: "European Commission", kind: "EU institution", reviewStatus: "draft" },
    { id: "55555555-5555-4555-8555-555555555555", name: "European Commission (DG FISMA)", kind: "EU institution", reviewStatus: "draft" },
    { id: "66666666-6666-4666-8666-666666666666", name: "BaFin", kind: "National authority", reviewStatus: "approved" },
  ],
  claims: [
    {
      id: "77777777-7777-4777-8777-777777777777",
      relation: "This deal is an example of a minibond.",
      fromName: "CNB",
      toName: "Czech National Bank",
      reviewStatus: "draft",
    },
  ],
  sources: [
    {
      id: "88888888-8888-4888-8888-888888888888",
      title: "Bank of Lithuania news",
      url: "https://www.lb.lt/en/news",
      publisher: "",
      jurisdiction: "LT",
      sourceType: "",
      reviewStatus: "draft",
    },
  ],
};

function view(partial: Partial<SuggestionView> & Pick<SuggestionView, "id" | "job">): SuggestionView {
  return {
    entityId: null,
    survivorEntityId: null,
    claimId: null,
    sourceId: null,
    fieldName: null,
    proposedValue: "",
    reason: "Because.",
    entityName: "",
    entityKind: "",
    survivorName: "",
    relationLabel: "",
    fromName: "",
    toName: "",
    sourceTitle: "",
    sourceUrl: "",
    ...partial,
  };
}

test("the filter and accept-all stay inside the current job", () => {
  const rows = [
    view({ id: "a", job: "kind" }),
    view({ id: "b", job: "merge" }),
    view({ id: "c", job: "kind" }),
    view({ id: "d", job: "relation" }),
    view({ id: "e", job: "empty_field" }),
  ];
  assert.deepEqual(filterSuggestions(rows, "kind").map((row) => row.id), ["a", "c"]);
  assert.deepEqual(acceptAllIds(rows, "kind"), ["a", "c"]);
  assert.deepEqual(acceptAllIds(rows, "merge"), ["b"]);
  assert.deepEqual(acceptAllIds(rows, "relation"), ["d"]);
  assert.deepEqual(acceptAllIds(rows, "empty_field"), ["e"]);
  assert.deepEqual(acceptAllIds(rows, ""), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(acceptAllIds(rows, "leave"), ["a", "b", "c", "d", "e"]);
  assert.equal(suggestionsPath("kind"), "/drafts?tab=suggestions&job=kind");
  assert.equal(suggestionsPath(""), "/drafts?tab=suggestions");
});

test("a model leave is not stored and one target is kept once", () => {
  const content = JSON.stringify({
    suggestions: [
      { job: "leave", entity_id: candidates.entities[0].id, proposed_value: "Central bank", reason: "No." },
      { action: "leave", job: "kind", entity_id: candidates.entities[0].id, proposed_value: "Central bank", reason: "No." },
      { job: "kind", entity_id: candidates.entities[0].id, proposed_value: "leave", reason: "No." },
      { job: "kind", entity_id: candidates.entities[0].id, proposed_value: "Central bank", reason: "National central bank." },
      { job: "kind", entity_id: candidates.entities[0].id, proposed_value: "Issuer", reason: "A second guess." },
      { job: "merge", entity_id: candidates.entities[1].id, survivor_entity_id: candidates.entities[2].id, proposed_value: "CNB", reason: "Same bank." },
      { job: "relation", claim_id: candidates.claims[0].id, proposed_value: "settles cash", reason: "The label is a deal." },
      { job: "empty_field", source_id: candidates.sources[0].id, field_name: "publisher", proposed_value: "Bank of Lithuania", reason: "Named in the title." },
    ],
  });
  const parsed = parseSuggestionPayload(content);
  assert.equal(parsed.some((row) => row.job === "kind" && row.proposedValue === "leave"), false);
  assert.equal(parsed.filter((row) => row.job === "kind").length, 1);
  const kept = keepSuggestions(parsed, candidates);
  assert.deepEqual(
    kept.map((row) => row.job),
    ["kind", "merge", "relation", "empty_field"],
  );
  assert.equal(namesAreNarrower("European Commission", "European Commission (DG FISMA)"), true);
  assert.equal(namesAreNarrower("CNB", "Czech National Bank"), false);
  assert.equal(namesAreNarrower("DLT Pilot Regime", "DLT Pilot Regime (Reg. EU 2022/858)"), false);
  const directorate: SuggestionDraft = {
    job: "merge",
    entityId: candidates.entities[3].id,
    survivorEntityId: candidates.entities[4].id,
    claimId: null,
    sourceId: null,
    fieldName: null,
    proposedValue: "European Commission",
    reason: "Same body.",
  };
  assert.equal(keepSuggestions([directorate], candidates).length, 0);
  const approvedKind: SuggestionDraft = {
    job: "kind",
    entityId: candidates.entities[5].id,
    survivorEntityId: null,
    claimId: null,
    sourceId: null,
    fieldName: null,
    proposedValue: "Central bank",
    reason: "BaFin stays.",
  };
  assert.equal(keepSuggestions([approvedKind], candidates).length, 0);
});

test("a sentence is not a relation and a filled field is not proposed", () => {
  assert.equal(relationPhraseProblem("settles cash"), null);
  assert.ok(relationPhraseProblem("This deal is an example of a minibond."));
  const filled = keepSuggestions(
    [
      {
        job: "empty_field",
        entityId: null,
        survivorEntityId: null,
        claimId: null,
        sourceId: candidates.sources[0].id,
        fieldName: "jurisdiction",
        proposedValue: "Lithuania",
        reason: "Already set.",
      },
    ],
    candidates,
  );
  assert.equal(filled.length, 0);
});

test("the row shows the action, the names or the field, and the reason", () => {
  const kind = view({
    id: "1",
    job: "kind",
    entityName: "Bank of Lithuania",
    entityKind: "National authority",
    proposedValue: "Central bank",
    reason: "National central bank.",
  });
  assert.equal(suggestionAction(kind), "Change kind");
  assert.equal(suggestionDetail(kind), "Bank of Lithuania: National authority → Central bank");
  const merge = view({
    id: "2",
    job: "merge",
    entityName: "CNB",
    survivorName: "Czech National Bank",
    proposedValue: "CNB",
  });
  assert.equal(suggestionAction(merge), "Merge");
  assert.equal(suggestionDetail(merge), "CNB into Czech National Bank");
  const empty = view({
    id: "3",
    job: "empty_field",
    fieldName: "publisher",
    sourceTitle: "Bank of Lithuania news",
    proposedValue: "Bank of Lithuania",
  });
  assert.equal(suggestionAction(empty), "Fill publisher");
  assert.match(suggestionDetail(empty), /publisher → Bank of Lithuania/);
});

test("a missing gateway key writes nothing and the request does not carry the key", async () => {
  let posted = false;
  let recorded = false;
  const missing = await runMaintenance({
    apiKey: "",
    model: gatewayModel(undefined),
    prompt: maintenancePrompt,
    candidates,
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
  assert.equal(gatewayModel(undefined), DEFAULT_GATEWAY_MODEL);
  assert.equal(gatewayModel("  alibaba/qwen3.7-flash  "), "alibaba/qwen3.7-flash");

  const body = buildGatewayBody(DEFAULT_GATEWAY_MODEL, candidates, maintenancePrompt);
  const secret = "gateway-secret-value";
  assert.equal(body.includes(secret), false);
  assert.match(body, /alibaba\/qwen3\.7-flash/);
  assert.match(maintenancePrompt.system, /Central bank/);
  assert.match(maintenancePrompt.system, /European Commission \(DG FISMA\)/);
  assert.equal(JSON.stringify(candidatePayload(candidates)).includes("legal_state"), false);
  const request = JSON.parse(body) as {
    response_format: { type: string; json_schema: { name: string; schema: { properties: { suggestions: { items: { properties: { job: { enum: string[] } } } } } } } };
    reasoning: { effort: string; exclude: boolean };
  };
  assert.equal(request.response_format.type, "json_schema");
  assert.equal(request.response_format.json_schema.name, "draft-maintenance");
  assert.deepEqual(request.response_format.json_schema.schema.properties.suggestions.items.properties.job.enum, [
    "kind",
    "merge",
    "relation",
    "empty_field",
  ]);
  assert.deepEqual(request.reasoning, { effort: "low", exclude: true });
  assert.equal(maintenancePrompt.system.includes("Do not emit match"), true);

  let called = false;
  await assert.rejects(() => postGateway("", body, async () => {
    called = true;
    return new Response("");
  }), /AI_GATEWAY_API_KEY is not set/);
  assert.equal(called, false);

  let seenUrl = "";
  let seenAuth = "";
  let seenBody = "";
  const text = await postGateway(secret, body, async (url, init) => {
    seenUrl = String(url);
    seenAuth = new Headers(init?.headers).get("authorization") ?? "";
    seenBody = String(init?.body ?? "");
    return new Response(JSON.stringify({ choices: [{ message: { content: "{\"suggestions\":[]}" } }] }));
  });
  assert.equal(seenUrl, GATEWAY_CHAT_URL);
  assert.equal(seenAuth, `Bearer ${secret}`);
  assert.equal(seenBody.includes(secret), false);
  assert.match(text, /suggestions/);
});

test("run now records only the kept suggestions", async () => {
  const recorded: string[] = [];
  const result = await runMaintenance({
    apiKey: "gateway-secret-value",
    model: "reflection/beam-free",
    prompt: maintenancePrompt,
    candidates,
    post: async () =>
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                suggestions: [
                  { job: "leave", reason: "No.", proposed_value: "Central bank" },
                  {
                    job: "kind",
                    entity_id: candidates.entities[0].id,
                    proposed_value: "Central bank",
                    reason: "National central bank.",
                  },
                  {
                    job: "merge",
                    entity_id: candidates.entities[3].id,
                    survivor_entity_id: candidates.entities[4].id,
                    proposed_value: "European Commission",
                    reason: "Not the parent.",
                  },
                ],
              }),
            },
          },
        ],
      }),
    record: async (row) => {
      recorded.push(row.job);
      return "inserted";
    },
  });
  assert.deepEqual(result, { ok: true, recorded: 1 });
  assert.deepEqual(recorded, ["kind"]);
});

test("a reasoning reply and a capitalised job are still only suggestions", async () => {
  const payload = {
    suggestions: [
      {
        job: "Kind",
        entity_id: candidates.entities[0].id,
        proposed_value: "Central bank",
        reason: "National central bank.",
      },
      {
        job: "match",
        source_id: candidates.sources[0].id,
        proposed_value: "Lietuvos bankas",
        reason: "Near name.",
      },
    ],
  };
  const wrapped = JSON.stringify({
    choices: [
      {
        message: {
          content: [
            { type: "reasoning", text: "The kind should change." },
            { type: "text", text: JSON.stringify(payload) },
          ],
          reasoning: "ignore this {\"suggestions\":[]}",
        },
      },
    ],
  });
  assert.equal(messageContent(wrapped), JSON.stringify(payload));
  const recorded: string[] = [];
  const result = await runMaintenance({
    apiKey: "gateway-secret-value",
    model: DEFAULT_GATEWAY_MODEL,
    prompt: maintenancePrompt,
    candidates,
    post: async () => wrapped,
    record: async (row) => {
      recorded.push(row.job);
      return "inserted";
    },
  });
  assert.deepEqual(result, { ok: true, recorded: 1 });
  assert.deepEqual(recorded, ["kind"]);

  const prose = await runMaintenance({
    apiKey: "gateway-secret-value",
    model: DEFAULT_GATEWAY_MODEL,
    prompt: maintenancePrompt,
    candidates,
    post: async () =>
      JSON.stringify({ choices: [{ message: { content: "I cannot suggest a change." } }] }),
    record: async () => {
      throw new Error("wrote");
    },
  });
  assert.deepEqual(prose, {
    ok: false,
    error: "The model did not return suggestions. Nothing was saved.",
  });
});

test("a gateway 403 is a refusal and does not save", async () => {
  assert.equal(DEFAULT_GATEWAY_MODEL, "alibaba/qwen3.7-flash");
  const forbidden = JSON.stringify({ error: { message: "Forbidden.", type: "access_denied" } });
  let seenUrl = "";
  let seenAuth = "";
  const fetchImpl: typeof fetch = async (url, init) => {
    seenUrl = String(url);
    seenAuth = new Headers(init?.headers).get("authorization") ?? "";
    return new Response(forbidden, { status: 403 });
  };
  await assert.rejects(
    () => postGateway("gateway-secret-value", "{}", fetchImpl),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, GATEWAY_REFUSED_ERROR);
      assert.equal(error.message.includes("403"), false);
      assert.equal(error.message.includes("Forbidden"), false);
      assert.equal(error.message.includes("access_denied"), false);
      return true;
    },
  );
  assert.equal(seenUrl, GATEWAY_CHAT_URL);
  assert.equal(seenAuth, "Bearer gateway-secret-value");

  let recorded = 0;
  const record = async () => {
    recorded += 1;
    return "inserted" as const;
  };
  const drafts = await runMaintenance({
    apiKey: "gateway-secret-value",
    model: DEFAULT_GATEWAY_MODEL,
    prompt: maintenancePrompt,
    candidates,
    post: (body) => postGateway("gateway-secret-value", body, fetchImpl),
    record,
  });
  const confirmed = await runConfirmedSuggestions({
    apiKey: "gateway-secret-value",
    model: DEFAULT_GATEWAY_MODEL,
    prompt: loadPrompt("confirmed-relation"),
    claims: [],
    post: (body) => postGateway("gateway-secret-value", body, fetchImpl),
    record,
  });
  const article = await runHotArticleSuggest({
    url: "https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123~76b6f57b74.en.html",
    apiKey: "gateway-secret-value",
    model: DEFAULT_GATEWAY_MODEL,
    prompt: loadPrompt("hot-article"),
    read: async () => ({ title: "ECB", text: "The page names a subject and an action." }),
    post: (body) => postGateway("gateway-secret-value", body, fetchImpl),
  });
  assert.deepEqual(drafts, { ok: false, error: GATEWAY_REFUSED_ERROR });
  assert.deepEqual(confirmed, { ok: false, error: GATEWAY_REFUSED_ERROR });
  assert.deepEqual(article, { ok: false, error: GATEWAY_REFUSED_ERROR });
  assert.equal(recorded, 0);
  assert.equal(suggestionRunNotice(GATEWAY_REFUSED_ERROR), "suggestions-refused");

  const verifyFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        error: { type: "customer_verification_required", message: "Add a payment method." },
      }),
      { status: 403 },
    );
  await assert.rejects(
    () => postGateway("gateway-secret-value", "{}", verifyFetch),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, GATEWAY_VERIFY_ERROR);
      assert.equal(error.message.includes("403"), false);
      return true;
    },
  );
});
