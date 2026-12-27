#!/usr/bin/env python3
"""Behavioural checks for the 14 Dec 2026 weekly pipeline fixes."""

from __future__ import annotations

import hashlib
import json
import os
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import date, timedelta
from io import StringIO
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
import sys

sys.path.insert(0, str(ROOT / "scripts"))

from categorize import (  # noqa: E402
    TIER_NORMALIZED,
    DraftClaim,
    EntityRef,
    SourceRow,
    _guard_draft_sql,
    apply_entity_alias_seeds,
    categorize_source,
    match_entity,
    match_entity_with_tier,
    render_draft_sql,
)
from fetch_m1_sources import FetchFailure, Fetched  # noqa: E402
from search_mapper import (  # noqa: E402
    FetchResult,
    HitPlan,
    OutputRead,
    QueryPlan,
    _recognised_pref_lang,
    classify_page,
    dedupe_url_key,
    map_query,
    normalize_url,
    run_after_date,
)
from weekly_page_fetch import (  # noqa: E402
    EURLEX_202_BACKOFF_SECONDS,
    EURLEX_202_JOB_URL_BUDGET,
    EURLEX_202_MAX_RETRIES,
    PER_URL_WAIT_CAP_SECONDS,
    WeeklyPageFetcher,
)
import weekly_search  # noqa: E402
from weekly_search import (  # noqa: E402
    FETCH_UA,
    _load_month_spend,
    build_spend_report,
    month_activity_sql,
    spend_stdout_line,
)
from theme_config import load_theme_config  # noqa: E402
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


STAMP = "2026-11-17T12:00:00+00:00"
TODAY = date(2026, 12, 14)
SOURCE_ID = "22222222-2222-4222-8222-222222222222"
CLAIM_IDS = [
    "33333333-3333-4333-8333-333333333333",
    "44444444-4444-4444-8444-444444444444",
    "55555555-5555-4555-8555-555555555555",
]
ENTITY_IDS = [
    "66666666-6666-4666-8666-666666666666",
    "77777777-7777-4777-8777-777777777777",
    "88888888-8888-4888-8888-888888888888",
    "99999999-9999-4999-8999-999999999999",
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
]


def _source() -> SourceRow:
    return SourceRow(
        id=SOURCE_ID,
        url="https://www.esma.europa.eu/sites/default/files/example.pdf",
        title="Tokenisation standards",
    )


def _draft(published_at: str | None, *, relation: str = "reports on") -> DraftClaim:
    return DraftClaim(
        entity_a_name="ESMA",
        entity_a_kind="EU institution",
        entity_b_name="DLT Pilot Regime",
        entity_b_kind="Regulation",
        entity_a_jurisdiction=None,
        entity_b_jurisdiction=None,
        relation=relation,
        legal_state="guidance",
        published_at=published_at,
        adopted_at=None,
        applicable_from=None,
        body="ESMA published a review of the regime. The report says uptake is limited.",
        locator="1 Executive Summary, p. 4",
        source_title="Tokenisation standards",
    )


def _render(drafts: list[DraftClaim], today: date = TODAY) -> str:
    return render_draft_sql(
        _source(),
        drafts,
        claim_ids=CLAIM_IDS[: len(drafts)],
        entity_a_ids=ENTITY_IDS[: len(drafts)],
        entity_b_ids=ENTITY_IDS[len(drafts) : 2 * len(drafts)],
        today=today,
    )


def _source_updates(sql: str) -> list[str]:
    bare = sql.lower()
    updates = []
    rest = bare
    while "update sources" in rest:
        rest = rest.split("update sources", 1)[1]
        updates.append(rest.split(";", 1)[0])
    return updates


