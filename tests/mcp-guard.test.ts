import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { TOOL_NAMES } from "../supabase/functions/_shared/constants.ts";
import { assertAllowedView, limitQueries, type Db } from "../supabase/functions/_shared/db.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else out.push(path);
  }
  return out;
}

test("the tool list is exactly the seven public tools", () => {
  assert.deepEqual([...TOOL_NAMES], [
    "search_sources",
    "get_entity",
    "list_timeline",
    "get_claim",
    "get_claim_provenance",
    "search_entities",
    "list_themes",
  ]);
  const source = readFileSync(join(root, "supabase/functions/mcp/index.ts"), "utf8");
  const registered = [...source.matchAll(/registerTool\(\s*"([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(registered, [...TOOL_NAMES]);
});

test("the query runner rejects a view outside ALLOWED_VIEWS", () => {
  assert.throws(() => assertAllowedView("map_claims"), /ALLOWED_VIEWS/);
  assert.throws(() => assertAllowedView("claims"), /ALLOWED_VIEWS/);
  assert.doesNotThrow(() => assertAllowedView("public_timeline"));
});

test("a tool call stops after four database queries", async () => {
  let calls = 0;
  const db: Db = async () => {
    calls += 1;
    return { rows: [], count: 0 };
  };
  const limited = limitQueries(db);
  await limited({ view: "public_sources", select: "id", filters: [], order: [], range: null });
  await limited({ view: "public_entities", select: "id", filters: [], order: [], range: null });
  await limited({ view: "public_timeline", select: "claim_id", filters: [], order: [], range: null });
  await limited({ view: "map_entity_themes", select: "theme_slug", filters: [], order: [], range: null });
  await assert.rejects(
    limited({ view: "public_sources", select: "last_verified_at", filters: [], order: [], range: null }),
    /Query cap exceeded/,
  );
  assert.equal(calls, 4);
});

test("supabase/functions does not name a secret key", () => {
  const paths = filesUnder(join(root, "supabase/functions"));
  assert.ok(paths.length > 0);
  const forbidden = ["SERVICE_ROLE", "service_role", "SUPABASE_SECRET"];
  for (const path of paths) {
    const text = readFileSync(path, "utf8");
    for (const needle of forbidden) {
      assert.equal(text.includes(needle), false, `${path} contains ${needle}`);
    }
  }
});

test("shared function modules stay free of Deno and package imports", () => {
  const dir = join(root, "supabase/functions/_shared");
  const paths = filesUnder(dir).filter((path) => path.endsWith(".ts"));
  assert.ok(paths.length >= 6);
  const specifier = /(?:from\s+|import\s+)["']([^"']+)["']/g;
  for (const path of paths) {
    const text = readFileSync(path, "utf8");
    assert.equal(text.includes("Deno"), false, path);
    for (const match of text.matchAll(specifier)) {
      const imported = match[1];
      assert.equal(imported.startsWith("npm:"), false, imported);
      assert.equal(imported.startsWith("jsr:"), false, imported);
      assert.equal(imported.startsWith("node:"), false, imported);
      if (imported.startsWith(".")) assert.equal(imported.endsWith(".ts"), true, imported);
    }
  }
});

test("the edge entry uses the anon key, a query cap and an 8s abort", () => {
  const source = readFileSync(join(root, "supabase/functions/mcp/index.ts"), "utf8");
  assert.match(source, /SUPABASE_ANON_KEY/);
  assert.match(source, /persistSession:\s*false/);
  assert.match(source, /autoRefreshToken:\s*false/);
  assert.match(source, /detectSessionInUrl:\s*false/);
  assert.match(source, /AbortSignal\.timeout\(QUERY_TIMEOUT_MS\)/);
  assert.match(source, /limitQueries\(db\)/);
  assert.match(source, /sessionIdGenerator:\s*undefined/);
  const config = readFileSync(join(root, "supabase/config.toml"), "utf8");
  assert.match(config, /\[functions\.mcp\]/);
  assert.match(config, /verify_jwt = false/);
});
