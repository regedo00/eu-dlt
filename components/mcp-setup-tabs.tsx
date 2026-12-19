"use client";

import { useState } from "react";
import { McpCodeBlock } from "@/components/mcp-code-block";
import { McpSectionHead } from "@/components/mcp-section-head";
import { useMessages } from "@/components/messages-provider";
import {
  MCP_CLAUDE_CODE_COMMAND,
  MCP_CONFIG_JSON,
  MCP_ENDPOINT,
  MCP_REMOTE_CONFIG_JSON,
  MCP_SETUP_TABS,
  tabAfterKey,
  type McpSetupTab,
} from "@/lib/mcp";
import { cn } from "@/lib/utils";

/**
 * WAI-ARIA tabs for the setup panels, shared by the homepage section and /mcp: one selected tab,
 * roving focus, Left/Right wrap around, Home and End jump. Each caller renders its own markup.
 */
export function useSetupTabs(idPrefix: string) {
  const [tab, setTab] = useState<McpSetupTab>("claude");
  const tabId = (item: McpSetupTab) => `${idPrefix}-tab-${item}`;
  const panelId = (item: McpSetupTab) => `${idPrefix}-panel-${item}`;

  function select(next: McpSetupTab) {
    setTab(next);
    document.getElementById(tabId(next))?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    const next = tabAfterKey(MCP_SETUP_TABS, tab, event.key);
    if (next === null) return;
    event.preventDefault();
    select(next);
  }

  return { tab, setTab, select, onKeyDown, tabId, panelId };
}

/** The "01 — Set up" ink band on /mcp. Every panel is in the HTML; the inactive ones are hidden. */
export function McpSetupTabs() {
  const copy = useMessages().mcpPage;
  const { tab, setTab, onKeyDown, tabId, panelId } = useSetupTabs("setup");
  const labels: Record<McpSetupTab, string> = {
    claude: copy.setup.claude.tab,
    chatgpt: copy.setup.chatgpt.tab,
    gemini: copy.setup.gemini.tab,
    other: copy.other.tab,
  };

  return (
    <section
      id="setup"
      aria-labelledby="setup-heading"
      className="scroll-mt-4 border-t-[1.5px] border-[var(--ink)] bg-[var(--ink)] px-4 py-12 text-[var(--paper)] lg:px-8"
    >
      <McpSectionHead
        id="setup-heading"
        kicker={copy.setup.kicker}
        heading={copy.setup.heading}
        lede={copy.setup.lede}
        band
      />
      <div
        role="tablist"
        aria-label={copy.setup.tabsLabel}
        aria-orientation="horizontal"
        className="mt-7 flex flex-wrap gap-2"
        onKeyDown={onKeyDown}
      >
        {MCP_SETUP_TABS.map((item) => {
          const selected = item === tab;
          return (
            <button
              key={item}
              type="button"
              role="tab"
              id={tabId(item)}
              aria-selected={selected}
              aria-controls={panelId(item)}
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(item)}
              className={cn(
                "touch-h inline-flex min-h-10 items-center rounded-full border px-4 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--on-ink-accent)]",
                selected
                  ? "border-[var(--paper)] bg-[var(--paper)] font-semibold text-[var(--ink)]"
                  : "border-[var(--paper)]/40 text-[var(--paper)]",
              )}
            >
              {labels[item]}
            </button>
          );
        })}
      </div>
      {MCP_SETUP_TABS.map((item) => (
        <div
          key={item}
          role="tabpanel"
          id={panelId(item)}
          aria-labelledby={tabId(item)}
          hidden={item !== tab}
          className="mt-5"
        >
          <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            {item === "other" ? <OtherPanel /> : <AppPanel app={item} />}
          </div>
        </div>
      ))}
    </section>
  );
}

function Steps({ title, steps, note }: { title: string; steps: readonly string[]; note: string }) {
  return (
    <div className="min-w-0">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      <ol className="mt-3 grid gap-2.5">
        {steps.map((step, index) => (
          <li key={step} className="grid grid-cols-[1.75rem_minmax(0,1fr)] text-[15px] leading-[1.6]">
            <span className="pt-[3px] font-mono text-xs text-[var(--on-ink-accent)]">{index + 1}</span>
            <span className="break-words">{step}</span>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-[13px] leading-[1.6] text-[var(--paper)]/80">{note}</p>
    </div>
  );
}

function AppPanel({ app }: { app: Exclude<McpSetupTab, "other"> }) {
  const copy = useMessages().mcpPage;
  const panel = copy.setup[app];
  return (
    <>
      <Steps title={panel.title} steps={panel.steps} note={panel.note} />
      <div className="min-w-0 self-start">
        <McpCodeBlock
          id={`setup-${app}-link`}
          variant="link"
          tone="band"
          label={copy.linkLabel}
          code={MCP_ENDPOINT}
          caption={copy.setup.linkCaption}
          copyName={copy.copyLink}
        />
      </div>
    </>
  );
}

function OtherPanel() {
  const copy = useMessages().mcpPage.other;
  return (
    <>
      <Steps title={copy.title} steps={copy.steps} note={copy.note} />
      <div className="grid min-w-0 content-start gap-4">
        <McpCodeBlock
          id="setup-cursor"
          tone="band"
          label={copy.cursorLabel}
          code={MCP_CONFIG_JSON}
          caption={copy.cursorCaption}
          copyName={copy.cursorCopy}
        />
        <McpCodeBlock
          id="setup-claude-code"
          tone="band"
          label={copy.claudeCodeLabel}
          code={MCP_CLAUDE_CODE_COMMAND}
          caption={copy.claudeCodeCaption}
          copyName={copy.claudeCodeCopy}
        />
        <McpCodeBlock
          id="setup-remote"
          tone="band"
          label={copy.remoteLabel}
          code={MCP_REMOTE_CONFIG_JSON}
          caption={copy.remoteCaption}
          copyName={copy.remoteCopy}
        />
      </div>
    </>
  );
}
