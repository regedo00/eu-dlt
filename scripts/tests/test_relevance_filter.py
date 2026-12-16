#!/usr/bin/env python3
"""Lenient pre-fetch relevance filter for weekly search hits."""

from __future__ import annotations

import hashlib
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from search_mapper import (  # noqa: E402
    ExistingSource,
    FetchResult,
    OutputRead,
    QuerySpec,
    hostname,
    map_query,
    normalize_url,
    query_by_name,
    relevance_drop_reason,
    video_event_drop_reason,
    _is_print_view_path,
    _path_allowed,
)
from theme_config import RelevanceFilter, domain_allowed, load_theme_config  # noqa: E402
import weekly_search  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"
STAMP = "2026-11-17T12:00:00+00:00"


def _rules() -> RelevanceFilter:
    return load_theme_config().relevance


class RelevanceDropReasonTest(unittest.TestCase):
    def test_junk_hits_from_2026_12_05_are_dropped(self) -> None:
        rules = _rules()
        cases = [
            ("https://www.afme.eu/", "AFME", "site-home"),
            ("https://www.afme.eu/news-insights/press-releases", "AFME | Press Releases", "hub-page"),
            (
                "https://www.afme.eu/publications/consultation-responses",
                "AFME | Consultation Responses",
                "hub-page",
            ),
            ("https://www.afme.eu/our-work/capital-markets", "AFME | Capital Markets", "hub-page"),
            ("https://www.afme.eu/publications/position-papers", "AFME | Position Papers", "hub-page"),
            ("https://www.afme.eu/publications/reports", "AFME | Reports", "hub-page"),
            (
                "https://www.afme.eu/eventaction/getagendapdf?nodeId=37633",
                "OPTIC 2026 - afme.eu",
                "agenda",
            ),
            (
                "https://www.esma.europa.eu/about-esma/governance-structure",
                "Governance Structure - | European Securities and Markets Authority",
                "hub-page",
            ),
            (
                "https://www.esma.europa.eu/about-esma/governance-structure/board-of-supervisors",
                "Board of Supervisors - ESMA - European Union",
                "hub-page",
            ),
            (
                "https://www.esma.europa.eu/about-esma/internal-organisation/strategy-and-work-programme",
                "Strategy and Work Programme",
                "hub-page",
            ),
            ("https://www.esma.europa.eu/", "ESMA", "site-home"),
            ("https://www.esma.europa.eu/en/", "ESMA", "site-home"),
            ("https://www.bafin.de/index.html", "BaFin", "site-home"),
            ("https://www.afme.eu/media/x/meeting-agenda.pdf", "AFME", "agenda"),
        ]
        for url, title, reason in cases:
            with self.subTest(url=url):
                self.assertEqual(relevance_drop_reason(rules, url, title), reason)

    def test_substantive_hits_are_kept(self) -> None:
        rules = _rules()
        kept = [
            (
                "https://www.afme.eu/publications/position-papers",
                "AFME Position Paper on MiCA 2026",
            ),
            ("https://www.euroclear.com/", "Euroclear"),
            (
                "https://www.efama.org/index.php?Itemid=-99&gid=305&option=com_docman&task=cat_view",
                "EFAMA",
            ),
            (
                "https://www.afme.eu/media/x/agenda-for-sustainable-finance.pdf",
                "Agenda for sustainable finance",
            ),
            ("https://www.fsma.be/en/dlt-pilot-regime", "DLT Pilot Regime | FSMA"),
            (
                "https://www.afm.nl/en/sector/themas/digitalisering/dlt-pilot-regime",
                "DLT Pilot Regime",
            ),
            (
                "https://www.esma.europa.eu/esmas-activities/simplification-and-burden-reduction",
                "Simplification and Burden Reduction",
            ),
            (
                "https://www.europarl.europa.eu/doceo/document/ECON-OJ-2026-07-02-1_EN.pdf",
                "ECON draft agenda 2 July 2026",
            ),
            (
                "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858",
                "Regulation (EU) 2022/858",
            ),
            (
                "https://publications.europa.eu/resource/cellar/example",
                "Cellar publication",
            ),
            (
                "https://www.esma.europa.eu/sites/default/files/sample.pdf",
                "ESMA PDF",
            ),
            (
                "https://www.ecb.europa.eu/stats/pdf/sample.pdf",
                "ECB PDF",
            ),
            (
                "https://www.eba.europa.eu/documents/sample.pdf",
                "EBA PDF",
            ),
        ]
        for url, title in kept:
            with self.subTest(url=url):
                self.assertIsNone(relevance_drop_reason(rules, url, title))

    def test_approved_production_sources_are_never_dropped(self) -> None:
        import hashlib
        import urllib.parse

        def passes_prefetch(spec: QuerySpec, url: str, title: str) -> bool:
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

        rows = json.loads((FIXTURES / "never_drop_approved_all193.json").read_text(encoding="utf-8"))
        self.assertEqual(len(rows), 193)
        config = load_theme_config()
        for index, row in enumerate(rows):
            url = row["url"]
            title = row["title"]
            with self.subTest(url=url):
                kept = False
                for theme in config.enabled_themes():
                    spec = query_by_name(theme.slug)
                    if passes_prefetch(spec, url, title):
                        kept = True
                        break
                if kept:
                    continue
                source_id = f"{index:08d}-0000-4000-8000-000000000000"
                existing = [
                    ExistingSource(
                        id=source_id,
                        url=url,
                        url_normalized=normalize_url(url),
                        celex=None,
                        content_hash=hashlib.sha256(url.encode()).hexdigest(),
                        review_status="approved",
                    )
                ]
                for theme in config.enabled_themes():
                    spec = query_by_name(theme.slug)

                    def fetch_page(fetch_url: str):
                        return FetchResult(
                            ok=True,
                            content_hash=hashlib.sha256(fetch_url.encode()).hexdigest(),
                            retrieved_at=STAMP,
                        )

                    output = OutputRead(
                        outcome="ok",
                        error=None,
                        results=({"url": url, "title": title, "publish_date": "2026-11-30"},),
                        warnings=None,
                    )
                    with patch("search_mapper.query_by_name", return_value=spec):
                        plan = map_query(
                            query_name=theme.slug,
                            output=output,
                            existing=existing,
                            fetch_page=fetch_page,
                            exit_code=0,
                            new_id=lambda: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                        )
                    if plan.hits[0].disposition == "deduped":
                        kept = True
                        break
                    if plan.hits[0].disposition == "dropped":
                        self.fail(f"unjustified drop on {theme.slug}: {plan.hits[0].drop_reason}")
                self.assertTrue(kept, url)


