import type { MetadataRoute } from "next";
import { loadMapCached } from "@/lib/load-map";
import { publicCanonical, sitemapEntries } from "@/lib/seo";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const map = await loadMapCached();
  if (map.notice) throw new Error(map.notice);
  return sitemapEntries(map.graph).map((path) => ({ url: publicCanonical(path) }));
}
