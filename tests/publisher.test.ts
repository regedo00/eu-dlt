import assert from "node:assert/strict";
import test from "node:test";
import { publisherLabel } from "../lib/publisher";

test("a known host uses the English short name", () => {
  const cases: [string, string][] = [
    ["https://www.esma.europa.eu/sites/default/files/hot-article.pdf", "ESMA"],
    ["https://esma.europa.eu/page", "ESMA"],
    ["HTTPS://WWW.ECB.EUROPA.EU/press/pr/date/2025/html/ecb.pr250101~example.en.html", "ECB"],
    ["https://www.ecb.europa.eu/paym/target/pontes/", "ECB"],
    ["https://finance.ec.europa.eu/news/example_en", "European Commission"],
    ["https://ec.europa.eu/commission/presscorner", "European Commission"],
    ["https://commission.europa.eu/news", "European Commission"],
    [
      "https://www.consilium.europa.eu/en/policies/market-integration-and-supervision-misp",
      "Council of the EU",
    ],
    ["https://video.consilium.europa.eu/event", "Council of the EU"],
    ["https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng", "EUR-Lex"],
    ["https://www.consob.it/web/area-pubblica/bollettino", "CONSOB"],
  ];
  for (const [url, label] of cases) {
    assert.equal(publisherLabel(url), label, url);
  }
});

test("the ECB label is the English short name", () => {
  const label = publisherLabel("https://www.ecb.europa.eu/paym/dlt/appia/");
  assert.equal(label, "ECB");
  assert.equal(["BCE", "Bce", "bce"].includes(label), false);
});

test("an unknown host falls back to the host, not the URL", () => {
  const label = publisherLabel("https://www.example.test/a/b?q=1");
  assert.equal(label, "example.test");
  assert.equal(label.includes("https://"), false);
  assert.equal(label.includes("/"), false);
  assert.equal(publisherLabel("https://publications.europa.eu/foo"), "publications.europa.eu");
  assert.equal(publisherLabel("not a url"), "Unknown publisher");
});
