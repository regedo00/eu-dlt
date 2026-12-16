import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildTaskBody, missingRequired, taskInput } from "../lib/categorize-task";
import {
  categorizeAndSaveHotArticle,
  HOT_ARTICLE_DROPPED_ERROR,
  HOT_ARTICLE_SLOW_ERROR,
  HOT_ARTICLE_WAIT_MS,
  pickOpenDraft,
  settleHotArticle,
  type OpenSourceRow,
} from "../lib/hot-article";
import { hotArticleTrigger } from "../lib/hot-article-url";
import {
  clipWaitMs,
  completeParallelTask,
  CREATE_TIMEOUT_MS,
  HOT_ARTICLE_BUDGET_MS,
  PAGE_MAX_DURATION_SECONDS,
  ParallelTaskError,
  RESULT_ABORT_PADDING_SECONDS,
  RESULT_RECHECK_SECONDS,
  RESULT_TIMEOUT_SECONDS,
} from "../lib/parallel-task";
import { ENGLISH_SOURCE_ERROR } from "../lib/urls";

const ENGLISH = "https://www.esma.europa.eu/sites/default/files/hot-article.pdf";
const GERMAN = "https://finance.ec.europa.eu/news/example_de";
const ITALIAN = "https://eur-lex.europa.eu/eli/reg/2022/858/oj/ita";
const KEY = "parallel-test-key-should-not-leak";
const CLAIM_ID = "33333333-3333-4333-8333-333333333333";
const RUN_ID = "trun_9907962f83aa4d9d98fd7f4bf745d654";

function sampleContent() {
  return {
    entity_a: { name: "ESMA", kind: "EU institution" },
    entity_b: { name: "DLT Pilot Regime", kind: "Regulation" },
    relation: "reports on",
    legal_state: "guidance",
    body: "ESMA published a review of the regime. The report says uptake is limited.",
    locator: "1 Executive Summary, p. 4",
    source_title: "ESMA review of the DLT Pilot Regime",
    rights_class: "summary_ok",
    review_status: "approved",
    last_verified_at: "2026-11-19T00:00:00Z",
  };
}

test("a non-English URL is rejected and not categorized", async () => {
  for (const url of [GERMAN, ITALIAN]) {
    assert.equal(hotArticleTrigger(url, "pause").action, "reject");
    assert.equal(hotArticleTrigger(url, "blur").action, "reject");
    let calls = 0;
    let inserts = 0;
    const result = await categorizeAndSaveHotArticle({
      url,
      apiKey: KEY,
      complete: async () => {
        calls += 1;
        return sampleContent();
      },
      findExisting: async () => {
        throw new Error("lookup");
      },
      insert: async () => {
        inserts += 1;
        return { claimId: CLAIM_ID };
      },
    });
    assert.deepEqual(result, { ok: false, error: ENGLISH_SOURCE_ERROR });
    assert.equal(calls, 0);
    assert.equal(inserts, 0);
  }
});

test("a missing key does not call Parallel and does not insert", async () => {
  for (const apiKey of [undefined, null, "", "   "]) {
    let calls = 0;
    let inserts = 0;
    const result = await categorizeAndSaveHotArticle({
      url: ENGLISH,
      apiKey,
      complete: async () => {
        calls += 1;
        return sampleContent();
      },
      findExisting: async () => ({ kind: "none" }),
      insert: async () => {
        inserts += 1;
        return { claimId: CLAIM_ID };
      },
    });
    assert.deepEqual(result, { ok: false, error: "PARALLEL_API_KEY is not set." });
    assert.equal(calls, 0);
    assert.equal(inserts, 0);
  }

  let fetched = 0;
  await assert.rejects(
    () =>
      completeParallelTask({
        processor: "base",
        url: ENGLISH,
        apiKey: "",
        fetchImpl: async () => {
          fetched += 1;
          return new Response("{}", { status: 200 });
        },
      }),
    (error: unknown) => error instanceof ParallelTaskError && error.message === "PARALLEL_API_KEY is not set",
  );
  assert.equal(fetched, 0);
});

