import assert from "node:assert/strict";
import test from "node:test";
import { homeScrollTarget, targetHashId } from "../components/scroll-to-map";

test("targetHashId reads a section id from a hash", () => {
  assert.equal(targetHashId("#mcp"), "mcp");
  assert.equal(targetHashId("#supporters"), "supporters");
  assert.equal(targetHashId("#map"), "map");
});

test("targetHashId decodes an encoded hash", () => {
  assert.equal(targetHashId("#caf%C3%A9"), "café");
  assert.equal(targetHashId("#m%63p"), "mcp");
});

test("targetHashId returns null for an empty hash", () => {
  assert.equal(targetHashId(""), null);
  assert.equal(targetHashId("#"), null);
});

test("targetHashId returns null for a malformed percent without throwing", () => {
  for (const hash of ["%", "#%", "#100%", "#%E0%A4%A"]) {
    assert.doesNotThrow(() => targetHashId(hash), hash);
    assert.equal(targetHashId(hash), null, hash);
  }
});

test("an explicit hash wins over an active map filter", () => {
  const present = (id: string) => id === "mcp" || id === "supporters" || id === "map";
  assert.deepEqual(homeScrollTarget("#mcp", true, present), { kind: "hash", id: "mcp" });
  assert.deepEqual(homeScrollTarget("#supporters", false, present), { kind: "hash", id: "supporters" });
  assert.deepEqual(homeScrollTarget("#map", true, present), { kind: "hash", id: "map" });
});

test("an active map filter scrolls to the map when the hash matches nothing", () => {
  const present = (id: string) => id === "map";
  assert.deepEqual(homeScrollTarget("", true, present), { kind: "map" });
  assert.deepEqual(homeScrollTarget("#", true, present), { kind: "map" });
  assert.deepEqual(homeScrollTarget("#missing", true, present), { kind: "map" });
  assert.deepEqual(homeScrollTarget("#%", true, present), { kind: "map" });
});

test("no hash and no active filter scrolls nowhere", () => {
  const present = () => true;
  assert.equal(homeScrollTarget("", false, present), null);
  assert.equal(homeScrollTarget("#", false, present), null);
  assert.equal(homeScrollTarget("#missing", false, (id) => id !== "missing"), null);
});
