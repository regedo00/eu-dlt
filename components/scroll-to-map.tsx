"use client";

import { useEffect } from "react";

export function targetHashId(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (raw === "") return null;
  try {
    const id = decodeURIComponent(raw);
    return id === "" ? null : id;
  } catch {
    return null;
  }
}

export type HomeScrollTarget = { kind: "hash"; id: string } | { kind: "map" };

export function homeScrollTarget(
  hash: string,
  active: boolean,
  elementExists: (id: string) => boolean,
): HomeScrollTarget | null {
  const id = targetHashId(hash);
  if (id !== null && elementExists(id)) return { kind: "hash", id };
  if (active) return { kind: "map" };
  return null;
}

export function ScrollToMap({ active }: { active: boolean }) {
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const target = homeScrollTarget(
        window.location.hash,
        active,
        (id) => document.getElementById(id) !== null,
      );
      if (target?.kind === "hash") {
        document.getElementById(target.id)?.scrollIntoView({ behavior: "auto", block: "start" });
        return;
      }
      if (target?.kind !== "map") return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById("map")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active]);
  return null;
}
