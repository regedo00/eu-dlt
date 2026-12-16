"use client";

import { useState } from "react";
import { McpCopyButton } from "@/components/mcp-copy-button";
import { useMessages } from "@/components/messages-provider";
import { fill } from "@/lib/messages";

export function EntityAliasLine({ aliases }: { aliases: string[] }) {
  const copy = useMessages().entity;
  const [open, setOpen] = useState(false);
  const shown = open ? aliases : aliases.slice(0, 4);
  const hidden = aliases.length - shown.length;
  return (
    <p className="mt-3 text-sm break-words">
      <span className="font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase">
        {copy.alsoKnown}{" "}
      </span>
      {shown.join(" · ")}
      {hidden > 0 ? (
        <>
          {" "}
          <button
            type="button"
            className="font-mono text-[11px] tracking-[0.06em] text-primary uppercase underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={() => setOpen(true)}
          >
            {fill(copy.moreAliases, { count: hidden })}
          </button>
        </>
      ) : null}
    </p>
  );
}

export function EntityAskAi({
  name,
  question,
  failed,
}: {
  name: string;
  question: string;
  failed: string;
}) {
  const copy = useMessages().entity;
  return (
    <div className="mt-4">
      <div className="bg-[var(--ink)] p-4 text-[var(--paper)]">
        <p className="font-mono text-[11px] tracking-[0.08em] uppercase">{copy.askKicker}</p>
        <p className="mt-2 text-sm leading-6">{fill(copy.askHeading, { name })}</p>
        <p className="mt-3 border border-[var(--paper)]/40 p-3 text-sm leading-6">“{question}”</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <McpCopyButton text={question} idle={copy.askCopy} copied={copy.askCopied} failed={failed} />
          <a
            href="/#mcp"
            className="inline-flex min-h-10 items-center rounded-full bg-[var(--paper)] px-3 text-sm text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--paper)]"
          >
            {copy.askConnect}
          </a>
        </div>
      </div>
      <p className="mt-3 text-xs leading-5 text-[var(--ink-muted)]">{copy.askNote}</p>
    </div>
  );
}
