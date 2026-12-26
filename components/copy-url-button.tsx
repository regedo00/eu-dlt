"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COPY_RESET_MS, copyAnnouncement, copyButtonLabel, copyPhaseAfter, type CopyPhase } from "@/lib/mcp";

const LABELS = { idle: "Copy URL", copied: "Copied", failed: "Not copied" };

export function CopyUrlButton({ url }: { url: string }) {
  const [phase, setPhase] = useState<CopyPhase>("idle");

  useEffect(() => {
    if (phase === "idle") return;
    const timer = window.setTimeout(() => setPhase(copyPhaseAfter("reset")), COPY_RESET_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setPhase(copyPhaseAfter("success"));
    } catch {
      setPhase(copyPhaseAfter("failure"));
    }
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={copy}>
        {phase === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copyButtonLabel(phase, LABELS)}
      </Button>
      <span className="sr-only" aria-live="polite">
        {copyAnnouncement(phase, LABELS)}
      </span>
    </>
  );
}