class SourceDateSqlTest(unittest.TestCase):
    def test_extracted_date_fills_empty_source_and_leaves_the_claim_date(self) -> None:
        content = {
            "source_title": "Tokenisation standards",
            "claims": [
                {
                    "entity_a": {"name": "ESMA", "kind": "EU institution"},
                    "entity_b": {"name": "DLT Pilot Regime", "kind": "Regulation"},
                    "relation": "reports on",
                    "legal_state": "guidance",
                    "body": "ESMA published a review of the regime. The report says uptake is limited.",
                    "locator": "1 Executive Summary, p. 4",
                    "publication_date": "2024-06-01",
                }
            ],
        }
        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: content,
            new_id=lambda: str(uuid4()),
        )
        sql = result.sql or ""
        self.assertIn("set publication_date = '2024-06-01'", sql)
        self.assertIn("publication_date is null or btrim(publication_date) = ''", sql)
        self.assertIn("review_status = 'draft'", sql)
        self.assertIn("last_verified_at is null", sql)
        self.assertIn("'2024-06-01'::date", sql)
        updates = _source_updates(sql)
        self.assertEqual(len(updates), 3)
        self.assertTrue(any("set title =" in item and "publication_date" not in item.split("where", 1)[0] for item in updates))
        self.assertTrue(any("set publication_date =" in item for item in updates))
        self.assertTrue(any("set publisher =" in item for item in updates))

    def test_where_protects_an_existing_date_and_a_missing_date_skips_the_update(self) -> None:
        dated = _render([_draft("2024-06-01")])
        self.assertIn("publication_date is null or btrim(publication_date) = ''", dated)
        undated = _render([_draft(None)])
        self.assertEqual(len(_source_updates(undated)), 2)
        self.assertNotIn("set publication_date =", undated.lower())
        self.assertIn("set publisher = 'ESMA'", undated)

    def test_invalid_dates_do_not_update_the_source(self) -> None:
        future = date(2026, 12, 20)
        for value in ("20261214", "2026-W50-1", "2026-13-40", "2026-12", future.isoformat()):
            sql = _render([_draft(value)], today=TODAY)
            self.assertNotIn("set publication_date =", sql.lower(), value)
            self.assertEqual(len(_source_updates(sql)), 2, value)

    def test_disagreeing_claim_dates_skip_the_update_and_log(self) -> None:
        drafts = [
            _draft("2024-01-01"),
            _draft("2024-02-02", relation="sets a framework for"),
            _draft(None, relation="monitors"),
        ]
        # The third relation must still be a short verb phrase.
        drafts[2] = _draft("2024-01-01", relation="monitors")
        drafts[1] = _draft("2024-02-02", relation="sets a framework for")
        err = StringIO()
        with redirect_stderr(err):
            sql = _render(drafts)
        self.assertEqual(len(_source_updates(sql)), 2)
        self.assertNotIn("set publication_date =", sql.lower())
        self.assertIn(
            f"source-date-skipped source={SOURCE_ID} reason=claims-disagree",
            err.getvalue(),
        )
        self.assertIn("'2024-01-01'::date", sql)
        self.assertIn("'2024-02-02'::date", sql)

    def test_render_refuses_other_updates(self) -> None:
        sql = _render([_draft("2024-06-01")])
        lowered = sql.lower()
        self.assertNotIn("update claims", lowered)
        self.assertNotIn("update entities", lowered)
        bad_claim = sql.replace("insert into claims", "update claims", 1)
        with self.assertRaises(ValueError) as claim_error:
            _guard_draft_sql(bad_claim, 0)
        self.assertIn("sql refused update claims", str(claim_error.exception))
        bad_entity = sql.replace("insert into entities", "update entities", 1)
        # No entity insert in this script, so plant the token directly.
        planted = sql + "\nupdate entities set name = 'x';\n"
        with self.assertRaises(ValueError) as entity_error:
            _guard_draft_sql(planted, 0)
        self.assertIn("sql refused", str(entity_error.exception))
        bad_set = sql.replace("set title =", "set review_status =", 1)
        with self.assertRaises(ValueError) as set_error:
            _guard_draft_sql(bad_set, 0)
        self.assertEqual(str(set_error.exception), "sql refused update sources")
        combined = sql.replace(
            "set publication_date =",
            "set publication_date = '2024-06-01', title =",
            1,
        )
        with self.assertRaises(ValueError) as combined_error:
            _guard_draft_sql(combined, 0)
        self.assertEqual(str(combined_error.exception), "sql refused update sources")


class WatermarkHoldTest(unittest.TestCase):
    def _plan(self, hold_reason: str | None) -> QueryPlan:
        return QueryPlan(
            "mica",
            "ok",
            None,
            None,
            1,
            0,
            (HitPlan("t", "https://www.esma.europa.eu/x", None, "held", None, hold_reason),),
            (),
            (),
        )

    def test_fetch_retry_hold_keeps_then_advances_after_14_days(self) -> None:
        plan = self._plan("fetch-retry")
        recent = TODAY - timedelta(days=14)
        self.assertEqual(run_after_date(plan, recent, TODAY), recent)
        old = TODAY - timedelta(days=15)
        self.assertEqual(run_after_date(plan, old, TODAY), TODAY)

    def test_plain_hold_advances_and_cap_hold_keeps(self) -> None:
        plain = self._plan(None)
        previous = TODAY - timedelta(days=3)
        self.assertEqual(run_after_date(plain, previous, TODAY), TODAY)
        capped = self._plan("cap")
        self.assertEqual(run_after_date(capped, previous, TODAY), previous)


def _fetcher(**overrides) -> WeeklyPageFetcher:
    return WeeklyPageFetcher(
        user_agent=FETCH_UA,
        timeout=30,
        job_started=0.0,
        search_deadline_seconds=overrides.pop("search_deadline_seconds", 3600),
        now=overrides.pop("now", lambda: 0.0),
        sleep=overrides.pop("sleep", lambda _seconds: None),
        jitter=overrides.pop("jitter", lambda _low, _high: 0.0),
        **overrides,
    )


