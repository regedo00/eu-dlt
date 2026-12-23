import assert from "node:assert/strict";
import test from "node:test";
import type { revalidateTag } from "next/cache";
import { messages } from "../lib/messages";
import { emptyNetwork, type NetworkGraph } from "../lib/network";
import {
  createCachedMapLoader,
  MapLoadError,
  PUBLIC_MAP_CACHE_KEY,
  PUBLIC_MAP_CACHE_TAG,
  PUBLIC_MAP_REVALIDATE_SECONDS,
  revalidatePublicMap,
  UncachedMapGraph,
  type CacheWrap,
} from "../lib/public-map-cache";

function graph(name: string): NetworkGraph {
  return {
    ...emptyNetwork(),
    nodes: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        name,
        kind: "Regulation",
        jurisdiction: "EU",
        shortId: "",
        description: "",
        aliases: [],
        themes: [],
      },
    ],
  };
}

// An in-memory stand-in for unstable_cache: entries are keyed by keyParts and
// tagged, a thrown error stores nothing, and revalidateTag drops tagged entries.
function fakeCache() {
  const entries = new Map<string, { body: string; tags: string[] }>();
  const wraps: { keyParts: string[]; options: { revalidate: number; tags: string[] } }[] = [];
  const expired: { tag: string; profile: string | { expire?: number } }[] = [];
  let invocations = 0;
  const wrap: CacheWrap = (fetchGraph, keyParts, options) => {
    wraps.push({ keyParts, options });
    const key = keyParts.join(",");
    return async () => {
      invocations += 1;
      const hit = entries.get(key);
      if (hit) return JSON.parse(hit.body) as NetworkGraph;
      const result = await fetchGraph();
      entries.set(key, { body: JSON.stringify(result), tags: options.tags });
      return result;
    };
  };
  const expire: typeof revalidateTag = (tag, profile) => {
    expired.push({ tag, profile });
    for (const [key, entry] of entries) {
      if (entry.tags.includes(tag)) entries.delete(key);
    }
    return undefined;
  };
  return { wrap, expire, entries, wraps, expired, invocations: () => invocations };
}

test("the map cache uses the public-map tag and an hour of revalidation", () => {
  assert.equal(PUBLIC_MAP_CACHE_TAG, "public-map");
  assert.equal(PUBLIC_MAP_REVALIDATE_SECONDS, 3600);
  assert.deepEqual(PUBLIC_MAP_CACHE_KEY, ["public-map-v1"]);
});

test("a loaded map is served from the cache on later calls", async () => {
  const cache = fakeCache();
  let fetches = 0;
  const load = createCachedMapLoader({
    configured: () => true,
    fetchGraph: async () => {
      fetches += 1;
      return graph("DLT Pilot Regime");
    },
    cache: cache.wrap,
  });

  const first = await load();
  const second = await load();

  assert.deepEqual(first, { graph: graph("DLT Pilot Regime"), notice: "" });
  assert.deepEqual(second, first);
  assert.equal(fetches, 1);
  assert.deepEqual(cache.wraps, [
    { keyParts: ["public-map-v1"], options: { revalidate: 3600, tags: ["public-map"] } },
  ]);
});

test("a failed map read is not cached, and the next call reads again", async () => {
  const cache = fakeCache();
  const notice = messages().errors.mapLoad;
  let fetches = 0;
  const load = createCachedMapLoader({
    configured: () => true,
    fetchGraph: async () => {
      fetches += 1;
      if (fetches === 1) throw new MapLoadError(notice);
      return graph("MiCA");
    },
    cache: cache.wrap,
  });

  assert.deepEqual(await load(), { graph: emptyNetwork(), notice });
  assert.equal(cache.entries.size, 0);

  assert.deepEqual(await load(), { graph: graph("MiCA"), notice: "" });
  assert.equal(fetches, 2);
  assert.equal(cache.entries.size, 1);
});

test("a missing Supabase env returns the load notice without calling the cache", async () => {
  const cache = fakeCache();
  let fetches = 0;
  const load = createCachedMapLoader({
    configured: () => false,
    fetchGraph: async () => {
      fetches += 1;
      return graph("unused");
    },
    cache: cache.wrap,
  });

  assert.deepEqual(await load(), { graph: emptyNetwork(), notice: messages().errors.mapLoad });
  assert.equal(cache.invocations(), 0);
  assert.equal(fetches, 0);
  assert.equal(cache.entries.size, 0);
});

test("revalidatePublicMap expires the tag now, so the next call reads fresh rows", async () => {
  const cache = fakeCache();
  const names = ["Before", "After"];
  let fetches = 0;
  const load = createCachedMapLoader({
    configured: () => true,
    fetchGraph: async () => graph(names[fetches++]),
    cache: cache.wrap,
  });

  assert.equal((await load()).graph.nodes[0]?.name, "Before");
  assert.equal((await load()).graph.nodes[0]?.name, "Before");
  assert.equal(fetches, 1);

  revalidatePublicMap(cache.expire);

  assert.deepEqual(cache.expired, [{ tag: "public-map", profile: { expire: 0 } }]);
  assert.equal((await load()).graph.nodes[0]?.name, "After");
  assert.equal(fetches, 2);
});

test("a map without its themes is shown but not cached, and the full map is cached next", async () => {
  const cache = fakeCache();
  const themeless = graph("DLT Pilot Regime");
  const full: NetworkGraph = {
    ...graph("DLT Pilot Regime"),
    themes: [
      {
        slug: "settlement",
        label: "Settlement",
        description: "",
        groupSlug: "market",
        groupLabel: "Market",
        groupSort: 1,
        sort: 1,
      },
    ],
  };
  let fetches = 0;
  const load = createCachedMapLoader({
    configured: () => true,
    fetchGraph: async () => {
      fetches += 1;
      if (fetches === 1) throw new UncachedMapGraph(themeless);
      return full;
    },
    cache: cache.wrap,
  });

  assert.deepEqual(await load(), { graph: themeless, notice: "" });
  assert.equal(cache.entries.size, 0);

  assert.deepEqual(await load(), { graph: full, notice: "" });
  assert.equal(cache.entries.size, 1);
  assert.deepEqual(await load(), { graph: full, notice: "" });
  assert.equal(fetches, 2);
});

test("an unexpected error is rethrown and not cached", async () => {
  const cache = fakeCache();
  const load = createCachedMapLoader({
    configured: () => true,
    fetchGraph: async () => {
      throw new Error("boom");
    },
    cache: cache.wrap,
  });

  await assert.rejects(load(), /boom/);
  assert.equal(cache.entries.size, 0);
});
