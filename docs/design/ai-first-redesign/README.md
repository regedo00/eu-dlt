# EU-DLT: AI-first redesign (design handoff)

Design handoff for the public site. It covers the homepage, About, the map page, the Timeline page and the single entity page. The login page does not change.

**This folder is documentation only. Nothing here is production code.** The images are screenshots of a design prototype. Build the real change in the app, using the repo's own components and tokens.

## What is in this folder

- `handoff.md`: one HANDOFF SPEC for each pull request, plus a short prompt to paste into the coding agent.
- `images/`: mockup screenshots, desktop (1440 px) and phone (390 px).

## Order of the pull requests

Build them one at a time, in this order. Each one is its own branch and its own pull request. Do not merge any of them yourself.

| # | Branch | What it does | Images |
|---|---|---|---|
| 1 | `ui/fonts-and-nav` | Font rule, new nav order with a "Connect AI" pill, "MCP" renamed to "Connect AI", the map panel's entity name in Geist. Touches every public page. | `pr1-map-*`, `pr1-about-*` |
| 2 | `ui/homepage-ai-first` | New homepage order and copy: Hero, The basics, Connect AI, Timeline, The database. Supported by stays hidden. | `pr2-home-*` |
| 3 | `ui/timeline-compact` | Timeline rows become one compact line that opens in place. Same rows on the homepage preview. | `pr3-timeline-*` |
| 4 | `ui/entity-page` | Entity page: summary figures, newest-first links with a legal-state filter, side column with map, timeline and "Ask your AI". | `pr4-entity-*` |

PR 2 and PR 3 both touch `components/home-timeline-preview.tsx`. If PR 3 is built first, PR 2 reuses its row component.

## Rules for the coding agent

1. **The spec wins over the images.** The screenshots show the intended look. If an image and `handoff.md` disagree, follow `handoff.md`.
2. **EXAMPLE data.** Names, dates and counts in the images come from the live site on 15 Dec 2026, so they will differ. Every number on a real page comes from the data, never from the image.
3. **Use the repo's own parts.** Tailwind tokens in `app/globals.css` and `.public-shell`, the existing fonts (`font-display` = Instrument Serif, `font-sans` = Geist, `font-mono` = Geist Mono), shadcn/ui components already in `components/ui/`, and `lucide-react`. No new npm packages.
4. **Plan first.** Before you edit, read the files the spec lists and write a short plan in the pull request body.
5. **The map stays the same.** Keep d3 in `components/network-map.tsx` and `lib/network-layout.ts`. PR 1 changes one font class there. Nothing else on the map changes.
6. **No backend change.** No Supabase, migrations, RLS, Server Actions, MCP server or weekly pipeline changes.
7. Run `npx tsc --noEmit` and `npm test` before you open the pull request.

## Open points for Edoardo

- **"The basics" copy (PR 2)** is still marked as a draft in the mockup. Approve or edit it before PR 2 is merged.
- **Supported by** stays hidden, as on `master` (PR #158). No PR in this handoff shows it again.
- **Top-right contour image** stays hidden on phones, as today.
