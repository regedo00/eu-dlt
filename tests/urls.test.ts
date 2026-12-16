import assert from "node:assert/strict";
import test from "node:test";
import { isEnglishSource, normalizeUrl } from "../lib/urls";

test("normalize_source_url matches the weekly search", () => {
  const cases: [string, string][] = [
    ["https://example.test/ingest-draft", "https://example.test/ingest-draft"],
    ["https://example.com/", "https://example.com/"],
    ["https://example.com", "https://example.com"],
    ["https://example.com:443/a", "https://example.com:443/a"],
    ["https://example.com./a/", "https://example.com/a"],
    ["https://user:pass@example.test/a", "https://example.test/a"],
    ["https://example.test/a/b/?q=1&b=2#f", "https://example.test/a/b?q=1&b=2"],
    ["https://example.test/a?Id=AbC&Empty", "https://example.test/a?id=AbC&empty"],
    ["HTTPS://Finance.EC.Europa.EU/news/Example_EN/", "https://finance.ec.europa.eu/news/Example_EN"],
    [
      "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32022R0858",
      "https://eur-lex.europa.eu/legal-content/EN/TXT?uri=celex:32022r0858",
    ],
    ["not a url", "not a url"],
  ];
  for (const [raw, expected] of cases) {
    assert.equal(normalizeUrl(raw), expected, raw);
  }
});

test("an English page is a source and a translation is not", () => {
  const english = [
    "https://example.test/ingest-draft",
    "https://www.esma.europa.eu/sites/default/files/2026-01/Authorised_DLT_Market_Infrastructures.pdf",
    "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en",
    "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng",
    "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng/",
    "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32022R0858",
    "https://www.ecb.europa.eu/press/pr/date/2025/html/ecb.pr250101~example.en.html",
    "https://www.consob.it/web/area-pubblica/bollettino",
    "https://finance.ec.europa.eu/news/foo_en.pdf",
    "https://finance.ec.europa.eu/news/foo_sk/",
    "https://finance.ec.europa.eu/news/foo_en?prefLang=xx",
  ];
  const notEnglish = [
    "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de",
    "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_sk",
    "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=en",
    "https://eur-lex.europa.eu/eli/reg/2022/858/oj/ita",
    "https://eur-lex.europa.eu/legal-content/IT/TXT/?uri=CELEX%3A32022R0858",
    "https://www.ecb.europa.eu/press/pr/date/2025/html/ecb.pr250101~example.de.html",
    "https://finance.ec.europa.eu/news/foo_EN",
    "https://finance.ec.europa.eu/news/foo_de.pdf",
    "https://finance.ec.europa.eu/news/foo_en?PrefLang=de",
    "https://eur-lex.europa.eu/legal-content/en/TXT/?uri=CELEX:1",
    "https://eur-lex.europa.eu/eli/reg/2022/858/oj/ENG",
    "https://www.ecb.europa.eu/a/b.EN.html",
    "https://finance.ec.europa.eu/detail/it/page",
    "not a url",
  ];
  for (const url of english) assert.equal(isEnglishSource(url), true, url);
  for (const url of notEnglish) assert.equal(isEnglishSource(url), false, url);
});