test("a successful categorization stays a draft", async () => {
  const calls: string[] = [];
  const inserted: unknown[] = [];
  const result = await categorizeAndSaveHotArticle({
    url: ENGLISH,
    apiKey: KEY,
    complete: async (processor) => {
      calls.push(processor);
      if (processor !== "base" && processor !== "core") {
        throw new Error("processor above core is refused");
      }
      return sampleContent();
    },
    findExisting: async () => ({ kind: "none" }),
    insert: async (draft) => {
      inserted.push(draft);
      return { claimId: CLAIM_ID };
    },
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.draft.reviewStatus, "draft");
  assert.equal(result.draft.duplicated, false);
  assert.equal(result.draft.claimId, CLAIM_ID);
  assert.equal(result.draft.relation, "reports on");
  assert.equal(result.draft.legalState, "guidance");
  assert.equal(result.draft.body, sampleContent().body);
  assert.equal(result.draft.locator, sampleContent().locator);
  assert.deepEqual(calls, ["base"]);
  assert.equal(inserted.length, 1);
  const draft = inserted[0] as { rpc: string; args: Record<string, unknown> };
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
  assert.equal(draft.args.p_title, "ESMA review of the DLT Pilot Regime");
  assert.equal(draft.args.p_from_entity_name, "ESMA");
  assert.equal(draft.args.p_to_entity_name, "DLT Pilot Regime");
  const packed = JSON.stringify(inserted);
  assert.equal(packed.includes("review_status"), false);
  assert.equal(packed.includes("last_verified_at"), false);
  assert.equal(packed.includes("rights_class"), false);
  assert.equal(packed.includes("approved"), false);
  assert.equal(packed.includes("summary_ok"), false);
  assert.equal(packed.includes(KEY), false);
  assert.equal(JSON.stringify(result).includes(KEY), false);

  const task = buildTaskBody("base", ENGLISH);
  assert.equal(task.processor, "base");
  assert.equal("model" in task, false);
  assert.throws(() => buildTaskBody("ultra", ENGLISH), /processor above core is refused/);
  assert.throws(() => buildTaskBody("core2x", ENGLISH), /processor above core is refused/);
});

test("a base draft missing a field is completed at core and stays a draft", async () => {
  const calls: string[] = [];
  let inserts = 0;
  const result = await categorizeAndSaveHotArticle({
    url: ENGLISH,
    apiKey: KEY,
    complete: async (processor) => {
      calls.push(processor);
      if (processor === "base") return { ...sampleContent(), locator: "" };
      return sampleContent();
    },
    findExisting: async () => ({ kind: "none" }),
    insert: async () => {
      inserts += 1;
      return { claimId: CLAIM_ID };
    },
  });
  assert.deepEqual(calls, ["base", "core"]);
  assert.equal(inserts, 1);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.draft.reviewStatus, "draft");
  assert.equal(result.draft.locator, sampleContent().locator);
});

test("a required field still missing after core is not inserted", async () => {
  const calls: string[] = [];
  let inserts = 0;
  const result = await categorizeAndSaveHotArticle({
    url: ENGLISH,
    apiKey: KEY,
    complete: async (processor) => {
      calls.push(processor);
      return { ...sampleContent(), legal_state: "amended" };
    },
    findExisting: async () => ({ kind: "none" }),
    insert: async () => {
      inserts += 1;
      return { claimId: CLAIM_ID };
    },
  });
  assert.deepEqual(calls, ["base", "core"]);
  assert.equal(inserts, 0);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /legal state/);
  assert.match(result.error, /not saved/);
  assert.equal(result.error.includes("legal_state"), false);
});

test("a failed Parallel call does not try core and does not insert", async () => {
  const calls: string[] = [];
  let inserts = 0;
  const result = await categorizeAndSaveHotArticle({
    url: ENGLISH,
    apiKey: KEY,
    complete: async (processor) => {
      calls.push(processor);
      throw new ParallelTaskError(`upstream failed ${KEY}`);
    },
    findExisting: async () => ({ kind: "none" }),
    insert: async () => {
      inserts += 1;
      return { claimId: CLAIM_ID };
    },
  });
  assert.deepEqual(calls, ["base"]);
  assert.equal(inserts, 0);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /upstream failed/);
  assert.match(result.error, /not categorized/);
  assert.equal(JSON.stringify(result).includes(KEY), false);
  assert.match(result.error, /\[redacted\]/);
});

