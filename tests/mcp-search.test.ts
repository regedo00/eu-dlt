import assert from "node:assert/strict";
import test from "node:test";
import {
  escapeLikeWildcards,
  nameOrAliasFilter,
  orIlikeContains,
  quotePostgrestValue,
  sanitizeTerms,
} from "../supabase/functions/_shared/search.ts";
import { classifyEntityMatch } from "../supabase/functions/_shared/shape.ts";

function terms(raw: string): string[] {
  const result = sanitizeTerms(raw);
  assert.equal(result.ok, true, raw);
  return result.ok ? result.terms : [];
}

test("apostrophes split Banca d'Italia so the query still matches the entity", () => {
  const entity = {
    name: "Banca d'Italia",
    short_id: "banca-ditalia",
    aliases: [],
    aliases_text: "",
    description: "Central bank of Italy.",
  };
  const queries = ["Banca d'Italia", "Banca d\u2019Italia", "banca d italia", "Italia"];
  for (const query of queries) {
    const parsed = terms(query);
    assert.equal(parsed.includes("ditalia"), false, query);
    for (const term of parsed) {
      assert.equal(entity.name.toLowerCase().includes(term), true, `${query} -> ${term}`);
    }
    const match = classifyEntityMatch(
      entity,
      query,
      parsed,
      parsed.length === 1 && parsed[0].length <= 3,
    );
    assert.ok(match === "exact" || match === "name_or_alias", `${query} -> ${String(match)}`);
  }
  assert.deepEqual(terms("Banca d'Italia"), ["banca", "d", "italia"]);
  assert.deepEqual(terms("Banca d\u2019Italia"), ["banca", "d", "italia"]);
  assert.deepEqual(terms("banca d italia"), ["banca", "d", "italia"]);
  assert.deepEqual(terms("Italia"), ["italia"]);
});

test("sanitiser strips commas, parentheses, quotes, percent, underscore, asterisk and backslash", () => {
  assert.deepEqual(terms("hello, world"), ["hello", "world"]);
  assert.deepEqual(terms("foo(bar) baz"), ["foobar", "baz"]);
  assert.deepEqual(terms('say "hi"'), ["say", "hi"]);
  assert.deepEqual(terms("100% sure"), ["100", "sure"]);
  assert.deepEqual(terms("a_b c"), ["ab", "c"]);
  assert.deepEqual(terms("a*b"), ["ab"]);
  assert.deepEqual(terms("a\\b c"), ["ab", "c"]);
});

test("sanitiser neutralises a PostgREST filter fragment", () => {
  assert.deepEqual(terms("or=(id.eq.1)"), ["orid.eq.1"]);
  const filter = orIlikeContains(["title", "publisher"], "orid.eq.1");
  assert.equal(filter, 'title.ilike."%orid.eq.1%",publisher.ilike."%orid.eq.1%"');
  assert.equal(filter.includes("or=("), false);
});

test("sanitiser caps terms at 6 and each term at 60 characters", () => {
  const many = terms(Array.from({ length: 10 }, (_, i) => `term${i}`).join(" "));
  assert.deepEqual(many, ["term0", "term1", "term2", "term3", "term4", "term5"]);
  const long = terms("a".repeat(80));
  assert.equal(long.length, 1);
  assert.equal(long[0].length, 60);
});

test("sanitiser keeps unicode letters and drops punctuation-only input", () => {
  assert.deepEqual(terms("café règlement"), ["café", "règlement"]);
  const raw = "!!! ...,,,";
  const result = sanitizeTerms(raw);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.message.includes(raw), false);
    assert.match(result.message, /No searchable term remains/);
  }
});

test("exact name filter quotes and escapes LIKE and filter grammar", () => {
  const nasty = '100% or=(id.eq.1) "a_b*\\';
  const filter = nameOrAliasFilter(nasty);
  assert.match(filter, /^name\.ilike\."/);
  assert.equal(filter.includes("100%"), false);
  assert.equal(filter.includes('""'), false);
  assert.ok(filter.includes(quotePostgrestValue(escapeLikeWildcards(nasty))));
});

test("quotePostgrestValue doubles backslashes and escapes quotes", () => {
  assert.equal(quotePostgrestValue("%"), '"%"');
  assert.equal(quotePostgrestValue("_"), '"_"');
  assert.equal(quotePostgrestValue("\\"), '"\\\\"');
  assert.equal(quotePostgrestValue("a\\"), '"a\\\\"');
  assert.equal(quotePostgrestValue('"'), '"\\""');
  assert.equal(quotePostgrestValue('a"b\\'), '"a\\"b\\\\"');
});

test("name filter keeps LIKE escapes after PostgREST unquoting", () => {
  assert.equal(
    nameOrAliasFilter("%"),
    'name.ilike."\\\\%",aliases_text.ilike."\\\\%",aliases_text.ilike."\\\\% | %",aliases_text.ilike."% | \\\\%",aliases_text.ilike."% | \\\\% | %"',
  );
  assert.equal(
    nameOrAliasFilter("_"),
    'name.ilike."\\\\_",aliases_text.ilike."\\\\_",aliases_text.ilike."\\\\_ | %",aliases_text.ilike."% | \\\\_",aliases_text.ilike."% | \\\\_ | %"',
  );
  assert.equal(
    nameOrAliasFilter("\\"),
    'name.ilike."\\\\\\\\",aliases_text.ilike."\\\\\\\\",aliases_text.ilike."\\\\\\\\ | %",aliases_text.ilike."% | \\\\\\\\",aliases_text.ilike."% | \\\\\\\\ | %"',
  );
  assert.equal(
    nameOrAliasFilter("a\\"),
    'name.ilike."a\\\\\\\\",aliases_text.ilike."a\\\\\\\\",aliases_text.ilike."a\\\\\\\\ | %",aliases_text.ilike."% | a\\\\\\\\",aliases_text.ilike."% | a\\\\\\\\ | %"',
  );
  assert.equal(
    nameOrAliasFilter('"'),
    'name.ilike."\\"",aliases_text.ilike."\\"",aliases_text.ilike."\\" | %",aliases_text.ilike."% | \\"",aliases_text.ilike."% | \\" | %"',
  );
});
