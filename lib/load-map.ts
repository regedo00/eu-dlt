import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { messages } from "./messages";
import { selectMapClaimRows, selectMapThemeRows } from "./map-query";
import { buildNetwork, toMapClaim, withThemes, type NetworkGraph } from "./network";
import { createCachedMapLoader, MapLoadError, UncachedMapGraph } from "./public-map-cache";
import { publicEnv } from "./supabase/env";
import { createPublicClient } from "./supabase/public";

// The stateless publishable client. No cookies and no secret key, so one
// cached map serves every visitor. A failed read throws and is not cached;
// a map whose themes failed is still shown, but not cached.
async function fetchMapGraph(): Promise<NetworkGraph> {
  const supabase = createPublicClient();
  if (!supabase) throw new MapLoadError(messages().errors.mapLoad);
  const read = async (table: "map_claims" | "map_entity_themes", columns: string) => {
    const { data, error } = await supabase.from(table).select(columns);
    return {
      data: (data as Record<string, unknown>[] | null) ?? null,
      error: error ? { message: error.message } : null,
    };
  };
  const [loaded, themes] = await Promise.all([
    selectMapClaimRows((columns) => read("map_claims", columns)),
    selectMapThemeRows((columns) => read("map_entity_themes", columns)),
  ]);
  if (!loaded.rows) throw new MapLoadError(loaded.notice);
  const claims = loaded.rows.map((row) => toMapClaim(row));
  const graph = withThemes(buildNetwork(claims), themes.rows);
  if (!themes.ok) throw new UncachedMapGraph(graph);
  return graph;
}

// Cached across requests for an hour, under PUBLIC_MAP_CACHE_TAG.
export const loadMap = createCachedMapLoader({
  configured: () => publicEnv() !== null,
  fetchGraph: fetchMapGraph,
  cache: unstable_cache,
});

// generateMetadata and the entity page share one map read per request.
export const loadMapCached = cache(loadMap);
