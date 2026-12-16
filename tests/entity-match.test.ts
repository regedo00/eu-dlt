import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultJurisdiction,
  entityMatchKey,
  stillMatches,
  type EntityMatch,
} from "../lib/entity-match";
import {
  packAcceptedDraft,
  proposeExistingEntities,
  runHotArticleSuggest,
  suggestionFromContent,
  suggestionGaps,
} from "../lib/hot-article-suggest";
import { gatewayModel } from "../lib/maintenance";
import { loadPrompt } from "../lib/prompts";

const URL = "https://www.esma.europa.eu/press-news/esma-news/esma-welcomes-ecb-collateral-decision";

const BODY =
  "ESMA welcomed the decision to accept assets issued on licensed DLT platforms as collateral. The statement notes that the DLT Pilot Regime stays the legal basis.";

// The hosted rows: "ECB / Eurosystem" with the aliases from D1, and ESMA.
const ENTITIES: Array<EntityMatch & { aliases: string[] }> = [
  {
    id: "0ebee7ac-5623-40e8-a0e1-9d4a600e49ce",
    name: "ECB / Eurosystem",
    kind: "Central bank",
    jurisdiction: "EU",
    aliases: ["ECB", "European Central Bank (ECB)"],
  },
  { id: "esma", name: "ESMA", kind: "EU institution", jurisdiction: "EU", aliases: [] },
  {
    id: "22fc1699-5f5e-45b9-8234-a07bbb318228",
    name: "European Parliament (ECON)",
    kind: "EU institution",
    jurisdiction: "EU",
    aliases: [],
  },
  {
    id: "344a1618-0265-4596-b40f-f61ff6782d5c",
    name: "BaFin (DE)",
    kind: "National authority",
    jurisdiction: "DE",
    aliases: ["BaFin"],
  },
  { id: "acpr", name: "ACPR (FR)", kind: "National authority", jurisdiction: "FR", aliases: ["ACPR"] },
  { id: "cnmv", name: "CNMV (ES)", kind: "National authority", jurisdiction: "ES", aliases: ["CNMV"] },
];

// Mirrors public.entity_key_match_ids.
async function lookup(name: string): Promise<EntityMatch | null> {
  const key = entityMatchKey(name);
  const hits = ENTITIES.filter((entity) => {
    const spellings = [entity.name, ...entity.aliases];
    return spellings.some((spelling) => entityMatchKey(spelling, spellings) === key);
  });
  if (hits.length !== 1) return null;
  const { aliases: _aliases, ...match } = hits[0];
  return match;
}

function reply(overrides: Record<string, string> = {}): string {
  return JSON.stringify({
    title: "ESMA welcomes the collateral decision",
    publisher_name: "ESMA",
    publisher_kind: "EU institution",
    subject_name: "European Central Bank",
    subject_kind: "Central bank",
    relation: "welcomes",
    legal_state: "guidance",
    body: BODY,
    locator: "Paragraph 1",
    publication_date: "2026-11-24",
    ...overrides,
  });
}

test("the match key folds case, spaces, and a trailing acronym", () => {
  assert.equal(entityMatchKey("European Central Bank (ECB)"), "european central bank");
  assert.equal(entityMatchKey("  european   CENTRAL bank "), "european central bank");
  assert.equal(entityMatchKey("ECB / Eurosystem"), "ecb eurosystem");
  assert.notEqual(entityMatchKey("Regulation (EU) 2022/858"), entityMatchKey("Regulation"));
  assert.equal(entityMatchKey("Bank (of Lithuania)"), "bank of lithuania");
  assert.equal(
    entityMatchKey("European Securities and Markets Authority (ESMA)"),
    "european securities and markets authority",
  );
});

test("a trailing code that is not an acronym of the same entity stays in the key", () => {
  assert.equal(entityMatchKey("European Parliament (ECON)"), "european parliament econ");
  assert.equal(entityMatchKey("BaFin (DE)"), "bafin de");
  assert.equal(entityMatchKey("ACPR (FR)"), "acpr fr");
  // UK is not the initials, but it is an alias of the same entity.
  const uk = ["United Kingdom of Great Britain and Northern Ireland", "UK"];
  assert.equal(
    entityMatchKey("United Kingdom of Great Britain and Northern Ireland (UK)", uk),
    "united kingdom of great britain and northern ireland",
  );
  assert.equal(
    entityMatchKey("United Kingdom of Great Britain and Northern Ireland (UK)"),
    "united kingdom of great britain and northern ireland uk",
  );
});

test("European Central Bank still resolves to ECB / Eurosystem", async () => {
  assert.equal((await lookup("European Central Bank"))?.name, "ECB / Eurosystem");
  assert.equal((await lookup("european  central BANK"))?.name, "ECB / Eurosystem");
});

test("European Parliament does not resolve to European Parliament (ECON)", async () => {
  assert.equal(await lookup("European Parliament"), null);
  assert.equal(stillMatches("European Parliament", "European Parliament (ECON)"), false);
  assert.equal((await lookup("European Parliament (ECON)"))?.name, "European Parliament (ECON)");
});

