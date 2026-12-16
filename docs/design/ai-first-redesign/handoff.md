# EU-DLT: AI-first redesign: handoff

Four pull requests, built in order. Each section below is one HANDOFF SPEC followed by the prompt to paste into the coding agent. Read `README.md` in this folder first.

**The font rule, used everywhere below:**

- **Instrument Serif** (`font-display`) only for the page's main headline (h1), section titles (h2 at 32 px or larger) and large figures (stats such as "181").
- **Geist** (`font-sans`) for everything else: subtitles, every title under about 32 px, panel titles, overlay messages, body text, buttons.
- **Geist Mono** (`font-mono`) stays as it is for kickers, labels, dates and counters.

No new fonts. The three fonts are already loaded in `app/layout.tsx`.

---

# PR 1: `ui/fonts-and-nav`

# HANDOFF SPEC

## Goal
On every public page, the AI connection is the first thing in the nav, as a filled "Connect AI" pill that stays visible on phones. "MCP" is renamed "Connect AI" (and "EU-DLT for AI" on About). Small serif titles become Geist, so the site reads more easily. The map is unchanged apart from the selected entity's name in the panel.

## Route and files to touch
- Route(s): every public route (`/`, `/map`, `/timeline`, `/about`, `/entity/[id]`). Not `/login`, not admin.
- Existing files to change:
  - `components/public-header.tsx`: nav order and the pill.
  - `components/site-footer.tsx`: footer link order and label.
  - `messages/en.json`: `nav.mcp` → `"Connect AI"`; `home.mcpCta` → `"Connect your AI · free →"`; `home.mcpKicker` → `"02 — Connect AI · Free"` (PR 2 sets the final numbering); in `about.guideItems`, the item with label `"MCP"` → label `"EU-DLT for AI"`, body unchanged.
  - `components/network-map.tsx`: panel entity name only (see below).
  - `app/(public)/about/page.tsx`: no change expected beyond copy, unless a label is hard-coded.
- New files: None.

## Components used
- Existing: `PublicHeader` (`components/public-header.tsx`), `SiteFooter` (`components/site-footer.tsx`), `DropdownMenu` (`components/ui/dropdown-menu.tsx`), `NetworkMap` (`components/network-map.tsx`).
- New shadcn/ui components to add: None.
- New npm dependencies: None.

## States
- Default: header shows logo `EU-DLT` + `beta`, then **Connect AI** (filled pill), Timeline, Map, About. Counter, search and theme buttons unchanged.
- Current page: the current text link keeps today's underline. If the person is on `/` with `#mcp`, the pill does not need a current state.
- Loading / error / empty: unchanged (header and footer are static).
- Map panel, entity selected: entity name in Geist semibold (see Data fields). Every other map state unchanged.

## Responsive behaviour
- Desktop (`sm` and up): nav order **Connect AI · Timeline · Map · About**. The pill is `rounded-full bg-[var(--ink)] text-[var(--paper)] px-4 min-h-9 text-sm font-medium`, vertically centred in the header row. The other links keep today's style.
- 390px: text links stay hidden behind the menu button as today. **The Connect AI pill stays visible** in the header bar, between the logo and the counter/search/theme buttons (`sm:hidden` copy of the pill, or one pill outside the `hidden sm:flex` nav). The dropdown menu lists Connect AI, Timeline, Map, About, Search, Sign in, in that order.
- The pill links to `/#mcp`. No new breakpoints.

## Data fields
- Header counter: unchanged (`nav.counts` with entity and link counts).
- Map panel (`components/network-map.tsx`, the `h2#map-detail-heading` and the matching heading around line 1180): replace `font-display text-3xl leading-tight` with `font-sans text-[22px] font-semibold leading-tight tracking-tight text-primary`. Keep `text-balance break-words`, the id and every attribute.
- **Do not change** the map's other serif texts (the overlays "no types", "no matches", "no theme" and the panel placeholder). They stay as they are for now.

