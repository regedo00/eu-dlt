import type { Metadata } from "next";
import { MCP_ENDPOINT, MCP_TOOLS } from "@/lib/mcp";
import { fill, messages } from "@/lib/messages";
import type { NetworkGraph, NetworkNode, ThemeInfo } from "@/lib/network";

export const CANONICAL_ORIGIN = "https://www.eu-dlt.com";

const copy = messages();
export const HOME_TITLE = copy.seo.homeTitle;
export const HOME_DESCRIPTION = copy.seo.homeDescription;
export const MAP_TITLE = copy.seo.mapTitle;
export const MAP_DESCRIPTION = copy.seo.mapDescription;
export const TIMELINE_TITLE = copy.seo.timelineTitle;
export const TIMELINE_DESCRIPTION = copy.seo.timelineDescription;
export const ABOUT_TITLE = copy.seo.aboutTitle;
export const ABOUT_DESCRIPTION = copy.seo.aboutDescription;
export const PRIVACY_TITLE = copy.seo.privacyTitle;
export const PRIVACY_DESCRIPTION = copy.seo.privacyDescription;
export const MCP_TITLE = copy.seo.mcpTitle;
export const MCP_DESCRIPTION = copy.seo.mcpDescription;

const PRIVATE_PATHS = ["/drafts", "/confirmed", "/submissions", "/admins", "/login", "/api"] as const;

type Env = Record<string, string | undefined>;

export function siteUrl(env: Env = process.env): string {
  const raw = env.NEXT_PUBLIC_SITE_URL?.trim() ?? "";
  if (raw === "") return CANONICAL_ORIGIN;
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(withProtocol).origin;
  } catch {
    return CANONICAL_ORIGIN;
  }
}

export function indexingAllowed(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "production";
}

export function publicRobots(env: Env = process.env): Metadata["robots"] {
  return indexingAllowed(env) ? { index: true, follow: true } : { index: false, follow: false };
}

/** Absolute public URL. The home page has no trailing slash, matching the canonical tag. */
export function publicCanonical(path: string, env: Env = process.env): string {
  const origin = siteUrl(env);
  if (path === "" || path === "/") return origin;
  return `${origin}${path.startsWith("/") ? path : `/${path}`}`;
}

export function publicPageMetadata(input: { title: string; description: string; path: string }, env: Env = process.env): Metadata {
  const canonical = publicCanonical(input.path, env);
  const image = input.path.startsWith("/entity/") ? `${input.path}/opengraph-image` : "/opengraph-image";
  return {
    title: input.title,
    description: input.description,
    robots: publicRobots(env),
    alternates: { canonical },
    openGraph: {
      title: input.title,
      description: input.description,
      type: "website",
      url: canonical,
      siteName: copy.brand,
      images: [{ url: image, width: 1200, height: 630, alt: input.title }],
    },
    twitter: {
      card: "summary_large_image",
      title: input.title,
      description: input.description,
      images: [image],
    },
  };
}

export function robotsConfig(env: Env = process.env): {
  rules: { userAgent: string; allow?: string; disallow: string | string[] };
  sitemap?: string;
} {
  if (!indexingAllowed(env)) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }
  return {
    rules: { userAgent: "*", allow: "/", disallow: [...PRIVATE_PATHS] },
    sitemap: `${siteUrl(env)}/sitemap.xml`,
  };
}

export function sitemapEntries(graph: Pick<NetworkGraph, "nodes">): string[] {
  const entities = graph.nodes.map((node) => `/entity/${node.id}`).sort();
  return ["/", "/mcp", "/map", "/timeline", "/about", "/privacy", ...entities];
}

const GOVERNMENT = new Set(["EU institution", "National authority", "Central bank", "International body"]);
const ORGANIZATION = new Set(["DLT market infrastructure", "Market platform", "Issuer", "Industry association"]);

export function schemaTypeForKind(kind: string): string {
  const label = kind.trim();
  if (label === "Regulation") return "Legislation";
  if (GOVERNMENT.has(label)) return "GovernmentOrganization";
  if (ORGANIZATION.has(label)) return "Organization";
  return "Thing";
}

type JsonLd = Record<string, unknown>;

