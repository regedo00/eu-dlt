import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { NOT_LEGAL_ADVICE, emptyNote } from "../supabase/functions/_shared/constants.ts";
import {
  MCP_CLAUDE_CODE_COMMAND,
  MCP_CONFIG_JSON,
  MCP_ENDPOINT,
  MCP_REMOTE_CONFIG_JSON,
  MCP_SETUP_TABS,
  MCP_TOOL_DOCS,
  MCP_TOOLS,
  tabAfterKey,
} from "../lib/mcp";
import { messages } from "../lib/messages";
import { MCP_DESCRIPTION, MCP_TITLE } from "../lib/seo";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function source(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

function filesUnder(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    return statSync(join(root, path)).isDirectory() ? filesUnder(path) : [path];
  });
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

test("the tool docs list every MCP tool, in the server's order", () => {
  assert.deepEqual(
    MCP_TOOL_DOCS.map((tool) => tool.name),
    [...MCP_TOOLS],
  );
});

test("each tool doc has the parameters and required flags the server declares", () => {
  const server = source("supabase/functions/mcp/index.ts");
  for (const doc of MCP_TOOL_DOCS) {
    const start = server.indexOf(`server.registerTool("${doc.name}"`);
    assert.notEqual(start, -1, doc.name);
    const block = server.slice(start, server.indexOf("annotations:", start));
    const params = [...block.matchAll(/^ {6}([a-z_]+): /gm)].map((match) => match[1]);
    const required = [...(block.match(/\}, \[([^\]]*)\]\),/)?.[1].matchAll(/"([a-z_]+)"/g) ?? [])].map((m) => m[1]);
    assert.deepEqual(
      doc.params.map((param) => param.name),
      params,
      doc.name,
    );
    assert.deepEqual(
      doc.params.filter((param) => param.required).map((param) => param.name),
      required,
      doc.name,
    );
    assert.match(block, new RegExp(`title: "${doc.title}"`), doc.name);
    for (const text of [doc.description, doc.paramNote, doc.returns]) assert.notEqual(text.trim(), "", doc.name);
  }
});

test("the setup snippets are built from the one endpoint", () => {
  assert.deepEqual(JSON.parse(MCP_CONFIG_JSON), { mcpServers: { "eu-dlt": { url: MCP_ENDPOINT } } });
  assert.deepEqual(JSON.parse(MCP_REMOTE_CONFIG_JSON), {
    mcpServers: { "eu-dlt": { command: "npx", args: ["-y", "mcp-remote", MCP_ENDPOINT] } },
  });
  assert.equal(MCP_CLAUDE_CODE_COMMAND, `claude mcp add --transport http eu-dlt ${MCP_ENDPOINT}`);
  assert.equal(MCP_CLAUDE_CODE_COMMAND.includes("\n"), false);
  const host = new URL(MCP_ENDPOINT).host;
  assert.equal(source("lib/mcp.ts").split(host).length - 1, 1);
  for (const file of [
    "app/(mcp)/mcp/page.tsx",
    "components/mcp-setup-tabs.tsx",
    "components/mcp-code-block.tsx",
    "components/mcp-developer-reference.tsx",
    "components/home-mcp.tsx",
    "messages/en.json",
  ]) {
    assert.equal(source(file).includes(host), false, file);
  }
});

test("tab keys wrap with the arrows and jump with Home and End", () => {
  const tabs = MCP_SETUP_TABS;
  assert.deepEqual([...tabs], ["claude", "chatgpt", "gemini", "other"]);
  assert.equal(tabAfterKey(tabs, "claude", "ArrowRight"), "chatgpt");
  assert.equal(tabAfterKey(tabs, "other", "ArrowRight"), "claude");
  assert.equal(tabAfterKey(tabs, "claude", "ArrowLeft"), "other");
  assert.equal(tabAfterKey(tabs, "gemini", "ArrowLeft"), "chatgpt");
  assert.equal(tabAfterKey(tabs, "gemini", "Home"), "claude");
  assert.equal(tabAfterKey(tabs, "chatgpt", "End"), "other");
  assert.equal(tabAfterKey(tabs, "claude", "Tab"), null);
  assert.equal(tabAfterKey(tabs, "claude", "Enter"), null);
});

test("the main flow of /mcp has no technical words", () => {
  const { other, developers, ...main } = messages().mcpPage;
  assert.ok(other.title.includes("MCP"));
  assert.ok(developers.title.length > 0);
  // ChatGPT's button is really called "Add custom MCP server"; the spec keeps its real name.
  const text = [...strings(main), MCP_TITLE, MCP_DESCRIPTION].map((line) => line.replace("Add custom MCP server", ""));
  for (const line of text) {
    assert.equal(/\b(mcp|endpoints?|json|tools?|parameters?|rate limits?)\b/i.test(line), false, line);
  }
});