## Accessibility
- The pill is a normal link (`<a>`), not a button. Visible focus with the existing `focus-visible:outline-ring` pattern; with the dark pill, check the focus ring is visible against `--ink`.
- On phones the pill and the menu button are both in the tab order: logo → Connect AI → counter → search → theme → menu.
- Pill contrast: `--paper` on `--ink` is well above 4.5:1.
- The nav `aria-label` stays `nav.main`. The current page keeps `aria-current="page"`.

## Acceptance criteria
- [ ] On `/`, `/map`, `/timeline`, `/about` and an entity page, the header shows Connect AI (pill), Timeline, Map, About, in that order, at 1440 px.
- [ ] At 390 px the Connect AI pill is visible without opening the menu, and the header does not wrap onto two lines.
- [ ] The phone menu lists Connect AI first.
- [ ] Footer links read Connect AI · Timeline · Map · About · GitHub · Sign in.
- [ ] No page shows the word "MCP" in the nav, footer or About row label. About shows "EU-DLT for AI".
- [ ] On `/map`, selecting an entity shows its name in Geist semibold blue, as in `images/pr1-map-desktop.png`. Full screen, +, −, Fit, search, filters and the links list are unchanged.
- [ ] `/login` and admin pages look exactly as before.

## Out of scope
Backend, Supabase, the MCP server, the map's layout, d3 code, zoom, labels and overlays, the homepage sections (PR 2), the Timeline rows (PR 3), the entity page body (PR 4), the login page.

### Prompt

```
Implement PR 1 ("ui/fonts-and-nav") from docs/design/ai-first-redesign/handoff.md in the repo regedo00/dlt-finance. Read docs/design/ai-first-redesign/README.md first.

- Create a new branch from current master named ui/fonts-and-nav. Do not commit to master. Open one pull request for this change only. Do not merge.
- Follow the spec exactly. Images: docs/design/ai-first-redesign/images/pr1-*. The spec wins over the images.
- Use existing shadcn/ui components, the tokens in app/globals.css and lucide-react. No new npm dependencies.
- No backend, Supabase, RLS, Server Action or MCP server changes.
- In components/network-map.tsx change only the panel entity name classes. Keep d3 and everything else.
- Run `npx tsc --noEmit` and `npm test`. Fix what you break.
- In the PR body: a short plan, the change, screenshots at 1440 px and 390 px of /, /map (entity selected) and /about, and what you checked.
```

---

# PR 2: `ui/homepage-ai-first`

# HANDOFF SPEC

## Goal
The homepage leads with the AI connection. A newcomer reads a short primer on DLT and tokenization, then learns how to connect their AI, then sees recent changes and the live database map. The Supported by section stays hidden, as it is on master today.

## Route and files to touch
- Route(s): `/`
- Existing files to change:
  - `app/(public)/page.tsx`: section order, hero copy and buttons, new Basics section.
  - `components/home-mcp.tsx`: kicker only (content stays).
  - `components/home-timeline-preview.tsx`: kicker, 8 rows, uses the compact row from PR 3.
  - `components/home-map-section.tsx`: kicker "04 — The database", lede, theme chips placed above the map window.
  - `components/theme-shortcuts.tsx`: label "Start from a theme →", 7 chips plus "All {n} themes".
  - `components/contour-art.tsx`: the six labelled dots.
  - `messages/en.json`: copy below.
- New files: `components/home-basics.tsx` (server component, static copy from `messages`).

## Components used
- Existing: `ContourArt`, `HomeMcp`, `McpCopyButton` (`components/mcp-copy-button.tsx`), `HomeTimelinePreview`, `HomeMapSection`, `MapWindowBar`, `NetworkMap` (variant embedded), `ThemeShortcuts`, `ThemeChip`, `ScrollToMap`, `Empty`.
- New shadcn/ui components to add: None.
- New npm dependencies: None.

