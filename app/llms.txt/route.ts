import { loadMapCached } from "@/lib/load-map";
import { llmsText, siteUrl } from "@/lib/seo";

export const dynamic = "force-dynamic";

export async function GET() {
  const map = await loadMapCached();
  if (map.notice) throw new Error(map.notice);
  const updated = new Date().toISOString().slice(0, 10);
  const body = llmsText(
    map.graph,
    map.graph.themes,
    { entities: map.graph.nodes.length, links: map.graph.links.length },
    updated,
    siteUrl(),
  );
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600",
    },
  });
}
