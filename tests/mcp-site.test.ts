import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SERVER_NAME, TOOL_NAMES } from "../supabase/functions/_shared/constants.ts";
import {
  copyAnnouncement,
  copyButtonLabel,
  copyPhaseAfter,
  MCP_ENDPOINT,
  MCP_TOOLS,
} from "../lib/mcp.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function source(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

function commentedLines(text: string): string[] {
  return text.split("\n").filter((line) => {
    const trimmed = line.trim();
    return trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*") || trimmed.startsWith("{/*");
  });
}

test("the public catalog no longer describes MCP as upcoming", () => {
  const catalog = source("messages/en.json");
  const lower = catalog.toLowerCase();
  assert.equal(lower.includes("coming soon"), false);
  assert.equal(catalog.includes("AT LAUNCH"), false);
  assert.equal(lower.includes("at launch"), false);
  assert.equal(catalog.includes("Published here at launch"), false);
  assert.equal(catalog.includes("Planned tools"), false);
  assert.equal(catalog.includes("mcpConfigUrl"), false);
  assert.equal(catalog.includes('"mcpCopy": "Copy"'), true);
  assert.equal(catalog.includes('"mcpCopied": "Copied"'), true);
  assert.equal(catalog.includes('"mcpCopyFailed": "Copy failed"'), true);
});

test("the site tool list matches the Edge Function", () => {
  assert.deepEqual([...MCP_TOOLS], [...TOOL_NAMES]);
  assert.equal(MCP_ENDPOINT, "https://mcp.eu-dlt.com");
});

test("the homepage renders the MCP section and the hero link", () => {
  const page = source("app/(public)/page.tsx");
  assert.match(page, /import \{ HomeMcp \} from "@\/components\/home-mcp"/);
  assert.match(page, /<HomeMcp \/>/);
  assert.match(page, /\/\* <HomeSupporters \/> \*\//);
  assert.equal(page.includes("\n      <HomeSupporters />"), false);
  assert.match(page, /href="#mcp"/);
  assert.ok(page.indexOf("<HomeBasics />") < page.indexOf("<HomeMcp />"));
  assert.ok(page.indexOf("<HomeMcp />") < page.indexOf("<HomeTimelinePreview"));
  assert.ok(page.indexOf("<HomeTimelinePreview") < page.indexOf("<HomeMapSection"));
  assert.match(page, /slice\(0, 8\)/);
  for (const line of commentedLines(page)) {
    assert.equal(/mcp/i.test(line), false, line);
  }
});

function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("the header, footer and entity page link to the /mcp page", () => {
  const header = withoutComments(source("components/public-header.tsx"));
  const footer = withoutComments(source("components/site-footer.tsx"));
  const entity = withoutComments(source("components/entity-ask-ai.tsx"));
  assert.match(header, /href="\/mcp"/);
  assert.match(header, /href: "\/mcp", label: copy\.nav\.mcp/);
  assert.match(header, /const mcpCurrent = pathname === "\/mcp"/);
  assert.match(header, /aria-current=\{mcpCurrent \? "page" : undefined\}/);
  assert.match(header, /ring-\[1\.5px\] ring-\[var\(--ink\)\]/);
  assert.equal(header.includes("/#mcp"), false);
  assert.match(header, /href: "\/timeline"[\s\S]*href: "\/map"[\s\S]*href: "\/about"/);
  assert.equal(header.includes("size-[18px]"), false);
  assert.match(footer, /href="\/mcp"/);
  assert.equal(footer.includes("/#mcp"), false);
  assert.match(footer, /href="\/privacy"/);
  assert.match(footer, /copy\.nav\.privacy/);
  assert.match(footer, /copy\.footer\.legal/);
  assert.match(entity, /href="\/mcp"/);
  assert.equal(entity.includes("/#mcp"), false);
});

test("the homepage MCP block uses the live endpoint and an enabled copy button", () => {
  const block = source("components/home-mcp.tsx");
  const catalog = source("messages/en.json");
  assert.match(block, /MCP_ENDPOINT/);
  assert.match(block, /MCP_TOOLS/);
  assert.equal(block.includes("disabled"), false);
  assert.equal(block.includes("mcpPlanned"), false);
  assert.equal(block.includes("mcpConfigUrl"), false);
  assert.match(block, /<McpCopyButton /);
  assert.match(block, /MCP_CONFIG_JSON/);
  assert.match(source("lib/mcp.ts"), /"eu-dlt":/);
  assert.equal(block.includes('"dlt-finance"'), false);
  assert.equal(source("lib/mcp.ts").includes('"dlt-finance"'), false);
  assert.equal(SERVER_NAME, "eu-dlt");
  assert.match(block, /useSetupTabs\("mcp"\)/);
  assert.match(source("components/mcp-setup-tabs.tsx"), /useState<McpSetupTab>\("claude"\)/);
  assert.match(block, /role="tablist"/);
  assert.match(block, /href="\/mcp"[\s\S]*copy\.mcpFullSetup/);
  assert.match(catalog, /"mcpFullSetup": "Full setup and tool reference →"/);
  assert.ok(block.indexOf("mcpExamples") < block.indexOf('role="tablist"'));
  assert.match(catalog, /"mcpTabClaude": "Claude"/);
  assert.match(catalog, /"mcpTabOther": "Other apps"/);
  assert.match(catalog, /not available in every country or on every account/);
  assert.equal(catalog.includes("mcpStep1Body"), false);
});

test("copy button labels follow idle, copied and failed", () => {
  const labels = { idle: "Copy", copied: "Copied", failed: "Copy failed" };
  assert.equal(copyPhaseAfter("reset"), "idle");
  assert.equal(copyButtonLabel(copyPhaseAfter("reset"), labels), "Copy");
  assert.equal(copyAnnouncement("idle", labels), "");
  assert.equal(copyPhaseAfter("success"), "copied");
  assert.equal(copyButtonLabel("copied", labels), "Copied");
  assert.equal(copyAnnouncement("copied", labels), "Copied");
  assert.equal(copyPhaseAfter("failure"), "failed");
  assert.equal(copyButtonLabel("failed", labels), "Copy failed");
  assert.equal(copyAnnouncement("failed", labels), "Copy failed");
});