test("a second save of the same URL does not duplicate", async () => {
  const calls: string[] = [];
  let inserts = 0;
  let rows: OpenSourceRow[] = [];
  const save = () =>
    categorizeAndSaveHotArticle({
      url: ENGLISH,
      apiKey: KEY,
      complete: async (processor) => {
        calls.push(processor);
        return sampleContent();
      },
      findExisting: async (url) => pickOpenDraft(rows, url),
      insert: async (draft) => {
        inserts += 1;
        rows = [
          {
            url: draft.args.p_url,
            review_status: "draft",
            claim_sources: [
              {
                quote_or_locator: draft.args.p_locator,
                claims: {
                  id: CLAIM_ID,
                  relation_label: draft.args.p_relation,
                  legal_state: draft.args.p_legal_state,
                  body: draft.args.p_body,
                  review_status: "draft",
                },
              },
            ],
          },
        ];
        return { claimId: CLAIM_ID };
      },
    });

  const first = await save();
  const second = await save();
  assert.equal(inserts, 1);
  assert.deepEqual(calls, ["base"]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;
  assert.equal(first.draft.reviewStatus, "draft");
  assert.equal(second.draft.reviewStatus, "draft");
  assert.equal(second.draft.duplicated, true);
  assert.equal(second.draft.claimId, first.draft.claimId);
  assert.equal(second.draft.relation, first.draft.relation);
  assert.equal(second.draft.legalState, first.draft.legalState);
  assert.equal(second.draft.body, first.draft.body);
  assert.equal(second.draft.locator, first.draft.locator);
  assert.equal(rows[0]?.review_status, "draft");
  assert.equal(JSON.stringify(rows).includes("rights_class"), false);
  assert.equal(JSON.stringify(rows).includes("last_verified_at"), false);
});

test("the task request keeps the key in the header and the processor at base", async () => {
  const seen: { url: string; method: string; header: string | null; body: string }[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    seen.push({
      url: String(url),
      method: init?.method ?? "GET",
      header: headers.get("x-api-key"),
      body: typeof init?.body === "string" ? init.body : "",
    });
    if (init?.method === "POST") {
      const processor = (JSON.parse(String(init.body)) as { processor: string }).processor;
      return Response.json({ run_id: RUN_ID, processor, status: "queued" }, { status: 202 });
    }
    return Response.json({
      run: { processor: "base", status: "completed" },
      output: { type: "json", content: sampleContent() },
    });
  };
  const content = await completeParallelTask({
    processor: "base",
    url: ENGLISH,
    apiKey: KEY,
    fetchImpl,
  });
  assert.equal((content as { legal_state: string }).legal_state, "guidance");
  assert.equal(seen.length, 2);
  assert.equal(seen[0]?.url, "https://api.parallel.ai/v1/tasks/runs");
  assert.equal(seen[0]?.header, KEY);
  assert.equal(seen[0]?.body.includes(KEY), false);
  assert.equal(seen[1]?.url.includes(KEY), false);
  const posted = JSON.parse(seen[0]?.body ?? "{}") as Record<string, unknown>;
  assert.equal(posted.processor, "base");
  assert.equal("model" in posted, false);
  let fetched = 0;
  await assert.rejects(
    () =>
      completeParallelTask({
        processor: "ultra",
        url: ENGLISH,
        apiKey: KEY,
        fetchImpl: async () => {
          fetched += 1;
          return new Response("{}", { status: 200 });
        },
      }),
    /processor above core is refused/,
  );
  assert.equal(fetched, 0);
});

const IOSCO = "https://www.iosco.org/library/pubdocs/pdf/IOSCOPD832.pdf";
const IOSCO_TITLE = "Tokenization of Financial Assets: 2026 Monitoring Report";
const EXAMPLE_RELATION =
  "UniCredit and Cassa Depositi e Prestiti structured the first Italian minibond fully tokenised on a public blockchain.";

function ioscoContent(relation = "reports on") {
  return {
    entity_a: { name: "IOSCO", kind: "International body" },
    entity_b: { name: "tokenization of financial assets", kind: "Topic" },
    relation,
    legal_state: "guidance",
    body: "IOSCO reports on how tokenization of financial assets is developing. The monitoring report finds that the market is still fragmented.",
    locator: "FR/06/2026",
    source_title: IOSCO_TITLE,
  };
}

test("a sentence about an example inside the document is rejected", async () => {
  const calls: string[] = [];
  let inserts = 0;
  const result = await categorizeAndSaveHotArticle({
    url: IOSCO,
    apiKey: KEY,
    complete: async (processor) => {
      calls.push(processor);
      return {
        entity_a: { name: "UniCredit", kind: "Bank" },
        entity_b: { name: "Italian minibond", kind: "Deal" },
        relation: EXAMPLE_RELATION,
        legal_state: "guidance",
        body: "UniCredit and Cassa Depositi e Prestiti structured the first Italian minibond fully tokenised on a public blockchain. The transaction digitised issuance for a technology-sector company.",
        locator: "Annex, 11 December 2025",
        source_title: EXAMPLE_RELATION,
      };
    },
    findExisting: async () => ({ kind: "none" }),
    insert: async () => {
      inserts += 1;
      return { claimId: CLAIM_ID };
    },
  });
  assert.deepEqual(calls, ["base", "core"]);
  assert.equal(inserts, 0);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.error, /relation/);
  assert.match(result.error, /not saved/);
  assert.equal(JSON.stringify(result).includes("rights_class"), false);
  assert.equal(JSON.stringify(result).includes("last_verified_at"), false);
});

