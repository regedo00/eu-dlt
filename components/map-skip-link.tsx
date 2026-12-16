"use client";

import { usePathname } from "next/navigation";
import { useMessages } from "@/components/messages-provider";

export function MapSkipLink() {
  const pathname = usePathname();
  const copy = useMessages();
  if (pathname === "/") {
    return (
      <a
        href="#timeline"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:inline-flex focus:min-h-10 focus:items-center focus:bg-[var(--ink)] focus:px-3 focus:text-[var(--paper)] focus:outline-2 focus:outline-offset-2"
      >
        {copy.map.skipHome}
      </a>
    );
  }
  if (pathname !== "/map") return null;
  return (
    <a
      href="#map-detail"
      className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:inline-flex focus:min-h-10 focus:items-center focus:bg-[var(--ink)] focus:px-3 focus:text-[var(--paper)] focus:outline-2 focus:outline-offset-2"
    >
      {copy.map.skipMap}
    </a>
  );
}
