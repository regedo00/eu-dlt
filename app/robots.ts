import type { MetadataRoute } from "next";
import { robotsConfig } from "@/lib/seo";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return robotsConfig();
}