class FetchHoldTest(unittest.TestCase):
    def test_403_is_one_request_and_a_later_run_hold(self) -> None:
        calls = {"n": 0}
        sleeps: list[float] = []

        def once(target: str, **kwargs):
            calls["n"] += 1
            raise FetchFailure("http-403", 403)

        fetcher = _fetcher(sleep=sleeps.append)
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            result = fetcher.fetch("https://www.europarl.europa.eu/doc")
        self.assertEqual(calls["n"], 1)
        self.assertEqual(sleeps, [])
        self.assertFalse(result.ok)
        self.assertEqual(result.hold_reason, "fetch-retry")
        self.assertEqual(fetcher.stats.held_by_status.get("http-403"), 1)

    def test_radware_captcha_200_is_a_fetch_retry_hold_and_a_normal_200_is_content(self) -> None:
        page = "https://www.cdp.it/pages/it/investitori/obbligazioni/digital-bond/digital-green-bond-2026/"
        calls = {"n": 0}
        sleeps: list[float] = []
        captcha_body = b"<html><head><title>Radware Bot Manager Captcha</title></head></html>"

        def captcha(target: str, **kwargs):
            calls["n"] += 1
            return Fetched(captcha_body, 200, "direct", STAMP)

        fetcher = _fetcher(sleep=sleeps.append)
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=captcha):
            held = fetcher.fetch(page)
        self.assertEqual(calls["n"], 1)
        self.assertEqual(sleeps, [])
        self.assertFalse(held.ok)
        self.assertIsNone(held.content_hash)
        self.assertEqual(held.error, "bot-challenge")
        self.assertEqual(held.hold_reason, "fetch-retry")
        self.assertEqual(fetcher.stats.held_by_status.get("bot-challenge"), 1)

        plain = b"<html><title>Digital Green Bond 2026</title><p>EUR 100m</p></html>"

        def content(target: str, **kwargs):
            return Fetched(plain, 200, "direct", STAMP)

        ok_fetcher = _fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=content):
            ok = ok_fetcher.fetch(page)
        self.assertTrue(ok.ok)
        self.assertEqual(ok.content_hash, hashlib.sha256(plain).hexdigest())
        self.assertIsNone(ok.hold_reason)
        self.assertEqual(ok_fetcher.stats.held_by_status, {})

        def challenge_host(target: str, **kwargs):
            return Fetched(
                b"<html><title>Checking your browser</title></html>",
                200,
                "direct",
                STAMP,
                "https://validate.perfdrive.com/captcha",
            )

        host_fetcher = _fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=challenge_host):
            redirected = host_fetcher.fetch(page)
        self.assertFalse(redirected.ok)
        self.assertIsNone(redirected.content_hash)
        self.assertEqual(redirected.hold_reason, "fetch-retry")
        self.assertEqual(host_fetcher.stats.held_by_status.get("bot-challenge"), 1)

        def challenge_redirect(target: str, **kwargs):
            raise FetchFailure(
                "cross-domain-redirect",
                302,
                location="https://validate.perfdrive.com/captcha",
            )

        redirect_fetcher = _fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=challenge_redirect):
            refused = redirect_fetcher.fetch(page)
        self.assertEqual(refused.hold_reason, "fetch-retry")
        self.assertEqual(redirect_fetcher.stats.held_by_status.get("bot-challenge"), 1)

        def other_redirect(target: str, **kwargs):
            raise FetchFailure("cross-domain-redirect", 302, location="https://example.com/other")

        other_fetcher = _fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=other_redirect):
            other = other_fetcher.fetch(page)
        self.assertIsNone(other.hold_reason)
        self.assertEqual(other.error, "cross-domain-redirect")

    def test_404_is_not_a_fetch_retry_and_503_recovers(self) -> None:
        def missing(target: str, **kwargs):
            raise FetchFailure("http-404", 404)

        fetcher = _fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=missing):
            missing_result = fetcher.fetch("https://www.esma.europa.eu/gone")
        self.assertIsNone(missing_result.hold_reason)

        calls = {"n": 0}

        def recover(target: str, **kwargs):
            calls["n"] += 1
            if calls["n"] == 1:
                raise FetchFailure("http-503", 503)
            return Fetched(b"ok", 200, "direct", STAMP)

        fetcher = _fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=recover):
            recovered = fetcher.fetch("https://www.esma.europa.eu/back")
        self.assertTrue(recovered.ok)
        self.assertEqual(fetcher.stats.per_host["www.esma.europa.eu"]["recovered"], 1)

    def test_eurlex_202_backoff_then_200(self) -> None:
        calls = {"n": 0}
        sleeps: list[float] = []
        now = {"t": 0.0}

        def clock() -> float:
            return now["t"]

        def sleep(seconds: float) -> None:
            sleeps.append(seconds)
            now["t"] += seconds

        def once(target: str, **kwargs):
            calls["n"] += 1
            if calls["n"] <= 3:
                raise FetchFailure("http-202", 202)
            return Fetched(b"act", 200, "direct", STAMP)

        fetcher = _fetcher(now=clock, sleep=sleep)
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            result = fetcher.fetch("https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng")
        self.assertTrue(result.ok)
        self.assertEqual(calls["n"], 4)
        self.assertEqual(tuple(sleeps), EURLEX_202_BACKOFF_SECONDS)

    def test_eurlex_202_forever_stops_inside_the_wait_cap(self) -> None:
        calls = {"n": 0}
        sleeps: list[float] = []
        now = {"t": 0.0}

        def clock() -> float:
            return now["t"]

        def sleep(seconds: float) -> None:
            sleeps.append(seconds)
            now["t"] += seconds

        def once(target: str, **kwargs):
            calls["n"] += 1
            raise FetchFailure("http-202", 202)

        fetcher = _fetcher(now=clock, sleep=sleep)
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            result = fetcher.fetch("https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng")
        self.assertFalse(result.ok)
        self.assertEqual(result.hold_reason, "fetch-retry")
        self.assertLessEqual(sum(sleeps), PER_URL_WAIT_CAP_SECONDS)
        self.assertGreaterEqual(calls["n"], 1)
        self.assertLessEqual(calls["n"], 4)

    def test_eurlex_202_stops_before_a_close_deadline(self) -> None:
        sleeps: list[float] = []
        now = {"t": 0.0}

        def clock() -> float:
            return now["t"]

        def sleep(seconds: float) -> None:
            sleeps.append(seconds)
            now["t"] += seconds

        def once(target: str, **kwargs):
            raise FetchFailure("http-202", 202)

        fetcher = _fetcher(now=clock, sleep=sleep, search_deadline_seconds=12)
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            result = fetcher.fetch("https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng")
        self.assertFalse(result.ok)
        self.assertEqual(result.hold_reason, "fetch-retry")
        self.assertEqual(sleeps, [5.0])
        self.assertLessEqual(now["t"], 12)

    def test_eurlex_202_job_budget_keeps_waits_inside_cap_and_deadline(self) -> None:
        deadline = 3600
        sleeps: list[float] = []
        now = {"t": 0.0}
        counts: dict[str, int] = {}

        def clock() -> float:
            return now["t"]

        def sleep(seconds: float) -> None:
            sleeps.append(seconds)
            now["t"] += seconds

        def once(target: str, **kwargs):
            counts[target] = counts.get(target, 0) + 1
            raise FetchFailure("http-202", 202)

        urls = [
            f"https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng?n={index}"
            for index in range(EURLEX_202_JOB_URL_BUDGET + 1)
        ]
        fetcher = _fetcher(now=clock, sleep=sleep, search_deadline_seconds=deadline)
        per_url: list[list[float]] = []
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            results = []
            for url in urls:
                before = len(sleeps)
                results.append(fetcher.fetch(url))
                per_url.append(sleeps[before:])
        for result in results:
            self.assertFalse(result.ok)
            self.assertEqual(result.hold_reason, "fetch-retry")
        for index, url in enumerate(urls[:-1]):
            self.assertEqual(counts[url], EURLEX_202_MAX_RETRIES + 1)
            backoffs = tuple(item for item in per_url[index] if item in EURLEX_202_BACKOFF_SECONDS)
            self.assertEqual(backoffs, EURLEX_202_BACKOFF_SECONDS)
        self.assertEqual(counts[urls[-1]], 1)
        self.assertEqual(
            [item for item in per_url[-1] if item in EURLEX_202_BACKOFF_SECONDS],
            [],
        )
        for chunk in per_url:
            self.assertLessEqual(sum(chunk), PER_URL_WAIT_CAP_SECONDS)
        self.assertLessEqual(now["t"], deadline)

        tight_sleeps: list[float] = []
        tight_now = {"t": 0.0}

        def tight_clock() -> float:
            return tight_now["t"]

        def tight_sleep(seconds: float) -> None:
            tight_sleeps.append(seconds)
            tight_now["t"] += seconds

        tight_deadline = 12
        tight = _fetcher(now=tight_clock, sleep=tight_sleep, search_deadline_seconds=tight_deadline)
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            held = tight.fetch("https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng?tight=1")
        self.assertFalse(held.ok)
        self.assertEqual(held.hold_reason, "fetch-retry")
        self.assertLessEqual(sum(tight_sleeps), PER_URL_WAIT_CAP_SECONDS)
        self.assertLessEqual(tight_now["t"], tight_deadline)

    def test_map_query_403_keeps_the_watermark(self) -> None:
        def once(target: str, **kwargs):
            raise FetchFailure("http-403", 403)

        fetcher = _fetcher()
        url = "https://www.esma.europa.eu/mica-403"
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            plan = map_query(
                query_name="mica",
                output=OutputRead(
                    "ok",
                    None,
                    ({"url": url, "title": "Blocked", "publish_date": None},),
                    None,
                ),
                existing=[],
                fetch_page=fetcher.fetch,
                exit_code=0,
            )
        self.assertEqual(plan.hits[0].disposition, "held")
        self.assertEqual(plan.hits[0].hold_reason, "fetch-retry")
        self.assertEqual(plan.inserts, ())
        previous = date(2026, 12, 1)
        self.assertEqual(run_after_date(plan, previous, TODAY), previous)


