import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MCP_ENDPOINT, MCP_TOOLS } from "../lib/mcp";
import type { NetworkNode } from "../lib/network";
import {
  CANONICAL_ORIGIN,
  entityJsonLd,
  homeJsonLd,
  indexingAllowed,
  jsonLdScript,
  llmsText,
  publicCanonical,
  publicPageMetadata,
  publicRobots,
  robotsConfig,
  schemaTypeForKind,
  siteUrl,
  sitemapEntries,
} from "../lib/seo";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function node(partial: Partial<NetworkNode> & Pick<NetworkNode, "id" | "name">): NetworkNode {
  return {
    kind: "Topic",
    jurisdiction: "",
    shortId: "",
    description: "",
    aliases: [],
    themes: [],
    ...partial,
  };
}

test("siteUrl prefers NEXT_PUBLIC_SITE_URL and otherwise uses www.eu-dlt.com", () => {
  assert.equal(siteUrl({}), CANONICAL_ORIGIN);
  assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: "https://preview.example.test/path" }), "https://preview.example.test");
  assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: "preview.example.test" }), "https://preview.example.test");
  assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: "not a url" }), CANONICAL_ORIGIN);
  assert.equal(indexingAllowed({}), false);
  assert.equal(indexingAllowed({ VERCEL_ENV: "preview" }), false);
  assert.equal(indexingAllowed({ VERCEL_ENV: "production" }), true);
});

test("robots stay closed off production and open the public site in production", () => {
  assert.deepEqual(publicRobots({}), { index: false, follow: false });
  assert.deepEqual(publicRobots({ VERCEL_ENV: "production" }), { index: true, follow: true });
  assert.deepEqual(robotsConfig({ VERCEL_ENV: "preview" }), {
    rules: { userAgent: "*", disallow: "/" },
  });
  assert.deepEqual(robotsConfig({ VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://www.eu-dlt.com" }), {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/drafts", "/confirmed", "/submissions", "/admins", "/login", "/api"],
    },
    sitemap: "https://www.eu-dlt.com/sitemap.xml",
  });
});

test("the sitemap lists the public pages and every map node", () => {
  assert.deepEqual(sitemapEntries({ nodes: [] }), ["/", "/mcp", "/map", "/timeline", "/about", "/privacy"]);
  const entries = sitemapEntries({
    nodes: [node({ id: "b", name: "B" }), node({ id: "a", name: "A" })],
  });
  assert.deepEqual(entries, ["/", "/mcp", "/map", "/timeline", "/about", "/privacy", "/entity/a", "/entity/b"]);
  assert.equal(entries.some((path) => path.startsWith("/drafts") || path.startsWith("/api")), false);
  assert.equal(publicCanonical("/"), "https://www.eu-dlt.com");
  assert.equal(publicCanonical("/map"), "https://www.eu-dlt.com/map");
  assert.equal(publicCanonical("/entity/esma"), "https://www.eu-dlt.com/entity/esma");
});

test("public pages share one home URL and advertise a large share image", () => {
  const home = publicPageMetadata({ title: "Home", description: "About", path: "/" });
  const map = publicPageMetadata({ title: "Map", description: "About", path: "/map" });
  const timeline = publicPageMetadata({ title: "Timeline", description: "About", path: "/timeline" });
  const entity = publicPageMetadata({ title: "ESMA", description: "About", path: "/entity/esma" });
  assert.equal(home.alternates?.canonical, "https://www.eu-dlt.com");
  assert.equal(home.openGraph?.url, "https://www.eu-dlt.com");
  assert.equal(home.openGraph?.siteName, "EU-DLT");
  assert.equal(JSON.stringify(home.openGraph?.images).includes("/opengraph-image"), true);
  assert.equal(JSON.stringify(home.twitter?.images).includes("/opengraph-image"), true);
  assert.equal(JSON.stringify(map.openGraph?.images).includes("/opengraph-image"), true);
  assert.equal(JSON.stringify(timeline.twitter?.images).includes("/opengraph-image"), true);
  assert.equal(JSON.stringify(entity.openGraph?.images).includes("/entity/esma/opengraph-image"), true);
});

