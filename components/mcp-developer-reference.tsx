import { MCP_TOOL_DOCS } from "@/lib/mcp";
import { messages } from "@/lib/messages";
import { cn } from "@/lib/utils";

const COLUMNS = "lg:grid-cols-[13rem_minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.15fr)]";

function CellLabel({ children }: { children: React.ReactNode }) {
  // Above each part on phones. On lg the header row says it, so the label stays for screen readers only.
  return (
    <p className="mb-1 font-mono text-[10.5px] tracking-[0.08em] text-[var(--ink-muted)] uppercase lg:sr-only">
      {children}
    </p>
  );
}

function Chip({ name, required }: { name: string; required: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center px-1.5 py-0.5 font-mono text-[11.5px] leading-4",
        required ? "border-[1.5px] border-[var(--ink)]" : "border border-[var(--rule-soft)]",
      )}
    >
      {name}
    </span>
  );
}

/** "For developers": the seven tools and the technical limits, in a native disclosure that needs no JavaScript. */
export function McpDeveloperReference() {
  const copy = messages().mcpPage.developers;
  return (
    <details id="for-developers" className="group mt-8 scroll-mt-4 border-[1.5px] border-[var(--ink)]">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 bg-[var(--surface)] px-[18px] py-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase">
            {copy.kicker}
          </span>
          <span className="mt-0.5 block text-[15px] font-semibold">{copy.title}</span>
        </span>
        <span aria-hidden className="shrink-0 font-mono text-lg leading-none">
          <span className="group-open:hidden">+</span>
          <span className="hidden group-open:inline">−</span>
        </span>
      </summary>
      <div className="border-t-[1.5px] border-[var(--ink)] bg-[var(--paper)] px-[18px] pb-6">
        <div
          aria-hidden
          className={cn(
            "hidden gap-5 border-b border-[var(--rule-soft)] py-3 font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase lg:grid",
            COLUMNS,
          )}
        >
          <span>{copy.colTool}</span>
          <span>{copy.colDoes}</span>
          <span>{copy.colParams}</span>
          <span>{copy.colReturns}</span>
        </div>
        <ul>
          {MCP_TOOL_DOCS.map((tool) => (
            <li key={tool.name} className={cn("grid gap-3 border-b border-[var(--rule-soft)] py-4 lg:gap-5", COLUMNS)}>
              <h3 className="font-mono text-[13.5px] break-words text-primary">{tool.name}</h3>
              <div className="min-w-0">
                <CellLabel>{copy.colDoes}</CellLabel>
                <p className="text-[13.5px] leading-[1.6]">{tool.description}</p>
              </div>
              <div className="min-w-0">
                <CellLabel>{copy.colParams}</CellLabel>
                <ul className="flex flex-wrap gap-1.5">
                  {tool.params.map((param) => (
                    <li key={param.name}>
                      <Chip name={param.name} required={param.required} />
                      {param.required ? <span className="sr-only"> ({copy.legendRequired})</span> : null}
                    </li>
                  ))}
                </ul>
                <p className="mt-1.5 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">{tool.paramNote}</p>
              </div>
              <div className="min-w-0">
                <CellLabel>{copy.colReturns}</CellLabel>
                <p className="text-[13.5px] leading-[1.6] break-words">{tool.returns}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-4 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px] leading-[1.6] text-[var(--ink-soft)]">
          <Chip name={copy.legendName} required />
          <span>{copy.legendRequired} ·</span>
          <Chip name={copy.legendName} required={false} />
          <span>{copy.legendOptional}</span>
          <span>{copy.legendResponse}</span>
        </p>
        <dl className="mt-6 grid gap-5 lg:grid-cols-4">
          {copy.limits.map((limit) => (
            <div key={limit.term} className="min-w-0">
              <dt className="font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase">{limit.term}</dt>
              <dd className="mt-1 text-[13px] leading-[1.6]">
                {limit.text}
                <code className="mt-1 block font-mono text-xs break-words text-[var(--ink-soft)]">
                  {limit.href ? (
                    <a href={limit.href} className="underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                      {limit.code}
                    </a>
                  ) : (
                    limit.code
                  )}
                </code>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </details>
  );
}
