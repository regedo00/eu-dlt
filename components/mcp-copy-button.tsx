"use client";

import { useEffect, useState } from "react";
import {
  COPY_RESET_MS,
  copyAnnouncement,
  copyButtonLabel,
  copyPhaseAfter,
  type CopyPhase,
} from "@/lib/mcp";

export function McpCopyButton({
  text,
  idle,
  copied,
  failed,
}: {
  text: string;
  idle: string;
  copied: string;
  failed: string;
}) {
  const [phase, setPhase] = useState<CopyPhase>("idle");

  useEffect(() => {
    if (phase === "idle") return;
    const timer = window.setTimeout(() => setPhase(copyPhaseAfter("reset")), COPY_RESET_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  async function onCopy() {
    const clipboard = navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      setPhase(copyPhaseAfter("failure"));
      return;
    }
    try {
      await clipboard.writeText(text);
      setPhase(copyPhaseAfter("success"));
    } catch {
      setPhase(copyPhaseAfter("failure"));
    }
  }

  const labels = { idle, copied, failed };
  return (
    <>
      <button
        type="button"
        onClick={onCopy}
        className="inline-flex min-h-10 items-center rounded-full border border-[var(--paper)]/40 px-3 font-mono text-[11px] tracking-[0.06em] uppercase focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--paper)]"
      >
        {copyButtonLabel(phase, labels)}
      </button>
      <span className="sr-only" aria-live="polite">
        {copyAnnouncement(phase, labels)}
      </span>
    </>
  );
}