test("entity JSON-LD follows the kind and keeps breadcrumbs", () => {
  assert.equal(schemaTypeForKind("Regulation"), "Legislation");
  assert.equal(schemaTypeForKind("Central bank"), "GovernmentOrganization");
  assert.equal(schemaTypeForKind("Issuer"), "Organization");
  assert.equal(schemaTypeForKind("Eurosystem project"), "Thing");
  const data = entityJsonLd(
    node({
      id: "esma",
      name: "ESMA",
      kind: "EU institution",
      jurisdiction: "EU",
      description: "The markets authority.",
      aliases: ["European Securities and Markets Authority"],
    }),
  );
  const graph = data["@graph"] as Array<Record<string, unknown>>;
  assert.equal(graph[0]?.["@type"], "GovernmentOrganization");
  assert.equal(graph[0]?.url, "https://www.eu-dlt.com/entity/esma");
  assert.deepEqual(graph[0]?.alternateName, ["European Securities and Markets Authority"]);
  assert.equal(graph[0]?.areaServed, "EU");
  assert.equal(graph[1]?.["@type"], "BreadcrumbList");
  const bare = entityJsonLd(node({ id: "topic", name: "Topic" }));
  const bareEntity = (bare["@graph"] as Array<Record<string, unknown>>)[0];
  assert.equal(bareEntity?.["@type"], "Thing");
  assert.equal("areaServed" in (bareEntity ?? {}), false);
  assert.equal("alternateName" in (bareEntity ?? {}), false);
  assert.equal(JSON.stringify(data).includes("license"), false);
});

test("home JSON-LD describes the site, the organisation and the dataset", () => {
  const data = homeJsonLd({ entities: 2, links: 3 });
  const types = (data["@graph"] as Array<Record<string, unknown>>).map((item) => item["@type"]);
  assert.deepEqual(types, ["WebSite", "Organization", "Dataset"]);
  const encoded = JSON.stringify(data);
  assert.equal(encoded.includes("license"), false);
  assert.equal(encoded.includes("isAccessibleForFree"), true);
  assert.equal(jsonLdScript({ name: "<script>" }).includes("<"), false);
});

test("llms.txt lists pages, themes, entities and the live MCP server", () => {
  const empty = llmsText({ nodes: [] }, [], { entities: 0, links: 0 }, "2026-12-08");
  assert.equal(empty.startsWith("# EU-DLT"), true);
  assert.equal(empty.includes("There are no approved claims yet."), true);
  assert.equal(empty.includes("## MCP"), true);
  assert.equal(empty.includes("Last updated: 2026-12-08"), true);
  const mcp = empty.slice(empty.indexOf("## MCP"), empty.indexOf("Last updated"));
  assert.equal(mcp.includes(MCP_ENDPOINT), true);
  for (const name of MCP_TOOLS) assert.equal(mcp.includes(name), true, name);
  assert.equal(mcp.includes("Setup: https://www.eu-dlt.com/mcp."), true);
  assert.equal(mcp.includes("/#mcp"), false);
  assert.equal(empty.includes("Coming soon"), false);
  assert.equal(empty.includes("coming soon"), false);
  assert.equal(empty.includes("AT LAUNCH"), false);
  assert.equal(empty.includes("at launch"), false);
  const text = llmsText(
    {
      nodes: [
        node({
          id: "esma",
          name: "ESMA",
          kind: "EU institution",
          jurisdiction: "EU",
          description: "The markets authority.",
        }),
      ],
    },
    [{ slug: "pilot-regime", label: "DLT Pilot Regime", groupSort: 1, sort: 1 }],
    { entities: 1, links: 2 },
    "2026-12-08",
  );
  assert.equal(text.includes("[Map](https://www.eu-dlt.com/map)"), true);
  assert.equal(text.includes("[About](https://www.eu-dlt.com/about)"), true);
  assert.equal(text.includes("[DLT Pilot Regime](https://www.eu-dlt.com/map?theme=pilot-regime)"), true);
  assert.equal(
    text.includes("[ESMA](https://www.eu-dlt.com/entity/esma): EU institution · EU — The markets authority."),
    true,
  );
  assert.equal(text.includes("The map lists 1 entity and 2 links."), true);
});

test("the root layout stays noindex and no longer falls back to the Vercel host", () => {
  const layout = readFileSync(join(root, "app/layout.tsx"), "utf8");
  assert.equal(layout.includes("EU-DLT admin"), true);
  assert.equal(layout.includes("DLT Finance"), false);
  assert.equal(layout.includes("index: false"), true);
  assert.equal(layout.includes("dlt-finance.vercel.app"), false);
  assert.equal(layout.includes("siteUrl()"), true);
  const icon = readFileSync(join(root, "app/icon.svg"), "utf8");
  assert.equal(icon.includes("<title>ED</title>"), true);
  assert.equal(icon.includes('fill="#000000"'), true);
  assert.equal(icon.includes('fill="#ffffff"'), true);
  assert.equal(icon.includes("#003399"), false);
});