def _entity(entity_id: str, name: str, kind: str, status: str = "approved") -> EntityRef:
    return EntityRef(entity_id, name, status, (), kind)


class NormalizedEntityReuseTest(unittest.TestCase):
    def test_word_order_article_case_and_acronym(self) -> None:
        entities = [
            _entity("pyth", "Project Pythagore", "Topic"),
            _entity("bdf", "Banque de France", "Central bank"),
            _entity("icma", "International Capital Market Association (ICMA)", "Industry association"),
        ]
        cases = (
            ("Pythagore project", "Topic", "pyth"),
            ("La Banque de France", "Central bank", "bdf"),
            ("ICMA", "Industry association", "icma"),
            ("BANQUE DE FRANCE", "Central bank", "bdf"),
        )
        for name, kind, entity_id in cases:
            matched = match_entity_with_tier(name, kind, entities)
            self.assertIsNotNone(matched, name)
            assert matched is not None
            self.assertEqual(matched[0].id, entity_id, name)
        icma = match_entity_with_tier("ICMA", "Industry association", entities)
        assert icma is not None
        self.assertEqual(icma[1], TIER_NORMALIZED)
        self.assertIsNone(match_entity("Banque de Francs", "Central bank", entities))

    def test_country_codes_do_not_cross_and_two_hits_do_not_reuse(self) -> None:
        uk = _entity("uk", "Treasury (UK)", "National authority")
        lu = _entity("lu", "Treasury (LU)", "National authority")
        self.assertIsNone(match_entity("Treasury (UK)", "National authority", [lu]))
        exact = match_entity("Treasury (UK)", "National authority", [uk, lu])
        self.assertIsNotNone(exact)
        assert exact is not None
        self.assertEqual(exact.id, "uk")
        single = match_entity("Treasury", "National authority", [uk])
        self.assertIsNotNone(single)
        assert single is not None
        self.assertEqual(single.id, "uk")
        self.assertIsNone(match_entity("Treasury", "National authority", [uk, lu]))

    def test_kind_and_topic_stub_do_not_match_this_tier(self) -> None:
        entities = [
            _entity("bdf", "Banque de France", "Central bank"),
            _entity("topic", "Wholesale tokenised bond market review", "Topic"),
        ]
        self.assertIsNone(match_entity("La Banque de France", "Topic", entities))
        stub = "review market bond tokenised wholesale"
        self.assertIsNone(match_entity(stub, "Topic", entities))

    def test_normalized_reuse_is_logged(self) -> None:
        entities = [_entity("bdf", "Banque de France", "Central bank")]
        content = {
            "source_title": "Tokenisation standards",
            "claims": [
                {
                    "entity_a": {"name": "La Banque de France", "kind": "Central bank"},
                    "entity_b": {"name": "DLT Pilot Regime", "kind": "Regulation"},
                    "relation": "reports on",
                    "legal_state": "guidance",
                    "body": "The bank published a review of the regime. The report says uptake is limited.",
                    "locator": "1 Executive Summary, p. 4",
                    "publication_date": None,
                }
            ],
        }
        err = StringIO()
        with redirect_stderr(err):
            categorize_source(
                _source(),
                entities=entities,
                draft_source_ids=set(),
                claim_keys=set(),
                complete=lambda processor, source: content,
                new_id=lambda: str(uuid4()),
            )
        self.assertIn("entity-reuse tier=normalized proposed=La Banque de France", err.getvalue())


