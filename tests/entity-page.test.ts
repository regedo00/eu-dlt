import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityLinksList, EntitySources } from "../components/entity-links-list";
import { EntityThemesSection } from "../components/entity-themes-section";
import { buildNetwork, entityPage, entityPageMetadata, withThemes, type ThemeInfo } from "../lib/network";

test("entity page metadata uses the description, then a fallback, trimmed to 160 characters", () => {
  const titled = entityPageMetadata({
    name: "DLT Pilot Regime (Reg. EU 2022/858)",
    kind: "Regulation",
    jurisdiction: "EU",
    description: "The EU pilot regime for DLT market infrastructures.",
  });
  assert.equal(titled.title, "DLT Pilot Regime (Reg. EU 2022/858) · DLT in Europe");
  assert.equal(titled.description, "The EU pilot regime for DLT market infrastructures.");

  const fallback = entityPageMetadata({
    name: "IOSCO",
    kind: "International body",
    jurisdiction: "International",
    description: "   ",
  });
  assert.equal(fallback.title, "IOSCO · DLT in Europe");
  assert.equal(fallback.description, "International body · International on the EU-DLT map.");

  const exact = "b".repeat(160);
  const kept = entityPageMetadata({
    name: "Exact",
    kind: "Topic",
    jurisdiction: "EU",
    description: exact,
  });
  assert.equal(kept.description, exact);
  assert.equal(kept.description.includes("…"), false);

  const long = "word ".repeat(40).trim();
  const trimmed = entityPageMetadata({
    name: "Long",
    kind: "Topic",
    jurisdiction: "EU",
    description: long,
  });
  assert.equal(long.length > 160, true);
  assert.ok(trimmed.description.length <= 160);
  assert.equal(trimmed.description.endsWith("…"), true);
  const head = trimmed.description.slice(0, -1);
  assert.equal(long.startsWith(head), true);
  assert.equal(long.slice(head.length).startsWith(" "), true);

  const oneWord = "c".repeat(200);
  const hard = entityPageMetadata({
    name: "Word",
    kind: "Topic",
    jurisdiction: "EU",
    description: oneWord,
  });
  assert.equal(hard.description, `${"c".repeat(159)}…`);
  assert.equal(hard.description.length, 160);

  const comma = `${"word ".repeat(29)}tail, ${"x".repeat(40)}`;
  const clipped = entityPageMetadata({
    name: "Comma",
    kind: "Topic",
    jurisdiction: "EU",
    description: comma,
  });
  assert.equal(clipped.description.includes(",…"), false);
  assert.equal(clipped.description.endsWith("…"), true);
  assert.equal(comma.startsWith(clipped.description.slice(0, -1)), true);
});

test("a fallback description omits an empty kind or jurisdiction", () => {
  const both = entityPageMetadata({ name: "Reg", kind: "Regulation", jurisdiction: "EU", description: "" });
  assert.equal(both.description, "Regulation · EU on the EU-DLT map.");

  const kindOnly = entityPageMetadata({ name: "Theme", kind: "Topic", jurisdiction: "  ", description: "" });
  assert.equal(kindOnly.description, "Topic on the EU-DLT map.");

  const placeOnly = entityPageMetadata({ name: "Place", kind: " ", jurisdiction: "EU", description: "" });
  assert.equal(placeOnly.description, "EU on the EU-DLT map.");

  const neither = entityPageMetadata({ name: "Bare", kind: "", jurisdiction: "", description: "" });
  assert.equal(neither.description, "On the EU-DLT map.");

  for (const description of [both, kindOnly, placeOnly, neither].map((item) => item.description)) {
    assert.equal(description.includes("  "), false);
    assert.equal(description.startsWith(" · "), false);
    assert.equal(description.includes(" · on "), false);
  }
});

