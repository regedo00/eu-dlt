"use client";

import { useState } from "react";
import { McpCopyButton } from "@/components/mcp-copy-button";
import { useMessages } from "@/components/messages-provider";
import { MCP_ENDPOINT, MCP_TOOLS } from "@/lib/mcp";
import { cn } from "@/lib/utils";

const TABS = ["claude", "chatgpt", "gemini", "other"] as const;
type Tab = (typeof TABS)[number];

export function HomeMcp() {
  const copy = useMessages().home;
  const [tab, setTab] = useState<Tab>("claude");
  const config = `{
  "mcpServers": {
    "eu-dlt": {
      "url": "${MCP_ENDPOINT}"
    }
  }
}`;
  const labels: Record<Tab, string> = {
    claude: copy.mcpTabClaude,
    chatgpt: copy.mcpTabChatgpt,
    gemini: copy.mcpTabGemini,
    other: copy.mcpTabOther,
  };

  function selectTab(next: Tab) {
    setTab(next);
    document.getElementById(`mcp-tab-${next}`)?.focus();
  }

  function onTabsKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const index = TABS.indexOf(tab);
    if (event.key === "ArrowRight") selectTab(TABS[(index + 1) % TABS.length]);
    else if (event.key === "ArrowLeft") selectTab(TABS[(index - 1 + TABS.length) % TABS.length]);
    else if (event.key === "Home") selectTab(TABS[0]);
    else if (event.key === "End") selectTab(TABS[TABS.length - 1]);
    else return;
    event.preventDefault();
  }

  return (
    <section id="mcp" className="scroll-mt-4 border-t-[1.5px] border-[var(--ink)] bg-[var(--ink)] px-4 py-10 text-[var(--paper)] lg:px-8">
      <p className="font-mono text-xs tracking-[0.08em] text-[var(--on-ink-accent)] uppercase">{copy.mcpKicker}</p>
      <div className="mt-3 grid items-end gap-6 lg:grid-cols-2">
        <h2 className="font-display text-[clamp(38px,4.4vw,68px)] leading-[0.95] text-balance">{copy.mcpHeading}</h2>
        <p className="max-w-md text-sm leading-6 text-[var(--paper)]/80">{copy.mcpBody}</p>
      </div>
      <div className="mt-8">
        <p className="font-mono text-[11px] tracking-[0.08em] uppercase">{copy.mcpExamplesLabel}</p>
        <ul className="mt-3 grid gap-3 lg:grid-cols-3">
          {copy.mcpExamples.map((example) => (
            <li key={example} className="border border-[var(--paper)]/30 p-4 text-sm leading-6 italic">
              “{example}”
            </li>
          ))}
        </ul>
        <p className="mt-3 font-mono text-[11px] tracking-[0.06em] text-[var(--paper)]/70 uppercase">{copy.mcpDisclaimer}</p>
      </div>
      <div className="mt-8">
        <div
          role="tablist"
          aria-label={copy.mcpTabsLabel}
          aria-orientation="horizontal"
          className="flex gap-2 overflow-x-auto"
          onKeyDown={onTabsKeyDown}
        >
          {TABS.map((item) => {
            const selected = item === tab;
            return (
              <button
                key={item}
                type="button"
                role="tab"
                id={`mcp-tab-${item}`}
                aria-selected={selected}
                aria-controls={`mcp-panel-${item}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setTab(item)}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-full px-4 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--paper)]",
                  selected
                    ? "bg-[var(--paper)] text-[var(--ink)]"
                    : "border border-[var(--paper)]/40 text-[var(--paper)]",
                )}
              >
                {labels[item]}
              </button>
            );
          })}
        </div>
        {TABS.map((item) => (
          <div
            key={item}
            role="tabpanel"
            id={`mcp-panel-${item}`}
            aria-labelledby={`mcp-tab-${item}`}
            hidden={item !== tab}
            className="mt-4"
          >
            {item === "other" ? (
              <OtherPanel config={config} />
            ) : (
              <AppPanel
                steps={item === "claude" ? copy.mcpClaudeSteps : item === "chatgpt" ? copy.mcpChatgptSteps : copy.mcpGeminiSteps}
                note={item === "claude" ? copy.mcpClaudeNote : item === "chatgpt" ? copy.mcpChatgptNote : copy.mcpGeminiNote}
                noteFirst={item !== "claude"}
              />
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function AppPanel({
  steps,
  note,
  noteFirst,
}: {
  steps: readonly string[];
  note: string;
  noteFirst: boolean;
}) {
  const copy = useMessages().home;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div>
        {noteFirst ? <p className="mb-4 text-sm leading-6 text-[var(--paper)]/80">{note}</p> : null}
        <ol className="grid gap-3">
          {steps.map((step, index) => (
            <li key={step} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-3 text-sm leading-6">
              <span className="font-mono text-xs text-[var(--on-ink-accent)]">{index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        {noteFirst ? null : <p className="mt-4 text-sm leading-6 text-[var(--paper)]/80">{note}</p>}
      </div>
      <Address text={MCP_ENDPOINT} label={copy.mcpAddress} />
    </div>
  );
}

function OtherPanel({ config }: { config: string }) {
  const copy = useMessages().home;
  return (
    <div className="grid gap-4">
      <p className="max-w-xl text-sm leading-6 text-[var(--paper)]/80">{copy.mcpOtherBody}</p>
      <div className="min-w-0 border border-[var(--paper)]/30">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--paper)]/30 px-3 py-2">
          <p className="font-mono text-[11px] tracking-[0.08em] uppercase">{copy.mcpConfigName}</p>
          <McpCopyButton text={config} idle={copy.mcpCopy} copied={copy.mcpCopied} failed={copy.mcpCopyFailed} />
        </div>
        <pre className="overflow-x-auto p-4 font-mono text-xs leading-6">{config}</pre>
        <div className="border-t border-[var(--paper)]/30 px-3 py-3">
          <p className="font-mono text-[11px] tracking-[0.08em] uppercase">{copy.mcpTools}</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {MCP_TOOLS.map((tool) => (
              <li
                key={tool}
                className="inline-flex min-h-8 items-center rounded-full border border-[var(--paper)]/40 px-2 font-mono text-[11px]"
              >
                {tool}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Address({ text, label }: { text: string; label: string }) {
  const copy = useMessages().home;
  return (
    <div className="min-w-0 self-start border border-[var(--paper)]/30">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--paper)]/30 px-3 py-2">
        <p className="font-mono text-[11px] tracking-[0.08em] uppercase">
          {label}
        </p>
        <McpCopyButton text={text} idle={copy.mcpCopy} copied={copy.mcpCopied} failed={copy.mcpCopyFailed} />
      </div>
      <p className="p-4 font-mono text-xs leading-6 break-all">{text}</p>
    </div>
  );
}
