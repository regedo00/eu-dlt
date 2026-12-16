"use client";

import { useEffect, useState } from "react";
import { useMessages } from "@/components/messages-provider";

function mapPageHref(): string {
  const params = new URLSearchParams(window.location.search);
  const next = new URLSearchParams();
  const theme = params.get("theme");
  const entity = params.get("entity");
  if (theme) next.set("theme", theme);
  if (entity) next.set("entity", entity);
  const query = next.toString();
  return query ? `/map?${query}` : "/map";
}

export function MapWindowBar() {
  const copy = useMessages();
  const [href, setHref] = useState("/map");
  const host = copy.og.host;
  const [label, setLabel] = useState(`${host}/#map`);

  useEffect(() => {
    const sync = () => {
      const next = mapPageHref();
      setHref(next);
      const url = new URL(window.location.href);
      const hash = url.hash === "" ? "#map" : url.hash;
      setLabel(`${host}${url.pathname}${url.search}${hash}`);
    };
    sync();
    window.addEventListener("dlt-map-url", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("dlt-map-url", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [host]);

  return (
    <div className="flex min-w-0 items-center gap-3 overflow-hidden border-b-[1.5px] border-[var(--ink)] bg-[var(--paper-2)] px-3 py-2 font-mono text-[11px] tracking-[0.06em]">
      <span className="flex shrink-0 gap-1" aria-hidden>
        <span className="size-2 border border-[var(--ink)]" />
        <span className="size-2 border border-[var(--ink)]" />
      </span>
      <span className="min-w-0 flex-1 truncate text-center text-[var(--ink-muted)]">{label}</span>
      <a href={href} className="shrink-0 whitespace-nowrap uppercase hover:underline">
        {copy.home.mapPage}
      </a>
    </div>
  );
}
