import { McpCopyButton } from "@/components/mcp-copy-button";
import { messages } from "@/lib/messages";
import { cn } from "@/lib/utils";

/**
 * A labelled block of text to copy: the link to EU-DLT or a setup file. Plain mono text, no
 * highlighting. It wraps instead of scrolling sideways, so the Copy button copies exactly what is shown.
 * No hooks, so the /mcp page (server) and the setup tabs (client) both render it.
 */
export function McpCodeBlock({
  id,
  label,
  code,
  caption,
  copyName,
  tone,
  variant = "code",
}: {
  id: string;
  label: string;
  code: string;
  caption?: string;
  /** Accessible name of the Copy button, for example "Copy claude_desktop_config.json". */
  copyName: string;
  tone: "paper" | "band";
  /** link: the address, in a larger face with an upper-case label. code: a setup file or command. */
  variant?: "link" | "code";
}) {
  const copy = messages().mcpPage;
  const band = tone === "band";
  const rule = band ? "border-[var(--paper)]/30" : "border-[var(--ink)]";
  const labelId = `${id}-label`;
  const captionId = `${id}-caption`;
  return (
    <figure
      aria-labelledby={labelId}
      aria-describedby={caption ? captionId : undefined}
      className={cn(
        "min-w-0",
        band ? "border border-[var(--paper)]/30" : "border-[1.5px] border-[var(--ink)] bg-[var(--surface)]",
      )}
    >
      <div className={cn("flex items-center justify-between gap-3 px-4 py-2", band ? "border-b" : "border-b-[1.5px]", rule)}>
        <p
          id={labelId}
          className={cn("min-w-0 font-mono text-[11px] break-words", variant === "link" && "tracking-[0.08em] uppercase")}
        >
          {label}
        </p>
        <McpCopyButton
          text={code}
          idle={copy.copy}
          copied={copy.copied}
          failed={copy.copyFailed}
          name={copyName}
          appearance={tone}
        />
      </div>
      <pre
        className={cn(
          "px-4 pt-4 font-mono whitespace-pre-wrap break-words [overflow-wrap:anywhere]",
          variant === "link" ? "text-[13px] leading-[1.6]" : "text-[12.5px] leading-[1.65]",
          caption ? "pb-2" : "pb-4",
        )}
      >
        <code>{code}</code>
      </pre>
      {caption ? (
        <p
          id={captionId}
          className={cn(
            "px-4 pb-4",
            band ? "text-[12.5px] leading-[1.6] text-[var(--paper)]/80" : "text-[13px] leading-[1.6] text-[var(--ink-muted)]",
          )}
        >
          {caption}
        </p>
      ) : null}
    </figure>
  );
}
