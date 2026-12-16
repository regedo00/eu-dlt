#!/usr/bin/env python3
"""Draft claims for uncategorized English sources.

Hand-started from GitHub Actions. This does not run the weekly searches,
does not insert a source, and does not approve. Each source gets 1 to 3 drafts, written the
same way weekly categorization writes one: Parallel Task at processor base,
core only when a required field is missing, never above core, and no second
model. The relation is the same document-level verb phrase the hot-article
fill uses. claims.body is the two-or-three sentence abstract of the document
as a whole. The claim_key is categorize-{source uuid}. review_status stays
draft. last_verified_at stays null. A republication class is not written.
A re-run does not insert a second draft.

A candidate is an English map row: a sources row, not a language page, with
review_status draft and no claim at all, including no categorize-{source
uuid} key. Every other row is skipped.

INGEST_DATABASE_URL is the same session-pooler secret weekly search uses.
The URL does not include ?sslmode=. psql gets sslmode=require for a pooler
host from the same connection helper weekly search uses. The password stays
in libpq's environment. The session switches to the ingest role.
PARALLEL_API_KEY stays in the environment and is sent only as the Task API
header.

    INGEST_DATABASE_URL=postgres://... PARALLEL_API_KEY=... python3 scripts/categorize_uncategorized.py
"""

from __future__ import annotations

import json

from categorize import (
    TaskHttpClient,
    _redact,
    categorize_uncategorized_rows,
    cli_task_accepts_json_schema,
    load_uncategorized_sql,
    probe_task_help,
    rows_from_payload,
)
from weekly_search import _assert_ingest_role, _require_env, _run_psql


def outcome_lines(summary: dict) -> list[str]:
    return [
        f"drafted {int(summary['drafted'])}",
        f"skipped {int(summary['skipped'])}",
    ]


def _failed(message: str) -> dict:
    return {
        "drafted": 0,
        "skipped": 0,
        "errors": 1,
        "transport": "http",
        "sources": [],
        "error": message,
    }


def execute(database_url: str) -> dict:
    help_text = probe_task_help()
    schema_cli = cli_task_accepts_json_schema(help_text)
    try:
        raw = _run_psql(database_url, load_uncategorized_sql()).strip()
        payload = json.loads(raw)
    except (RuntimeError, json.JSONDecodeError, OSError) as error:
        summary = _failed(_redact(str(error))[:500])
        summary["task_schema_cli"] = schema_cli
        return summary
    parsed = rows_from_payload(payload)
    if parsed is None:
        summary = _failed("categorization-state")
        summary["task_schema_cli"] = schema_cli
        return summary
    rows, entities = parsed
    summary = categorize_uncategorized_rows(
        rows,
        entities=entities,
        complete=TaskHttpClient().complete,
        run_sql=lambda sql: _run_psql(database_url, sql),
    )
    summary["task_schema_cli"] = schema_cli
    return summary


def finish(summary: dict) -> int:
    lines = outcome_lines(summary)
    if summary.get("errors"):
        lines.append(f"errors {int(summary['errors'])}")
    print("\n".join(lines))
    print(json.dumps(summary, indent=2))
    if summary.get("error") or summary.get("errors"):
        return 1
    return 0


def main() -> int:
    _require_env("PARALLEL_API_KEY")
    database_url = _require_env("INGEST_DATABASE_URL")
    try:
        _assert_ingest_role(database_url)
        summary = execute(database_url)
    except (RuntimeError, ValueError, OSError) as error:
        return finish(_failed(_redact(str(error))[:500]))
    return finish(summary)


if __name__ == "__main__":
    raise SystemExit(main())
