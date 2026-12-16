# EU-DLT

DLT in Europe

EU-DLT is a map and timeline of approved claims about DLT and tokenised finance in Europe. Every claim is checked by a person and tied to its source. This is not legal advice.

## Live site

[https://www.eu-dlt.com](https://www.eu-dlt.com)

Pages: [/](https://www.eu-dlt.com/), [/map](https://www.eu-dlt.com/map), [/timeline](https://www.eu-dlt.com/timeline), [/about](https://www.eu-dlt.com/about), and entity pages.

## MCP server

Server name: `eu-dlt`.

Endpoint: `https://vloqxukjxkzetyzjznup.supabase.co/functions/v1/mcp`

Streamable HTTP. No sign-up, no key, read-only. Seven tools: `search_sources`, `get_entity`, `list_timeline`, `get_claim`, `get_claim_provenance`, `search_entities`, `list_themes`. Rate limit: 60 requests a minute and 2000 a day per IP.

Example questions from the home page:

- Which authorities supervise DLT market infrastructures in Italy?
- Which central banks are settling with money on DLT?
- Find all the sources about issuance of DLT-based bonds

### Claude

1. Open Claude on the web or in the desktop app.
2. Go to Connectors and choose Add custom connector.
3. Paste the server address. If it asks for a name, use EU-DLT.
4. If it asks how to sign in, choose No sign-in, then add it.
5. Ask one of the questions above.

It's possible that on a free account you can add only one connector.

### ChatGPT

Add this on chatgpt.com, not in the phone app.

1. On chatgpt.com, go to Plugins.
2. Choose the plus button, then Add custom MCP server.
3. Name it EU-DLT and paste the server address. For authentication, choose No authentication.
4. Read the warning, confirm it, and create the connection.
5. In a chat, type @, choose EU-DLT, and ask one of the questions above.

### Cursor

Cursor and other apps take this file. Paste it into the app's MCP settings. No key is required.

`.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "eu-dlt": {
      "url": "https://vloqxukjxkzetyzjznup.supabase.co/functions/v1/mcp"
    }
  }
}
```

The full reference is [docs/mcp-server.md](docs/mcp-server.md).

## Local development

Node 22. CI sets `node-version` to 22 in [.github/workflows/admin-console.yml](.github/workflows/admin-console.yml).

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Names from [.env.example](.env.example). No values belong in git.

- `NEXT_PUBLIC_SUPABASE_URL` — public. The browser reads it.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — public. The browser reads it.
- `SUPABASE_SECRET_KEY` — server-only. It must never get the `NEXT_PUBLIC_` prefix.
- `PARALLEL_API_KEY` — server-only. It must never get the `NEXT_PUBLIC_` prefix.
- `AI_GATEWAY_API_KEY` — server-only. It must never get the `NEXT_PUBLIC_` prefix.
- `AI_GATEWAY_MODEL` — server-only. It is a model id, and it must never get the `NEXT_PUBLIC_` prefix.

The weekly pipeline also uses `INGEST_DATABASE_URL` (a GitHub Actions secret).

## Tests

- `npm test` runs Node's test runner through `tsx` on `tests/*.test.ts`.
- `npm run build` builds the app.
- SQL tests are in `supabase/tests`. CI runs them from [.github/workflows/admin-console.yml](.github/workflows/admin-console.yml).
- `deno check` for `supabase/functions` is in [.github/workflows/mcp-function.yml](.github/workflows/mcp-function.yml).

## Project structure

- `app/` — App Router: `(public)` pages, the admin console, and `api`.
- `components/` — UI components. shadcn/ui is in `components/ui`.
- `lib/`
- `messages/en.json` — UI copy.
- `supabase/` — migrations, tests, and `functions/mcp`.
- `scripts/` — the weekly search pipeline.
- `tests/`
- `docs/`

## How data gets in

A weekly GitHub Actions search ([.github/workflows/weekly-search.yml](.github/workflows/weekly-search.yml), [scripts/weekly_search.py](scripts/weekly_search.py)) finds new sources and creates drafts. A person reviews drafts in the admin console and approves or rejects them. Only approved claims reach the public site and the MCP server.

See [docs/entity-approval-lifecycle.md](docs/entity-approval-lifecycle.md) and [docs/timeline-data-model.md](docs/timeline-data-model.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

Repository: [https://github.com/regedo00/eu-dlt](https://github.com/regedo00/eu-dlt)

## Creator

Created by Edoardo Reggiani.

## Supporters

Supported by Weltix

## Licences

Code is Apache-2.0 ([LICENSE](LICENSE)). Data is CC BY 4.0 ([DATA.md](DATA.md)).
