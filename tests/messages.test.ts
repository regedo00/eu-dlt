import assert from "node:assert/strict";
import test from "node:test";
import { fill, locales, messages } from "../lib/messages";

test("the public catalog starts with English and fills named placeholders", () => {
  assert.deepEqual([...locales], ["en"]);
  const copy = messages("en");
  assert.equal(copy.seo.homeTitle, "DLT in Europe");
  const homeHeading = `${copy.home.title} ${copy.home.titleEmphasis}`;
  assert.equal(homeHeading.includes("DLT Finance"), false);
  assert.equal(copy.og.homeTitle.includes("DLT Finance"), false);
  assert.equal(homeHeading, "DLT in Europe");
  assert.equal(copy.og.homeTitle, "EU-DLT · DLT in Europe");
  assert.equal(
    copy.seo.homeDescription,
    "Everything related to DLT finance and tokenization in Europe. Built for your AI tools. Updated weekly. Open source.",
  );
  assert.equal(copy.og.homeKicker, "BUILT FOR YOUR AI · OPEN SOURCE");
  assert.equal(copy.llms.homeBlurb, copy.seo.homeDescription);
  assert.equal(fill(copy.map.filters, { count: 1 }), "Filters · 1");
  assert.equal(fill(copy.map.pageRange, { start: 1, end: 4, total: 33 }), "1–4 of 33");
  assert.equal(fill("Keep {unknown}", { count: 1 }), "Keep {unknown}");
});