test("no copy says that people check or approve the claims", () => {
  // Written with \s+ so that searching the repo for these phrases finds no false hit here.
  const phrases = /checked by a\s+person|a\s+person (?:checks|has checked|has approved)|approved by a\s+person/i;
  for (const file of [
    "messages/en.json",
    "README.md",
    "AGENTS.md",
    "docs/mcp-server.md",
    "supabase/functions/_shared/constants.ts",
    ...filesUnder("app"),
    ...filesUnder("components"),
  ]) {
    if (!/\.(json|md|ts|tsx)$/.test(file)) continue;
    assert.equal(phrases.test(source(file)), false, file);
  }
  assert.equal(
    NOT_LEGAL_ADVICE,
    "Not legal advice. This is a research aid built from claims taken from official sources, each tied to its source. Check the source before relying on it.",
  );
  assert.equal(
    emptyNote("claim"),
    "No approved claim matches. This does not mean nothing exists or nothing changed: this database only covers published claims taken from official sources.",
  );
  assert.ok(source("docs/mcp-server.md").includes(`"${NOT_LEGAL_ADVICE}"`));
});

test("the copy table from the handoff is applied", () => {
  const copy = messages();
  assert.equal(
    copy.home.lede,
    "Ask your AI about the European DLT ecosystem and get answers from a structured database of official sources, updated weekly. Or explore it yourself through an interactive map and a timeline.",
  );
  assert.equal(
    copy.home.mcpBody,
    "Connect this database to the AI app you already use. It is free. It answers from official sources only, and each answer includes the source.",
  );
  assert.equal(copy.entity.askNote, "Every link comes from an official source and links to it. Not legal advice.");
  assert.equal(
    copy.about.guideBody,
    "A claim is a statement on the map or the timeline. Each claim comes from an official record or communication and links to it. The public pages show published claims only.",
  );
  const [search, , , ai] = copy.about.guideItems;
  assert.equal(
    search.body,
    "Each week a search looks for new official sources on DLT in Europe. AI helps turn what it finds into claims, each linked to its source.",
  );
  assert.equal(
    `${ai.body} ${ai.linkLabel}`,
    "A free connection for the AI app you already use. It answers from published claims only, each with its source. Setup is on the Connect AI page.",
  );
  assert.equal(ai.href, "/mcp");
  assert.equal(
    copy.llms.summary,
    "EU-DLT is everything related to DLT finance and tokenization in Europe, built for your AI tools, updated weekly and open source. Ask your AI, or explore the map and the timeline. Every link comes from an official source and links to it. This is not legal advice.",
  );
  assert.equal(MCP_TITLE, "Connect AI · EU-DLT");
  assert.equal(
    MCP_DESCRIPTION,
    "Add EU-DLT to Claude, ChatGPT or Gemini for free, and ask about DLT and tokenization in Europe. Answers draw on official sources, each linked to its document.",
  );
});

test("the /mcp page has its sections, its disclosure and its metadata", () => {
  const page = source("app/(mcp)/mcp/page.tsx");
  const tabs = source("components/mcp-setup-tabs.tsx");
  const developers = source("components/mcp-developer-reference.tsx");
  assert.match(page, /publicPageMetadata\(\{\s*title: MCP_TITLE,\s*description: MCP_DESCRIPTION,\s*path: "\/mcp",/);
  for (const id of ["top", "examples", "abilities", "good-to-know"]) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.match(page, /<McpSetupTabs \/>/);
  assert.match(page, /<McpDeveloperReference \/>/);
  assert.match(page, /aria-label=\{copy\.onThisPage\}/);
  assert.equal(messages().mcpPage.onThisPage, "On this page");
  assert.match(tabs, /id="setup"/);
  assert.match(tabs, /role="tablist"/);
  assert.match(tabs, /aria-label=\{copy\.setup\.tabsLabel\}/);
  assert.equal(messages().mcpPage.setup.tabsLabel, "Choose your AI app");
  assert.match(developers, /<details id="for-developers"/);
  assert.match(developers, /<summary/);
  assert.match(developers, /MCP_TOOL_DOCS\.map/);
  assert.equal(developers.includes("use client"), false);
});

test("/mcp shares the public layout but not its loading boundary, so it works without JavaScript", () => {
  // Inside app/(public)/loading.tsx, a page this large is streamed hidden and needs a script to show.
  assert.match(source("app/(mcp)/layout.tsx"), /export \{ default, generateMetadata \} from "\.\.\/\(public\)\/layout";/);
  assert.equal(existsSync(join(root, "app/(mcp)/loading.tsx")), false);
  assert.equal(existsSync(join(root, "app/(mcp)/mcp/loading.tsx")), false);
  assert.equal(existsSync(join(root, "app/(public)/mcp")), false);
});

test("only the MCP Vercel wiring imports supabase/functions/_shared", () => {
  for (const file of [...filesUnder("app"), ...filesUnder("components"), ...filesUnder("lib")]) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    const text = source(file);
    const importsShared = /from ["'][^"']*supabase\/functions/.test(text);
    if (!importsShared) continue;
    assert.equal(
      file.startsWith("lib/mcp-server/") || file === "app/api/mcp/route.ts",
      true,
      file,
    );
    assert.match(text, /supabase\/functions\/_shared/);
  }
});