## States
- Default: sections in this order, each with a 1.5 px ink top border as today:
  1. **Hero** (no kicker): h1 `DLT *in Europe*` (unchanged, serif). Subtitle in **Geist** medium, `text-[clamp(19px,1.7vw,24px)]`, not italic. Lede (14 px, `--ink-soft`). Buttons: filled "Connect your AI · free →" to `#mcp`, outline "Explore the database" to `#map`. A small line under the buttons: "Works with Claude, ChatGPT, Gemini and Cursor. No sign-up, no key." Three stats (serif figures, unchanged). Contour figure on the right.
  2. **01 — The basics**: h2 serif "What are DLT and *tokenization?*", side note "A short primer before you explore.", then a `<dl>` of three rows (mono label column, Geist body).
  3. **02 — Connect AI · Free**: today's `HomeMcp` content, unchanged except the kicker.
  4. **03 — The timeline**: h2 "What changed, *and when.*", lede, 8 newest rows (compact, open in place, first row closed by default), "Showing 8 of {total} approved claims", outline button "See the full timeline →" to `/timeline`.
  5. **04 — The database**: h2 "Who regulates, builds and settles what.", lede, "Start from a theme →" chips, then the map window bar and the embedded map, exactly as live.
  - **Supported by stays hidden.** Keep the `HomeSupporters` import commented out in `app/(public)/page.tsx`, as on master (PR #158). Do not render it, and do not change `components/home-supporters.tsx`.
- Empty: timeline preview with no rows uses today's `Empty` with `home.timelineEmpty`. Map with no data: today's empty graph state.
- Loading: `app/(public)/loading.tsx` (`PageLoading`) as today.
- Error: the page throws today if the map or timeline fails to load. Keep that.
- Contour figure: six dots with a mono bordered label each: DLT Pilot Regime, ECB / Eurosystem, Pontes, European Commission, ESMA, Consob (IT). These are labels on decorative art, not links, and the figure keeps `aria-hidden` (see `images/pr2-home-desktop.png`). Label colours use the matching `--c-*` kind tokens, not new colours.

## Responsive behaviour
- Desktop: hero stays a two-column grid `lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)]`. Basics `<dl>` rows use `sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]`. Connect AI keeps today's layout.
- 390px: everything stacks into one column. The contour figure (top-right image) stays hidden on phones, as it is today (`hidden md:block` in `components/contour-art.tsx`). Do not change that class. Theme chips wrap. Timeline rows: see PR 3. The Connect AI tabs scroll sideways if they do not fit.
- No new breakpoints.

## Data fields
- Stats: `map.graph.nodes.length`, `map.graph.links.length`, `countriesInvolved(...)`. Real values only.
- Timeline preview: `allThroughToday.slice(0, 8)` (today it is 4). Total for "Showing 8 of {total}": `allThroughToday.length`.
- Theme chips: `topThemes(map.graph, 7)`, and "All {n} themes" where n is the number of themes in the graph. Links keep the existing `?theme=` behaviour.
- New and changed copy in `messages/en.json` (`home`):
  - `tagline`: "Everything related to DLT finance and tokenization. Built for your AI tools. Updated weekly. Open source."
  - `lede`: "Ask your AI about the European DLT ecosystem and get answers from a structured database, updated weekly from web research and checked by a person. Or explore it yourself through an interactive map and a timeline."
  - `mcpCta`: "Connect your AI · free →"; `exploreMap`: "Explore the database"
  - `worksWith` (new): "Works with Claude, ChatGPT, Gemini and Cursor. No sign-up, no key."
  - `basicsKicker` (new) "01 — The basics"; `basicsHeading` "What are DLT and"; `basicsHeadingEmphasis` "tokenization?"; `basicsNote` "A short primer before you explore."; `basicsItems` (new array of `{label, body}`):
    - DLT: "Distributed ledger technology is a shared record kept in step by several organisations. Each holds a copy and changes follow agreed rules, so no single party controls the record. Blockchain is one kind of DLT."
    - Tokenization: "Tokenization records an asset, such as a bond, a fund share or money, as a token on a ledger. The asset can then be issued, transferred and settled on that ledger, often faster than through today's chain of intermediaries."
    - The rules in Europe: "Laws such as the DLT Pilot Regime and MiCA decide who may run these ledgers and issue tokens. Regulators, central banks and market operators are moving at the same time, which is why EU-DLT tracks who regulates, builds and settles what."
    - **This copy is a draft until Edoardo approves it.** Do not show the "Draft copy" tag from the mockup.
  - `mcpKicker` "02 — Connect AI · Free"; `timelineKicker` "03 — The timeline"; `mapKicker` "04 — The database". Leave `supportersKicker` and the other supporters keys as they are
  - `timelineLede` "Every new item, newest first. Filter by theme or entity, with the same links as the map."; `timelineShowing` "Showing {shown} of {total} approved claims"; `timelineAll` "See the full timeline →"
  - `mapLede` "Explore it right here: pick an entity to see every linked entity around it, with the legal state and the source behind each one."; `themesStart` "Start from a theme →"; `themesAll` "All {count} themes"
- Remove home keys that are no longer used (but keep every `supporters*` key, the hidden section still uses them), and update any test that reads them.

## Accessibility
- One h1 per page. Section titles are h2. Basics uses `<dl>`, `<dt>`, `<dd>`.
- `#mcp`, `#timeline` and `#map` anchors keep `scroll-mt-4`. The hero buttons are links.
- The contour art stays decorative (`aria-hidden`). Its labels are not read out.
- `ScrollToMap` behaviour with `?entity=` / `?theme=` must still work.

## Acceptance criteria
- [ ] Section order and kickers match `images/pr2-home-desktop.png`: Hero, 01 The basics, 02 Connect AI, 03 The timeline, 04 The database. There is no Supported by section.
- [ ] Only the h1, the h2s and the three stats are in Instrument Serif. The subtitle is Geist and not italic.
- [ ] "Connect your AI · free →" scrolls to the Connect AI section. "Explore the database" scrolls to the map.
- [ ] The timeline preview shows 8 rows, each opens in place, and "See the full timeline →" goes to `/timeline`.
- [ ] Theme chips sit above the map and open the map filtered by that theme.
- [ ] The embedded map is identical to live (Full screen, +, −, Fit, search, filters).
- [ ] At 390 px nothing overflows sideways and the top-right contour image is not shown; compare with `images/pr2-home-390.png`.
- [ ] `/?entity=<id>` still scrolls to and selects that entity.

## Out of scope
The Supported by section (stays hidden) and `components/home-supporters.tsx`, `lib/supporters.ts`, the contour figure's visibility on phones, the map component and d3 code, the Connect AI setup steps, the MCP server, `lib/seo.ts` metadata (unless a test needs the new tagline), backend, other pages.

### Prompt

```
Implement PR 2 ("ui/homepage-ai-first") from docs/design/ai-first-redesign/handoff.md in the repo regedo00/dlt-finance. Read docs/design/ai-first-redesign/README.md first. PR 1 is already merged.

- Create a new branch from current master named ui/homepage-ai-first. Do not commit to master. Open one pull request for this change only. Do not merge.
- Follow the spec exactly. Images: docs/design/ai-first-redesign/images/pr2-*. The spec wins over the images. Keep the Supported by section hidden and keep the top-right contour image hidden on phones.
- Use existing shadcn/ui components, the tokens in app/globals.css and lucide-react. No new npm dependencies.
- No backend, Supabase, RLS, Server Action or MCP server changes. Keep the map on d3 and unchanged.
- Run `npx tsc --noEmit` and `npm test`. Fix what you break.
- In the PR body: a short plan, the change, full-page screenshots of / at 1440 px and 390 px, and what you checked.
```

---

# PR 3: `ui/timeline-compact`

# HANDOFF SPEC

## Goal
On `/timeline` (and the homepage preview), each claim is one short line that a reader can scan. Selecting a row opens it in place to show the full text, every theme, the source and the links.

## Route and files to touch
- Route(s): `/timeline`, and the preview on `/`.
- Existing files to change:
  - `components/timeline-claim-row.tsx`: compact row + expanded panel.
  - `components/timeline-table.tsx`: column header row on desktop, year heading.
  - `components/home-timeline-preview.tsx`: reuse the same row.
  - `app/(public)/timeline/page.tsx`: only if the header layout needs it (h1 stays serif).
  - `messages/en.json` (`timeline`): new keys below.
- New files: `components/timeline-row-toggle.tsx` (small client component that holds the open state; the row content stays server-rendered and is passed in as children).

## Components used
- Existing: `TimelineTable`, `TimelineClaimRow`, `TimelineHeadline`, `ThemeChip`, `TimelineFilters`, `TimelineLoadMore`, `Empty`, lucide `Plus` / `Minus` (or `ChevronDown`).
- New shadcn/ui components to add: None.
- New npm dependencies: None.

## States
- Collapsed (default): one line per claim, desktop columns: Date (mono) · What happened (headline, one line, truncated) · Entities ("From → To", one line, truncated) · Themes (first theme chip + "+n") · Source (first source short id) · a toggle icon. See `images/pr3-timeline-desktop-collapsed.png`.
- Expanded: the row stays in place; below it a panel indented to the "What happened" column shows: the headline in full (not truncated, not repeated), the body, all theme chips, and links "Read source ↗" (first source, new tab), "Show on map →" (`/map?entity=<mapEntityId>`), "Open {from name} →" (`/entity/<from id>`). Several rows may be open at once. See `images/pr3-timeline-desktop-expanded.png`.
- Empty and no results: today's `Empty` with `timeline.empty` / `timeline.emptyFiltered` and "Clear filters". The serif `EmptyTitle` there becomes Geist (`font-sans text-xl font-semibold`) under the font rule.
- Loading: `PageLoading`. Load more: unchanged ("Load more ({remaining} remaining)").
- Year heading: stays serif, large, and sticky on `lg` as today.

## Responsive behaviour
- Desktop (`lg`): the column grid above, one line per row, column header row in mono caps.
- 390px: each row is two short lines: date (mono) on the first line, headline (two lines max, `line-clamp-2`) on the second, toggle at the right. Entities, themes and source move into the expanded panel. The panel has no left indent. See `images/pr3-timeline-390-*.png`.
- No new breakpoints.

## Data fields
`TimelineRow` fields only: `dateRaw` (via `formatTimelineDate`), `headline`, `body`, `from`, `to`, `themes`, `sources`, `mapEntityId`. Hide the body if it is empty. No new fields.
New copy (`timeline`): `openRow` "Show details", `closeRow` "Hide details", `readSource` "Read source ↗", `openEntity` "Open {name} →". Reuse `showOnMap`.

## Accessibility
- The toggle is a `<button>` with `aria-expanded` and `aria-controls` pointing to the panel id. Its accessible name is "Show details" / "Hide details" plus the headline (for example with `aria-describedby`).
- The whole row can be clicked, but the button is the single tab stop for each row. Links inside the panel are only in the tab order when the panel is open.
- Truncated text has the full text in the expanded panel, so nothing is lost. Do not rely on a `title` tooltip alone.
- Visible focus with `focus-visible:outline-ring`. The open/close does not animate if `prefers-reduced-motion` is set.

## Acceptance criteria
- [ ] At 1440 px, 8 collapsed rows fit on one screen under the filter bar (compare with the collapsed image).
- [ ] Selecting a row opens it in place; selecting again closes it; Tab + Enter/Space does the same.
- [ ] The open panel does not repeat the headline.
- [ ] "Read source ↗", "Show on map →" and "Open … →" go to the right places.
- [ ] Theme and entity filters, URL params and "Load more" still work.
- [ ] At 390 px no row overflows sideways.
- [ ] The homepage preview uses the same row.

## Out of scope
The filters' behaviour, `lib/timeline-*.ts` logic, page size, backend, the map, other pages.

### Prompt

```
Implement PR 3 ("ui/timeline-compact") from docs/design/ai-first-redesign/handoff.md in the repo regedo00/dlt-finance. Read docs/design/ai-first-redesign/README.md first.

- Create a new branch from current master named ui/timeline-compact. Do not commit to master. Open one pull request for this change only. Do not merge.
- Follow the spec exactly. Images: docs/design/ai-first-redesign/images/pr3-*. The spec wins over the images.
- Keep row content server-rendered; only the open/close state goes in a small client component.
- Use existing shadcn/ui components, the tokens in app/globals.css and lucide-react. No new npm dependencies.
- No backend, Supabase, RLS or Server Action changes. Do not change lib/timeline-*.ts logic.
- Run `npx tsc --noEmit` and `npm test`. Fix what you break.
- In the PR body: a short plan, the change, screenshots of /timeline collapsed and with one row open at 1440 px and 390 px, and what you checked.
```

---

# PR 4: `ui/entity-page`

# HANDOFF SPEC

## Goal
On `/entity/[id]`, a reader sees at a glance how much is known (links, sources, latest update), reads the newest links first, can filter them by legal state, and can jump to the map, the timeline or their own AI.

## Route and files to touch
- Route(s): `/entity/[id]`
- Existing files to change:
  - `app/entity/[id]/page.tsx`: layout, header, summary, links list, sources, side column.
  - `components/entity-themes-section.tsx`: show the themes as chips inline in the header (no separate section title).
  - `messages/en.json` (`entity`): new keys below.
- New files:
  - `components/entity-links-list.tsx` (client): legal-state filter, newest/oldest order, "Show n more".
  - `components/entity-ask-ai.tsx` (client): the "Ask your AI" box with a copy button (reuse the pattern in `components/mcp-copy-button.tsx`).

## Components used
- Existing: `PublicShell`, `ThemeChip`, `McpCopyButton` pattern, `Empty`, lucide icons. Helpers: `orderedLinks`, `linkDate`, `formatTimelineDate`, `legalStateLabel`, `kindLabel`, `kindColor`, `entityMetaLine`.
- New shadcn/ui components to add: None.
- New npm dependencies: None.

## States
- Default (see `images/pr4-entity-desktop.png`):
  - **Header**: "← Back to the map"; kicker (kind dot, kind, meta line in mono); h1 serif (unchanged); description at 17 px Geist; aliases on one line "Also known as …" showing the first four and a "+n more" button that reveals the rest; theme chips.
  - **Summary** (right of the header on desktop): three figures in serif at 24–40 px, one line each, no wrapping: number of links, number of sources, latest update (newest `linkDate` among links and notes, formatted with `formatTimelineDate`).
  - **Main column**: h2 serif "Links" with the count; legal-state filter buttons "All" + one per legal state that appears in this entity's links (labels from `legalStateLabel`, in the order proposal, adopted, in force, applicable, guidance, repealed); "Newest first · Show oldest first" toggle; links grouped under year headings (mono); each link: date (mono), direction arrow, linked entity (link to its page), relation, legal state as a small grey tag, body (hidden when it is the same text as the relation), source chip(s). First 8 shown, then "Show {n} more links". Then Notes (if any) in the same style, then "Sources · {n} documents", collapsed, with "show all".
  - **Side column** (sticky on `lg`): outline buttons "Show on map →" (`/map?entity=<id>`) and "See it on the timeline →" (`/timeline?entity=<id>`); dark box "Ask your AI" with the heading "Ask about {name} in Claude, ChatGPT or Gemini.", one example question in a bordered box, buttons "Copy question" and "Connect AI →" (`/#mcp`); a small note "Every link is an approved claim, checked by a person against its source. Not legal advice."
- Filtered (see `images/pr4-entity-desktop-filter-guidance.png`): only links in that legal state; the count next to "Links" stays the total; "Show more" counts within the filter.
- No results for a filter: cannot happen, because only states that exist are shown as buttons.
- Empty: no links → today's `entity.noLink` text in place of the list, no filter buttons. No sources → `entity.noSources`.
- Not found: today's `notFound()`.
- Loading: `PageLoading` if the route has a `loading.tsx` (add one only if the other public routes have one).

## Responsive behaviour
- Desktop (`lg`): header row `lg:grid-cols-[minmax(0,1fr)_auto]` (summary on the right); body `lg:grid-cols-[minmax(0,1fr)_22rem]` with a 1.5 px ink rule between the columns; side column `lg:sticky lg:top-4 lg:self-start`.
- 390px: one column. Order: header, summary (three figures in one row), **side column (map, timeline, Ask your AI) before the links** (`order-first` on the side column below `lg`), then links. Filter buttons wrap. Link rows stack the date above the text. See `images/pr4-entity-390.png`.
- No new breakpoints.

## Data fields
- Node: `name`, `kind`, `description`, `aliases`, themes, `entityMetaLine(node)`.
- Links (`page.links`): `id`, `direction`, `other` (`id`, `name`), `relation`, `legalState`, `body`, `sources`, dates via `linkDate`. Notes (`page.notes`) the same without `other`. Sources: `page.sources`.
- Order: newest first is the reverse of `orderedLinks`; "Show oldest first" uses `orderedLinks` as today. Undated links go last in both orders.
- Ask-your-AI question: `"What changed for {name} in {year of latest update}, and who is authorised under it?"` is the EXAMPLE used in the mockup for a regulation. For other kinds use the general form `"What is {name}, and what changed for it in {year}?"`. This is fixed copy built from the name and year, not AI output.
- New copy (`entity`): `summaryLinks` "links", `summarySources` "sources", `summaryLatest` "latest update", `filterAll` "All", `newestFirst` "Newest first", `showOldest` "Show oldest first", `showNewest` "Show newest first", `showMore` "Show {count} more links", `sourcesDocs` "{count} documents", `showAll` "show all", `moreAliases` "+{count} more", `timeline` "See it on the timeline →", `askKicker` "Ask your AI", `askHeading` "Ask about {name} in Claude, ChatGPT or Gemini.", `askCopy` "Copy question", `askCopied` "Copied", `askConnect` "Connect AI →", `askNote` "Every link is an approved claim, checked by a person against its source. Not legal advice.". Keep the existing keys that are still used.

## Accessibility
- Filter buttons are a group (`role="group"`, `aria-label` "Filter links by legal state") with `aria-pressed` on each button.
- When the filter or order changes, announce the result count once in a polite `aria-live` region ("12 links"). Do not re-announce the whole list.
- "Show more" moves focus to the first newly shown link.
- The copy button announces "Copied" through `aria-live`, as `McpCopyButton` does.
- Legal state is shown as text, never by colour alone.
- Year headings are h3 under the "Links" h2.

## Acceptance criteria
- [ ] Header, summary and two columns match `images/pr4-entity-desktop.png` at 1440 px, with real data.
- [ ] The latest update date fits on one line.
- [ ] Links are newest first; "Show oldest first" reverses them.
- [ ] Each legal-state button shows only those links; "All" shows them all; only states present appear.
- [ ] "Show on map →", "See it on the timeline →" and "Connect AI →" go to the right places; "Copy question" copies the text.
- [ ] At 390 px the side column comes before the links and nothing overflows (`images/pr4-entity-390.png`).
- [ ] An entity with no links and no sources still renders without errors.
- [ ] JSON-LD (`entityJsonLd`) and the page metadata are unchanged.

## Out of scope
Backend, Supabase, `lib/load-*.ts`, the MCP server, SEO metadata, the map, the Timeline page, admin entity pages.

### Prompt

```
Implement PR 4 ("ui/entity-page") from docs/design/ai-first-redesign/handoff.md in the repo regedo00/dlt-finance. Read docs/design/ai-first-redesign/README.md first.

- Create a new branch from current master named ui/entity-page. Do not commit to master. Open one pull request for this change only. Do not merge.
- Follow the spec exactly. Images: docs/design/ai-first-redesign/images/pr4-*. The spec wins over the images; the data in them is EXAMPLE.
- The filter and "show more" work on data the page already loads. No new queries.
- Use existing shadcn/ui components, the tokens in app/globals.css and lucide-react. No new npm dependencies.
- No backend, Supabase, RLS or Server Action changes.
- Run `npx tsc --noEmit` and `npm test`. Fix what you break.
- In the PR body: a short plan, the change, screenshots of one entity page at 1440 px and 390 px (default and filtered), and what you checked.
```
