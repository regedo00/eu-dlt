import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { claimHeadline, pinpointReadout, showClaimAbstract } from "../lib/claim-headline";
import { legalStateLabel, rightsClassLabel, topicLabel } from "../lib/console-labels";
import { confirmedEntityIds } from "../lib/confirmed-entities";
import { navCurrent } from "../lib/console-nav";
import { entityQueueHref, parseEntityQueueFilter } from "../lib/entity-queue";

test("a confirmed claim reads as from, relation, and to", () => {
  assert.equal(
    claimHeadline("21X", "operates under", "DLT Pilot Regime"),
    "21X — operates under — DLT Pilot Regime",
  );
  assert.equal(claimHeadline("  ", "cites", ""), "Unknown — cites — Unknown");
  assert.equal(claimHeadline("ESMA", "", "MiCA"), "ESMA — Not set — MiCA");
});

test("an abstract that repeats the relation is not shown again", () => {
  assert.equal(showClaimAbstract("operates under", "operates under"), false);
  assert.equal(showClaimAbstract("  Operates Under ", "operates under"), false);
  assert.equal(showClaimAbstract("", "cites"), false);
  assert.equal(showClaimAbstract("The register lists the venue.", "operates under"), true);
});

test("a quote is labeled quote and a pinpoint is labeled locator", () => {
  assert.deepEqual(
    pinpointReadout('The register lists the venue as a DLT trading venue.'),
    { label: "Quote", text: "The register lists the venue as a DLT trading venue." },
  );
  assert.deepEqual(pinpointReadout('"authorised as a DLT TSS"'), {
    label: "Quote",
    text: '"authorised as a DLT TSS"',
  });
  assert.deepEqual(pinpointReadout("Article 1"), { label: "Locator", text: "Article 1" });
  assert.deepEqual(pinpointReadout("  1 Executive Summary, p. 4  "), {
    label: "Locator",
    text: "1 Executive Summary, p. 4",
  });
  assert.equal(pinpointReadout("S7"), null);
  assert.equal(pinpointReadout("S66"), null);
  assert.equal(pinpointReadout("  S12 "), null);
  assert.equal(pinpointReadout("   "), null);
});

test("console codes use readable labels", () => {
  assert.equal(legalStateLabel("in_force"), "In force");
  assert.equal(legalStateLabel("guidance"), "Guidance");
  assert.equal(topicLabel("misp"), "Market integration and supervision");
  assert.equal(topicLabel("dltpr"), "DLT Pilot Regime");
  assert.equal(topicLabel("pontes-appia"), "Pontes and Appia");
  assert.equal(topicLabel("Added by hand"), "Added by hand");
  assert.equal(rightsClassLabel("link_only"), "Link only");
  assert.equal(rightsClassLabel("summary_ok"), "Summary allowed");
  assert.equal(rightsClassLabel("short_quote"), "Short quote");
  assert.equal(legalStateLabel("not-a-state"), "not-a-state");
});

test("confirmed entities are the parties on approved claims", () => {
  assert.deepEqual(
    confirmedEntityIds([
      { from_entity_id: "a", to_entity_id: "b" },
      { from_entity_id: "b", to_entity_id: "c" },
      { from_entity_id: null, to_entity_id: "a" },
    ]).sort(),
    ["a", "b", "c"],
  );
  assert.deepEqual(confirmedEntityIds([]), []);
});

test("Entities is its own page and does not also highlight Drafts", () => {
  assert.equal(navCurrent("/drafts/entities", "/drafts/entities"), true);
  assert.equal(navCurrent("/drafts/entities/abc", "/drafts/entities"), true);
  assert.equal(navCurrent("/drafts/entities", "/drafts"), false);
  assert.equal(navCurrent("/drafts", "/drafts"), true);
  assert.equal(navCurrent("/drafts/new", "/drafts"), true);
  assert.equal(navCurrent("/drafts/abc", "/drafts/entities"), false);
  assert.equal(navCurrent("/drafts/entities/themes", "/drafts/entities"), true);
});

test("the entity queue links to themes and can show entities with none", () => {
  assert.equal(entityQueueHref("review"), "/drafts/entities");
  assert.equal(entityQueueHref("untagged"), "/drafts/entities?filter=untagged");
  assert.equal(entityQueueHref("approved"), "/drafts/entities?status=approved");
  assert.equal(parseEntityQueueFilter("untagged"), "untagged");
  assert.equal(parseEntityQueueFilter("approved"), "approved");
  assert.equal(parseEntityQueueFilter(""), "review");
  const page = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../app/drafts/entities/page.tsx"),
    "utf8",
  );
  assert.equal(page.includes('href="/drafts/entities/themes"'), true);
  assert.equal(page.includes("No themes"), true);
  assert.equal(page.includes('entityQueueHref("untagged")'), true);
  assert.equal(page.includes("THEMES_NOT_READY"), true);
});

test("startNewVersion requires admin and the new version button posts claim_id", () => {
  const actions = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../app/confirmed/actions.ts"),
    "utf8",
  );
  const start = actions.indexOf("export async function startNewVersion");
  const reject = actions.indexOf("export async function rejectClaim");
  assert.ok(start >= 0 && reject > start);
  const block = actions.slice(start, reject);
  assert.ok(block.includes("await requireAdmin()"));
  assert.ok(block.includes("newVersionCall"));
  assert.ok(block.includes("call.rpc"));

  const button = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../components/new-version-button.tsx"),
    "utf8",
  );
  assert.ok(button.includes('name="claim_id"'));
  assert.ok(button.includes("startNewVersion"));
});
