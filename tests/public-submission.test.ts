import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  handleSubmission,
  hashIp,
  MAX_BODY_BYTES,
  sameOrigin,
  submissionSalt,
  submitterIp,
  type SubmissionStore,
} from "../lib/public-submission";
import { submissionUrl, validateSubmission, type Submission } from "../lib/submission-rules";
import {
  parseSubmissionFilters,
  submissionReview,
  submissionsHref,
  SUBMISSION_COLUMNS,
  toSubmissionRow,
} from "../lib/submissions";
import { messages } from "../lib/messages";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");

const CLAIM = "0085d765-dbee-4e09-8017-af6165fcbb99";
const SOURCE = { kind: "source_suggestion", source_url: "https://www.esma.europa.eu/a" };
const FLAG = { kind: "claim_flag", claim_id: CLAIM, note: "The date is wrong." };

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://www.eu-dlt.com/api/submissions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function fakeStore(over: Partial<SubmissionStore> = {}) {
  const saved: { submission: Submission; ipHash: string }[] = [];
  const store: SubmissionStore = {
    salt: "test-salt",
    claimIsPublic: async (id) => id === CLAIM,
    submit: async (submission, ipHash) => {
      saved.push({ submission, ipHash });
      return { allowed: true, retryAfter: 0 };
    },
    ...over,
  };
  let opened = 0;
  return {
    saved,
    opened: () => opened,
    open: () => {
      opened += 1;
      return store;
    },
  };
}

const problem = (input: Record<string, unknown>) => {
  const result = validateSubmission(input);
  return "problem" in result ? result.problem.issue : "ok";
};

test("a source URL is a public https page", () => {
  assert.deepEqual(submissionUrl("  https://www.esma.europa.eu/a?b=1#c "), {
    href: "https://www.esma.europa.eu/a?b=1#c",
  });
  assert.deepEqual(submissionUrl("https://bücher.example/a"), { href: "https://xn--bcher-kva.example/a" });
  for (const bad of [
    "",
    "www.esma.europa.eu",
    "http://www.esma.europa.eu/a",
    "javascript:alert(1)",
    "data:text/html,<b>x</b>",
    "ftp://www.esma.europa.eu/a",
    "https://",
    "https://www.esma.europa.eu/a b",
    "https://user:pass@www.esma.europa.eu/",
    "https://localhost/a",
    "https://app.localhost/a",
    "https://intranet/a",
    "https://db.internal/a",
    "https://printer.local/a",
    "https://127.0.0.1/a",
    "https://10.0.0.1/a",
    "https://172.16.0.1/a",
    "https://192.168.1.1/a",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1/",
    "https://2130706433/",
    "https://0x7f.0.0.1/",
    "https://127.1/",
    "https://127.0.0.1./",
    "https://[::1]/",
    "https://[fd00::1]/",
    "https://[::ffff:10.0.0.1]/",
  ]) {
    assert.deepEqual(submissionUrl(bad), { issue: "url_invalid" }, bad);
  }
  assert.deepEqual(submissionUrl(`https://www.esma.europa.eu/${"a".repeat(2000)}`), { issue: "url_too_long" });
  assert.deepEqual(submissionUrl(`https://www.esma.europa.eu/${"é".repeat(700)}`), { issue: "url_too_long" });
});

test("each kind needs its own fields", () => {
  assert.equal(problem(SOURCE), "ok");
  assert.equal(problem(FLAG), "ok");
  assert.equal(problem({ ...FLAG, source_url: "https://www.esma.europa.eu/b" }), "ok");
  assert.equal(problem({ kind: "spam" }), "request_invalid");
  assert.equal(problem({ kind: "source_suggestion", source_url: "  " }), "url_required");
  assert.equal(problem({ ...SOURCE, claim_id: CLAIM }), "request_invalid");
  assert.equal(problem({ ...FLAG, claim_id: "not-a-uuid" }), "claim_invalid");
  assert.equal(problem({ kind: "claim_flag", note: "x" }), "claim_invalid");
  assert.equal(problem({ ...FLAG, note: "   " }), "note_required");
  assert.equal(problem({ ...FLAG, source_url: "http://www.esma.europa.eu/b" }), "url_invalid");
});

test("lengths and types are checked, and blank options become null", () => {
  assert.equal(problem({ ...SOURCE, note: "x".repeat(1000) }), "ok");
  assert.equal(problem({ ...SOURCE, note: "😀".repeat(1000) }), "ok");
  assert.equal(problem({ ...SOURCE, note: "x".repeat(1001) }), "note_too_long");
  assert.equal(problem({ ...SOURCE, entity_hint: "x".repeat(201) }), "hint_too_long");
  assert.equal(problem({ ...SOURCE, page_path: `/${"x".repeat(300)}` }), "request_invalid");
  assert.equal(problem({ ...SOURCE, page_path: "https://evil.example/" }), "request_invalid");
  assert.equal(problem({ ...SOURCE, note: 5 }), "request_invalid");
  assert.equal(problem({ ...SOURCE, note: "a\u0000b" }), "request_invalid");
  assert.deepEqual(validateSubmission({ ...SOURCE, note: " ", entity_hint: " ESMA " }), {
    submission: {
      kind: "source_suggestion",
      sourceUrl: "https://www.esma.europa.eu/a",
      claimId: null,
      entityHint: "ESMA",
      note: null,
      pagePath: null,
    },
  });
});

