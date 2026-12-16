#!/usr/bin/env python3
"""Weekly run control: theme selection, dry run, enabled catalog."""

from __future__ import annotations

import json
import os
import sys
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from categorize import TaskHttpClient  # noqa: E402
from theme_config import KNOWN_THEMES, load_theme_config  # noqa: E402
import weekly_search  # noqa: E402
from tests.github_event_isolation import (  # noqa: E402
    pop_github_event_env,
    restore_github_event_env,
)

_SAVED_GITHUB_EVENT: dict[str, str] = {}


def setUpModule() -> None:
    global _SAVED_GITHUB_EVENT
    _SAVED_GITHUB_EVENT = pop_github_event_env()


def tearDownModule() -> None:
    restore_github_event_env(_SAVED_GITHUB_EVENT)


class WeeklyRunControlTest(unittest.TestCase):
    def test_weekly_themes_env_selects_in_config_order(self) -> None:
        config = load_theme_config()
        picked = config.themes_for_weekly_run("misp,pilot-regime,crypto-assets")
        self.assertEqual(
            [theme.slug for theme in picked],
            ["pilot-regime", "misp", "crypto-assets"],
        )

    def test_unknown_theme_slug_stops_before_search(self) -> None:
        searches: list[str] = []

        def fake_search(spec, after_date, out_path):
            searches.append(spec.name)
            return 0, "", 1, None

        env = {
            "PARALLEL_API_KEY": "test-key",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
            "WEEKLY_THEMES": "mica,not-a-real-theme",
        }
        buf = StringIO()
        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", lambda *a, **k: json.dumps({"theme_runs": 0, "inserted": 0})),
                patch.object(weekly_search, "_run_search", fake_search),
            ):
                with redirect_stdout(buf):
                    code = weekly_search.main()
        self.assertEqual(code, 1)
        self.assertEqual(searches, [])
        self.assertIn("unknown theme slug", buf.getvalue())

    def test_dry_run_writes_nothing_and_calls_no_task(self) -> None:
        write_sql: list[str] = []
        task_calls: list[str] = []

        def fake_psql(database_url: str, sql: str) -> str:
            lowered = sql.lower()
            if "insert into" in lowered or "update " in lowered:
                write_sql.append(sql)
            if "theme_runs" in sql:
                return json.dumps({"theme_runs": 0, "inserted": 0})
            if "json_build_object" in sql:
                return json.dumps({"after_date": "2026-11-10", "sources": [], "languages": []})
            return "{}"

        def fake_search(spec, after_date, out_path):
            attempt = out_path.parent / f"{out_path.name}.attempt0"
            attempt.write_text('{"results": []}', encoding="utf-8")
            return 0, "", 1, attempt

        class StubTask(TaskHttpClient):
            def complete(self, processor: str, source) -> dict:  # noqa: ANN001
                task_calls.append(processor)
                return {}

        env = {
            "PARALLEL_API_KEY": "test-key",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
            "WEEKLY_THEMES": "mica",
            "WEEKLY_DRY_RUN": "true",
        }
        buf = StringIO()
        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", fake_psql),
                patch.object(weekly_search, "_run_search", fake_search),
                patch.object(weekly_search, "TaskHttpClient", StubTask),
            ):
                with redirect_stdout(buf):
                    code = weekly_search.main()
        self.assertEqual(code, 0)
        self.assertEqual(write_sql, [])
        self.assertEqual(task_calls, [])
        report = json.loads(buf.getvalue())
        self.assertTrue(report.get("dry_run"))
        self.assertEqual(report.get("selected_themes"), ["mica"])
        self.assertEqual(report["insert_cap"]["scope"], "per job")

    def test_all_24_catalog_themes_enabled_with_queries_and_domains(self) -> None:
        config = load_theme_config()
        slugs = {slug for slug, _label in KNOWN_THEMES}
        self.assertEqual(len(config.themes), 24)
        for theme in config.themes:
            with self.subTest(slug=theme.slug):
                self.assertIn(theme.slug, slugs)
                self.assertTrue(theme.enabled)
                self.assertEqual(len(theme.queries), 3)
                self.assertGreaterEqual(len(theme.include_domains), 1)
                self.assertLessEqual(theme.max_new_sources_per_query, 10)


if __name__ == "__main__":
    unittest.main()