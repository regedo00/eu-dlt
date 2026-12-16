import "server-only";
import { cache } from "react";
import { messages } from "./messages";
import { selectMapClaimRows, selectMapThemeRows } from "./map-query";
import { buildNetwork, emptyNetwork, toMapClaim, withThemes, type NetworkGraph } from "./network";
import { createClient } from "./supabase/server";

// The publishable server client. The secret key is not read here.
export async function loadMap(): Promise<{ graph: NetworkGraph; notice: string }> {
  const supabase = await createClient();
  if (!supabase) return { graph: emptyNetwork(), notice: messages().errors.mapLoad };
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
  if (!loaded.rows) return { graph: emptyNetwork(), notice: loaded.notice };
  const claims = loaded.rows.map((row) => toMapClaim(row));
  return { graph: withThemes(buildNetwork(claims), themes.rows), notice: "" };
}

// generateMetadata and the entity page share one map read per request.
export const loadMapCached = cache(loadMap);