class RelevanceMapQueryTest(unittest.TestCase):
    def test_map_query_drops_junk_before_fetch_and_summarizes_reasons(self) -> None:
        rules = _rules()
        spec = QuerySpec(
            name="misp",
            objective="test",
            keywords=("tokenisation",),
            include_domains=("afme.eu", "esma.europa.eu"),
            relevance=rules,
        )
        calls: list[str] = []

        def fetch_page(url: str):
            from search_mapper import FetchResult

            calls.append(url)
            return FetchResult(
                ok=True,
                content_hash=hashlib.sha256(url.encode("utf-8")).hexdigest(),
                retrieved_at=STAMP,
            )

        output = OutputRead(
            outcome="ok",
            error=None,
            results=(
                {"url": "https://www.afme.eu/", "title": "AFME"},
                {
                    "url": "https://www.afme.eu/news-insights/press-releases",
                    "title": "AFME | Press Releases",
                },
                {
                    "url": "https://www.esma.europa.eu/about-esma/governance-structure",
                    "title": "Governance Structure",
                },
                {
                    "url": "https://www.afme.eu/media/pakoyjeu/afme-dlt-report-2026.pdf",
                    "title": "DLT-Based Capital Market Report - 2026 YtD",
                },
            ),
            warnings=None,
        )
        with patch("search_mapper.query_by_name", return_value=spec):
            plan = map_query(
                query_name="misp",
                output=output,
                existing=[],
                fetch_page=fetch_page,
                exit_code=0,
                new_id=lambda: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            )
        self.assertEqual(
            [hit.disposition for hit in plan.hits],
            ["dropped", "dropped", "dropped", "inserted"],
        )
        self.assertEqual(plan.hits[0].drop_reason, "site-home")
        self.assertEqual(plan.hits[1].drop_reason, "hub-page")
        self.assertEqual(plan.hits[2].drop_reason, "hub-page")
        self.assertIsNone(plan.hits[3].drop_reason)
        self.assertEqual(calls, ["https://www.afme.eu/media/pakoyjeu/afme-dlt-report-2026.pdf"])
        summary = weekly_search._plan_summary(plan, wrote=True, exit_code=0, write_error=None)
        self.assertEqual(summary["dropped_count"], 3)
        self.assertEqual(summary["dropped_reasons"], {"site-home": 1, "hub-page": 2})
        self.assertEqual(len(summary["dropped_urls"]), 3)

    def test_query_spec_without_relevance_does_not_filter(self) -> None:
        spec = QuerySpec(
            name="misp",
            objective="test",
            keywords=("tokenisation",),
            include_domains=("afme.eu",),
            relevance=None,
        )
        calls: list[str] = []

        def fetch_page(url: str):
            from search_mapper import FetchResult

            calls.append(url)
            return FetchResult(
                ok=True,
                content_hash=hashlib.sha256(url.encode("utf-8")).hexdigest(),
                retrieved_at=STAMP,
            )

        output = OutputRead(
            outcome="ok",
            error=None,
            results=({"url": "https://www.afme.eu/", "title": "AFME"},),
            warnings=None,
        )
        with patch("search_mapper.query_by_name", return_value=spec):
            plan = map_query(
                query_name="misp",
                output=output,
                existing=[],
                fetch_page=fetch_page,
                exit_code=0,
                new_id=lambda: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            )
        self.assertEqual(plan.hits[0].disposition, "inserted")
        self.assertEqual(calls, ["https://www.afme.eu/"])


if __name__ == "__main__":
    unittest.main()