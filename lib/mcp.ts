/** Production MCP endpoint. Preview builds use this same address. */
export const MCP_ENDPOINT = "https://vloqxukjxkzetyzjznup.supabase.co/functions/v1/mcp";

/** Same order as TOOL_NAMES in the Edge Function. Do not import that file here. */
export const MCP_TOOLS = [
  "search_sources",
  "get_entity",
  "list_timeline",
  "get_claim",
  "get_claim_provenance",
  "search_entities",
  "list_themes",
] as const;

export const COPY_RESET_MS = 2000;

export type CopyPhase = "idle" | "copied" | "failed";

export function copyPhaseAfter(outcome: "success" | "failure" | "reset"): CopyPhase {
  if (outcome === "success") return "copied";
  if (outcome === "failure") return "failed";
  return "idle";
}

export function copyButtonLabel(
  phase: CopyPhase,
  labels: { idle: string; copied: string; failed: string },
): string {
  if (phase === "copied") return labels.copied;
  if (phase === "failed") return labels.failed;
  return labels.idle;
}

/** Text for the live region. Idle stays empty so the control does not announce itself. */
export function copyAnnouncement(phase: CopyPhase, labels: { copied: string; failed: string }): string {
  if (phase === "copied") return labels.copied;
  if (phase === "failed") return labels.failed;
  return "";
}