export function entityJsonLd(
  node: Pick<NetworkNode, "id" | "name" | "kind" | "jurisdiction" | "description" | "aliases">,
  base = CANONICAL_ORIGIN,
): JsonLd {
  const url = `${base}/entity/${node.id}`;
  const entity: JsonLd = {
    "@type": schemaTypeForKind(node.kind),
    name: node.name,
    url,
  };
  const description = node.description.trim();
  if (description !== "") entity.description = description;
  if (node.aliases.length > 0) entity.alternateName = node.aliases;
  const jurisdiction = node.jurisdiction.trim();
  if (jurisdiction !== "") entity.areaServed = jurisdiction;
  return {
    "@context": "https://schema.org",
    "@graph": [
      entity,
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: messages().schema.home, item: `${base}/` },
          { "@type": "ListItem", position: 2, name: messages().schema.map, item: `${base}/map` },
          { "@type": "ListItem", position: 3, name: node.name, item: url },
        ],
      },
    ],
  };
}

export function homeJsonLd(counts: { entities: number; links: number }, base = CANONICAL_ORIGIN): JsonLd {
  void counts;
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: messages().brand, url: `${base}/` },
      { "@type": "Organization", name: messages().brand, url: `${base}/`, logo: `${base}/icon.svg` },
      {
        "@type": "Dataset",
        name: messages().schema.datasetName,
        description: HOME_DESCRIPTION,
        url: `${base}/`,
        inLanguage: messages().schema.inLanguage,
        spatialCoverage: messages().schema.spatialCoverage,
        isAccessibleForFree: true,
      },
    ],
  };
}

export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function linkLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]").replace(/\s+/g, " ").trim();
}

function entityLine(node: NetworkNode, base: string): string {
  const kind = node.kind.trim() || messages().labels.other;
  const jurisdiction = node.jurisdiction.trim();
  const description = node.description.replace(/\s+/g, " ").trim();
  const head = jurisdiction === "" ? kind : `${kind} · ${jurisdiction}`;
  const tail = description === "" ? head : `${head} — ${description}`;
  return `- [${linkLabel(node.name)}](${base}/entity/${node.id}): ${tail}`;
}

export function llmsText(
  graph: Pick<NetworkGraph, "nodes">,
  themes: readonly Pick<ThemeInfo, "slug" | "label" | "groupSort" | "sort">[],
  counts: { entities: number; links: number },
  updated: string,
  base = CANONICAL_ORIGIN,
): string {
  const text = messages();
  const summary = [
    text.llms.summary,
    counts.entities === 0
      ? text.llms.summaryEmpty
      : fill(text.llms.summaryCounts, {
          entities: counts.entities,
          entityWord: counts.entities === 1 ? text.llms.entityOne : text.llms.entityMany,
          links: counts.links,
          linkWord: counts.links === 1 ? text.llms.linkOne : text.llms.linkMany,
        }),
  ].join("\n\n");
  const pages = [
    `- [${text.llms.home}](${base}/): ${text.llms.homeBlurb}`,
    `- [${text.llms.map}](${base}/map): ${text.llms.mapBlurb}`,
    `- [${text.llms.timeline}](${base}/timeline): ${text.llms.timelineBlurb}`,
    `- [${text.llms.about}](${base}/about): ${text.llms.aboutBlurb}`,
  ].join("\n");
  const themeLines = [...themes]
    .sort((a, b) => a.groupSort - b.groupSort || a.sort - b.sort || a.label.localeCompare(b.label))
    .map((theme) => `- [${linkLabel(theme.label)}](${base}/map?theme=${encodeURIComponent(theme.slug)})`);
  const entityLines = [...graph.nodes]
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((node) => entityLine(node, base));
  return [
    `# ${text.brand}`,
    "",
    summary,
    "",
    `## ${text.llms.pages}`,
    "",
    pages,
    "",
    `## ${text.llms.themes}`,
    "",
    themeLines.length > 0 ? themeLines.join("\n") : text.llms.noneYet,
    "",
    `## ${text.llms.entities}`,
    "",
    entityLines.length > 0 ? entityLines.join("\n") : text.llms.noneYet,
    "",
    `## ${text.llms.mcp}`,
    "",
    fill(text.llms.mcpBody, {
      url: MCP_ENDPOINT,
      tools: MCP_TOOLS.join(", "),
      setup: `${base}/mcp`,
    }),
    "",
    fill(text.llms.updated, { date: updated }),
    "",
  ].join("\n");
}
