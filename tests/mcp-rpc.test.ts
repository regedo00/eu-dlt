import assert from "node:assert/strict";
import test from "node:test";
import { normalizeToolCallArguments } from "../supabase/functions/_shared/rpc.ts";

test("a tools/call with omitted arguments gets an empty object", () => {
  const message = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "list_themes" },
  };
  const out = normalizeToolCallArguments(message) as {
    method: string;
    params: { name: string; arguments: unknown };
  };
  assert.deepEqual(out.params.arguments, {});
  assert.equal(out.params.name, "list_themes");
  assert.equal(out.method, "tools/call");
  assert.deepEqual(message.params, { name: "list_themes" });
});

test("a tools/call with arguments is left unchanged", () => {
  const message = {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "search_sources", arguments: { query: "pilot regime", limit: 3 } },
  };
  assert.equal(normalizeToolCallArguments(message), message);
});

test("a batch fills omitted arguments and leaves the other messages", () => {
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
  const call = {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "list_timeline" },
  };
  const out = normalizeToolCallArguments([list, call]) as Array<{
    method: string;
    params: { name?: string; arguments?: unknown };
  }>;
  assert.equal(out[0], list);
  assert.equal(out[1].method, "tools/call");
  assert.equal(out[1].params.name, "list_timeline");
  assert.deepEqual(out[1].params.arguments, {});
  assert.deepEqual(call.params, { name: "list_timeline" });
});

test("a non-tools/call message is left untouched", () => {
  const message = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {} },
  };
  assert.equal(normalizeToolCallArguments(message), message);
  const listed = { jsonrpc: "2.0", id: 2, method: "tools/list" };
  assert.equal(normalizeToolCallArguments(listed), listed);
});
