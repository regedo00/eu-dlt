import assert from "node:assert/strict";
import test from "node:test";
import { fill, locales, messages } from "../lib/messages";

test("the public catalog starts with English and fills named placeholders", () => {
  assert.deepEqual([...locales], ["en"]);
  const copy = messages("en");
  assert.equal(copy.seo.homeTitle, "DLT Finance in Europe");
  const homeHeading = `${copy.home.title} ${copy.home.titleEmphasis}`;
  assert.equal(homeHeading, "DLT Finance in Europe");
  assert.equal(copy.og.homeTitle, "EU-DLT · DLT Finance in Europe");
  assert.equal(
    copy.seo.homeDescription,
    "Everything related to DLT finance and tokenization in Europe. Built for your AI tools. Updated weekly. Open source.",
  );
  assert.equal(copy.og.homeKicker, "BUILT FOR YOUR AI · OPEN SOURCE");
  assert.equal(copy.llms.homeBlurb, copy.seo.homeDescription);
  assert.equal(copy.nav.privacy, "Privacy");
  assert.equal(copy.seo.privacyTitle, "Privacy · DLT in Europe");
  assert.equal(copy.about.contactTitle, "Contact");
  assert.equal(copy.about.contactEmail, "hello@eu-dlt.com");
  assert.equal(copy.about.contactPrivacy, "Privacy policy");
  assert.equal(copy.privacy.updated, "Last updated: December 28, 2026");
  assert.equal(fill(copy.map.filters, { count: 1 }), "Filters · 1");
  assert.equal(fill(copy.map.pageRange, { start: 1, end: 4, total: 33 }), "1–4 of 33");
  assert.equal(fill("Keep {unknown}", { count: 1 }), "Keep {unknown}");
});