class AliasSeedResolutionTest(unittest.TestCase):
    def _approved(self) -> list[EntityRef]:
        rows = (
            ("fca", "FCA (UK)", "National authority"),
            ("amf", "AMF (FR)", "National authority"),
            ("ec", "European Commission", "EU institution"),
            ("mica", "MiCA (Reg. 2023/1114)", "Regulation"),
            ("dlt", "DLT Pilot Regime (Reg. EU 2022/858)", "Regulation"),
            ("icma", "International Capital Market Association (ICMA)", "Industry association"),
            ("bdf", "Banque de France", "Central bank"),
            ("pyth", "Project Pythagore", "Topic"),
            ("council", "Council of the EU", "EU institution"),
            ("hmt", "HM Treasury (UK)", "National authority"),
            (
                "ccp",
                "Bank of England FMI Rulebook: UK Central Counterparties Instrument (CCP rules)",
                "Policy",
            ),
            ("mifid", "MiFID II / MiFIR", "Regulation"),
            ("mifir", "MiFIR review (Reg. 2024/791)", "Regulation"),
            ("x360", "360X AG - DLT MTF", "DLT market infrastructure"),
            ("sandbox", "European Blockchain Sandbox", "Policy"),
            ("ebsi", "EBSI / Europeum-EDIC", "EU digital infrastructure"),
        )
        approved = [_entity(entity_id, name, kind) for entity_id, name, kind in rows]
        drafts = []
        seeds = json.loads((ROOT / "scripts" / "entity_alias_seeds.json").read_text(encoding="utf-8"))
        for entry in seeds:
            target = next(entity for entity in approved if entity.name == entry["entity"])
            drafts.append(
                EntityRef(
                    "draft-" + target.id,
                    entry["aliases"][0],
                    "draft",
                    (),
                    target.kind,
                )
            )
        return apply_entity_alias_seeds(approved + drafts)

    def test_every_seed_alias_resolves_and_bare_names_do_not(self) -> None:
        entities = self._approved()
        seeds = json.loads((ROOT / "scripts" / "entity_alias_seeds.json").read_text(encoding="utf-8"))
        claimed: dict[str, str] = {}
        known = {entity.name for entity in entities if entity.review_status == "approved"}
        for entry in seeds:
            target_name = entry["entity"]
            self.assertIn(target_name, known, target_name)
            target = next(entity for entity in entities if entity.name == target_name and entity.review_status == "approved")
            for alias in entry["aliases"]:
                self.assertNotIn(alias, claimed, alias)
                claimed[alias] = target_name
                matched = match_entity(alias, target.kind, entities)
                self.assertIsNotNone(matched, alias)
                assert matched is not None
                self.assertEqual(matched.id, target.id, alias)
                self.assertEqual(matched.review_status, "approved", alias)
        self.assertIsNone(match_entity("The Treasury", "National authority", entities))
        self.assertIsNone(match_entity("MiFIR", "Regulation", entities))


