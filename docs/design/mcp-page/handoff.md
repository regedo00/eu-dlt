# EU-DLT: `/mcp` page: handoff

**Prototype only.** The mockups are a design prototype, not production code. Build the page in the app with the repo's own components and tokens. Mockup images are in `images/` (desktop 1440 px and phone 390 px, light and dark, plus the developer tab and the open developer panel; `mcp-desktop-light-developers-open.png` shows the whole page with the panel open). Where an image and this file disagree, this file wins.

Facts on this page come from `supabase/functions/mcp/index.ts` and `supabase/functions/_shared/*.ts` on `master` of `regedo00/eu-dlt` (commit `b7f8f92`, 18 Dec 2026). If the server changes, this copy must change with it.

**Branch:** `ui/mcp-page`. **Built with:** Claude Code (see the prompt at the end).


## Decisions behind this copy (18 Dec 2026)

- **Approval is becoming automatic.** Edoardo decided that claims will be approved automatically, with AI doing most of the work. So this page never says that a person checks, reviews or approves facts. This is a change to the review process, decided by Edoardo, not by this page.
- **Official sources only.** The page promises that every fact comes from an official record or communication: laws, EU institutions, regulators, central banks and market infrastructures. **Edoardo confirmed this (19 Dec).** A sample of 50 live sources on 18 Dec still had industry press releases, reports and position papers, one trade press article and one law firm analysis. Edoardo removes those from the public data; the copy stays.
- **Other places still say a person checks every claim. Change them in this same PR**, so the whole site and the MCP server tell one story. Use exactly this copy:

