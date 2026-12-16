import assert from "node:assert/strict";
import test from "node:test";
import { joinThemeParam } from "../lib/timeline-filter-props";

test("joinThemeParam keeps theme slugs in catalog order", () => {
  const themeOrder = ["pilot-regime", "settlement"];
  assert.equal(joinThemeParam(["settlement", "pilot-regime"], themeOrder), "pilot-regime,settlement");
  assert.equal(joinThemeParam(["settlement"], themeOrder), "settlement");
});