class UrlTwinTest(unittest.TestCase):
    def test_tracking_and_twin_urls_collapse(self) -> None:
        boe = "https://www.bankofengland.co.uk/paper/2026/example"
        self.assertEqual(normalize_url(boe + "?_cb=1796459887566-2"), normalize_url(boe))
        self.assertEqual(dedupe_url_key(boe + "?_cb=1796459887566-2"), dedupe_url_key(boe))
        self.assertEqual(normalize_url("https://www.bis.org/project/agora?utm"), normalize_url("https://www.bis.org/project/agora"))
        self.assertEqual(
            dedupe_url_key("https://www.bis.org/project/agora?.com"),
            dedupe_url_key("https://www.bis.org/project/agora"),
        )
        six = "https://www.six-group.com/en/market-data/indices/esg/sdx-digital-assets.html"
        paired = six + "?format=xml&url=https%3A%2F%2Fwww.sdx.com%2Fpage"
        self.assertEqual(normalize_url(paired), normalize_url(six))
        self.assertEqual(dedupe_url_key(paired), dedupe_url_key(six))
        pdf = six + "?format=pdf"
        self.assertIn("format=pdf", normalize_url(pdf))
        self.assertNotEqual(dedupe_url_key(pdf), dedupe_url_key(six))
        italy = "https://www.bancaditalia.it/compiti/sistema-pagamenti/dlt/index.html"
        self.assertEqual(
            normalize_url(italy + "?com.dotmarketing.htmlpage.language=1"),
            normalize_url(italy),
        )
        kept = italy + "?com.dotmarketing.htmlpage.language=2"
        self.assertIn("com.dotmarketing.htmlpage.language=2", normalize_url(kept))

        hr = (
            "https://finance.ec.europa.eu/digital-finance/crypto-assets_en?prefLang=hrlegislation"
        )
        cs = (
            "https://finance.ec.europa.eu/digital-finance/crypto-assets_en?prefLang=cslegislation"
        )
        self.assertNotEqual(normalize_url(hr), normalize_url(cs))
        hr_page = classify_page(hr)
        cs_page = classify_page(cs)
        self.assertIsNotNone(hr_page)
        self.assertIsNotNone(cs_page)
        assert hr_page is not None and cs_page is not None
        self.assertEqual(hr_page.language_code, "hr")
        self.assertEqual(cs_page.language_code, "cs")
        self.assertEqual(hr_page.english_url, cs_page.english_url)
        self.assertNotIn("prefLang", hr_page.english_url)

        self.assertIsNone(_recognised_pref_lang("item"))
        self.assertEqual(_recognised_pref_lang("hrlegislation"), "hr")
        self.assertIsNone(_recognised_pref_lang("deen"))
        item_page = classify_page(
            "https://finance.ec.europa.eu/digital-finance/crypto-assets_en?prefLang=item"
        )
        self.assertIsNotNone(item_page)
        assert item_page is not None
        self.assertEqual(item_page.language_code, "en")
        self.assertIn("prefLang=item", item_page.english_url)

        sl = classify_page(
            "https://digital-strategy.ec.europa.eu/sl/news/blockchain-creation-europeum-edic"
        )
        sk = classify_page("https://digital-strategy.ec.europa.eu/sk/policies/edic")
        self.assertIsNotNone(sl)
        self.assertIsNotNone(sk)
        assert sl is not None and sk is not None
        self.assertEqual(sl.language_code, "sl")
        self.assertEqual(
            sl.english_url,
            "https://digital-strategy.ec.europa.eu/en/news/blockchain-creation-europeum-edic",
        )
        self.assertEqual(sk.language_code, "sk")
        self.assertTrue(sk.english_url.endswith("/en/policies/edic"))

        german = (
            "https://www.kfw.de/%C3%9Cber-die-KfW/Newsroom/Aktuelles/"
            "Pressemitteilungen-Details_840320.html"
        )
        kfw = classify_page(german)
        self.assertIsNotNone(kfw)
        assert kfw is not None
        self.assertEqual(kfw.language_code, "de")
        self.assertEqual(
            kfw.english_url,
            "https://www.kfw.de/About-KfW/Newsroom/Latest-News/Pressemitteilungen-Details_840320.html",
        )

    def test_language_twins_are_not_inserted_as_sources(self) -> None:
        german = (
            "https://www.kfw.de/%C3%9Cber-die-KfW/Newsroom/Aktuelles/"
            "Pressemitteilungen-Details_916736.html"
        )
        plan = map_query(
            query_name="tokenised-bonds",
            output=OutputRead("ok", None, ({"url": german, "title": "KfW", "publish_date": None},), None),
            existing=[],
            fetch_page=lambda url: FetchResult(ok=False, error="http-404"),
            exit_code=0,
        )
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.hits[0].disposition, "held")

        french = (
            "https://www.banque-france.fr/fr/le-projet-pythagore-modernisation-du-marche-des-neu-cp-neu-mtn"
        )
        english = "https://www.banque-france.fr/en/pythagore-project-neu-cp-neu-mtn-market-modernization"
        dropped = map_query(
            query_name="settlement-finality",
            output=OutputRead("ok", None, ({"url": french, "title": "Pythagore", "publish_date": None},), None),
            existing=[],
            fetch_page=lambda url: (_ for _ in ()).throw(AssertionError("fetched")),
            exit_code=0,
        )
        self.assertEqual(dropped.hits[0].disposition, "dropped")
        self.assertEqual(dropped.hits[0].drop_reason, "language-variant")
        self.assertEqual(dropped.inserts, ())
        kept = map_query(
            query_name="settlement-finality",
            output=OutputRead("ok", None, ({"url": english, "title": "Pythagore", "publish_date": None},), None),
            existing=[],
            fetch_page=lambda url: FetchResult(
                ok=True,
                content_hash="a" * 64,
                retrieved_at=STAMP,
            ),
            exit_code=0,
        )
        self.assertEqual(kept.hits[0].disposition, "inserted")
        self.assertEqual(kept.inserts[0].url, english)


