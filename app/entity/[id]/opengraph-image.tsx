import { ImageResponse } from "next/og";
import { notFound } from "next/navigation";
import { OgFrame } from "@/components/og-frame";
import { loadMapCached } from "@/lib/load-map";
import { messages } from "@/lib/messages";
import { entityPage, isEntityId, kindLabel } from "@/lib/network";

export const alt = messages().og.entityAlt;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isEntityId(id)) notFound();
  const map = await loadMapCached();
  if (map.notice) throw new Error(map.notice);
  const page = entityPage(map.graph, id);
  if (!page) notFound();
  const jurisdiction = page.node.jurisdiction.trim();
  const kicker = [kindLabel(page.node.kind), jurisdiction].filter((part) => part !== "").join(" · ");
  return new ImageResponse(<OgFrame title={page.node.name} kicker={kicker.toUpperCase()} />, {
    ...size,
    headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" },
  });
}
