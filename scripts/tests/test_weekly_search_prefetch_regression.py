#!/usr/bin/env python3
"""Regression tests for weekly-search pre-fetch filters (run 47581675276)."""

from __future__ import annotations

import hashlib
import json
import sys
import unittest
import urllib.parse
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from search_mapper import (  # noqa: E402
    ExistingSource,
    FetchResult,
    OutputRead,
    hostname,
    map_query,
    normalize_url,
    query_by_name,
    video_event_drop_reason,
    _DLT_PATH_TOKEN_RE,
    _is_print_view_path,
    _path_allowed,
    _path_substring_matches,
    relevance_drop_reason,
)
from theme_config import domain_allowed, load_theme_config  # noqa: E402
import weekly_search  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"
STAMP = "2026-11-17T12:00:00+00:00"
NEW_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
ART14_URL = (
    "https://www.esma.europa.eu/sites/default/files/2025-06/"
    "ESMA75-117376770-460_Report_on_the_functioning_and_review_of_the_DLTR_-_Art.14.pdf"
)


def _passes_prefetch_chain(spec, url: str, title: str) -> bool:
    scheme = urllib.parse.urlsplit(url).scheme.lower()
    if scheme not in ("http", "https"):
        return False
    host = hostname(url)
    if not domain_allowed(host, spec.include_domains):
        return False
    if not _path_allowed(spec, url):
        return False
    path = urllib.parse.urlsplit(url).path or ""
    if _is_print_view_path(path):
        return False
    if video_event_drop_reason(url) is not None:
        return False
    if spec.relevance is not None and relevance_drop_reason(spec.relevance, url, title) is not None:
        return False
    return True


def _map_one(
    query_name: str,
    url: str,
    title: str,
    *,
    existing=None,
    bodies=None,
):
    existing = list(existing or [])
    bodies = dict(bodies or {})
    fetch_calls: list[str] = []

    def fetch_page(fetch_url: str) -> FetchResult:
        fetch_calls.append(fetch_url)
        body = bodies.get(fetch_url, fetch_url)
        return FetchResult(
            ok=True,
            content_hash=hashlib.sha256(body.encode("utf-8")).hexdigest(),
            retrieved_at=STAMP,
        )

    output = OutputRead(
        outcome="ok",
        error=None,
        results=({"url": url, "title": title, "publish_date": "2026-11-30"},),
        warnings=None,
    )
    with patch("search_mapper.query_by_name", return_value=query_by_name(query_name)):
        plan = map_query(
            query_name=query_name,
            output=output,
            existing=existing,
            fetch_page=fetch_page,
            exit_code=0,
            new_id=lambda: NEW_ID,
        )
    return plan, fetch_calls