const catalog: ThemeInfo[] = [
  {
    slug: "pilot-regime",
    label: "DLT Pilot Regime",
    description: "The pilot.",
    groupSlug: "regulation",
    groupLabel: "Regulation & policy",
    groupSort: 10,
    sort: 10,
  },
  {
    slug: "settlement",
    label: "Settlement & post-trade",
    description: "",
    groupSlug: "market-infrastructure",
    groupLabel: "Market infrastructure",
    groupSort: 20,
    sort: 20,
  },
];

test("an entity with no links and no sources still renders", () => {
  const html = renderToStaticMarkup(
    createElement(
      "div",
      null,
      createElement(EntityLinksList, { links: [], notes: [], total: 0, notesLabel: "" }),
      createElement(EntitySources, { count: 0, empty: true, children: null }),
    ),
  );
  assert.match(html, /No link to another entity/);
  assert.match(html, /No sources for this node/);
  assert.equal(html.includes("Filter links by legal state"), false);
});

test("the entity page groups theme pills and still shows the claim", () => {
  const graph = withThemes(
    buildNetwork([
      {
        id: "claim-1",
        claimKey: "north-south",
        version: 1,
        reviewStatus: "approved",
        legalState: "in_force",
        body: "The issuer operates the venue.",
        lastVerifiedAt: "2026-11-19T00:00:00.000Z",
        relationLabel: "operates",
        publishedAt: "2024-01-01",
        adoptedAt: null,
        applicableFrom: null,
        observedAt: null,
        relationshipDate: null,
        entity: {
          id: "entity-north",
          kind: "Issuer",
          name: "North issuer",
          jurisdiction: "IT",
          shortId: null,
          description: "A northern issuer.",
        },
        otherEntity: {
          id: "entity-south",
          kind: "Market platform",
          name: "South venue",
          jurisdiction: "EU",
          shortId: null,
          description: null,
        },
        sources: [
          {
            id: "source-1",
            url: "https://example.test/law",
            title: "Example law",
            publisher: "Example",
            shortId: null,
            reviewStatus: "approved",
            rightsClass: "link_only",
            contentHash: "hash",
            lastVerifiedAt: "2026-11-19T00:00:00.000Z",
            quoteOrLocator: "Article 1",
          },
        ],
      },
    ]),
    [
      {
        entity_id: "entity-north",
        theme_slug: "settlement",
        theme_label: "Settlement & post-trade",
        theme_description: "",
        theme_sort: 20,
        group_slug: "market-infrastructure",
        group_label: "Market infrastructure",
        group_sort: 20,
      },
      {
        entity_id: "entity-north",
        theme_slug: "pilot-regime",
        theme_label: "DLT Pilot Regime",
        theme_description: "The pilot.",
        theme_sort: 10,
        group_slug: "regulation",
        group_label: "Regulation & policy",
        group_sort: 10,
      },
    ],
  );
  const page = entityPage(graph, "entity-north");
  assert.ok(page);
  assert.equal(page.links[0]?.body, "The issuer operates the venue.");
  const html = renderToStaticMarkup(
    createElement(EntityThemesSection, { node: page.node, themes: graph.themes }),
  );
  assert.equal(html.includes(">Themes<"), false);
  assert.equal(html.includes('href="/?theme=pilot-regime#map"'), true);
  assert.equal(html.includes("DLT Pilot Regime"), true);
  assert.equal(html.includes('href="/?theme=settlement#map"'), true);
  const south = entityPage(graph, "entity-south");
  assert.ok(south);
  assert.equal(
    renderToStaticMarkup(createElement(EntityThemesSection, { node: south.node, themes: graph.themes })),
    "",
  );
  const source = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../app/entity/[id]/page.tsx"),
    "utf8",
  );
  assert.equal(source.includes("body: link.body"), true);
  assert.equal(source.includes("<EntityLinksList"), true);
  assert.equal(source.includes("<EntityThemesSection"), true);
  assert.equal(source.includes("entityJsonLd(node)"), true);
  assert.equal(catalog[0]?.slug, "pilot-regime");
});
