/** Host for the public MCP subdomain (Vercel rewrite target). */
export const MCP_HOST = "mcp.eu-dlt.com";

/** Production MCP endpoint. Preview builds use this same address. */
export const MCP_ENDPOINT = `https://${MCP_HOST}`;

/** Legacy Supabase Edge Function URL. Kept as a fallback for older clients. */
export const MCP_ENDPOINT_FALLBACK =
  "https://vloqxukjxkzetyzjznup.supabase.co/functions/v1/mcp";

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

export type McpToolName = (typeof MCP_TOOLS)[number];

/** Setup files, built from MCP_ENDPOINT. Never type the address a second time. */
export const MCP_CONFIG_JSON = `{
  "mcpServers": {
    "eu-dlt": {
      "url": "${MCP_ENDPOINT}"
    }
  }
}`;

export const MCP_CLAUDE_CODE_COMMAND = `claude mcp add --transport http eu-dlt ${MCP_ENDPOINT}`;

export const MCP_REMOTE_CONFIG_JSON = `{
  "mcpServers": {
    "eu-dlt": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "${MCP_ENDPOINT}"]
    }
  }
}`;

/** The setup tabs on the homepage and on /mcp, in display order. */
export const MCP_SETUP_TABS = ["claude", "chatgpt", "gemini", "other"] as const;
export type McpSetupTab = (typeof MCP_SETUP_TABS)[number];

/** WAI-ARIA tabs keys: Left/Right wrap around, Home and End jump. Other keys return null. */
export function tabAfterKey<T>(tabs: readonly T[], current: T, key: string): T | null {
  const index = tabs.indexOf(current);
  if (tabs.length === 0 || index === -1) return null;
  if (key === "ArrowRight") return tabs[(index + 1) % tabs.length];
  if (key === "ArrowLeft") return tabs[(index - 1 + tabs.length) % tabs.length];
  if (key === "Home") return tabs[0];
  if (key === "End") return tabs[tabs.length - 1];
  return null;
}

export type McpToolDoc = {
  name: McpToolName;
  title: string;
  description: string;
  params: readonly { name: string; required: boolean }[];
  paramNote: string;
  returns: string;
};

/**
 * Static reference for the "For developers" panel on /mcp, one entry per name in MCP_TOOLS,
 * same order. Copied from supabase/functions/mcp/index.ts: if a tool changes there, change it here.
 */
export const MCP_TOOL_DOCS: readonly McpToolDoc[] = [
  {
    name: "search_sources",
    title: "Search sources",
    description:
      "Search the source documents that published claims cite. Matches title, publisher, key point, topic, CELEX and procedure number.",
    params: [
      { name: "query", required: true },
      { name: "publisher", required: false },
      { name: "jurisdiction", required: false },
      { name: "source_type", required: false },
      { name: "limit", required: false },
      { name: "offset", required: false },
    ],
    paramNote: "query: 2 to 200 characters.",
    returns:
      "Sources with url, publisher, publication_date, source_type, key_point, celex, last_verified_at and claim_count, plus the total.",
  },
  {
    name: "get_entity",
    title: "Get entity",
    description: "One entity with its kind, aliases, themes and claims, newest first.",
    params: [
      { name: "id", required: false },
      { name: "short_id", required: false },
      { name: "name", required: false },
      { name: "claims_limit", required: false },
      { name: "include_future", required: false },
    ],
    paramNote: "Exactly one of id, short_id or name.",
    returns: "The entity and its claims, or candidates if a name is ambiguous.",
  },
  {
    name: "list_timeline",
    title: "List timeline",
    description: "Published claims, newest first, with filters.",
    params: [
      { name: "from", required: false },
      { name: "to", required: false },
      { name: "entity_id", required: false },
      { name: "theme", required: false },
      { name: "legal_state", required: false },
      { name: "query", required: false },
      { name: "include_future", required: false },
      { name: "limit", required: false },
      { name: "offset", required: false },
    ],
    paramNote: "Dates as YYYY, YYYY-MM or YYYY-MM-DD.",
    returns:
      "Claims with legal_state, relation_label, timeline_date, from/to, themes, citations; hidden_future_count.",
  },
  {
    name: "get_claim",
    title: "Get claim",
    description: "One published claim in full.",
    params: [
      { name: "id", required: false },
      { name: "claim_key", required: false },
    ],
    paramNote: "Exactly one.",
    returns: "Body, legal_state, dates, from/to, themes, citations, is_future.",
  },
  {
    name: "get_claim_provenance",
    title: "Get claim provenance",
    description: "The source records behind one claim.",
    params: [
      { name: "id", required: false },
      { name: "claim_key", required: false },
    ],
    paramNote: "Exactly one.",
    returns: "url, locator, CELEX, procedure number, last_verified_at, and a short claim header.",
  },
  {
    name: "search_entities",
    title: "Search entities",
    description: "Find entities by name, alias, short id or description.",
    params: [
      { name: "query", required: true },
      { name: "kind", required: false },
      { name: "jurisdiction", required: false },
      { name: "limit", required: false },
      { name: "offset", required: false },
    ],
    paramNote: "Short terms (3 letters or fewer) match whole words.",
    returns: "Entities by relevance, with kind, match_type and claim_count.",
  },
  {
    name: "list_themes",
    title: "List themes",
    description: "The themes on the public map and how many entities use each.",
    params: [{ name: "group", required: false }],
    paramNote: "No paging.",
    returns: "slug, label, group_label, entity_count.",
  },
];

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