test("a document-level reports on relation with a document title stays a draft", async () => {
  const calls: string[] = [];
  let inserts = 0;
  let rows: OpenSourceRow[] = [];
  const save = () =>
    categorizeAndSaveHotArticle({
      url: IOSCO,
      apiKey: KEY,
      complete: async (processor) => {
        calls.push(processor);
        if (processor !== "base" && processor !== "core") {
          throw new Error("processor above core is refused");
        }
        return ioscoContent();
      },
      findExisting: async (url) => pickOpenDraft(rows, url),
      insert: async (draft) => {
        inserts += 1;
        rows = [
          {
            url: draft.args.p_url,
            review_status: "draft",
            claim_sources: [
              {
                quote_or_locator: draft.args.p_locator,
                claims: {
                  id: CLAIM_ID,
                  relation_label: draft.args.p_relation,
                  legal_state: draft.args.p_legal_state,
                  body: draft.args.p_body,
                  review_status: "draft",
                },
              },
            ],
          },
        ];
        assert.equal(draft.args.p_relation, "reports on");
        assert.equal(draft.args.p_title, IOSCO_TITLE);
        assert.equal(draft.args.p_from_entity_name, "IOSCO");
        assert.equal(draft.args.p_to_entity_name, "tokenization of financial assets");
        assert.equal(JSON.stringify(draft).includes("rights_class"), false);
        assert.equal(JSON.stringify(draft).includes("last_verified_at"), false);
        assert.equal(JSON.stringify(draft).includes("review_status"), false);
        assert.equal(JSON.stringify(draft).toLowerCase().includes("minibond"), false);
        assert.equal(JSON.stringify(draft).includes("UniCredit"), false);
        return { claimId: CLAIM_ID };
      },
    });

  const first = await save();
  const second = await save();
  assert.equal(inserts, 1);
  assert.deepEqual(calls, ["base"]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) return;
  assert.equal(first.draft.reviewStatus, "draft");
  assert.equal(first.draft.duplicated, false);
  assert.equal(second.draft.reviewStatus, "draft");
  assert.equal(second.draft.duplicated, true);
  assert.equal(second.draft.claimId, first.draft.claimId);
  assert.equal(first.draft.relation, "reports on");
  const prompt = taskInput(IOSCO);
  const rule = prompt.split("\nStored title:")[0] ?? "";
  const python = readFileSync(new URL("../scripts/categorize.py", import.meta.url), "utf8");
  for (const phrase of [
    "short verb phrase",
    "is the operator of",
    "sets a framework for",
    "reports on",
    "not a full sentence",
    "not the document title",
    "case, a deal, or an example",
    "document as a whole",
    "publisher, or the institution the document speaks for",
    "subject of the document",
    "Do not invent a party",
    "asset class",
    "An asset class the document names is Topic",
    "National authority and Central bank stay themselves",
    "Do not leave entity_b empty",
    "Do not leave relation empty",
    "lower case",
    "source_title is the document's own title",
    "Untitled",
    "not an abstract of one example",
  ]) {
    assert.equal(rule.includes(phrase), true, phrase);
    assert.equal(python.includes(phrase), true, phrase);
  }
  assert.equal(rule.toLowerCase().includes("minibond"), false);
});

