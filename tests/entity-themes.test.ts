import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_THEMES_PER_ENTITY,
  THEME_DESCRIPTION_PROBLEM,
  THEME_LABEL_PROBLEM,
  THEME_SLUG,
  THEME_SLUG_PROBLEM,
  slugFromLabel,
  themeChanges,
  themeInputProblems,
} from "../lib/entity-themes";

test("a label becomes a slug", () => {
  assert.equal(slugFromLabel("Settlement & post-trade"), "settlement-post-trade");
  assert.equal(slugFromLabel("Société Générale"), "societe-generale");
  assert.equal(slugFromLabel("  DLT Pilot Regime  "), "dlt-pilot-regime");
  assert.equal(slugFromLabel("a".repeat(50)), "a".repeat(40));
});

test("theme input problems follow the catalog rules", () => {
  assert.deepEqual(themeInputProblems({ slug: "pilot-regime", label: "DLT Pilot Regime", description: "" }), []);
  assert.deepEqual(themeInputProblems({ slug: "Bad Slug", label: "Bad", description: "" }), [THEME_SLUG_PROBLEM]);
  assert.deepEqual(themeInputProblems({ slug: "ok", label: " ", description: "" }), [THEME_LABEL_PROBLEM]);
  assert.deepEqual(
    themeInputProblems({ slug: "ok", label: "Ok", description: "a".repeat(201) }),
    [THEME_DESCRIPTION_PROBLEM],
  );
  assert.equal(THEME_SLUG.test("pilot-regime"), true);
  assert.equal(MAX_THEMES_PER_ENTITY, 6);
});

test("theme changes are the added and removed slugs", () => {
  assert.deepEqual(themeChanges(["settlement", "custody"], ["custody", "mica", "custody"]), {
    added: ["mica"],
    removed: ["settlement"],
  });
  assert.deepEqual(themeChanges(["mica"], ["mica"]), { added: [], removed: [] });
  assert.equal(themeChanges(["a", "b", "c", "d", "e", "f"], ["a", "b", "c", "d", "e", "f", "g"]).added.length, 1);
});
