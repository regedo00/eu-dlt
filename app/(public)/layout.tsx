import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import { PublicShell } from "@/components/public-shell";
import { loadMapCached } from "@/lib/load-map";
import { publicRobots } from "@/lib/seo";

export async function generateMetadata(): Promise<Metadata> {
  return { robots: publicRobots() };
}

export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const map = await loadMapCached();
  return (
    <>
      <PublicShell entities={map.graph.nodes.length} links={map.graph.links.length}>
        {children}
      </PublicShell>
      <Analytics />
    </>
  );
}