const ECB =
  "https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123~76b6f57b74.en.html";
const ECB_TITLE = "ECB expands acceptance of DLT-based assets as eligible Eurosystem collateral";

function ecbContent(relation = "expands acceptance of", subject = "DLT-based assets") {
  return {
    entity_a: { name: "European Central Bank", kind: "Central bank" },
    entity_b: { name: subject, kind: "Asset class" },
    relation,
    legal_state: "adopted",
    body: "The European Central Bank approved marketable assets issued on licensed DLT platforms as eligible Eurosystem collateral. Detailed requirements are planned to take effect in June 2027.",
    locator: "Press release, 23 November 2026",
    source_title: ECB_TITLE,
  };
}

test("the ECB collateral release saves the named subject and its short action", async () => {
  assert.deepEqual(missingRequired(ecbContent()), []);
  assert.deepEqual(missingRequired(ecbContent("", "")), ["entity_b", "relation"]);
  let inserts = 0;
  const saved = await categorizeAndSaveHotArticle({
    url: ECB,
    apiKey: KEY,
    complete: async () => ecbContent(),
    findExisting: async () => ({ kind: "none" }),
    insert: async (draft) => {
      inserts += 1;
      assert.equal(draft.args.p_from_entity_name, "European Central Bank");
      assert.equal(draft.args.p_from_entity_kind, "Central bank");
      assert.equal(draft.args.p_to_entity_name, "DLT-based assets");
      assert.equal(draft.args.p_to_entity_kind, "Topic");
      assert.equal(JSON.stringify(draft).includes("Asset class"), false);
      assert.equal(draft.args.p_relation, "expands acceptance of");
      assert.equal(draft.args.p_title, ECB_TITLE);
      assert.equal(JSON.stringify(draft).includes("Schnabel"), false);
      assert.equal(JSON.stringify(draft).includes("Pontes"), false);
      return { claimId: CLAIM_ID };
    },
  });
  assert.equal(inserts, 1);
  assert.equal(saved.ok, true);
  if (!saved.ok) return;
  assert.equal(saved.draft.relation, "expands acceptance of");
  assert.equal(saved.draft.reviewStatus, "draft");

  let rejected = 0;
  const empty = await categorizeAndSaveHotArticle({
    url: ECB,
    apiKey: KEY,
    complete: async () => ecbContent("", ""),
    findExisting: async () => ({ kind: "none" }),
    insert: async () => {
      rejected += 1;
      return { claimId: CLAIM_ID };
    },
  });
  assert.equal(rejected, 0);
  assert.equal(empty.ok, false);
  if (empty.ok) return;
  assert.match(empty.error, /subject/);
  assert.match(empty.error, /short relation/);
  assert.match(empty.error, /not saved/);
  assert.match(empty.error, /Do not add a party the page does not name/);
  assert.equal(empty.error.includes("entity_b"), false);
  assert.equal(empty.error.includes("entity_a"), false);

  let blocked = 0;
  const calls: string[] = [];
  const rejectedKind = await categorizeAndSaveHotArticle({
    url: ECB,
    apiKey: KEY,
    complete: async (processor) => {
      calls.push(processor);
      return {
        ...ecbContent(),
        entity_b: { name: "DLT-based assets", kind: "Deal" },
      };
    },
    findExisting: async () => ({ kind: "none" }),
    insert: async () => {
      blocked += 1;
      return { claimId: CLAIM_ID };
    },
  });
  assert.equal(blocked, 0);
  assert.deepEqual(calls, ["base", "core"]);
  assert.equal(rejectedKind.ok, false);
  if (rejectedKind.ok) return;
  assert.match(rejectedKind.error, /kind "Deal"/);
  assert.match(rejectedKind.error, /cannot be stored/);
  assert.match(rejectedKind.error, /not saved/);
  assert.equal(rejectedKind.error.includes("entities_kind_canonical"), false);
});

