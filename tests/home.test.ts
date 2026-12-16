import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { countriesInvolved, themeGroupColor, themeGroupTag, topThemes } from "../lib/home";
import { emptyNetwork, type NetworkNode, type ThemeInfo } from "../lib/network";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function theme(slug: string, label: string, groupSlug: string): ThemeInfo {
  return {
    slug,
    label,
    description: "",
    groupSlug,
    groupLabel: groupSlug,
    groupSort: 0,
    sort: 0,
  };
}

function node(id: string, themes: string[]): NetworkNode {
  return {
    id,
    name: id,
    kind: "Topic",
    jurisdiction: "",
    shortId: id,
    description: "",
    aliases: [],
    themes,
  };
}

test("topThemes ranks by entity count and hides unused themes", () => {
  const graph = emptyNetwork();
  graph.themes = [
    theme("mica", "MiCA", "regulation"),
    theme("pilot-regime", "DLT Pilot Regime", "regulation"),
    theme("trading", "Trading venues", "market-infrastructure"),
    theme("unused", "Unused", "use-cases"),
  ];
  graph.nodes = [
    node("a", ["mica", "trading"]),
    node("b", ["mica"]),
    node("c", ["pilot-regime"]),
  ];
  const top = topThemes(graph, 2);
  assert.deepEqual(top.map((item) => item.slug), ["mica", "pilot-regime"]);
  assert.equal(topThemes(graph, 0).length, 0);
});

test("countriesInvolved counts country codes and skips EU-wide labels", () => {
  assert.equal(
    countriesInvolved([
      { jurisdiction: "DE" },
      { jurisdiction: "FR" },
      { jurisdiction: "de" },
      { jurisdiction: "EU" },
      { jurisdiction: "International" },
      { jurisdiction: "UK / US" },
      { jurisdiction: "" },
    ]),
    4,
  );
});

test("countriesInvolved skips entities whose type is Jurisdiction", () => {
  assert.equal(
    countriesInvolved([
      { jurisdiction: "NO", kind: "Jurisdiction" },
      { jurisdiction: "DE", kind: "Issuer" },
      { jurisdiction: "UK", kind: "Jurisdiction" },
      { jurisdiction: "UK", kind: "National authority" },
    ]),
    2,
  );
});

test("theme group tags match the public chips", () => {
  assert.equal(themeGroupTag("regulation"), "REG");
  assert.equal(themeGroupTag("market-infrastructure"), "INFRA");
  assert.equal(themeGroupTag("asset-types"), "ASSETS");
  assert.equal(themeGroupTag("use-cases"), "USE");
  assert.equal(themeGroupColor("regulation"), "var(--c-reg)");
  assert.equal(themeGroupColor("market-infrastructure"), "var(--c-dlt)");
  assert.equal(themeGroupColor("asset-types"), "var(--c-cb)");
  assert.equal(themeGroupColor("use-cases"), "var(--c-pol)");
  assert.equal(themeGroupColor("other"), "var(--c-other)");
});

test("the ledger figure is hidden on phones and shown from tablet width up", () => {
  const source = readFileSync(join(root, "components/contour-art.tsx"), "utf8");
  assert.match(source, /className="[^"]*\bhidden\b[^"]*\bmd:block\b/);
  assert.equal(source.includes("lg:hidden"), false);
});