// Intended: DE, FR, and ES are country qualifiers, not aliases or acronyms,
// so the key keeps them and the key alone does not fold "BaFin" onto
// "BaFin (DE)". The D14 migration stores "BaFin", "ACPR", and "CNMV" as
// aliases of those rows, so the plain names resolve through the alias.
test("BaFin, ACPR, and CNMV resolve through their aliases, not by dropping the code", async () => {
  assert.notEqual(entityMatchKey("BaFin (DE)"), entityMatchKey("BaFin"));
  assert.equal(stillMatches("BaFin", "BaFin (DE)"), false);
  assert.equal((await lookup("bafin (de)"))?.name, "BaFin (DE)");
  assert.equal((await lookup("BaFin"))?.name, "BaFin (DE)");
  assert.equal((await lookup("acpr"))?.name, "ACPR (FR)");
  assert.equal((await lookup(" CNMV "))?.name, "CNMV (ES)");

  const withoutAliases = ENTITIES.map((entity) => ({ ...entity, aliases: [] as string[] }));
  const key = entityMatchKey("BaFin");
  const hits = withoutAliases.filter((entity) =>
    entityMatchKey(entity.name, [entity.name]) === key,
  );
  assert.deepEqual(hits, []);
});

test("a new entity gets the D7 jurisdiction its kind implies, and no guessed country", () => {
  assert.equal(defaultJurisdiction("EU institution"), "EU");
  assert.equal(defaultJurisdiction("Eurosystem project"), "EU");
  assert.equal(defaultJurisdiction("International body"), "International");
  assert.equal(defaultJurisdiction("Central bank"), "");
  assert.equal(defaultJurisdiction("Topic"), "");
});

test("a subject named European Central Bank is proposed as ECB / Eurosystem", async () => {
  const result = await runHotArticleSuggest({
    url: URL,
    apiKey: "gateway-test-key",
    model: gatewayModel(""),
    prompt: loadPrompt("hot-article"),
    read: async () => ({ title: "ESMA welcomes the collateral decision", text: BODY }),
    post: async () => JSON.stringify({ choices: [{ message: { content: reply() } }] }),
    matchEntity: lookup,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.fields.claims[0].subjectName, "ECB / Eurosystem");
  assert.equal(result.fields.claims[0].subjectMatch, "ECB / Eurosystem");
  assert.equal(result.fields.claims[0].subjectKind, "Central bank");
  assert.equal(result.fields.claims[0].subjectJurisdiction, "");
  assert.equal(result.fields.claims[0].publisherName, "ESMA");
  assert.equal(result.fields.claims[0].publisherMatch, "ESMA");
  assert.deepEqual(suggestionGaps(result.fields), []);
  const packed = packAcceptedDraft(result.fields);
  assert.equal("error" in packed, false);
  if ("error" in packed) return;
  assert.equal(packed.args.p_claims[0].to_entity_name, "ECB / Eurosystem");
  assert.equal(packed.args.p_claims[0].from_entity_name, "ESMA");
  assert.equal(packed.args.p_claims[0].to_entity_jurisdiction, null);
  assert.equal(packed.args.p_claims[0].from_entity_jurisdiction, null);
});

test("a party with no match stays new and needs a jurisdiction", async () => {
  const fields = suggestionFromContent(
    reply({ publisher_name: "Banca d'Italia", publisher_kind: "Central bank" }),
    { url: URL, title: "ESMA welcomes the collateral decision" },
  );
  assert.ok(fields);
  if (!fields) return;
  const proposed = await proposeExistingEntities(fields, lookup);
  assert.equal(proposed.claims[0].publisherName, "Banca d'Italia");
  assert.equal(proposed.claims[0].publisherMatch, "");
  assert.equal(proposed.claims[0].subjectName, "ECB / Eurosystem");
  assert.deepEqual(suggestionGaps(proposed), ["Claim 1: still missing a publisher jurisdiction"]);

  const packed = packAcceptedDraft({
    ...proposed,
    claims: [{ ...proposed.claims[0], publisherJurisdiction: "IT" }],
  });
  assert.equal("error" in packed, false);
  if ("error" in packed) return;
  assert.equal(packed.args.p_claims[0].from_entity_jurisdiction, "IT");
  assert.equal(packed.args.p_claims[0].to_entity_jurisdiction, null);
});

test("editing a proposed name to another entity asks for its jurisdiction again", async () => {
  const fields = suggestionFromContent(reply(), {
    url: URL,
    title: "ESMA welcomes the collateral decision",
  });
  assert.ok(fields);
  if (!fields) return;
  const proposed = await proposeExistingEntities(fields, lookup);
  assert.deepEqual(
    suggestionGaps({
      ...proposed,
      claims: [{ ...proposed.claims[0], subjectName: " ecb  /  EUROSYSTEM " }],
    }),
    [],
  );
  assert.deepEqual(
    suggestionGaps({
      ...proposed,
      claims: [{ ...proposed.claims[0], subjectName: "Banque de France" }],
    }),
    ["Claim 1: still missing a subject jurisdiction"],
  );
});

test("a lookup that fails leaves the parties as the model named them", async () => {
  const fields = suggestionFromContent(reply(), {
    url: URL,
    title: "ESMA welcomes the collateral decision",
  });
  assert.ok(fields);
  if (!fields) return;
  const proposed = await proposeExistingEntities(fields, async () => {
    throw new Error("network");
  });
  assert.equal(proposed.claims[0].subjectName, "European Central Bank");
  assert.equal(proposed.claims[0].subjectMatch, "");
  assert.deepEqual(suggestionGaps(proposed), ["Claim 1: still missing a subject jurisdiction"]);
});