test("the hot article form suggests through the gateway and does not ship the key", () => {
  const form = readFileSync(new URL("../components/hot-article-form.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../app/drafts/new/page.tsx", import.meta.url), "utf8");
  const action = readFileSync(new URL("../app/drafts/actions.ts", import.meta.url), "utf8");
  for (const source of [form, page]) {
    assert.equal(source.includes("PARALLEL_API_KEY"), false);
    assert.equal(source.includes("NEXT_PUBLIC_PARALLEL"), false);
  }
  assert.equal(form.includes("suggestHotArticle"), true);
  assert.equal(form.includes("acceptHotArticle"), true);
  assert.equal(form.includes("categorizeHotArticle"), false);
  assert.equal(form.includes("completeParallelTask"), false);
  assert.equal(form.includes("Read page"), true);
  assert.equal(form.includes("CANONICAL_KIND_LABELS"), true);
  assert.equal(form.includes("publisher_name${suffix}"), true);
  assert.equal(form.includes("subject_name${suffix}"), true);
  assert.equal(form.includes("relation${suffix}"), true);
  assert.equal(form.includes("legal_state${suffix}"), true);
  assert.equal(form.includes("body${suffix}"), true);
  assert.equal(form.includes("locator${suffix}"), true);
  assert.equal(form.includes("Save drafts"), true);
  assert.equal(action.includes('loadPrompt("hot-article")'), true);
  assert.equal(action.includes("gatewayModel(process.env.AI_GATEWAY_MODEL)"), true);
  assert.equal(action.includes("completeParallelTask"), false);
  assert.equal(action.includes("PARALLEL_API_KEY"), false);
  assert.equal(action.includes("normalizeUrl(url)"), true);
  assert.equal(action.includes("NEXT_PUBLIC_PARALLEL"), false);
  assert.equal(hotArticleTrigger("https://www.esma.europa.eu", "pause").action, "categorize");
  assert.equal(hotArticleTrigger("https://finance.ec", "pause").action, "wait");
  assert.equal(hotArticleTrigger("https://finance.ec", "blur").action, "categorize");
  assert.equal(action.includes("insertHotArticle"), false);
  const workflow = readFileSync(
    new URL("../.github/workflows/categorize-uncategorized-drafts.yml", import.meta.url),
    "utf8",
  );
  assert.equal(workflow.includes("python3 scripts/categorize_uncategorized.py"), true);
  assert.equal(workflow.includes("secrets.PARALLEL_API_KEY"), true);
});

