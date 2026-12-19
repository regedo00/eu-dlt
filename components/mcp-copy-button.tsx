"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import {
  COPY_RESET_MS,
  copyAnnouncement,
  copyButtonLabel,
  copyPhaseAfter,
  type CopyPhase,
} from "@/lib/mcp";

/**
 * compact: the homepage and entity page buttons on the ink band.
 * paper and band: the /mcp page buttons, on paper or on the ink band.
 */
export type McpCopyAppearance = "compact" | "paper" | "band";

const APPEARANCE: Record<McpCopyAppearance, string> = {
  compact:
    "inline-flex min-h-10 items-center rounded-full border border-[var(--paper)]/40 px-3 font-mono text-[11px] tracking-[0.06em] uppercase focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--paper)]",
  paper:
    "touch-h inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border-[1.5px] border-[var(--ink)] px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  band:
    "touch-h inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border-[1.5px] border-[color-mix(in_srgb,var(--paper)_30%,transparent)] px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--on-ink-accent)]",
};

export function McpCopyButton({
  text,
  idle,
  copied,
  failed,
  name,
  appearance = "compact",
}: {
  text: string;
  idle: string;
  copied: string;
  failed: string;
  /** Accessible name that says what is copied, for example "Copy your link to EU-DLT". */
  name?: string;
  appearance?: McpCopyAppearance;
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
  const Icon = phase === "copied" ? Check : Copy;
  return (
    <>
      <button type="button" onClick={onCopy} aria-label={name} className={APPEARANCE[appearance]}>
        {appearance === "compact" ? null : <Icon className="size-3.5" aria-hidden />}
        {copyButtonLabel(phase, labels)}
      </button>
      <span className="sr-only" aria-live="polite">
        {copyAnnouncement(phase, labels)}
      </span>
    </>
  );
}