| Where | Today | New |
|---|---|---|
| `messages/en.json` `home.lede` | …updated weekly from web research and checked by a person. Or explore… | `Ask your AI about the European DLT ecosystem and get answers from a structured database of official sources, updated weekly. Or explore it yourself through an interactive map and a timeline.` |
| `messages/en.json` `home.mcpBody` | …It answers only from claims a person has checked, and each answer includes the source. | `Connect this database to the AI app you already use. It is free. It answers from official sources only, and each answer includes the source.` |
| `messages/en.json` `entity.askNote` | Every link is an approved claim, checked by a person against its source. Not legal advice. | `Every link comes from an official source and links to it. Not legal advice.` |
| `messages/en.json` `about.guideBody` | …published only after a person has checked it against its source. The public pages show approved claims only. | `A claim is a statement on the map or the timeline. Each claim comes from an official record or communication and links to it. The public pages show published claims only.` |
| `messages/en.json` `about.guideItems` "The weekly search" | …A person checks what it finds before a claim is published. | `Each week a search looks for new official sources on DLT in Europe. AI helps turn what it finds into claims, each linked to its source.` |
| `messages/en.json` `about.guideItems` "EU-DLT for AI" | …It answers from approved claims only, each with its source. Setup is on the homepage. | `A free connection for the AI app you already use. It answers from published claims only, each with its source. Setup is on the Connect AI page.` (link "Connect AI page" to `/mcp` if the item supports a link; otherwise text only) |
| `messages/en.json` `seo.summary` (used by `/llms.txt`) | …Every link is an approved claim, checked by a person and tied to its source. This is not legal advice. | `EU-DLT is everything related to DLT finance and tokenization in Europe, built for your AI tools, updated weekly and open source. Ask your AI, or explore the map and the timeline. Every link comes from an official source and links to it. This is not legal advice.` |
| `supabase/functions/_shared/constants.ts` `NOT_LEGAL_ADVICE` | Not legal advice. This is a research aid built from claims approved by a person, each tied to a source. | `Not legal advice. This is a research aid built from claims taken from official sources, each tied to its source. Check the source before relying on it.` |
| `docs/mcp-server.md` (lines 3 and 53) | …was approved by a person… / the `not_legal_advice` quote | Same meaning as above: claims come from official sources, each tied to its source. Quote the new `NOT_LEGAL_ADVICE` exactly. |
| `README.md` (line 5), `AGENTS.md` (line 7) | Every claim is checked by a person… / A person checks every claim… | `Every claim comes from an official source and is tied to it.` |

  - `NOT_LEGAL_ADVICE` is the text every AI receives with every answer. Changing it needs `DENO_NO_PACKAGE_JSON=1 deno check --no-config supabase/functions/mcp/index.ts` and any test that quotes it updated. It goes live only when Edoardo deploys the MCP function by hand; say so in the PR body.
  - Do not change `docs/entity-approval-lifecycle.md` or any approval logic, migration or admin screen. The process change itself is Edoardo's, outside this PR.
  - Keep "approved claims" where it describes data (for example the map's own text); only remove the claim that a person checks or approves.

---

# HANDOFF SPEC

## Goal
A lawyer, regulator, business owner or finance professional can open `/mcp`, copy one link, follow five plain steps to add EU-DLT to Claude, ChatGPT or Gemini, and try a first question. Developers find the setup files and the full tool reference folded away on the same page. The "Connect AI" pill in the header goes to this page.

**Audience rule for all copy:** write for someone who has never heard of MCP. No jargon in the main flow (no "MCP server", "endpoint", "JSON", "tools", "parameters", "rate limit"). Technical words appear only under the "Other apps & developers" tab and inside the "For developers" panel.

## Route and files to touch
- Route(s): new `/mcp` (public). The homepage `/` (one link added), and every public page through the header and footer.
- Existing files to change:
  - `components/public-header.tsx`: the Connect AI pill (desktop, phone and dropdown item) links to `/mcp`, and gets `aria-current="page"` on `/mcp`.
  - `components/site-footer.tsx`: "Connect AI" links to `/mcp`.
  - `components/entity-ask-ai.tsx`: "Connect AI →" links to `/mcp`.
  - `components/home-mcp.tsx`: keep the homepage section as it is. Add one link under the setup panel: "Full setup and tool reference →" to `/mcp`.
  - `app/(public)/page.tsx`: the hero button "Connect your AI · free →" keeps `href="#mcp"` (it scrolls to the homepage section). No other change.
  - `lib/seo.ts`: add `/mcp` to `sitemapEntries` (after `/`); in `llmsText`, change `setup: \`${base}/#mcp\`` to `${base}/mcp`; add `MCP_TITLE` and `MCP_DESCRIPTION` from `messages`.
  - `lib/mcp.ts`: add a `MCP_TOOL_DOCS` array (static data for the tool table, see Data fields). Keep `MCP_TOOLS` and its order.
  - `messages/en.json`: new `mcpPage` block (copy below) and `seo.mcpTitle`, `seo.mcpDescription`.
- New files:
  - `app/(public)/mcp/page.tsx`: server component, `export const metadata = publicPageMetadata({ title: MCP_TITLE, description: MCP_DESCRIPTION, path: "/mcp" })`. The page is static. It needs no data load.
  - `components/mcp-setup-tabs.tsx` (client): the four-tab setup panel. Reuse the tablist and keyboard pattern already in `components/home-mcp.tsx` (move the shared part into this component if that keeps one copy of the logic; `home-mcp.tsx` can then use it too).
  - `components/mcp-code-block.tsx`: a code block with a label and a copy button, built on `McpCopyButton`.
  - `components/mcp-developer-reference.tsx` (server component): the "For developers" panel, built on a native `<details>`/`<summary>` so it needs no JavaScript.

## Components used
- Existing: `PublicShell`, `PublicHeader`, `SiteFooter`, `McpCopyButton` (`components/mcp-copy-button.tsx`), the copy helpers in `lib/mcp.ts` (`copyPhaseAfter`, `copyButtonLabel`, `copyAnnouncement`, `COPY_RESET_MS`), `MCP_ENDPOINT`, `MCP_TOOLS`. `PageLoading` through `app/(public)/loading.tsx` (already there). lucide `Copy` and `Check` (or whatever `McpCopyButton` uses today).
- New shadcn/ui components to add: None.
- New npm dependencies: None. No syntax highlighter: code blocks are plain mono text.

## States
- **Default (desktop):** five sections (see Layout and copy below). The Claude tab is selected. The "For developers" panel is closed.
- **Tab selected:** the selected pill is filled (`bg-[var(--paper)] text-[var(--ink)] font-semibold`) inside the ink band; the panel shows that app's steps on the left and its code blocks on the right. See `images/mcp-desktop-light-tab-developers.png`.
- **For developers panel:** closed by default, showing a one-line summary and a `+`. Opened, it shows the seven tools and four technical limits, and the sign becomes `−`. See `images/mcp-desktop-light-developers-open.png` and `images/mcp-390-light-developers-open.png`. Keep it a plain disclosure. Don't open it from a URL unless Edoardo asks.
- **Copy:** each button reads "Copy". After a click it reads "Copied" for `COPY_RESET_MS`, or "Copy failed" if the clipboard is refused, then goes back to "Copy". The live region announces the result once (as `McpCopyButton` does).
- **No JavaScript:** every snippet and question is plain text, so it can still be selected and copied by hand. The tabs render the Claude panel and the developer panel works (native `<details>`). Optional: render all four panels with `hidden` on the inactive ones, so a crawler sees every app's steps.
- **Loading:** `app/(public)/loading.tsx` (`PageLoading`), as for other public routes.
- **Error / empty / no results:** none apply. The page has no data load, no search and no filter. If the root error boundary fires, it is `app/error.tsx` as today.
- **Current page:** on `/mcp` the Connect AI pill carries `aria-current="page"` and a 1.5 px ring around it (`ring-[1.5px] ring-[var(--ink)] ring-offset-2 ring-offset-[var(--paper)]`), so it doesn't depend on colour alone.

## Responsive behaviour
- **Desktop (`lg` and up):**
  - Hero: grid `lg:grid-cols-[minmax(0,1fr)_33rem]`, `gap-x-14 gap-y-8`, items aligned to the bottom. The "Your link to EU-DLT" box is in the right column.
  - Setup panel: `lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]`, `gap-x-10 gap-y-6`.
  - Examples: two columns of four cards (`sm:grid-cols-2`), cards share 1.5 px borders (border on the grid's top and left, each card on its right and bottom).
  - What it can do: four columns (`lg:grid-cols-4`), divided by 1px `--rule-soft` lines, under a 1.5 px ink rule.
  - For developers (open): tool list `lg:grid-cols-[13rem_minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.15fr)]`, `gap-5`, with a mono header row (a real `<table>` on `lg` is fine); technical limits in four columns under it.
  - Good to know: three columns, two rows (`lg:grid-cols-3`), shared 1.5 px borders like the examples.
- **390px:** everything is one column, `px-4`.
  - The "On this page" links are hidden.
  - The link wraps (`overflow-wrap:anywhere`).
  - Setup tabs wrap onto two lines; no sideways scrolling.
  - Code blocks wrap (`whitespace-pre-wrap break-words`) instead of scrolling sideways.
  - What it can do: four items stacked, divided by 1px lines.
  - For developers: tool rows stack, with the labels "What it does", "Key parameters" and "Returns" above each part (hidden on `lg`, where the header row says it).
  - See `images/mcp-390-light.png`, `images/mcp-390-dark.png` and `images/mcp-390-light-developers-open.png`.
- No new breakpoints (`sm` for the examples grid, `lg` for everything else).

## Data fields
No database fields. The page is static copy and static tool docs. Every value below comes from the server code on `master`. Mark nothing as EXAMPLE except the example questions, which are prompts, not published facts.

- Endpoint: `MCP_ENDPOINT` from `lib/mcp.ts`. Never type the URL in a second place.
- Repo link: `REPO_URL` from `lib/site.ts`.
- Limits (from `supabase/functions/_shared/constants.ts` and `rate_limit.ts`):
  - `DEFAULT_LIMIT` 20, `MAX_LIMIT` 50, `MAX_OFFSET` 10,000.
  - `DEFAULT_RATE_LIMIT_PER_MINUTE` 60, `DEFAULT_RATE_LIMIT_PER_DAY` 2,000, per IP address.
  - Over the limit: HTTP 429, a `Retry-After` header, JSON-RPC error code `-32029`.
  - `CACHE_CONTROL_PUBLIC` = `public, max-age=60` for one successful `tools/call`; `no-store` for errors.
- Rate limits: Edoardo confirmed on 19 Dec that production uses 60 a minute and 2,000 a day. Put the numbers in `messages` (not computed from the Deno file, which the Next.js app must not import).
- Tool docs: `MCP_TOOL_DOCS` in `lib/mcp.ts`, one entry per name in `MCP_TOOLS`, same order:
  `{ name, title, description, params: { name, required }[], paramNote, returns }`. Add a test that `MCP_TOOL_DOCS.map(t => t.name)` equals `MCP_TOOLS`.

## Accessibility
- One `h1`; section titles are `h2`. Each section has an `id` (`setup`, `examples`, `abilities`, `good-to-know`) and `scroll-mt-4`. The developer panel's `<summary>` is the only control for it; give the `<details>` `id="for-developers"`. The "On this page" `nav` has `aria-label="On this page"`.
- Tabs follow the WAI-ARIA tabs pattern, as `home-mcp.tsx` already does: `role="tablist"` with `aria-label`, `role="tab"` with `aria-selected`, `aria-controls` and roving `tabIndex`; Left/Right arrows, Home and End move between tabs; the panel has `role="tabpanel"` and `aria-labelledby`.
- Copy buttons: a visible label plus an accessible name that says what is copied ("Copy your link to EU-DLT", "Copy claude_desktop_config.json", "Copy question: …"). The result is announced once through `aria-live="polite"`.
- Code blocks are `<pre><code>`, and each is labelled by its file label (`aria-labelledby`).
- Required parameters are marked by a solid border and listed in the legend as "required", so it's not colour alone.
- Contrast:
  - Text on the ink band uses `--paper` and `--on-ink-accent` (already defined for `#mcp`).
  - Give the setup band `id="setup"` **and** apply the same tokens as `.public-shell #mcp` (add `#setup` to those two selectors in `globals.css`, light and dark). No new colour values.
- Visible focus with `focus-visible:outline-ring` everywhere, including the pills on the ink band (check the ring is visible there in both themes).
- Reduced motion: there is no animation. Smooth scrolling to the anchors only if `prefers-reduced-motion` is not set.
- Not verified: how screen readers read the long URL. Check with VoiceOver on the preview.

## Acceptance criteria
- [ ] `/mcp` renders at 1440 px and 390 px in light and dark, matching `images/mcp-*.png`.
- [ ] The Connect AI pill (desktop, phone and menu), the footer link and the entity page's "Connect AI →" all go to `/mcp`. On `/mcp` the pill shows as current.
- [ ] The homepage hero button still scrolls to the homepage section; that section has a "Full setup and tool reference →" link to `/mcp`.
- [ ] Every Copy button copies the exact text shown and then says "Copied". The link matches `MCP_ENDPOINT`.
- [ ] Tabs work with the mouse and with Tab, arrow keys, Home and End.
- [ ] A reader who never opens "Other apps & developers" or "For developers" sees no technical words: no MCP, endpoint, JSON, tool, parameter or rate limit.
- [ ] "For developers" opens and closes with the mouse and with Enter/Space, and works with JavaScript off.
- [ ] At 390 px nothing scrolls sideways: tabs and code blocks wrap.
- [ ] Inside "For developers", the tools list shows exactly the seven tools in `MCP_TOOLS`, in that order.
- [ ] `/mcp` is in `/sitemap.xml`, and `/llms.txt` points setup to `/mcp`.
- [ ] Tony G follows the Claude steps (or ChatGPT) from scratch on a real account and asks one example question; and checks one developer snippet (Cursor or Claude Code) shows `eu-dlt` with 7 tools.
- [ ] "Not legal advice" appears in the hero facts, in Good to know and in the footer.
- [ ] The page never says that a person checks, reviews or approves facts.
- [ ] Every row of the copy table under "Decisions behind this copy" is changed: searching the repo for "checked by a person", "a person checks", "a person has checked" and "approved by a person" finds nothing outside `docs/design/` and `docs/entity-approval-lifecycle.md`.

## Out of scope
Everything in `supabase/` except the one `NOT_LEGAL_ADVICE` string; rate-limit values, Supabase, migrations, RLS, Server Actions, approval logic, the map and d3, the homepage layout (beyond the one link), the timeline, entity and about pages (beyond the link change and the copy table under "Decisions behind this copy"), the login page, admin. No live playground and no tool calls from the page.

---

## Layout and copy

All copy below goes into `messages/en.json` under `mcpPage`, except the link and the code snippets. Typography follows the site rule: Instrument Serif (`font-display`) only for the `h1` and the section `h2`s; Geist for everything else; Geist Mono for kickers, small labels and code.

**Shared styles**
- Section: `border-t-[1.5px] border-[var(--ink)] px-4 py-12 lg:px-8`.
- Kicker: `font-mono text-xs tracking-[0.08em] uppercase text-[var(--ink-muted)]` (`text-[var(--on-ink-accent)]` on the ink band).
- Section `h2`: `font-display text-[clamp(38px,4.4vw,68px)] leading-[0.95]` (same as the homepage), `mt-3`. Italic parts are `<em>`.
- Section lede: `text-sm leading-[1.7] text-[var(--ink-soft)] max-w-[440px]`, to the right of the `h2` on desktop (`flex flex-wrap items-end justify-between gap-x-12 gap-y-4`), under it on phones.
- Copy button: `rounded-full border-[1.5px] border-[var(--ink)] min-h-8 px-3 text-xs font-medium` (on the ink band the border is the paper colour at 30%: `border-[color-mix(in_srgb,var(--paper)_30%,transparent)]`, no new hex). 44 px tall on `pointer: coarse` (reuse `.touch-h`).
- Code block: `<pre>` `font-mono text-[12.5px] leading-[1.65] p-4`, a header row with the label (mono 11 px) and the Copy button, and a caption under it (12.5 px, 80% opacity on the band).

### 1. Hero (`id="top"`)
- Kicker: `Connect AI · Free`
- `h1` (`font-display text-[clamp(46px,6.4vw,104px)] leading-[0.92]`): `Ask your AI about <em>DLT in Europe.</em>`
- Subtitle (Geist medium, `text-[clamp(17px,1.5vw,20px)] leading-[1.5]`, `mt-5`): `Connect EU-DLT to the AI assistant you already use, such as Claude, ChatGPT or Gemini. Then ask about DLT and tokenization in Europe in your own words.`
- Lede (`text-sm leading-[1.7] text-[var(--ink-soft)]`, `mt-3`): `The answers draw on the same facts as our map and timeline, taken from official sources, and your AI can tell you which document each one comes from.`
- On this page (mono 12 px, `mt-7`, hidden below `lg`): `On this page` · `01 Set up` · `02 Try it` · `03 What it can do` · `04 Good to know`.
- Right column, link box (`border-[1.5px] border-[var(--ink)] bg-[var(--surface)]`):
  - Header row: `Your link to EU-DLT` (mono 11 px) and a Copy button.
  - Body: `MCP_ENDPOINT` (mono 13 px, `overflow-wrap:anywhere`).
  - Caption under it (13 px, `--ink-muted`): `You paste this into your AI app once. The steps are just below.`
- Facts grid under the box (2 × 2, `border-[1.5px] border-t-0`, inner rules `--rule-soft`; label mono 10.5 px, value Geist 13 px):
  - `Cost` · `Free`
  - `Account` · `None needed`
  - `Sources` · `Official records and communications`
  - `Use` · `A research aid, not legal advice`

### 2. Set up (`id="setup"`, ink band, `bg-[var(--ink)] text-[var(--paper)]`)
- Kicker: `01 — Set up` · `h2`: `Add it in a few minutes.` · Lede: `Pick the AI app you use. You only do this once, and there is nothing to install.`
- Tablist (`aria-label="Choose your AI app"`, `mt-7`): `Claude` · `ChatGPT` · `Gemini` · `Other apps & developers`.
- Panel (`mt-5`, two columns on `lg`):
  - Left column: a title (Geist 15 px semibold), then numbered steps (number in mono 12 px `--on-ink-accent`; text 15 px / 1.6), then a note (13 px, 80% opacity).
  - Right column: one or more code blocks.
  - For Claude, ChatGPT and Gemini the right column is only the link box: label `Your link to EU-DLT`, body `MCP_ENDPOINT`, caption `Copy this link and paste it in step 3.`

**Claude**: title `In Claude, on the web or the desktop app`
1. `Open Claude and go to Settings, then Connectors.`
2. `Choose Add custom connector.`
3. `Name it EU-DLT and paste your link to EU-DLT.`
4. `If it asks how to sign in, choose No sign-in. Then add it.`
5. `Start a new chat and ask one of the questions below.`

Note: `On a free Claude account you may be able to add only one connector.`

**ChatGPT**: title `In ChatGPT, on chatgpt.com`
1. `On chatgpt.com, go to Plugins.`
2. `Choose the plus button, then Add custom MCP server.` (keep the button's real name, even though it says MCP)
3. `Name it EU-DLT and paste your link to EU-DLT. For sign-in, choose No authentication.`
4. `Read the notice, confirm it and create the connection.`
5. `In a chat, type @, choose EU-DLT and ask one of the questions below.`

Note: `Do this on chatgpt.com in a browser. The phone app cannot add it.`

**Gemini**: title `In Gemini, on gemini.google.com`
1. `On a computer, open gemini.google.com.`
2. `Open Settings, then Connected Apps. If you do not see it, open Personal Intelligence first.`
3. `Under Custom apps, add a custom app and paste your link to EU-DLT.`
4. `Choose Next and follow the prompts.`
5. `In a chat, type @, choose the app and ask one of the questions below.`

Note: `Not every country or account has this yet. If you do not see Custom apps, your account cannot add it.`

**Other apps & developers**: title `Cursor, Claude Code and other MCP apps`
1. `EU-DLT is a standard MCP server, reached over HTTP. No key and no sign-in.`
2. `Cursor: paste the config into ~/.cursor/mcp.json, or a project's .cursor/mcp.json.`
3. `Claude Code: run the one-line command.`
4. `Older Claude Desktop without custom connectors: use the mcp-remote config (needs Node.js).`

Note: `The full tool list and limits are under What it can do, in For developers.`

Code blocks:
- Label `~/.cursor/mcp.json · any MCP app`. Caption: `The standard mcpServers format.`
  ```json
  {
    "mcpServers": {
      "eu-dlt": {
        "url": "https://vloqxukjxkzetyzjznup.supabase.co/functions/v1/mcp"
      }
    }
  }
  ```
  This is today's `home-mcp.tsx` snippet; reuse that constant.
- Label `Terminal · Claude Code`. Caption: `Run /mcp in Claude Code to check that eu-dlt shows 7 tools.`
  `claude mcp add --transport http eu-dlt https://vloqxukjxkzetyzjznup.supabase.co/functions/v1/mcp`
  The block can show it on two lines; the Copy button copies one line.
- Label `claude_desktop_config.json · mcp-remote`. Caption: `Restart Claude Desktop after saving.`
  ```json
  {
    "mcpServers": {
      "eu-dlt": {
        "command": "npx",
        "args": ["-y", "mcp-remote", "https://vloqxukjxkzetyzjznup.supabase.co/functions/v1/mcp"]
      }
    }
  }
  ```

Build every snippet from `MCP_ENDPOINT` in code, never as a pasted string.

**Copy check:** the Claude steps differ slightly from today's homepage copy ("Settings, then Connectors" is new). Check the steps against the live Claude app, and use one wording on both the homepage and `/mcp`.

### 3. Try it (`id="examples"`)
- Kicker: `02 — Try it` · `h2`: `Questions to <em>start with.</em>` · Lede: `Copy one, paste it into your AI, and ask it to name its sources. Open them before you rely on an answer.`
- Four cards (`bg-[var(--surface)] p-5`, flex column, `gap-3.5`): topic label (mono 11 px), question (Geist 18 px medium, in curly quotes), Copy button at the bottom right. No tool names.
  1. `Who is authorised`: `Which market infrastructures are authorised under the DLT Pilot Regime, and by which regulator?`
  2. `Central banks`: `Which European central banks are testing settlement in central bank money on DLT?`
  3. `What changed`: `What changed for MiCA this year? List each change with its date and its source.`
  4. `Check the source`: `Which documents show the link between the ECB and the Pontes pilot?`
- These are EXAMPLE prompts, not published facts. "This year" keeps the page from dating.

### 4. What it can do (`id="abilities"`)
- Kicker: `03 — What it can do` · `h2`: `What your AI can <em>look up.</em>` · Lede: `You ask in plain language. Your AI looks in EU-DLT for you and only reads. It cannot change anything.`
- Four items in a row (number in mono 12 px `text-primary`, title Geist 17 px semibold, text 14 px / 1.65 `--ink-soft`):
  1. `Find the documents`: `Search the regulations, guidance, consultations and statements behind every fact.`
  2. `Look up an organisation or a law`: `A regulator, central bank, market operator or law: its topics and everything linked to it.`
  3. `Follow what changed`: `What happened and when, by topic, by organisation, or by stage, from proposal to in force.`
  4. `Check where a fact comes from`: `The source document, where in it the fact is, and when it was last checked.`
- These map to the tools as follows. The mapping is for the build only and is not shown on the page.
  - 1 → `search_sources`.
  - 2 → `search_entities` and `get_entity`.
  - 3 → `list_timeline` and `list_themes`.
  - 4 → `get_claim` and `get_claim_provenance`.

**For developers panel** (`<details id="for-developers">`, `mt-8 border-[1.5px] border-[var(--ink)]`):
- `<summary>`: `bg-[var(--surface)] px-[18px] py-3.5`, with a kicker `For developers` (mono 11 px) over the title `The seven tools, their parameters and the technical limits` (Geist 15 px semibold), and `+` / `−` on the right (`aria-hidden`).
- Inside: the tools list, the legend, then four technical limits.

Tools list (mono name `text-primary`; 13.5 px text; parameter chips mono 11.5 px, required ones with a solid ink border):

| Tool | What it does | Key parameters | Note | Returns |
|---|---|---|---|---|
| `search_sources` | Search the source documents that published claims cite. Matches title, publisher, key point, topic, CELEX and procedure number. | **query**, publisher, jurisdiction, source_type, limit, offset | query: 2 to 200 characters. | Sources with url, publisher, publication_date, source_type, key_point, celex, last_verified_at and claim_count, plus the total. |
| `get_entity` | One entity with its kind, aliases, themes and claims, newest first. | id, short_id, name, claims_limit, include_future | Exactly one of id, short_id or name. | The entity and its claims, or candidates if a name is ambiguous. |
| `list_timeline` | Published claims, newest first, with filters. | from, to, entity_id, theme, legal_state, query, include_future, limit, offset | Dates as YYYY, YYYY-MM or YYYY-MM-DD. | Claims with legal_state, relation_label, timeline_date, from/to, themes, citations; hidden_future_count. |
| `get_claim` | One published claim in full. | id, claim_key | Exactly one. | Body, legal_state, dates, from/to, themes, citations, is_future. |
| `get_claim_provenance` | The source records behind one claim. | id, claim_key | Exactly one. | url, locator, CELEX, procedure number, last_verified_at, and a short claim header. |
| `search_entities` | Find entities by name, alias, short id or description. | **query**, kind, jurisdiction, limit, offset | Short terms (3 letters or fewer) match whole words. | Entities by relevance, with kind, match_type and claim_count. |
| `list_themes` | The themes on the public map and how many entities use each. | group | No paging. | slug, label, group_label, entity_count. |

Legend: `[name] required · [name] optional. Every response also carries not_legal_advice, untrusted_content_notice and data_as_of.`

Technical limits (four columns; term mono 11 px, text 13 px, code mono 12 px):
- `Pages`: `Up to 50 rows per call, 20 by default.`: `limit ≤ 50 · offset ≤ 10,000`
- `Rate limits`: `60 calls a minute, 2,000 a day, per IP. Then HTTP 429.`: `Retry-After: <seconds>`
- `Caching`: `Successful tool calls may be cached for 60 seconds.`: `Cache-Control: public, max-age=60`
- `Transport`: `Streamable HTTP, JSON-RPC 2.0 over POST.`: `Plain text: /llms.txt` (link to `/llms.txt`)

### 5. Good to know (`id="good-to-know"`, `bg-[var(--paper-2)]`)
- Kicker: `04 — Good to know` · `h2`: `Before you <em>rely on it.</em>` (no lede).
- Six cells (`<dl>`; `bg-[var(--surface)] px-5 py-[18px]`; term Geist 16 px semibold, text 14 px / 1.65 `--ink-soft`):
  - `Official sources only`: `Every fact comes from an official record or communication: laws, EU institutions, regulators, central banks and market infrastructures. Each one links to its document.`
  - `Built with AI, so check the source`: `AI helps us gather and publish the facts, and your AI writes the answer. Both can make mistakes. Open the source before you rely on it.`
  - `Not legal advice`: `EU-DLT is a research aid. For a decision, ask a qualified professional.`
  - `Updated every week`: `New facts are added every week. Your AI is told how recent its information is.`
  - `Free, with fair use`: `No account, no payment, no key. Very heavy automated use is slowed down for a short while.`
  - `Open source`: `The code is public, so anyone can see how it works.`, then the link `See it on GitHub →` to `REPO_URL` from `lib/site.ts`.

### Metadata
- `seo.mcpTitle`: `Connect AI · EU-DLT`
- `seo.mcpDescription`: `Add EU-DLT to Claude, ChatGPT or Gemini for free, and ask about DLT and tokenization in Europe. Answers draw on official sources, each linked to its document.`

### Token note
The brief lists `--primary: #1d6b74`. That is the admin/root value. Inside `.public-shell` the public pages use `--primary: #003399` (light) and `#9db7ff` (dark), and headings use the same blue. The mockups follow the public values. Use the tokens, not hex values.

---

## Claude Code prompt

Paste this into Claude Code, started at the root of a fresh clone of the repo:

```
Implement the /mcp page from docs/design/mcp-page/handoff.md in this repo. Read AGENTS.md, CLAUDE.md, docs/design/mcp-page/README.md and the handoff first, and look at the images in docs/design/mcp-page/images/.

- Use plan mode. Show me the plan (files to change and add, and how you will reuse home-mcp.tsx and McpCopyButton) and wait for my approval before you edit anything.
- Create a branch from current master named ui/mcp-page. Do not commit to master. Open one pull request for this page only. Do not merge.
- Follow the spec exactly, including the exact copy in "Layout and copy". The readers are lawyers, regulators, business and finance people: no technical words outside the "Other apps & developers" tab and the "For developers" panel. The site must never say that a person checks, reviews or approves facts. The spec wins over the images. The example questions are EXAMPLE prompts.
- Build every snippet from MCP_ENDPOINT in lib/mcp.ts. Put the tool docs in MCP_TOOL_DOCS in lib/mcp.ts and add a test in tests/ that its names equal MCP_TOOLS, in order. Do not import anything from supabase/ into the Next.js app.
- Reuse McpCopyButton and the tab pattern in components/home-mcp.tsx. Build "For developers" as a native <details>. Use existing shadcn/ui components, the tokens in app/globals.css and .public-shell, the fonts already loaded, and lucide-react. No new npm dependencies, no syntax highlighter.
- In the same PR, change the copy on other pages exactly as the table under "Decisions behind this copy" says: homepage, entity page, About, seo.summary (llms.txt), README.md, AGENTS.md, docs/mcp-server.md and the NOT_LEGAL_ADVICE string in supabase/functions/_shared/constants.ts. Nothing else in supabase/. No migrations, RLS, Server Actions, approval logic or map changes. Do not touch docs/entity-approval-lifecycle.md.
- Point the Connect AI pill, the footer link and the entity page's "Connect AI →" to /mcp. Keep the homepage hero button on #mcp and add the "Full setup and tool reference →" link in the homepage section. Add /mcp to the sitemap and point llms.txt setup to /mcp.
- Before opening the PR, run npm test, npx tsc --noEmit, npm run build and DENO_NO_PACKAGE_JSON=1 deno check --no-config supabase/functions/mcp/index.ts, and fix what you break.
- In the PR body: the plan, the change, the commands you ran with their results (test count, tsc, build, deno check), screenshots of /mcp at 1440 px and 390 px in light and dark, plus the developer tab and the open "For developers" panel, and the acceptance criteria ticked off. Say that the new NOT_LEGAL_ADVICE text reaches AI apps only after Edoardo deploys the MCP function by hand.
```
