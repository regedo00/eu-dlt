# EU-DLT: `/mcp` page (design handoff)

Design handoff for a new public page, `/mcp`, where people connect EU-DLT to their AI assistant. It is written for lawyers, regulators, business owners and finance people, with the technical reference folded away for developers.

**This folder is documentation only. Nothing here is production code.** The images are screenshots of a design prototype. Build the real page in the app with the repo's own components and tokens.

## What is in this folder

- `handoff.md`: the HANDOFF SPEC, the exact copy, and the prompt to paste into Claude Code.
- `images/`: mockup screenshots.

| Image | Shows |
|---|---|
| `mcp-desktop-light.png` | 1440 px, light, default state (Claude tab, "For developers" closed) |
| `mcp-desktop-dark.png` | 1440 px, dark |
| `mcp-390-light.png` | 390 px, light |
| `mcp-390-dark.png` | 390 px, dark |
| `mcp-desktop-light-tab-developers.png` | 1440 px, "Other apps & developers" tab selected |
| `mcp-desktop-light-developers-open.png` | 1440 px, "For developers" panel open |
| `mcp-390-light-developers-open.png` | 390 px, "For developers" panel open |

The thin "PROTOTYPE · NOT PRODUCTION CODE" line at the top of each image is not part of the page.

## Rules for the coding agent

1. **The spec wins over the images.** If they disagree, follow `handoff.md`.
2. **Plain language.** No technical words outside the "Other apps & developers" tab and the "For developers" panel. The page never says a person checks, reviews or approves facts.
3. **EXAMPLE data.** The four example questions are prompts, not published facts. The counts in the header ("181 entities · 430 links") come from the live data, not from the image.
4. **Use the repo's own parts.** Tokens in `app/globals.css` and `.public-shell`, the fonts already loaded, shadcn/ui components in `components/ui/`, `lucide-react`. No new npm packages.
5. **No backend change.** Nothing in `supabase/`. The MCP server's facts (tools, limits, caching) are copied into the page as static text.
6. Follow `AGENTS.md`: plan first, one PR, run `npm test`, `npx tsc --noEmit` and `npm run build`.

## Open points for Edoardo

- **"Official sources only" is a promise the data does not keep yet.** Remove non-official sources from the public data before this page goes live, or change the copy back.
- **Approval is becoming automatic.** Other copy on the site, and the MCP server's `NOT_LEGAL_ADVICE` text, still say a person approves every claim. They are listed in `handoff.md` and need their own PR.
- **Confirm** the production rate limits (60/min, 2,000/day). The server's defaults are these, but production can override them.
- **Check** the Claude setup steps against the live Claude app.
