import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BROWSER_FETCH_HEADERS,
  blockedAddress,
  hashUploadedBytes,
  publicHttpsUrl,
  sha256Hex,
  sha256OfUrl,
} from "../lib/hash-url";

test("sha256 of known bytes", () => {
  assert.equal(
    sha256Hex(new TextEncoder().encode("abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("private and loopback addresses are not fetched", async () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.16.0.1", "169.254.169.254", "::1"]) {
    assert.equal(blockedAddress(address), true, address);
  }
  assert.equal(blockedAddress("8.8.8.8"), false);
  assert.equal(blockedAddress("::ffff:127.0.0.1"), true);
});

test("hashing refuses a URL that is not public https", async () => {
  const http = await publicHttpsUrl("http://example.com/page");
  assert.equal("error" in http, true);
  const loopback = await publicHttpsUrl("https://127.0.0.1/secret");
  assert.equal("error" in loopback, true);
  const local = await publicHttpsUrl("https://localhost/admin");
  assert.equal("error" in local, true);
});

test("sha256OfUrl sends browser-like headers", async () => {
  const seen: RequestInit[] = [];
  const fetchFn: typeof fetch = async (_url, init) => {
    seen.push(init ?? {});
    return new Response("ok", { status: 200 });
  };
  const result = await sha256OfUrl("https://example.com/doc.pdf", { fetchFn, sleep: async () => {} });
  assert.equal("hash" in result, true);
  assert.equal(seen.length, 1);
  const headers = seen[0]?.headers as Record<string, string>;
  assert.equal(headers["User-Agent"], BROWSER_FETCH_HEADERS["User-Agent"]);
  assert.equal(headers.Accept, BROWSER_FETCH_HEADERS.Accept);
  assert.equal(headers["Accept-Language"], BROWSER_FETCH_HEADERS["Accept-Language"]);
});

test("sha256OfUrl retries once after HTTP 403 then succeeds", async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    if (calls === 1) return new Response("nope", { status: 403 });
    return new Response("bytes", { status: 200 });
  };
  const sleeps: number[] = [];
  const result = await sha256OfUrl("https://example.com/doc.pdf", {
    fetchFn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.equal("hash" in result, true);
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [1000]);
  if ("hash" in result) {
    assert.equal(result.hash, sha256Hex(new TextEncoder().encode("bytes")));
  }
});

test("two HTTP 403 responses return the upload fallback message", async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return new Response("nope", { status: 403 });
  };
  const result = await sha256OfUrl("https://example.com/doc.pdf", { fetchFn, sleep: async () => {} });
  assert.equal("error" in result, true);
  assert.equal(calls, 2);
  if ("error" in result) {
    assert.match(result.error, /HTTP 403/);
    assert.match(result.error, /Upload and hash/);
  }
});

function responseWithStreamErrorAfterChunk(): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("part"));
        controller.error(new Error("stream read failed"));
      },
    }),
    { status: 200 },
  );
}

test("sha256OfUrl retries after a stream read error and returns a hash", async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    if (calls === 1) return responseWithStreamErrorAfterChunk();
    return new Response("final", { status: 200 });
  };
  const result = await sha256OfUrl("https://example.com/doc.pdf", { fetchFn, sleep: async () => {} });
  assert.equal("hash" in result, true);
  assert.equal(calls, 2);
  if ("hash" in result) {
    assert.equal(result.hash, sha256Hex(new TextEncoder().encode("final")));
  }
});

test("sha256OfUrl returns an error when the stream fails twice", async () => {
  const fetchFn = async () => responseWithStreamErrorAfterChunk();
  const result = await sha256OfUrl("https://example.com/doc.pdf", { fetchFn, sleep: async () => {} });
  assert.equal("error" in result, true);
  if ("error" in result) {
    assert.equal(result.error, "The page could not be fetched.");
  }
});

test("HTTP 404 is not retried", async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return new Response("missing", { status: 404 });
  };
  const result = await sha256OfUrl("https://example.com/doc.pdf", { fetchFn, sleep: async () => {} });
  assert.equal("error" in result, true);
  assert.equal(calls, 1);
});

test("HTTP 202 with an empty body is rejected", async () => {
  const fetchFn = async () => new Response("", { status: 202 });
  const result = await sha256OfUrl("https://example.com/shell", { fetchFn, sleep: async () => {} });
  assert.equal("error" in result, true);
  if ("error" in result) {
    assert.match(result.error, /empty page/);
    assert.match(result.error, /HTTP 202/);
  }
});

test("uploaded bytes hash with sha256Hex", () => {
  const bytes = new TextEncoder().encode("fixture-bytes");
  const hashed = hashUploadedBytes(bytes);
  assert.equal("hash" in hashed, true);
  if ("hash" in hashed) {
    assert.equal(hashed.hash, sha256Hex(bytes));
  }
});

test("upload refuses empty and oversized files", () => {
  const empty = hashUploadedBytes(new Uint8Array());
  assert.equal("error" in empty ? empty.error : "", "Choose a file to hash.");
  const huge = hashUploadedBytes(new Uint8Array(20 * 1024 * 1024 + 1));
  assert.equal("error" in huge ? huge.error : "", "The page is too large to hash.");
});

test("typed content hash validation in approval is unchanged", () => {
  const approval = readFileSync(new URL("../lib/approval.ts", import.meta.url), "utf8");
  assert.match(approval, /content hash must be 64 lowercase hex/);
});