test("a valid submission is stored with a hash and never with the IP", async () => {
  const store = fakeStore();
  const response = await handleSubmission(post({ ...FLAG, page_path: "/timeline", website: "" }), store.open);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(store.saved.length, 1);
  assert.equal(store.saved[0]?.submission.claimId, CLAIM);
  assert.match(store.saved[0]?.ipHash ?? "", /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(store.saved).includes("203.0.113.7"), false);
});

test("a filled honeypot gets 200 and nothing is opened or stored", async () => {
  for (const body of [{ ...SOURCE, website: "https://spam.example" }, { website: "x", anything: 1 }]) {
    const store = fakeStore();
    const response = await handleSubmission(post(body), store.open);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(store.opened(), 0);
    assert.equal(store.saved.length, 0);
  }
});

test("a bad request is refused before the database, with no-store", async () => {
  const cases: [Request, number][] = [
    [post("{"), 400],
    [post("[]"), 400],
    [post("null"), 400],
    [post({ ...SOURCE, status: "reviewed" }), 400],
    [post({ ...SOURCE, website: 1 }), 400],
    [post({ ...SOURCE, source_url: "http://www.esma.europa.eu" }), 400],
    [post(SOURCE, { "content-type": "text/plain" }), 415],
    [post({ ...SOURCE, note: "x".repeat(MAX_BODY_BYTES) }), 413],
  ];
  for (const [request, status] of cases) {
    const store = fakeStore();
    const response = await handleSubmission(request, store.open);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(store.opened(), 0);
  }
});

test("a post from another origin is 403, before the body is read", async () => {
  for (const origin of ["https://evil.example", "https://www.eu-dlt.com.evil.example", "https://www.eu-dlt.com:8443", "null"]) {
    const store = fakeStore();
    const request = post(SOURCE, { origin, host: "www.eu-dlt.com" });
    const response = await handleSubmission(request, store.open);
    assert.equal(response.status, 403, origin);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(request.bodyUsed, false);
    assert.equal(store.opened(), 0);
  }
  const own = await handleSubmission(
    post(SOURCE, { origin: "https://www.eu-dlt.com", host: "www.eu-dlt.com" }),
    fakeStore().open,
  );
  assert.equal(own.status, 201);
});

test("the origin matches Host or X-Forwarded-Host, and no Origin passes", () => {
  const same = (headers: Record<string, string>) => sameOrigin(new Headers(headers));
  assert.equal(same({ host: "www.eu-dlt.com" }), true);
  assert.equal(same({ origin: "https://www.eu-dlt.com", host: "WWW.EU-DLT.COM:443" }), true);
  assert.equal(same({ origin: "http://localhost:3000", host: "localhost:3000" }), true);
  assert.equal(same({ origin: "https://www.eu-dlt.com", host: "10.0.0.1:3000", "x-forwarded-host": "www.eu-dlt.com" }), true);
  assert.equal(same({ origin: "https://evil.example", host: "www.eu-dlt.com", "x-forwarded-host": "www.eu-dlt.com" }), false);
  assert.equal(same({ origin: "https://www.eu-dlt.com" }), false);
});

test("the field with the problem is named", async () => {
  const response = await handleSubmission(post({ ...FLAG, note: "" }), fakeStore().open);
  const body = (await response.json()) as Record<string, unknown>;
  assert.equal(body.error, "note_required");
  assert.equal(body.field, "note");
});

test("a claim that is not public cannot be flagged", async () => {
  const store = fakeStore();
  const response = await handleSubmission(
    post({ ...FLAG, claim_id: "11111111-1111-4111-8111-111111111111" }),
    store.open,
  );
  assert.equal(response.status, 400);
  assert.equal(((await response.json()) as { error: string }).error, "claim_unknown");
  assert.equal(store.saved.length, 0);
});

test("a missing key or a failed database call is 503", async () => {
  const missing = await handleSubmission(post(SOURCE), () => null);
  assert.equal(missing.status, 503);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  assert.match(((await missing.json()) as { message: string }).message, /not available/);
  const read = await handleSubmission(post(FLAG), fakeStore({ claimIsPublic: async () => null }).open);
  assert.equal(read.status, 503);
  const write = await handleSubmission(post(SOURCE), fakeStore({ submit: async () => null }).open);
  assert.equal(write.status, 503);
});

