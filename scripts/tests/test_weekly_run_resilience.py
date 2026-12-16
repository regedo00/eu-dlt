#!/usr/bin/env python3
"""Weekly job resilience: fetch timeouts, search retry, exit codes, concurrency."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from contextlib import redirect_stderr, redirect_stdout
from dataclasses import replace
from datetime import date
from io import StringIO
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from categorize import (  # noqa: E402
    PROCESSOR_BASE,
    SourceRow,
    TaskRejected,
    apply_drafts,
)
from fetch_m1_sources import FetchFailure, Fetched, fetch_direct  # noqa: E402
from search_mapper import (  # noqa: E402
    FetchResult,
    OutputRead,
    map_query,
    merge_outputs,
    read_output,
    relevance_drop_reason,
    search_spec,
)
from theme_config import load_theme_config  # noqa: E402
import weekly_search  # noqa: E402
from weekly_page_fetch import WeeklyPageFetcher  # noqa: E402
from weekly_search import (  # noqa: E402
    FETCH_TIMEOUT_SECONDS,
    FETCH_UA,
    JOB_DEADLINE_SECONDS,
    _fetch_page,
    _monotonic,
    _run_search,
    _run_theme,
    job_exit_code,
)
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


def _bind_weekly_fetcher(**overrides) -> WeeklyPageFetcher:
    fetcher = WeeklyPageFetcher(
        user_agent=FETCH_UA,
        timeout=FETCH_TIMEOUT_SECONDS,
        job_started=_monotonic(),
        search_deadline_seconds=JOB_DEADLINE_SECONDS,
        sleep=lambda _: None,
        **overrides,
    )
    weekly_search._PAGE_FETCHER = fetcher
    return fetcher

STAMP = "2026-11-17T12:00:00+00:00"
ENGLISH = "https://www.esma.europa.eu/sites/default/files/example.pdf"
_GOOD_CLAIM = {
    "entity_a": {"name": "ESMA", "kind": "EU institution"},
    "entity_b": {"name": "DLT Pilot Regime", "kind": "Regulation"},
    "relation": "reports on",
    "legal_state": "guidance",
    "body": "ESMA published a review of the regime. The report says uptake is limited.",
    "locator": "1 Executive Summary, p. 4",
}


def _good_draft() -> dict:
    return {"source_title": "Tokenisation standards", "claims": [_GOOD_CLAIM]}


class _Response:
    def __init__(self, body: bytes, *, fail_reads: int = 0) -> None:
        self._body = body
        self._fail_reads = fail_reads
        self.headers = {"Content-Encoding": "identity"}

    def read(self) -> bytes:
        if self._fail_reads > 0:
            self._fail_reads -= 1
            raise TimeoutError("The read operation timed out")
        return self._body

    def getcode(self) -> int:
        return 200


class _Opener:
    def __init__(self, response: _Response) -> None:
        self.response = response
        self.calls = 0

    def open(self, request, timeout=None):
        self.calls += 1
        return self.response


class FetchDirectResilienceTest(unittest.TestCase):
    def test_read_timeout_retries_then_raises(self) -> None:
        opener = _Opener(_Response(b"", fail_reads=2))
        sleeps: list[float] = []
        with self.assertRaises(FetchFailure) as ctx:
            fetch_direct(
                "https://example.com/doc",
                user_agent="test",
                opener=opener,
                sleep=sleeps.append,
            )
        self.assertEqual(ctx.exception.reason, "read-timeout")
        self.assertEqual(opener.calls, 2)
        self.assertEqual(sleeps, [2.0])

    def test_os_error_read_maps_to_read_failed(self) -> None:
        class BrokenResponse:
            headers = {"Content-Encoding": "identity"}

            def read(self) -> bytes:
                raise OSError("reset")

            def getcode(self) -> int:
                return 200

        opener = _Opener(BrokenResponse())  # type: ignore[arg-type]
        with self.assertRaises(FetchFailure) as ctx:
            fetch_direct("https://example.com/doc", user_agent="test", opener=opener, sleep=lambda _: None)
        self.assertEqual(ctx.exception.reason, "read-failed")
        self.assertEqual(opener.calls, 1)

    def test_read_timeout_succeeds_on_second_attempt(self) -> None:
        body = b"hello-week"
        opener = _Opener(_Response(body, fail_reads=1))
        fetched = fetch_direct(
            "https://example.com/doc",
            user_agent="test",
            opener=opener,
            sleep=lambda _: None,
        )
        self.assertEqual(fetched.content_hash, hashlib.sha256(body).hexdigest())
        self.assertEqual(opener.calls, 2)


class MapQueryFetchResilienceTest(unittest.TestCase):
    def test_one_timeout_hit_is_held_others_insert(self) -> None:
        urls = [
            "https://www.esma.europa.eu/a",
            "https://www.esma.europa.eu/b",
            "https://www.esma.europa.eu/c",
        ]
        fail_url = urls[1]

        def fetch_page(url: str) -> FetchResult:
            if url == fail_url:
                return FetchResult(ok=False, error="read-timeout")
            return FetchResult(
                ok=True,
                content_hash=hashlib.sha256(url.encode("utf-8")).hexdigest(),
                retrieved_at=STAMP,
            )

        output = OutputRead(
            "ok",
            None,
            tuple(
                {"url": url, "title": "Official page", "publish_date": "2026-11-09"} for url in urls
            ),
            None,
        )
        plan = map_query(
            query_name="mica",
            output=output,
            existing=[],
            fetch_page=fetch_page,
            exit_code=0,
        )
        dispositions = {hit.url: hit.disposition for hit in plan.hits}
        self.assertEqual(dispositions[fail_url], "held")
        self.assertEqual(dispositions[urls[0]], "inserted")
        self.assertEqual(dispositions[urls[2]], "inserted")

    def test_fetch_page_with_stub_opener_held_hit(self) -> None:
        urls = [
            "https://www.esma.europa.eu/held-a",
            "https://www.esma.europa.eu/held-b",
            "https://www.esma.europa.eu/held-c",
        ]
        fail_url = urls[1]

        def selective_fetch(url: str, **kwargs):
            if url == fail_url:
                raise FetchFailure("read-timeout")
            body = b"page-" + url.encode("utf-8")
            return Fetched(body, 200, "direct", STAMP)

        _bind_weekly_fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=selective_fetch):
            plan = map_query(
                query_name="mica",
                output=OutputRead(
                    "ok",
                    None,
                    tuple(
                        {"url": url, "title": "Official page", "publish_date": "2026-11-09"} for url in urls
                    ),
                    None,
                ),
                existing=[],
                fetch_page=_fetch_page,
                exit_code=0,
            )
        dispositions = {hit.url: hit.disposition for hit in plan.hits}
        self.assertEqual(dispositions[fail_url], "held")
        self.assertEqual(dispositions[urls[0]], "inserted")
        self.assertEqual(dispositions[urls[2]], "inserted")


class MergeOutputsDedupTest(unittest.TestCase):
    def test_duplicate_url_counted_once(self) -> None:
        url = "https://www.esma.europa.eu/about-esma/internal-organisation/strategy-and-work-programme"
        first = OutputRead("ok", None, ({"url": url, "title": "A"},), None)
        second = OutputRead("ok", None, ({"url": url, "title": "B"},), None)
        merged = merge_outputs((first, second))
        self.assertEqual(len(merged.results), 1)
        plan = map_query(
            query_name="mica",
            output=merged,
            existing=[],
            fetch_page=lambda url: FetchResult(ok=True, content_hash="a" * 64, retrieved_at=STAMP),
            exit_code=0,
        )
        self.assertEqual(plan.result_count, 1)


class RunSearchRetryTest(unittest.TestCase):
    def test_timeout_timeout_success(self) -> None:
        sleeps: list[float] = []
        outcomes = iter([(5, "timeout"), (5, "timeout"), (0, "")])

        with patch.object(weekly_search, "_run_search_once", side_effect=lambda *a, **k: next(outcomes)):
            code, message, attempts, result_path = _run_search(
                MagicMock(),
                None,
                Path("/tmp/unused.json"),
                sleep=sleeps.append,
            )
        self.assertEqual(code, 0)
        self.assertEqual(attempts, 3)
        self.assertEqual(sleeps, [5.0, 20.0])
        self.assertIsNotNone(result_path)

    def test_invalid_api_key_single_attempt(self) -> None:
        with patch.object(weekly_search, "_run_search_once", return_value=(1, "invalid api key")):
            code, message, attempts, _result_path = _run_search(
                MagicMock(),
                None,
                Path("/tmp/unused.json"),
                sleep=lambda _: None,
            )
        self.assertEqual(attempts, 1)
        self.assertEqual(code, 1)

    def test_three_timeouts_fail(self) -> None:
        with patch.object(
            weekly_search,
            "_run_search_once",
            side_effect=[(5, "timeout"), (5, "timeout"), (5, "timeout")],
        ):
            code, message, attempts, _result_path = _run_search(
                MagicMock(),
                None,
                Path("/tmp/unused.json"),
                sleep=lambda _: None,
            )
        self.assertEqual(attempts, 3)
        self.assertEqual(code, 5)


class RunSearchOutputPathTest(unittest.TestCase):
    def test_retry_after_partial_output_file_succeeds_on_third_attempt(self) -> None:
        theme = load_theme_config().enabled_themes()[0]
        spec = search_spec(theme, theme.queries[0])
        marker_url = "https://www.esma.europa.eu/search-retry-attempt-three"
        call = {"n": 0}

        def fake_run(argv, **kwargs):
            call["n"] += 1
            out_path = Path(argv[argv.index("-o") + 1])
            if call["n"] < 3:
                out_path.write_text('{"partial": true}', encoding="utf-8")
                raise subprocess.TimeoutExpired(cmd=argv, timeout=1)
            out_path.write_text(
                json.dumps(
                    {
                        "results": [
                            {
                                "url": marker_url,
                                "title": "Attempt three",
                                "publish_date": "2026-11-09",
                            }
                        ]
                    }
                ),
                encoding="utf-8",
            )
            return MagicMock(returncode=0, stdout="", stderr="")

        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp) / "search.json"
            code, _message, attempts, result_path = _run_search(
                spec,
                date.fromisoformat("2026-11-10"),
                base,
                sleep=lambda _: None,
                run=fake_run,
            )
            self.assertEqual(code, 0)
            self.assertEqual(attempts, 3)
            self.assertIsNotNone(result_path)
            loaded = read_output(0, result_path)
            self.assertEqual(loaded.results[0]["url"], marker_url)
            self.assertFalse(weekly_search._search_attempt_path(base, 0).exists())
            self.assertFalse(weekly_search._search_attempt_path(base, 1).exists())

    def test_theme_uses_third_attempt_results(self) -> None:
        base_theme = next(t for t in load_theme_config().enabled_themes() if t.slug == "mica")
        theme = replace(base_theme, queries=(base_theme.queries[0],))
        marker_url = "https://www.esma.europa.eu/mica-search-retry-marker"
        call = {"n": 0}

        def fake_run(argv, **kwargs):
            call["n"] += 1
            out_path = Path(argv[argv.index("-o") + 1])
            if call["n"] < 3:
                out_path.write_text('{"partial": true}', encoding="utf-8")
                raise subprocess.TimeoutExpired(cmd=argv, timeout=1)
            out_path.write_text(
                json.dumps(
                    {
                        "results": [
                            {
                                "url": marker_url,
                                "title": "Retry ok",
                                "publish_date": "2026-11-09",
                            }
                        ]
                    }
                ),
                encoding="utf-8",
            )
            return MagicMock(returncode=0, stdout="", stderr="")

        def fake_psql(database_url: str, sql: str) -> str:
            if "json_build_object" in sql:
                return json.dumps({"after_date": None, "sources": [], "languages": []})
            return ""

        with (
            patch.object(weekly_search, "_load_state", return_value=(None, [], [])),
            patch.object(weekly_search, "_run_psql", fake_psql),
            patch.object(weekly_search, "_fetch_page", lambda url: FetchResult(ok=True, content_hash="a" * 64, retrieved_at=STAMP)),
            patch.object(weekly_search.subprocess, "run", fake_run),
            patch("time.sleep", lambda _: None),
        ):
            with tempfile.TemporaryDirectory() as tmp:
                summary, inserted, search_calls, _run_id = _run_theme(
                    "postgres://ingest@localhost/db",
                    theme,
                    Path(tmp),
                    date.fromisoformat("2026-11-10"),
                    80,
                )
        self.assertEqual(summary["outcome"], "ok")
        self.assertEqual(inserted, 1)
        self.assertEqual(search_calls, 3)

    def test_three_search_failures_record_theme_error_and_continue(self) -> None:
        themes = load_theme_config().enabled_themes()[:2]
        config = MagicMock()
        config.enabled_themes.return_value = themes
        config.themes_for_weekly_run.return_value = themes
        config.defaults.weekly_new_sources_cap = 80
        config.defaults.max_new_sources_per_query = 10
        config.defaults.monthly_spend_cap_usd = 40
        config.monitored_query_names.return_value = tuple(t.slug for t in themes)

        def fake_run(argv, **kwargs):
            out_path = Path(argv[argv.index("-o") + 1])
            if themes[0].slug in out_path.name:
                out_path.write_text('{"partial": true}', encoding="utf-8")
                raise subprocess.TimeoutExpired(cmd=argv, timeout=1)
            out_path.write_text('{"results": []}', encoding="utf-8")
            return MagicMock(returncode=0, stdout="", stderr="")

        runs: list[str] = []

        def fake_psql(database_url: str, sql: str) -> str:
            if "theme_runs" in sql:
                return json.dumps({"theme_runs": 0, "inserted": 0})
            if "json_build_object" in sql:
                return json.dumps({"after_date": None, "sources": [], "languages": []})
            if "insert into ingest_runs" in sql:
                for slug in (t.slug for t in themes):
                    if f"'{slug}'" in sql:
                        runs.append(slug)
            return ""

        env = {
            "PARALLEL_API_KEY": "test-key",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
        }
        buf = StringIO()

        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "load_theme_config", return_value=config),
                patch.object(weekly_search, "_run_psql", fake_psql),
                patch.object(weekly_search, "_categorize_pending", lambda *a, **k: {"sources": []}),
                patch.object(weekly_search.subprocess, "run", fake_run),
                patch("time.sleep", lambda _: None),
            ):
                with redirect_stdout(buf):
                    code = weekly_search.main()
        report = json.loads(buf.getvalue()[buf.getvalue().index("{") :])
        outcomes = {row["query_name"]: row["outcome"] for row in report["queries"]}
        self.assertEqual(code, 1)
        self.assertEqual(outcomes[themes[0].slug], "error")
        self.assertEqual(outcomes[themes[1].slug], "empty")
        self.assertEqual(runs.count(themes[0].slug), 1)
        self.assertEqual(runs.count(themes[1].slug), 1)


class FetchPageLoggingTest(unittest.TestCase):
    def test_read_timeout_logs_host_on_stderr(self) -> None:
        def always_timeout(url: str, **kwargs):
            raise FetchFailure("read-timeout")

        _bind_weekly_fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=always_timeout):
            err = StringIO()
            with redirect_stderr(err):
                result = _fetch_page("https://slow.esma.europa.eu/doc?token=secret")
        self.assertFalse(result.ok)
        text = err.getvalue()
        self.assertIn("host=slow.esma.europa.eu", text)
        self.assertIn("read-timeout", text)
        self.assertNotIn("token", text)


class RunThemeMapErrorTest(unittest.TestCase):
    def test_map_query_oserror_persists_error_and_counts_searches(self) -> None:
        theme = load_theme_config().enabled_themes()[0]
        captured: list[str] = []

        def fake_psql(database_url: str, sql: str) -> str:
            captured.append(sql)
            if "json_build_object" in sql:
                return json.dumps({"after_date": None, "sources": [], "languages": []})
            return ""

        def fake_search(spec, after, out_path):
            attempt = out_path.parent / f"{out_path.name}.attempt0"
            attempt.write_text('{"results": []}', encoding="utf-8")
            return 0, "", 1, attempt

        def explode(**kwargs):
            raise OSError("disk")

        with (
            patch.object(weekly_search, "_load_state", return_value=(None, [], [])),
            patch.object(weekly_search, "_run_search", fake_search),
            patch.object(weekly_search, "merge_outputs", return_value=OutputRead("ok", None, (), None)),
            patch.object(weekly_search, "map_query", explode),
            patch.object(weekly_search, "_run_psql", fake_psql),
        ):
            summary, inserted, search_calls, _run_id = _run_theme(
                "postgres://ingest@localhost/db",
                theme,
                Path("/tmp"),
                date.fromisoformat("2026-11-10"),
                80,
            )
        self.assertEqual(summary["outcome"], "error")
        self.assertEqual(search_calls, 3)
        self.assertTrue(any("outcome" in chunk and "error" in chunk for chunk in captured))


class JobExitCodeTest(unittest.TestCase):
    def test_missing_body_warning_exit_zero(self) -> None:
        categorization = {
            "sources": [
                {"source_id": "s1", "outcome": "error", "reason": "missing:body"},
            ]
        }
        code = job_exit_code([{"outcome": "ok"}], categorization)
        self.assertEqual(code, 0)

    def test_theme_error_exit_one(self) -> None:
        code = job_exit_code([{"outcome": "error"}], {"sources": []})
        self.assertEqual(code, 1)

    def test_rejected_row_exit_one(self) -> None:
        categorization = {"sources": [{"outcome": "error", "rejected": True}]}
        code = job_exit_code([{"outcome": "ok"}], categorization)
        self.assertEqual(code, 1)

    def test_top_level_categorization_error_exit_one(self) -> None:
        code = job_exit_code([{"outcome": "ok"}], {"error": "db"})
        self.assertEqual(code, 1)

    def test_run_sql_failure_exit_one(self) -> None:
        categorization = {
            "sources": [
                {"source_id": "s1", "outcome": "error", "error": "database write failed"},
                {"source_id": "s2", "outcome": "drafted"},
            ]
        }
        self.assertEqual(job_exit_code([{"outcome": "ok"}], categorization), 1)

    def test_main_emits_warnings_for_missing_body(self) -> None:
        env = {
            "PARALLEL_API_KEY": "test-key",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
        }

        def fake_psql(database_url: str, sql: str) -> str:
            if "theme_runs" in sql:
                return json.dumps({"theme_runs": 0, "inserted": 0})
            if "json_build_object" in sql:
                return json.dumps({"after_date": None, "sources": [], "languages": []})
            return ""

        categorization = {
            "sources": [{"source_id": "s1", "outcome": "error", "reason": "missing:body"}],
        }
        buf = StringIO()
        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", fake_psql),
                patch.object(
                    weekly_search,
                    "_run_theme",
                    return_value=({"outcome": "ok"}, 0, 3, "11111111-1111-4111-8111-111111111111"),
                ),
                patch.object(weekly_search, "_categorize_pending", lambda *args, **kwargs: categorization),
                patch.object(weekly_search, "load_theme_config", load_theme_config),
            ):
                with redirect_stdout(buf):
                    code = weekly_search.main()
        self.assertEqual(code, 0)
        text = buf.getvalue()
        report = json.loads(text[text.index("{") :])
        self.assertEqual(report["categorization_warnings"]["count"], 1)


class ApplyDraftsConcurrencyTest(unittest.TestCase):
    def test_workers_four_bounded_and_ordered(self) -> None:
        lock = threading.Lock()
        active = 0
        peak = 0
        order: list[str] = []
        sql_order: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            nonlocal active, peak
            if processor != PROCESSOR_BASE:
                return {"source_title": "T", "claims": []}
            with lock:
                active += 1
                peak = max(peak, active)
            try:
                threading.Event().wait(0.05)
                order.append(source.id)
                return _good_draft()
            finally:
                with lock:
                    active -= 1

        sources = [
            SourceRow(id=f"{index:08d}-0000-4000-8000-000000000901", url=ENGLISH, title="A")
            for index in range(8)
        ]
        values = iter(f"{index:08d}-0000-4000-8000-00000000bb{index:02d}" for index in range(1, 40))

        rows = apply_drafts(
            sources,
            entities=[],
            complete=complete,
            run_sql=sql_order.append,
            new_id=lambda: next(values),
            workers=4,
        )
        self.assertGreaterEqual(peak, 2)
        self.assertLessEqual(peak, 4)
        self.assertEqual(
            [row["source_id"] for row in rows if row.get("outcome") == "drafted"],
            [source.id for source in sources],
        )
        self.assertEqual(len(order), 8)
        self.assertEqual(len(sql_order), 8)

    def test_abort_still_stops_with_workers(self) -> None:
        def complete(processor: str, source: SourceRow) -> dict:
            raise TaskRejected("Invalid output schema")

        sources = [
            SourceRow(id=f"{index:08d}-0000-4000-8000-000000000801", url=ENGLISH, title="A")
            for index in range(10)
        ]
        rows = apply_drafts(
            sources,
            entities=[],
            complete=complete,
            run_sql=lambda sql: None,
            workers=4,
        )
        self.assertEqual(rows[3]["reason"], "aborted-repeated-error")

    def test_deadline_skips_remaining(self) -> None:
        clock = {"t": 0.0}
        handled = {"n": 0}

        def complete(processor: str, source: SourceRow) -> dict:
            handled["n"] += 1
            if handled["n"] >= 3:
                clock["t"] = 200.0
            return _good_draft()

        sources = [
            SourceRow(id=f"{index:08d}-0000-4000-8000-000000000701", url=ENGLISH, title="A")
            for index in range(8)
        ]
        values = iter(f"{index:08d}-0000-4000-8000-00000000cc{index:02d}" for index in range(1, 40))

        rows = apply_drafts(
            sources,
            entities=[],
            complete=complete,
            run_sql=lambda sql: None,
            new_id=lambda: next(values),
            workers=1,
            deadline=100.0,
            now=lambda: clock["t"],
        )
        self.assertEqual(len([row for row in rows if row.get("outcome") == "drafted"]), 3)
        deadline_rows = [row for row in rows if row.get("reason") == "deadline"]
        self.assertEqual(len(deadline_rows), 1)
        self.assertEqual(deadline_rows[0]["remaining"], 5)

    def test_deadline_with_workers_cancels_queued_tasks(self) -> None:
        """Deterministic: a four-slot lifetime cap; sources 4+ block until cancel."""
        clock = {"t": 0.0}
        sql_count = {"n": 0}
        sources = [
            SourceRow(id=f"{index:08d}-0000-4000-8000-000000000a01", url=ENGLISH, title="A")
            for index in range(10)
        ]
        index_by_id = {source.id: index for index, source in enumerate(sources)}
        lifetime_task_slots = threading.Semaphore(4)
        api_started: set[str] = set()
        start_lock = threading.Lock()
        stall = {index: threading.Event() for index in range(len(sources))}

        def complete(processor: str, source: SourceRow) -> dict:
            if processor != PROCESSOR_BASE:
                return _good_draft()
            index = index_by_id[source.id]
            lifetime_task_slots.acquire()
            with start_lock:
                api_started.add(source.id)
            if index >= 2:
                stall[index].wait()
            return _good_draft()

        seq = {"n": 0}

        def new_id() -> str:
            seq["n"] += 1
            return f"{seq['n']:08d}-0000-4000-8000-00000000dd{seq['n']:02d}"

        def run_sql(sql: str) -> None:
            sql_count["n"] += 1
            if sql_count["n"] >= 2:
                clock["t"] = 200.0

        rows = apply_drafts(
            sources,
            entities=[],
            complete=complete,
            run_sql=run_sql,
            new_id=new_id,
            workers=4,
            deadline=100.0,
            now=lambda: clock["t"],
        )
        drafted = [row for row in rows if row.get("outcome") == "drafted"]
        self.assertEqual(len(drafted), 2)
        self.assertEqual(sql_count["n"], 2)
        self.assertEqual(drafted[0]["source_id"], sources[0].id)
        self.assertEqual(drafted[1]["source_id"], sources[1].id)
        deadline_rows = [row for row in rows if row.get("reason") == "deadline"]
        self.assertEqual(len(deadline_rows), 1)
        self.assertEqual(deadline_rows[0]["remaining"], 8)
        expected_started = {sources[index].id for index in range(4)}
        self.assertEqual(api_started, expected_started)
        for index in range(4, len(sources)):
            self.assertNotIn(sources[index].id, api_started)
        drafted_ids = {row["source_id"] for row in drafted}
        for index in range(2, len(sources)):
            self.assertNotIn(sources[index].id, drafted_ids)
        for event in stall.values():
            event.set()
        for _ in range(len(sources)):
            lifetime_task_slots.release()


class ApplyDraftsWriteFailureTest(unittest.TestCase):
    def test_run_sql_failure_still_processes_other_sources(self) -> None:
        bad = "00000001-0000-4000-8000-000000000b01"
        written: list[str] = []

        def run_sql(sql: str) -> None:
            if bad in sql:
                raise RuntimeError("database write failed")
            written.append(sql)

        sources = [
            SourceRow(id="00000000-0000-4000-8000-000000000b01", url=ENGLISH, title="A"),
            SourceRow(id=bad, url=ENGLISH, title="B"),
            SourceRow(id="00000002-0000-4000-8000-000000000b01", url=ENGLISH, title="C"),
        ]
        seq = {"n": 0}

        def new_id() -> str:
            seq["n"] += 1
            return f"{seq['n']:08d}-0000-4000-8000-00000000ee{seq['n']:02d}"

        rows = apply_drafts(
            sources,
            entities=[],
            complete=lambda processor, source: _good_draft(),
            run_sql=run_sql,
            new_id=new_id,
        )
        outcomes = {row["source_id"]: row["outcome"] for row in rows if row.get("source_id")}
        self.assertEqual(outcomes["00000000-0000-4000-8000-000000000b01"], "drafted")
        self.assertEqual(outcomes[bad], "error")
        self.assertEqual(outcomes["00000002-0000-4000-8000-000000000b01"], "drafted")
        self.assertEqual(len(written), 2)


class RelevanceReportsHubTest(unittest.TestCase):
    def test_afme_reports_listing_is_hub_page(self) -> None:
        rules = load_theme_config().relevance
        reason = relevance_drop_reason(
            rules,
            "https://www.afme.eu/publications/reports",
            "AFME | Reports",
        )
        self.assertEqual(reason, "hub-page")


if __name__ == "__main__":
    unittest.main()