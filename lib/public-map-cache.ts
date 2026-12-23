import { revalidateTag } from "next/cache";
import { messages } from "./messages";
import { emptyNetwork, type NetworkGraph } from "./network";

// The public map is cached across requests in the Next.js Data Cache. Admin
// Server Actions that change the public views call revalidatePublicMap().
export const PUBLIC_MAP_CACHE_TAG = "public-map";
export const PUBLIC_MAP_REVALIDATE_SECONDS = 3600;
// A cached entry can outlive a deploy. Bump the version when the shape of
// NetworkGraph, or how it is built from the rows, changes.
export const PUBLIC_MAP_CACHE_KEY = ["public-map-v1"];

export type MapLoad = { graph: NetworkGraph; notice: string };

// Thrown inside the cached fetcher so a failed read is never stored.
export class MapLoadError extends Error {
  readonly notice: string;
  constructor(notice: string) {
    super(notice);
    this.name = "MapLoadError";
    this.notice = notice;
  }
}

// Thrown inside the cached fetcher when the claims loaded but the themes did
// not. This request still gets the map, and the cache does not keep it.
export class UncachedMapGraph extends Error {
  readonly graph: NetworkGraph;
  constructor(graph: NetworkGraph) {
    super("The map themes could not be loaded. This map is not cached.");
    this.name = "UncachedMapGraph";
    this.graph = graph;
  }
}

// The shape of unstable_cache from next/cache, narrowed to this one use.
export type CacheWrap = (
  fetchGraph: () => Promise<NetworkGraph>,
  keyParts: string[],
  options: { revalidate: number; tags: string[] },
) => () => Promise<NetworkGraph>;

export function createCachedMapLoader(deps: {
  configured: () => boolean;
  fetchGraph: () => Promise<NetworkGraph>;
  cache: CacheWrap;
}): () => Promise<MapLoad> {
  const cached = deps.cache(deps.fetchGraph, PUBLIC_MAP_CACHE_KEY, {
    revalidate: PUBLIC_MAP_REVALIDATE_SECONDS,
    tags: [PUBLIC_MAP_CACHE_TAG],
  });
  return async () => {
    if (!deps.configured()) return { graph: emptyNetwork(), notice: messages().errors.mapLoad };
    try {
      return { graph: await cached(), notice: "" };
    } catch (error) {
      if (error instanceof MapLoadError) return { graph: emptyNetwork(), notice: error.notice };
      if (error instanceof UncachedMapGraph) return { graph: error.graph, notice: "" };
      throw error;
    }
  };
}

// Expires the cached map now, so the next public request reads fresh rows.
export function revalidatePublicMap(expire: typeof revalidateTag = revalidateTag): void {
  expire(PUBLIC_MAP_CACHE_TAG, { expire: 0 });
}