test("over the limit is 429 with a whole Retry-After of at least one second", async () => {
  for (const [retryAfter, header] of [[1799.2, "1800"], [0, "1"]] as const) {
    const store = fakeStore({ submit: async () => ({ allowed: false, retryAfter }) });
    const response = await handleSubmission(post(SOURCE), store.open);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), header);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("the IP is the first forwarded hop, then X-Real-IP, then one shared bucket", () => {
  const ip = (headers: Record<string, string>) => submitterIp(new Headers(headers));
  assert.equal(ip({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }), "203.0.113.7");
  assert.equal(ip({ "x-forwarded-for": "junk", "x-real-ip": "203.0.113.8" }), "203.0.113.8");
  assert.equal(ip({ "x-real-ip": "203.0.113.8" }), "203.0.113.8");
  assert.equal(ip({}), "unknown");
  assert.equal(ip({ "x-real-ip": "::ffff:203.0.113.9" }), "203.0.113.9");
  // Two addresses in one IPv6 /64 are one reader. The next /64 is another.
  assert.equal(ip({ "x-real-ip": "2001:db8:1:2::1" }), "2001:db8:1:2::/64");
  assert.equal(ip({ "x-real-ip": "2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd" }), "2001:db8:1:2::/64");
  assert.equal(ip({ "x-real-ip": "2001:db8:1:3::1" }), "2001:db8:1:3::/64");
  assert.equal(ip({ "x-real-ip": "2001:db8::1" }), "2001:db8:0:0::/64");
});

test("the salt comes from the env first and is never a fixed public value", () => {
  const derived = () => "derived";
  assert.equal(submissionSalt({ SUBMISSION_RATE_LIMIT_SALT: "a", MCP_RATE_LIMIT_SALT: "b" }, derived), "a");
  assert.equal(submissionSalt({ SUBMISSION_RATE_LIMIT_SALT: " ", MCP_RATE_LIMIT_SALT: "b" }, derived), "b");
  assert.equal(submissionSalt({}, derived), "derived");
  assert.notEqual(hashIp("203.0.113.7", "a"), hashIp("203.0.113.7", "b"));
  assert.equal(hashIp("203.0.113.7", "a"), hashIp("203.0.113.7", "a"));
});

test("admin filters default to pending and keep only known values", () => {
  assert.deepEqual(parseSubmissionFilters({}), { status: "pending", kind: "all", page: 1 });
  assert.deepEqual(parseSubmissionFilters({ status: "all", kind: "claim_flag", page: "2" }), {
    status: "all",
    kind: "claim_flag",
    page: 2,
  });
  assert.deepEqual(parseSubmissionFilters({ status: "x", kind: ["y"], page: "-1" }), {
    status: "pending",
    kind: "all",
    page: 1,
  });
  assert.equal(submissionsHref({ status: "pending", kind: "all", page: 1 }), "/submissions");
  assert.equal(
    submissionsHref({ status: "all", kind: "claim_flag", page: 2 }, "reviewed"),
    "/submissions?status=all&kind=claim_flag&page=2&notice=reviewed",
  );
});

test("a review sets the three review columns and refuses a bad id", () => {
  const now = new Date("2026-12-26T10:00:00Z");
  assert.equal(submissionReview("x", "reviewed", "u", now), null);
  assert.deepEqual(submissionReview(` ${CLAIM} `, "dismissed", "u", now), {
    id: CLAIM,
    values: { status: "dismissed", reviewed_at: "2026-12-26T10:00:00.000Z", reviewed_by: "u" },
  });
});

test("an admin row never links a URL that is not https, and the IP hash is not read", () => {
  const row = { id: CLAIM, kind: "claim_flag", status: "pending", claim_id: CLAIM, claim: { body: "Text." } };
  assert.equal(toSubmissionRow({ ...row, source_url: "javascript:alert(1)" })?.sourceUrl, "");
  assert.equal(toSubmissionRow(row)?.claimText, "Text.");
  assert.equal(toSubmissionRow({ ...row, kind: "other" }), null);
  assert.equal(SUBMISSION_COLUMNS.includes("ip_hash"), false);
});

test("the secret key stays in the listed places, and every admin action checks the admin", () => {
  const allowed = new Set([
    "app/admins/actions.ts",
    "app/admins/page.tsx",
    "app/drafts/entities/[id]/page.tsx",
    "app/api/submissions/route.ts",
    "lib/supabase/secret.ts",
  ]);
  const files = ["app", "components", "lib"].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => `${dir}/${file.replaceAll("\\", "/")}`),
  );
  const users = files.filter((file) => read(file).includes("createSecretClient"));
  assert.deepEqual(users.filter((file) => !allowed.has(file)), []);

  const actions = read("app/submissions/actions.ts");
  assert.ok(actions.indexOf("await requireAdmin()") < actions.indexOf("createClient()"));
  assert.ok(read("app/submissions/page.tsx").includes("await requireAdmin()"));
  assert.ok(read("lib/supabase/proxy.ts").includes('path.startsWith("/submissions")'));
  assert.ok(read("components/admin-nav.tsx").includes('href="/submissions"'));
});

test("every problem the form can show has its own copy", () => {
  const errors: Record<string, string> = messages().submissions.errors;
  for (const issue of [
    "url_required",
    "url_invalid",
    "url_too_long",
    "note_required",
    "note_too_long",
    "hint_too_long",
    "claim_invalid",
    "claim_unknown",
    "unavailable",
    "failed",
  ]) {
    assert.ok((errors[issue] ?? "") !== "", issue);
  }
});
