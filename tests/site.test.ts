import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Built in parts so this file does not store the retired URL as one string.
const OLD_REPO = ["github.com", "regedo00", "dlt-finance"].join("/");

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else out.push(path);
  }
  return out;
}

test("app, components, lib and messages do not hardcode the old repository URL", () => {
  const hits: string[] = [];
  for (const dir of ["app", "components", "lib", "messages"]) {
    for (const file of filesUnder(join(root, dir))) {
      const text = readFileSync(file, "utf8");
      if (text.includes(OLD_REPO)) hits.push(file.slice(root.length + 1));
    }
  }
  assert.deepEqual(hits, []);
});

test("security.txt publishes contact, expiry, languages, canonical and policy", () => {
  const text = readFileSync(join(root, "public/.well-known/security.txt"), "utf8");
  const lines = [
    "Contact: https://github.com/regedo00/eu-dlt/security/advisories/new",
    "Expires: 2027-12-15T00:00:00.000Z",
    "Preferred-Languages: en, it",
    "Canonical: https://www.eu-dlt.com/.well-known/security.txt",
    "Policy: https://github.com/regedo00/eu-dlt/security/policy",
  ];
  assert.equal(text, `${lines.join("\n")}\n`);
  assert.equal(text.includes("\r"), false);
  assert.equal(text.includes("@"), false);
  const expires = lines[1]?.slice("Expires: ".length);
  assert.equal(expires, "2027-12-15T00:00:00.000Z");
  assert.ok(expires);
  assert.ok(Date.parse(expires) > Date.now());
});
