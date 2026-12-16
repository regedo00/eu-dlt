@AGENTS.md

## Claude Code only

- Use plan mode for any change that touches more than one file, and get the plan approved before editing.
- Run the commands in AGENTS.md → Commands before opening a PR, and put the results in the PR body.
- `.claude/settings.json` is shared and holds permissions only. Do not add hooks, MCP servers or env values to it.
- Personal overrides go in `CLAUDE.local.md` or `.claude/settings.local.json`. Both are gitignored.
