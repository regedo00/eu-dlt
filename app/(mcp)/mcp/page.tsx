import type { Metadata } from "next";
import { McpCodeBlock } from "@/components/mcp-code-block";
import { McpCopyButton } from "@/components/mcp-copy-button";
import { McpDeveloperReference } from "@/components/mcp-developer-reference";
import { McpSectionHead } from "@/components/mcp-section-head";
import { McpSetupTabs } from "@/components/mcp-setup-tabs";
import { MCP_ENDPOINT } from "@/lib/mcp";
import { fill, messages } from "@/lib/messages";
import { MCP_DESCRIPTION, MCP_TITLE, publicPageMetadata } from "@/lib/seo";
import { REPO_URL } from "@/lib/site";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const metadata: Metadata = publicPageMetadata({
  title: MCP_TITLE,
  description: MCP_DESCRIPTION,
  path: "/mcp",
});

const SECTION = "scroll-mt-4 border-t-[1.5px] border-[var(--ink)] px-4 py-12 lg:px-8";
const LINK_FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

// Static copy only: the page loads no data. The header counts come from the public layout.
export default function McpPage() {
  const copy = messages().mcpPage;
  const onThisPage = [
    { href: "#setup", label: copy.navSetup },
    { href: "#examples", label: copy.navExamples },
    { href: "#abilities", label: copy.navAbilities },
    { href: "#good-to-know", label: copy.navGoodToKnow },
  ];

  return (
    <main data-smooth-scroll className="flex w-full min-w-0 flex-col">
      <section id="top" className="scroll-mt-4 px-4 py-12 lg:px-8">
        <div className="grid items-end gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_33rem]">
          <div className="min-w-0">
            <p className="font-mono text-xs tracking-[0.08em] text-[var(--ink-muted)] uppercase">{copy.kicker}</p>
            <h1 className="mt-3 font-display text-[clamp(46px,6.4vw,104px)] leading-[0.92]">
              {copy.title} <em className="italic">{copy.titleEmphasis}</em>
            </h1>
            <p className="mt-5 max-w-[40rem] text-[clamp(17px,1.5vw,20px)] leading-[1.5] font-medium">{copy.subtitle}</p>
            <p className="mt-3 max-w-[40rem] text-sm leading-[1.7] text-[var(--ink-soft)]">{copy.lede}</p>
            <nav
              aria-label={copy.onThisPage}
              className="mt-7 hidden flex-wrap items-center gap-x-5 gap-y-2 font-mono text-xs tracking-[0.08em] uppercase lg:flex"
            >
              <span aria-hidden className="text-[var(--ink-muted)]">
                {copy.onThisPage}
              </span>
              {onThisPage.map((link) => (
                <a key={link.href} href={link.href} className={cn("underline-offset-4 hover:underline", LINK_FOCUS)}>
                  {link.label}
                </a>
              ))}
            </nav>
          </div>
          <div className="min-w-0">
            <McpCodeBlock
              id="top-link"
              variant="link"
              tone="paper"
              label={copy.linkLabel}
              code={MCP_ENDPOINT}
              caption={copy.linkCaption}
              copyName={copy.copyLink}
            />
            <dl className="grid grid-cols-2 border-[1.5px] border-t-0 border-[var(--ink)] bg-[var(--surface)]">
              {copy.facts.map((fact, index) => (
                <div
                  key={fact.label}
                  className={cn(
                    "min-w-0 px-4 py-3",
                    index % 2 === 1 && "border-l border-[var(--rule-soft)]",
                    index >= 2 && "border-t border-[var(--rule-soft)]",
                  )}
                >
                  <dt className="font-mono text-[10.5px] tracking-[0.08em] text-[var(--ink-muted)] uppercase">{fact.label}</dt>
                  <dd className="mt-1 text-[13px] leading-[1.5]">{fact.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      <McpSetupTabs />

      <section id="examples" aria-labelledby="examples-heading" className={SECTION}>
        <McpSectionHead
          id="examples-heading"
          kicker={copy.examples.kicker}
          heading={copy.examples.heading}
          emphasis={copy.examples.headingEmphasis}
          lede={copy.examples.lede}
        />
        <ul className="mt-8 grid border-t-[1.5px] border-l-[1.5px] border-[var(--ink)] sm:grid-cols-2">
          {copy.examples.items.map((item) => (
            <li
              key={item.topic}
              className="flex min-w-0 flex-col gap-3.5 border-r-[1.5px] border-b-[1.5px] border-[var(--ink)] bg-[var(--surface)] p-5"
            >
              <p className="font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase">{item.topic}</p>
              <p className="text-lg leading-[1.45] font-medium">“{item.question}”</p>
              <div className="mt-auto flex justify-end">
                <McpCopyButton
                  text={item.question}
                  idle={copy.copy}
                  copied={copy.copied}
                  failed={copy.copyFailed}
                  name={fill(copy.copyQuestion, { question: item.question })}
                  appearance="paper"
                />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section id="abilities" aria-labelledby="abilities-heading" className={SECTION}>
        <McpSectionHead
          id="abilities-heading"
          kicker={copy.abilities.kicker}
          heading={copy.abilities.heading}
          emphasis={copy.abilities.headingEmphasis}
          lede={copy.abilities.lede}
        />
        <ol className="mt-8 grid border-t-[1.5px] border-[var(--ink)] lg:grid-cols-4">
          {copy.abilities.items.map((item, index) => (
            <li
              key={item.title}
              className={cn(
                "min-w-0 py-5 lg:px-6 lg:pb-8 lg:first:pl-0",
                index > 0 && "border-t border-[var(--rule-soft)] lg:border-t-0 lg:border-l",
              )}
            >
              <p aria-hidden className="font-mono text-xs text-primary">
                {String(index + 1).padStart(2, "0")}
              </p>
              <h3 className="mt-2 text-[17px] font-semibold">{item.title}</h3>
              <p className="mt-2 text-sm leading-[1.65] text-[var(--ink-soft)]">{item.body}</p>
            </li>
          ))}
        </ol>
        <McpDeveloperReference />
      </section>

      <section id="good-to-know" aria-labelledby="good-to-know-heading" className={cn(SECTION, "bg-[var(--paper-2)]")}>
        <McpSectionHead
          id="good-to-know-heading"
          kicker={copy.goodToKnow.kicker}
          heading={copy.goodToKnow.heading}
          emphasis={copy.goodToKnow.headingEmphasis}
        />
        <dl className="mt-8 grid border-t-[1.5px] border-l-[1.5px] border-[var(--ink)] lg:grid-cols-3">
          {copy.goodToKnow.items.map((item) => (
            <div
              key={item.term}
              className="min-w-0 border-r-[1.5px] border-b-[1.5px] border-[var(--ink)] bg-[var(--surface)] px-5 py-[18px]"
            >
              <dt className="text-base font-semibold">{item.term}</dt>
              <dd className="mt-2 text-sm leading-[1.65] text-[var(--ink-soft)]">
                {item.body}
                {item.linkLabel ? (
                  <a
                    href={REPO_URL}
                    className={cn("mt-2 block w-fit font-medium text-primary underline-offset-4 hover:underline", LINK_FOCUS)}
                  >
                    {item.linkLabel}
                  </a>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
  );
}