class WeeklySearchPrefetchRegressionTest(unittest.TestCase):
    def test_pilot_regime_keeps_esma_dlt_urls_from_run_47581675276(self) -> None:
        spec = query_by_name("pilot-regime")
        kept = [
            (
                "https://www.esma.europa.eu/press-news/esma-news/esma-suggests-amendments-dlt-pilot-regime-make-it-permanent",
                "ESMA suggests amendments to the DLT Pilot Regime to make it permanent",
            ),
            (
                "https://www.esma.europa.eu/document/report-dlt-pilot-regime",
                "Report on the DLT Pilot Regime",
            ),
            (
                "https://www.esma.europa.eu/document/report-dlt-pilot-regime-study-how-financial-instrument-transactions-are-registered-various",
                "Report on the DLT Pilot Regime - Study on how financial instrument transactions are registered in various Distributed Ledger Technologies",
            ),
            (ART14_URL, "Pursuant to Article 14 of Regulation (EU) 2022/858"),
        ]
        for url, title in kept:
            with self.subTest(url=url):
                self.assertTrue(_path_allowed(spec, url))
                plan, _calls = _map_one("pilot-regime", url, title)
                self.assertNotEqual(plan.hits[0].disposition, "dropped", plan.hits[0].drop_reason)

    def test_art14_pdf_dedupes_when_approved_row_supplied(self) -> None:
        existing = [
            ExistingSource(
                id="9f133246-1291-4f13-a5a9-77ed6d6cd0e2",
                url=ART14_URL,
                url_normalized=normalize_url(ART14_URL),
                celex=None,
                content_hash=hashlib.sha256(b"stored").hexdigest(),
                review_status="approved",
            )
        ]
        plan, calls = _map_one(
            "pilot-regime",
            ART14_URL,
            "Report on the functioning and review of the DLT Pilot Regime (Art. 14)",
            existing=existing,
            bodies={ART14_URL: "stored"},
        )
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(plan.hits[0].source_id, "9f133246-1291-4f13-a5a9-77ed6d6cd0e2")
        self.assertEqual(calls, [ART14_URL])

    def test_official_subdomain_hosts_pass_domain_check(self) -> None:
        pilot = query_by_name("pilot-regime")
        misp = query_by_name("misp")
        cases = [
            ("https://data.consilium.europa.eu/doc/document/ST-6771-2026-INIT/en/pdf", pilot),
            ("https://data.consilium.europa.eu/doc/document/WK-2365-2026-REV-1/en/pdf", pilot),
            ("https://research.europarl.europa.eu/EPRS_BRI(2026)785689", misp),
        ]
        for url, spec in cases:
            with self.subTest(url=url):
                host = hostname(url)
                self.assertTrue(domain_allowed(host, spec.include_domains))

    def test_consilium_draft_dedupes_not_drops(self) -> None:
        url = "https://data.consilium.europa.eu/doc/document/ST-11406-2026-INIT/en/pdf"
        existing = [
            ExistingSource(
                id="e277101b-5840-4411-b712-7af463c1d459",
                url=url,
                url_normalized=normalize_url(url),
                celex=None,
                content_hash=hashlib.sha256(b"draft").hexdigest(),
                review_status="draft",
            )
        ]
        plan, calls = _map_one("misp", url, "Council document", existing=existing, bodies={url: "draft"})
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(calls, [url])

    def test_run_47581675276_drops_now_carry_reasons_in_summary(self) -> None:
        drops = [
            (
                "https://emeeting.europarl.europa.eu/emeeting/committee/en/agenda/202611/ECON?meeting=ECON-2026-1110_1",
                "Agenda - eMeeting - European Union",
                "misp",
                "agenda",
            ),
            (
                "https://internet.cnmv.es/PORTAL/home?lang=en",
                "CNMV - Comisión Nacional del Mercado de Valores",
                "pilot-regime",
                "site-home",
            ),
            (
                "https://internet.cnmv.es/portal/aldia/comunicaciones-publicas?lang=en",
                "CNMV - Public Statements",
                "pilot-regime",
                "hub-page",
            ),
            (
                "https://www.esma.europa.eu/about-esma",
                "About ESMA",
                "pilot-regime",
                "path-rule",
            ),
            (
                "https://www.afme.eu/publications/reports",
                "AFME | Reports",
                "misp",
                "hub-page",
            ),
        ]
        all_hits = []
        for url, title, query_name, reason in drops:
            plan, _calls = _map_one(query_name, url, title)
            self.assertEqual(plan.hits[0].disposition, "dropped", url)
            self.assertEqual(plan.hits[0].drop_reason, reason)
            all_hits.extend(plan.hits)
        summary_hits = type(
            "Plan",
            (),
            {
                "query_name": "misp",
                "outcome": "ok",
                "error": None,
                "warnings": None,
                "result_count": len(all_hits),
                "exit_code": 0,
                "hits": tuple(all_hits),
                "inserts": (),
                "updates": (),
                "language_inserts": (),
                "language_updates": (),
            },
        )()
        summary = weekly_search._plan_summary(summary_hits, wrote=True, exit_code=0, write_error=None)
        dropped_urls = {item["url"]: item["reason"] for item in summary["dropped_urls"]}
        for url, _title, _query, reason in drops:
            self.assertIn(url, dropped_urls)
            self.assertEqual(dropped_urls[url], reason)

    def test_esma_catalogue_path_without_dlt_token_is_path_rule_dropped(self) -> None:
        url = "https://www.esma.europa.eu/document/adult-training-programme"
        plan, calls = _map_one("pilot-regime", url, "Adult training programme")
        self.assertEqual(plan.hits[0].disposition, "dropped")
        self.assertEqual(plan.hits[0].drop_reason, "path-rule")
        self.assertEqual(calls, [])

    def test_print_view_pdf_node_is_dropped(self) -> None:
        url = "https://www.eba.europa.eu/print/pdf/node/18405"
        plan, calls = _map_one("pilot-regime", url, "View PDF - European Banking Authority")
        self.assertEqual(plan.hits[0].disposition, "dropped")
        self.assertEqual(plan.hits[0].drop_reason, "print-view")
        self.assertEqual(calls, [])

    def test_subdomain_allowlist_positives_and_evil_host_negatives(self) -> None:
        domains = ("consilium.europa.eu", "europarl.europa.eu", "cnmv.es", "example.com")
        self.assertTrue(domain_allowed("data.consilium.europa.eu", domains))
        self.assertTrue(domain_allowed("research.europarl.europa.eu", domains))
        self.assertTrue(domain_allowed("internet.cnmv.es", domains))
        self.assertFalse(domain_allowed("evil-consilium.europa.eu", domains))
        self.assertFalse(domain_allowed("consilium.europa.eu.evil.test", domains))
        self.assertFalse(domain_allowed("evil-europa.eu", domains))
        self.assertTrue(domain_allowed("emeeting.europarl.europa.eu", ("europarl.europa.eu",)))
        self.assertEqual(
            relevance_drop_reason(
                query_by_name("misp").relevance,
                "https://emeeting.europarl.europa.eu/emeeting/committee/en/agenda/202611/ECON",
                "Agenda",
            ),
            "agenda",
        )

    def test_consilium_video_event_page_from_run_47702117951_is_dropped(self) -> None:
        url = "https://video.consilium.europa.eu/event/ga/28467"
        title = (
            "An Chomhairle Gnóthaí Eacnamaíocha agus Airgeadais - Public session - 2026-05-05"
        )
        self.assertEqual(video_event_drop_reason(url), "video-event")
        plan, calls = _map_one("misp", url, title)
        self.assertEqual(plan.hits[0].disposition, "dropped")
        self.assertEqual(plan.hits[0].drop_reason, "video-event")
        self.assertEqual(calls, [])
        self.assertEqual(plan.inserts, ())

    def test_consilium_video_drop_does_not_affect_documents_policy_or_europarl_briefing(
        self,
    ) -> None:
        kept = [
            (
                "https://data.consilium.europa.eu/doc/document/ST-13777-2026-INIT/en/pdf",
                "MISP - General Approach (ST 13777/26)",
            ),
            (
                "https://research.europarl.europa.eu/EPRS_BRI(2026)785689",
                "EPRS briefing",
            ),
            (
                "https://www.consilium.europa.eu/en/policies/market-integration-and-supervision-misp",
                "EU market integration and efficient supervision (policy page)",
            ),
        ]
        for url, title in kept:
            with self.subTest(url=url):
                self.assertIsNone(video_event_drop_reason(url))
                plan, calls = _map_one("misp", url, title)
                self.assertNotEqual(plan.hits[0].disposition, "dropped", plan.hits[0].drop_reason)

    def test_known_consilium_video_url_dedupes_instead_of_video_event_drop(self) -> None:
        url = "https://video.consilium.europa.eu/event/ga/28467"
        existing = [
            ExistingSource(
                id="9a25ddad-d479-4bfe-9cd3-eeda6aab1883",
                url=url,
                url_normalized=normalize_url(url),
                celex=None,
                content_hash=hashlib.sha256(b"stored").hexdigest(),
                review_status="draft",
            )
        ]
        plan, calls = _map_one(
            "misp",
            url,
            "Public session",
            existing=existing,
            bodies={url: "stored"},
        )
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertIsNone(plan.hits[0].drop_reason)
        self.assertEqual(calls, [url])

    def test_known_approved_url_outside_include_domains_still_dedupes(self) -> None:
        url = "https://not-in-theme.example.com/dlt-pilot-regime.pdf"
        existing = [
            ExistingSource(
                id="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                url=url,
                url_normalized=normalize_url(url),
                celex=None,
                content_hash=hashlib.sha256(b"known").hexdigest(),
                review_status="approved",
            )
        ]
        plan, calls = _map_one(
            "pilot-regime",
            url,
            "Known off-domain",
            existing=existing,
            bodies={url: "known"},
        )
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(calls, [url])

    def test_esma_underscore_dlt_pdf_passes_pilot_path_rule(self) -> None:
        url = (
            "https://www.esma.europa.eu/sites/default/files/library/2023-10/"
            "ESMA12-2121844265-3183_Report_on_the_DLT_Pilot_Regime_Study_on_transaction_reporting_based_on_RTS_22.pdf"
        )
        spec = query_by_name("pilot-regime")
        self.assertTrue(_path_allowed(spec, url))
        plan, _calls = _map_one("pilot-regime", url, "DLT Pilot Regime study")
        self.assertNotEqual(plan.hits[0].disposition, "dropped", plan.hits[0].drop_reason)

    def test_esma_news_and_hearings_still_path_rule_dropped(self) -> None:
        dropped = [
            "https://www.esma.europa.eu/about-esma",
            "https://www.esma.europa.eu/document/adult-training-programme",
            "https://www.esma.europa.eu/press-news/esma-news/esma-welcomes-commissions-ambitious-proposal-market-integration",
        ]
        spec = query_by_name("pilot-regime")
        for url in dropped:
            with self.subTest(url=url):
                self.assertFalse(_path_allowed(spec, url))
                plan, _calls = _map_one("pilot-regime", url, "ESMA page")
                self.assertEqual(plan.hits[0].disposition, "dropped")
                self.assertEqual(plan.hits[0].drop_reason, "path-rule")

    def test_dlt_token_needs_boundaries(self) -> None:
        self.assertIsNone(_DLT_PATH_TOKEN_RE.search("https://evil.example/kadlta/file.pdf"))
        self.assertIsNotNone(_DLT_PATH_TOKEN_RE.search("https://esma.europa.eu/_DLT_/report.pdf"))
        self.assertTrue(
            _path_substring_matches(
                "https://www.esma.europa.eu/files/report_on_the_dlt_pilot.pdf".casefold(),
                "/dlt",
            )
        )


if __name__ == "__main__":
    unittest.main()