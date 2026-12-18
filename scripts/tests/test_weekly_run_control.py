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
from search_mapper import HitPlan, QueryPlan  # noqa: E402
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
        # The counts are planned, not written, and the report says so next to dry_run.
        self.assertEqual(report["counts_note"], weekly_search.DRY_RUN_COUNTS_NOTE)
        keys = list(report)
        self.assertEqual(keys[keys.index("dry_run") + 1], "counts_note")
        self.assertTrue(report["queries"])
        for summary in report["queries"]:
            with self.subTest(query=summary["query_name"]):
                self.assertEqual(summary["counts_note"], weekly_search.DRY_RUN_COUNTS_NOTE)
                self.assertIn("inserted_count", summary)

    def test_non_dry_run_report_has_no_counts_note(self) -> None:
        def fake_psql(database_url: str, sql: str) -> str:
            if "theme_runs" in sql:
                return json.dumps({"theme_runs": 0, "inserted": 0})
            if "json_build_object" in sql:
                return json.dumps({"after_date": "2026-11-10", "sources": [], "languages": []})
            return ""

        def fake_search(spec, after_date, out_path):
            attempt = out_path.parent / f"{out_path.name}.attempt0"
            attempt.write_text('{"results": []}', encoding="utf-8")
            return 0, "", 1, attempt

        env = {
            "PARALLEL_API_KEY": "test-key",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
            "WEEKLY_THEMES": "mica",
        }
        buf = StringIO()
        with patch.dict(os.environ, env, clear=False):
            os.environ.pop("WEEKLY_DRY_RUN", None)
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", fake_psql),
                patch.object(weekly_search, "_run_search", fake_search),
                patch.object(weekly_search, "_categorize_pending", lambda *a, **k: {"sources": []}),
            ):
                with redirect_stdout(buf):
                    weekly_search.main()
        out = buf.getvalue()
        report = json.loads(out[out.index("{") :])
        self.assertIs(report["dry_run"], False)
        self.assertEqual(
            list(report),
            [
                "queries",
                "categorization",
                "spend",
                "selected_themes",
                "batch",
                "dry_run",
                "after_date_override",
                "fetch_retries",
                "insert_cap",
            ],
        )
        self.assertEqual(
            list(report["queries"][0]),
            [
                "query_name",
                "outcome",
                "exit_code",
                "result_count",
                "inserted_count",
                "deduped_count",
                "held_count",
                "dropped_count",
                "search_after_date",
            ],
        )

    def test_plan_summary_dry_run_adds_only_counts_note(self) -> None:
        def hit(url: str, disposition: str, drop_reason: str | None = None) -> HitPlan:
            return HitPlan(
                title="t",
                url=url,
                publish_date=None,
                disposition=disposition,
                source_id=None,
                drop_reason=drop_reason,
            )

        plan = QueryPlan(
            query_name="mica",
            outcome="ok",
            error=None,
            warnings=None,
            result_count=4,
            exit_code=0,
            hits=(
                hit("https://www.esma.europa.eu/a", "inserted"),
                hit("https://www.esma.europa.eu/b", "deduped"),
                hit("https://www.esma.europa.eu/c", "held"),
                hit("https://www.esma.europa.eu/d", "dropped", "domain"),
            ),
            inserts=(),
            updates=(),
        )
        kwargs = {
            "wrote": True,
            "exit_code": 0,
            "write_error": None,
            "search_after_date": "2026-11-10",
        }
        before = [
            ("query_name", "mica"),
            ("outcome", "ok"),
            ("exit_code", 0),
            ("result_count", 4),
            ("inserted_count", 1),
            ("deduped_count", 1),
            ("held_count", 1),
            ("dropped_count", 1),
            ("search_after_date", "2026-11-10"),
            ("dropped_reasons", {"domain": 1}),
            (
                "dropped_urls",
                [{"url": "https://www.esma.europa.eu/d", "title": "t", "reason": "domain"}],
            ),
        ]

        live = weekly_search._plan_summary(plan, **kwargs)
        self.assertEqual(list(live.items()), before)
        self.assertEqual(list(weekly_search._plan_summary(plan, **kwargs, dry_run=False).items()), before)

        planned = weekly_search._plan_summary(plan, **kwargs, dry_run=True)
        expected = list(before)
        expected.insert(8, ("counts_note", weekly_search.DRY_RUN_COUNTS_NOTE))
        self.assertEqual(list(planned.items()), expected)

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