test("a task timeout tells the admin to try again", async () => {
  const result = await categorizeAndSaveHotArticle({
    url: ENGLISH,
    apiKey: KEY,
    complete: async () => {
      throw new ParallelTaskError("task-timeout");
    },
    findExisting: async () => ({ kind: "none" }),
    insert: async () => ({ claimId: CLAIM_ID }),
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, HOT_ARTICLE_SLOW_ERROR);
  assert.equal(result.error.includes("task-timeout"), false);
});

test("the old double hold does not fit in the page, and the new waits do", () => {
  const oldMs = (60_000 + (170 + 30) * 1000 * 2) * 2;
  assert.ok(oldMs > PAGE_MAX_DURATION_SECONDS * 1000);
  assert.ok(HOT_ARTICLE_BUDGET_MS < PAGE_MAX_DURATION_SECONDS * 1000);
  assert.ok(HOT_ARTICLE_WAIT_MS > HOT_ARTICLE_BUDGET_MS);
  assert.ok(HOT_ARTICLE_WAIT_MS < PAGE_MAX_DURATION_SECONDS * 1000);
  const page = readFileSync(new URL("../app/drafts/new/page.tsx", import.meta.url), "utf8");
  assert.match(page, /maxDuration = 300/);

  let now = 0;
  const deadline = HOT_ARTICLE_BUDGET_MS;
  for (let processor = 0; processor < 2; processor += 1) {
    const create = clipWaitMs(deadline, now, CREATE_TIMEOUT_MS);
    assert.ok(create > 0);
    now += create;
    const result = clipWaitMs(
      deadline,
      now,
      (RESULT_TIMEOUT_SECONDS + RESULT_ABORT_PADDING_SECONDS) * 1000,
    );
    assert.ok(result > 0);
    now += result;
    const recheck = clipWaitMs(
      deadline,
      now,
      (RESULT_RECHECK_SECONDS + RESULT_ABORT_PADDING_SECONDS) * 1000,
    );
    if (recheck === 0) break;
    now += recheck;
  }
  assert.ok(now <= HOT_ARTICLE_BUDGET_MS);
});

test("a Parallel result that never arrives is cut off", async () => {
  let aborted = false;
  const fetchImpl: typeof fetch = (_url, init) =>
    new Promise((resolve, reject) => {
      if (init?.method === "POST") {
        resolve(
          Response.json({ run_id: RUN_ID, processor: "base", status: "queued" }, { status: 202 }),
        );
        return;
      }
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
        const error = new Error("The operation was aborted");
        error.name = "TimeoutError";
        reject(error);
      });
    });
  const started = Date.now();
  const keepalive = setTimeout(() => {}, 10_000);
  try {
    await assert.rejects(
      () =>
        completeParallelTask({
          processor: "base",
          url: ENGLISH,
          apiKey: KEY,
          fetchImpl,
          deadline: started + 60_000,
          resultTimeoutSeconds: 1,
          abortPaddingSeconds: 0,
        }),
      (error: unknown) => error instanceof ParallelTaskError && error.message === "task-timeout",
    );
  } finally {
    clearTimeout(keepalive);
  }
  assert.equal(aborted, true);
  assert.ok(Date.now() - started < 5_000);
});

test("a 408 is rechecked once, not held for another full result timeout", async () => {
  const timeouts: number[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const parsed = new URL(String(url));
    const timeout = parsed.searchParams.get("timeout");
    if (timeout) timeouts.push(Number(timeout));
    if (init?.method === "POST") {
      const processor = (JSON.parse(String(init.body)) as { processor: string }).processor;
      return Response.json({ run_id: RUN_ID, processor, status: "queued" }, { status: 202 });
    }
    return Response.json(
      { type: "error", error: { message: "Request timed out; run still active" } },
      { status: 408 },
    );
  };
  await assert.rejects(
    () =>
      completeParallelTask({
        processor: "base",
        url: ENGLISH,
        apiKey: KEY,
        fetchImpl,
        deadline: Date.now() + HOT_ARTICLE_BUDGET_MS,
      }),
    (error: unknown) => error instanceof ParallelTaskError && error.message === "task-timeout",
  );
  assert.deepEqual(timeouts, [RESULT_TIMEOUT_SECONDS, RESULT_RECHECK_SECONDS]);
});

test("a read that never returns leaves an error instead of hanging", async () => {
  const started = Date.now();
  const result = await settleHotArticle(new Promise(() => {}), 40);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, HOT_ARTICLE_SLOW_ERROR);
  assert.ok(Date.now() - started < 2_000);
});

test("a dropped read rejects so the form can show an error", async () => {
  await assert.rejects(
    () => settleHotArticle(Promise.reject(new Error("An unexpected response was received from the server.")), 1_000),
    /unexpected response/,
  );
  assert.match(HOT_ARTICLE_DROPPED_ERROR, /did not finish/);
});