class SpendPrintoutTest(unittest.TestCase):
    def test_month_sql_and_loader_read_core_calls(self) -> None:
        sql = month_activity_sql(load_theme_config().monitored_query_names())
        self.assertIn("coalesce(sum(nullif(to_jsonb(ingest_runs)->>'task_core_calls','')::int),0)", sql)

        def fake_psql(database_url: str, statement: str) -> str:
            if "task_core_calls" in statement:
                return json.dumps({"theme_runs": 1, "inserted": 2, "task_core_calls": 4})
            return json.dumps({"theme_runs": 1, "inserted": 2})

        with patch.object(weekly_search, "_run_psql", fake_psql):
            search_calls, base_calls, core_calls = _load_month_spend("postgres://example")
        self.assertEqual(core_calls, 4)
        self.assertEqual(base_calls, 2)
        self.assertEqual(search_calls, 3)

        def missing(database_url: str, statement: str) -> str:
            return json.dumps({"theme_runs": 0, "inserted": 0})

        with patch.object(weekly_search, "_run_psql", missing):
            _search, _base, absent = _load_month_spend("postgres://example")
        self.assertEqual(absent, 0)

    def test_job_spend_includes_core_calls_and_scope(self) -> None:
        job = build_spend_report(
            month_search_calls=0,
            month_task_base_calls=0,
            month_task_core_calls=0,
            job_search_calls=0,
            job_task_base_calls=0,
            job_task_core_calls=4,
            cap_usd=40,
        )
        self.assertEqual(job["scope"], "month_to_date")
        self.assertAlmostEqual(float(job["job_usd"]), 0.1)
        self.assertAlmostEqual(float(job["month_to_date_usd"]), 0.1)
        stored = build_spend_report(
            month_search_calls=0,
            month_task_base_calls=0,
            month_task_core_calls=4,
            job_search_calls=0,
            job_task_base_calls=0,
            job_task_core_calls=0,
            cap_usd=40,
        )
        self.assertAlmostEqual(float(stored["month_to_date_usd"]), 0.1)
        self.assertAlmostEqual(float(stored["estimated_usd"]), float(stored["month_to_date_usd"]))
        self.assertIn("search_calls", job)
        self.assertIn("task_base_calls", job)
        self.assertIn("task_core_calls", job)
        line = spend_stdout_line(job)
        self.assertEqual(line, "spend month-to-date $0.10 (this job $0.10, cap $40)")

    def test_core_update_failure_does_not_change_the_exit_code_and_dry_run_skips_it(self) -> None:
        captured: list[str] = []

        def fake_psql(database_url: str, sql: str) -> str:
            captured.append(sql)
            if "update ingest_runs set task_core_calls" in sql.lower():
                raise RuntimeError("db down")
            if "theme_runs" in sql:
                return json.dumps({"theme_runs": 0, "inserted": 0, "task_core_calls": 4})
            if "json_build_object" in sql:
                return json.dumps({"after_date": "2026-12-01", "sources": [], "languages": []})
            return ""

        def fake_search(spec, after_date, out_path):
            attempt = out_path.parent / f"{out_path.name}.attempt0"
            attempt.write_text('{"results": []}', encoding="utf-8")
            return 0, "", 1, attempt

        def fake_categorize(database_url: str, **kwargs) -> dict:
            return {"sources": [{"outcome": "drafted", "processors": ["base", "core", "core", "core", "core"]}]}

        env = {
            "PARALLEL_API_KEY": "k",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "WEEKLY_THEMES": "mica",
        }
        buf = StringIO()
        err = StringIO()
        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", fake_psql),
                patch.object(weekly_search, "_run_search", fake_search),
                patch.object(weekly_search, "_categorize_pending", fake_categorize),
                patch.object(weekly_search, "_monotonic", lambda: 0.0),
            ):
                with redirect_stdout(buf), redirect_stderr(err):
                    code = weekly_search.main()
        self.assertEqual(code, 0)
        self.assertIn("task_core_calls update failed", err.getvalue())
        self.assertTrue(any("update ingest_runs set task_core_calls = 4" in sql for sql in captured))
        report = json.loads(buf.getvalue())
        self.assertEqual(report["spend"]["scope"], "month_to_date")
        self.assertEqual(report["spend"]["job_task_core_calls"], 4)
        self.assertIn("spend month-to-date", err.getvalue())
        seen: dict[str, int] = {}
        real = weekly_search.themes_blocked_by_spend

        def wrapped(*args, **kwargs):
            seen["core"] = kwargs["month_task_core_calls"]
            return real(*args, **kwargs)

        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", fake_psql),
                patch.object(weekly_search, "_run_search", fake_search),
                patch.object(weekly_search, "_categorize_pending", lambda database_url, **kwargs: {"sources": []}),
                patch.object(weekly_search, "_monotonic", lambda: 0.0),
                patch.object(weekly_search, "themes_blocked_by_spend", wrapped),
            ):
                with redirect_stdout(StringIO()), redirect_stderr(StringIO()):
                    weekly_search.main()
        self.assertEqual(seen["core"], 4)

        dry_captured: list[str] = []

        def dry_psql(database_url: str, sql: str) -> str:
            dry_captured.append(sql)
            if "theme_runs" in sql:
                return json.dumps({"theme_runs": 0, "inserted": 0, "task_core_calls": 0})
            if "json_build_object" in sql:
                return json.dumps({"after_date": "2026-12-01", "sources": [], "languages": []})
            return ""

        dry_env = dict(env)
        dry_env["WEEKLY_DRY_RUN"] = "true"
        with patch.dict(os.environ, dry_env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", dry_psql),
                patch.object(weekly_search, "_run_search", fake_search),
                patch.object(weekly_search, "_monotonic", lambda: 0.0),
            ):
                with redirect_stdout(StringIO()):
                    dry_code = weekly_search.main()
        self.assertEqual(dry_code, 0)
        self.assertFalse(any("update ingest_runs set task_core_calls" in sql.lower() for sql in dry_captured))

    def test_fetch_user_agent(self) -> None:
        self.assertEqual(FETCH_UA, "eu-dlt-weekly/1.0")

    def test_core_calls_skip_a_leading_error_row(self) -> None:
        themes = load_theme_config().enabled_themes()
        errored, kept = themes[0], themes[1]
        error_id = "11111111-1111-4111-8111-111111111111"
        kept_id = "22222222-2222-4222-8222-222222222222"

        def run(outcomes: dict[str, str]) -> list[str]:
            captured: list[str] = []

            def fake_psql(database_url: str, sql: str) -> str:
                captured.append(sql)
                if "theme_runs" in sql:
                    return json.dumps({"theme_runs": 0, "inserted": 0, "task_core_calls": 0})
                return ""

            def fake_theme(
                database_url,
                theme,
                out_dir,
                today,
                weekly_remaining,
                *,
                dry_run=False,
                search_after=None,
            ):
                outcome = outcomes[theme.slug]
                run_id = error_id if theme.slug == errored.slug else kept_id
                return ({"query_name": theme.slug, "outcome": outcome, "exit_code": 0}, 0, 1, run_id)

            def fake_categorize(database_url: str, **kwargs) -> dict:
                return {"sources": [{"outcome": "drafted", "processors": ["core"]}]}

            env = {
                "PARALLEL_API_KEY": "k",
                "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
                "GITHUB_EVENT_NAME": "workflow_dispatch",
                "WEEKLY_THEMES": f"{errored.slug},{kept.slug}",
            }
            with patch.dict(os.environ, env, clear=False):
                with (
                    patch.object(weekly_search, "_assert_cli_help", lambda: None),
                    patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                    patch.object(weekly_search, "_assert_authenticated", lambda: None),
                    patch.object(weekly_search, "_run_psql", fake_psql),
                    patch.object(weekly_search, "_run_theme", fake_theme),
                    patch.object(weekly_search, "_categorize_pending", fake_categorize),
                    patch.object(weekly_search, "_monotonic", lambda: 0.0),
                ):
                    with redirect_stdout(StringIO()), redirect_stderr(StringIO()):
                        weekly_search.main()
            return [sql for sql in captured if "update ingest_runs set task_core_calls" in sql.lower()]

        skipped = run({errored.slug: "error", kept.slug: "empty"})
        self.assertEqual(len(skipped), 1)
        self.assertIn(kept_id, skipped[0])
        self.assertNotIn(error_id, skipped[0])

        fallback = run({errored.slug: "error", kept.slug: "error"})
        self.assertEqual(len(fallback), 1)
        self.assertIn(error_id, fallback[0])
        self.assertNotIn(kept_id, fallback[0])


if __name__ == "__main__":
    unittest.main()
