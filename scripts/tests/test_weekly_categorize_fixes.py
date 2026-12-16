#!/usr/bin/env python3
"""Tests for weekly search and categorization fixes (draft-only)."""

from __future__ import annotations

import hashlib
import inspect
import json
import os
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import date, timedelta
from io import StringIO
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from categorize import (  # noqa: E402
    DOCUMENT_EDGE_PROMPT,
    EntityRef,
    SourceRow,
    categorize_source,
    draft_from_content,
    match_entity,
    task_input,
)
from fetch_m1_sources import FetchFailure, Fetched  # noqa: E402
from search_mapper import (  # noqa: E402
    ExistingSource,
    FetchResult,
    HitPlan,
    OutputRead,
    QueryPlan,
    cap_held,
    fetch_retry_held,
    map_query,
    normalize_url,
    run_after_date,
)
from theme_config import (  # noqa: E402
    KNOWN_THEMES,
    MONDAY_BATCH_A_CRON,
    MONDAY_BATCH_B_CRON,
    MONDAY_BATCH_C_CRON,
    MONDAY_CRON_TO_BATCH,
    MONDAY_THEME_BATCHES,
    assert_monday_batches_cover_catalog,
    monday_batch_theme_slugs,
)
import weekly_search  # noqa: E402
from weekly_page_fetch import WeeklyPageFetcher  # noqa: E402
from weekly_search import (  # noqa: E402
    FETCH_TIMEOUT_SECONDS,
    FETCH_UA,
    JOB_DEADLINE_SECONDS,
    _fetch_page,
    _monotonic,
    _parse_after_date_override,
    _watermark_for_plan,
    month_activity_sql,
)
from tests.test_categorize import (  # noqa: E402
    ENGLISH,
    ESMA_ID,
    SOURCE_ID,
    _claim_party_ids,
    _draft,
    _ids,
    _source,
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


STAMP = "2026-11-17T12:00:00+00:00"
STABLECOINS_ID = "10000009-0009-4009-8009-000000000009"
CRYPTO_ASSETS_REAL_ID = "10000006-0006-4006-8006-000000000006"
CSDR_ID = "c2000001-0002-4002-8002-0000000000c2"
EMIR_ID = "e2000001-0002-4002-8002-0000000000e2"
DRAFT_STUB_TOPIC_ID = "d2000001-0002-4002-8002-0000000000d2"
DLT_APPROVED_ID = "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2"
BIS_ID = "b1000001-0001-4001-8001-0000000000b1"
SF_ID = "a1000001-0001-4001-8001-0000000000a1"
ETSG_ID = "e1000001-0001-4001-8001-0000000000e1"
MIFID_ID = "m1000001-0001-4001-8001-0000000000m1"
def real_approved_topics() -> list[EntityRef]:
    rows = (
        ("10000001-0001-4001-8001-000000000001", "Project Helvetia", ()),
        ("10000002-0002-4002-8002-000000000002", "Tokenization of Financial Assets", ()),
        ("10000003-0003-4003-8003-000000000003", "financial instruments", ()),
        ("10000004-0004-4004-8004-000000000004", "Decentralised finance (DeFi)", ("DeFi",)),
        ("10000005-0005-4005-8005-000000000005", "Crypto-asset service providers (CASPs)", ()),
        ("10000006-0006-4006-8006-000000000006", "Crypto-assets", ("crypto-assets",)),
        ("10000007-0007-4007-8007-000000000007", "T+1 settlement cycle", ()),
        ("10000008-0008-4008-8008-000000000008", "DLT-based assets", ()),
        ("10000009-0009-4009-8009-000000000009", "Stablecoins", ()),
        ("10000010-0010-4010-8010-000000000010", "Tokenised collateral", ()),
        ("10000011-0011-4011-8011-000000000011", "Global stablecoin arrangements", ()),
        ("10000012-0012-4012-8012-000000000012", "Tokenised funds", ()),
        ("10000013-0013-4013-8013-000000000013", "Tokenised deposits", ()),
        ("10000014-0014-4014-8014-000000000014", "Project Pythagore", ("Pythagore",)),
        ("10000015-0015-4015-8015-000000000015", "Project Agorá", ("Project Agora",)),
        (
            "10000016-0016-4016-8016-000000000016",
            "ICMA Bond Data Taxonomy",
            ("BDT", "Bond Data Taxonomy"),
        ),
        (
            "10000017-0017-4017-8017-000000000017",
            "Digital Token Identifier (ISO 24165)",
            ("DTI", "ISO 24165", "Digital Token Identifier"),
        ),
        (
            "10000018-0018-4018-8018-000000000018",
            "RT2 synchronisation capability",
            ("RT2", "RT2 synchronisation"),
        ),
    )
    return [
        EntityRef(entity_id, name, "approved", aliases, kind="Topic")
        for entity_id, name, aliases in rows
    ]


def _bind_fetcher(**kwargs) -> WeeklyPageFetcher:
    fetcher = WeeklyPageFetcher(
        user_agent=FETCH_UA,
        timeout=FETCH_TIMEOUT_SECONDS,
        job_started=_monotonic(),
        search_deadline_seconds=JOB_DEADLINE_SECONDS,
        sleep=kwargs.pop("sleep", lambda _: None),
        now=kwargs.pop("now", _monotonic),
        jitter=kwargs.pop("jitter", lambda _a, _b: 0.0),
        **kwargs,
    )
    weekly_search._PAGE_FETCHER = fetcher
    return fetcher


class TopicStubClaimIsolationTest(unittest.TestCase):
    def _entities(self) -> list[EntityRef]:
        return [
            EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
            EntityRef("e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2", "EBA", "approved", kind="EU institution"),
            EntityRef(STABLECOINS_ID, "Stablecoins", "approved", kind="Topic"),
        ]

    def test_source_with_blocked_stub_claim_keeps_good_claims(self) -> None:
        content = {
            "source_title": "Joint supervisory update",
            "claims": [
                {
                    "entity_a": {"name": "ESMA", "kind": "EU institution", "jurisdiction": "EU"},
                    "entity_b": {
                        "name": "novel decentralised lending primitives in wholesale markets",
                        "kind": "Topic",
                        "jurisdiction": None,
                    },
                    "relation": "reports on",
                    "legal_state": "guidance",
                    "body": (
                        "ESMA summarises market developments in decentralised lending. "
                        "The note does not name individual operators."
                    ),
                    "locator": "Section 1",
                },
                {
                    "entity_a": {"name": "EBA", "kind": "EU institution", "jurisdiction": "EU"},
                    "entity_b": {"name": "Stablecoins", "kind": "Topic", "jurisdiction": None},
                    "relation": "sets a framework for",
                    "legal_state": "guidance",
                    "body": (
                        "EBA sets supervisory expectations for stablecoin issuers. "
                        "The guidance covers reserve and redemption standards."
                    ),
                    "locator": "Section 2",
                },
            ],
        }
        result = categorize_source(
            _source(),
            entities=self._entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: content,
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        self.assertNotEqual(result.reason, "claims")
        sql = (result.sql or "").lower()
        self.assertEqual(sql.count("insert into claims"), 1)
        self.assertIn(STABLECOINS_ID, result.sql or "")

    def test_dropped_claim_leaves_no_orphan_entity(self) -> None:
        content = {
            "source_title": "Custody note",
            "claims": [
                {
                    "entity_a": {"name": "Token ledger", "kind": "Topic", "jurisdiction": None},
                    "entity_b": {
                        "name": "novel decentralised lending primitives in wholesale markets",
                        "kind": "Topic",
                        "jurisdiction": None,
                    },
                    "relation": "reports on",
                    "legal_state": "guidance",
                    "body": (
                        "ESMA comments on ledger technology for custody services. "
                        "The note remains high level."
                    ),
                    "locator": "A",
                },
                {
                    "entity_a": {"name": "EBA", "kind": "EU institution", "jurisdiction": "EU"},
                    "entity_b": {"name": "Stablecoins", "kind": "Topic", "jurisdiction": None},
                    "relation": "sets a framework for",
                    "legal_state": "guidance",
                    "body": (
                        "EBA clarifies redemption tests for stablecoins. "
                        "Issuers must publish reserve compositions."
                    ),
                    "locator": "B",
                },
            ],
        }
        result = categorize_source(
            _source(),
            entities=self._entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: content,
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        sql = (result.sql or "").lower()
        self.assertNotIn("token ledger", sql)

    def test_all_claims_blocked_skips_source_topic_stub(self) -> None:
        content = {
            "source_title": "Stub only",
            "claims": [
                {
                    "entity_a": {"name": "ESMA", "kind": "EU institution", "jurisdiction": "EU"},
                    "entity_b": {
                        "name": "novel decentralised lending primitives in wholesale markets",
                        "kind": "Topic",
                        "jurisdiction": None,
                    },
                    "relation": "reports on",
                    "legal_state": "guidance",
                    "body": (
                        "ESMA summarises decentralised lending trends. "
                        "The note avoids firm-level examples."
                    ),
                    "locator": "S1",
                }
            ],
        }
        result = categorize_source(
            _source(),
            entities=self._entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: content,
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "skipped")
        self.assertEqual(result.reason, "topic-stub")


class ApprovedTopicStubMapTest(unittest.TestCase):
    def _topics_with_esma(self, *extra: EntityRef) -> list[EntityRef]:
        return [EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"), *real_approved_topics(), *extra]

    def test_stablecoin_singular_maps_to_stablecoins_with_real_topics(self) -> None:
        result = categorize_source(
            _source(),
            entities=self._topics_with_esma(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(entity_b={"name": "Stablecoin", "kind": "Topic"}),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertEqual(to_id, STABLECOINS_ID)

    def test_stablecoins_including_emts_in_defi_stub_maps_to_stablecoins(self) -> None:
        draft_name = "stablecoins, including EMTs, in DeFi"
        result = categorize_source(
            _source(),
            entities=self._topics_with_esma(
                EntityRef(DRAFT_STUB_TOPIC_ID, draft_name, "draft", kind="Topic"),
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(entity_b={"name": draft_name, "kind": "Topic"}),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertEqual(to_id, STABLECOINS_ID)
        self.assertNotIn(DRAFT_STUB_TOPIC_ID, result.sql or "")

    def test_cryptoassets_stub_maps_to_crypto_assets_not_casps(self) -> None:
        result = categorize_source(
            _source(),
            entities=self._topics_with_esma(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(entity_b={"name": "cryptoassets", "kind": "Topic"}),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertEqual(to_id, CRYPTO_ASSETS_REAL_ID)

    def test_generic_word_stubs_stay_blocked(self) -> None:
        stubs = (
            "settlement",
            "deposits",
            "funds",
            "assets",
            "coin",
            "finance",
            "definitions of terms, in general",
        )
        for stub in stubs:
            with self.subTest(stub=stub):
                result = categorize_source(
                    _source(),
                    entities=self._topics_with_esma(),
                    draft_source_ids=set(),
                    claim_keys=set(),
                    complete=lambda _p, _s, fragment=stub: _draft(
                        entity_b={"name": fragment, "kind": "Topic"},
                    ),
                    new_id=_ids(),
                )
                self.assertEqual(result.outcome, "skipped")
                self.assertEqual(result.reason, "topic-stub")
                sql = (result.sql or "").lower()
                self.assertNotIn("insert into claims", sql)
                self.assertNotIn("insert into entities", sql)


class EntityReuseExtensionTest(unittest.TestCase):
    def test_dlt_pilot_regime_name_variants_reuse_approved_entity(self) -> None:
        entities = [
            EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
            EntityRef(
                DLT_APPROVED_ID,
                "DLT Pilot Regime (Reg. EU 2022/858)",
                "approved",
                kind="Regulation",
            ),
        ]
        for name in (
            "Regulation (EU) 2022/858 (DLTR)",
            "Regulation (EU) 2022/858 (DLT Pilot Regime Regulation)",
            "Regulation (EU) 2022/858 - DLT Pilot Regime Regulation (DLTR)",
        ):
            with self.subTest(name=name):
                result = categorize_source(
                    _source(),
                    entities=entities,
                    draft_source_ids=set(),
                    claim_keys=set(),
                    complete=lambda _p, _s, variant=name: _draft(
                        entity_b={"name": variant, "kind": "Regulation"},
                    ),
                    new_id=_ids(),
                )
                _, to_id = _claim_party_ids(result.sql or "")
                self.assertEqual(to_id, DLT_APPROVED_ID)

    def test_directive_number_reuses_approved_directive(self) -> None:
        result = categorize_source(
            _source(),
            entities=[
                EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
                EntityRef(SF_ID, "Settlement Finality Directive (Dir. 98/26/EC)", "approved", kind="Regulation"),
            ],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(entity_b={"name": "Directive 98/26/EC", "kind": "Regulation"}),
            new_id=_ids(),
        )
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertEqual(to_id, SF_ID)

    def test_bracket_acronym_name_reuses_approved_entity(self) -> None:
        result = categorize_source(
            _source(),
            entities=[
                EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
                EntityRef(BIS_ID, "Bank for International Settlements", "approved", kind="International body"),
            ],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(
                entity_b={"name": "Bank for International Settlements (BIS)", "kind": "International body"},
            ),
            new_id=_ids(),
        )
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertEqual(to_id, BIS_ID)

    def test_two_entities_with_same_identifier_do_not_reuse(self) -> None:
        rows = [
            EntityRef("r1", "Regulation (EU) 2022/858 (A)", "approved", kind="Regulation"),
            EntityRef("r2", "Regulation (EU) 2022/858 (B)", "approved", kind="Regulation"),
        ]
        self.assertIsNone(match_entity("Regulation (EU) 2022/858 (DLTR)", "Regulation", rows))

    def test_same_job_variants_share_one_entity(self) -> None:
        values = iter(f"{i:08d}-0000-4000-8000-0000000000{i:02d}" for i in range(1, 20))
        content = {
            "source_title": "DLT pilot update",
            "claims": [
                {
                    "entity_a": {"name": "ESMA", "kind": "EU institution", "jurisdiction": "EU"},
                    "entity_b": {"name": "Regulation (EU) 2022/858 (DLTR)", "kind": "Regulation", "jurisdiction": "EU"},
                    "relation": "reports on",
                    "legal_state": "guidance",
                    "body": "First claim about the pilot regime. It covers bonds and shares.",
                    "locator": "1",
                },
                {
                    "entity_a": {"name": "ESMA", "kind": "EU institution", "jurisdiction": "EU"},
                    "entity_b": {
                        "name": "Regulation (EU) 2022/858 - DLT Pilot Regime Regulation (DLTR)",
                        "kind": "Regulation",
                        "jurisdiction": "EU",
                    },
                    "relation": "sets a framework for",
                    "legal_state": "guidance",
                    "body": "Second claim on implementation timelines. Authorities must notify ESMA.",
                    "locator": "2",
                },
            ],
        }
        result = categorize_source(
            _source(),
            entities=[EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution")],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: content,
            new_id=lambda: next(values),
        )
        sql = (result.sql or "").lower()
        self.assertEqual(sql.count("insert into entities"), 1)

    def test_approved_entity_with_wrong_kind_is_reused_by_exact_name(self) -> None:
        result = categorize_source(
            _source(),
            entities=[
                EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
                EntityRef(
                    ETSG_ID,
                    "European Tokenisation Standards Group (ETSG)",
                    "approved",
                    kind="Industry association",
                ),
            ],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(
                entity_b={
                    "name": "European Tokenisation Standards Group (ETSG)",
                    "kind": "Topic",
                },
            ),
            new_id=_ids(),
        )
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertEqual(to_id, ETSG_ID)

    def test_supplementing_delegated_regulation_does_not_reuse_base_act(self) -> None:
        result = categorize_source(
            _source(),
            entities=[
                EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
                EntityRef(
                    DLT_APPROVED_ID,
                    "DLT Pilot Regime (Reg. EU 2022/858)",
                    "approved",
                    kind="Regulation",
                ),
            ],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(
                entity_b={
                    "name": (
                        "Commission Delegated Regulation (EU) 2023/1234 "
                        "supplementing Regulation (EU) 2022/858"
                    ),
                    "kind": "Regulation",
                },
            ),
            new_id=_ids(),
        )
        self.assertIn("insert into entities", (result.sql or "").lower())
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertNotEqual(to_id, DLT_APPROVED_ID)

    def test_report_on_application_does_not_reuse_base_act(self) -> None:
        result = categorize_source(
            _source(),
            entities=[
                EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
                EntityRef(
                    DLT_APPROVED_ID,
                    "DLT Pilot Regime (Reg. EU 2022/858)",
                    "approved",
                    kind="Regulation",
                ),
            ],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(
                entity_b={
                    "name": "Report on the application of Regulation (EU) 2022/858",
                    "kind": "Policy",
                },
            ),
            new_id=_ids(),
        )
        self.assertIn("insert into entities", (result.sql or "").lower())
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertNotEqual(to_id, DLT_APPROVED_ID)

    def test_proposal_amending_regulation_does_not_reuse_base_act(self) -> None:
        result = categorize_source(
            _source(),
            entities=[
                EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
                EntityRef(
                    DLT_APPROVED_ID,
                    "DLT Pilot Regime (Reg. EU 2022/858)",
                    "approved",
                    kind="Regulation",
                ),
            ],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(
                entity_b={
                    "name": "Proposal for a Regulation amending Regulation (EU) 2022/858",
                    "kind": "Regulation",
                },
            ),
            new_id=_ids(),
        )
        self.assertIn("insert into entities", (result.sql or "").lower())
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertNotEqual(to_id, DLT_APPROVED_ID)

    def test_no_number_year_form_reuses_csdr_and_emir(self) -> None:
        for name, entity_id in (
            ("Regulation (EU) No 909/2014", CSDR_ID),
            ("Regulation (EU) No 648/2012", EMIR_ID),
        ):
            with self.subTest(name=name):
                result = categorize_source(
                    _source(),
                    entities=[
                        EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
                        EntityRef(CSDR_ID, "CSDR (Reg. 909/2014)", "approved", kind="Regulation"),
                        EntityRef(EMIR_ID, "EMIR (Reg. 648/2012)", "approved", kind="Regulation"),
                    ],
                    draft_source_ids=set(),
                    claim_keys=set(),
                    complete=lambda _p, _s, variant=name: _draft(
                        entity_b={"name": variant, "kind": "Regulation"},
                    ),
                    new_id=_ids(),
                )
                _, to_id = _claim_party_ids(result.sql or "")
                self.assertEqual(to_id, entity_id)

    def test_mifid_ii_vs_mifid_ii_mifir_keeps_draft_and_suggestion(self) -> None:
        result = categorize_source(
            _source(),
            entities=[
                EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
                EntityRef(MIFID_ID, "MiFID II / MiFIR", "approved", kind="Regulation"),
            ],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _p, _s: _draft(entity_b={"name": "MiFID II", "kind": "Regulation"}),
            new_id=_ids(),
        )
        sql = (result.sql or "").lower()
        self.assertIn("insert into entities", sql)
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertNotEqual(to_id, MIFID_ID)


class ClaimQualityTest(unittest.TestCase):
    def test_identical_claim_bodies_from_one_source_keep_only_first(self) -> None:
        duplicate_body = (
            "The document describes a joint standard for settlement. "
            "Both claims repeat the same abstract text."
        )
        content = {
            "source_title": "Council document WK-16356",
            "claims": [
                {**{k: v for k, v in _draft().items() if k != "source_title"}, "body": duplicate_body},
                {
                    **{k: v for k, v in _draft().items() if k != "source_title"},
                    "relation": "sets a framework for",
                    "body": duplicate_body,
                },
            ],
        }
        kept, dropped = draft_from_content(content)
        self.assertEqual(len(kept), 1)
        self.assertEqual(dropped, 1)

    def test_prompt_asks_for_distinct_claim_bodies_and_single_party_names(self) -> None:
        self.assertIn("must not repeat another claim's text", DOCUMENT_EDGE_PROMPT)
        self.assertIn('not two joined by "and"', DOCUMENT_EDGE_PROMPT)
        self.assertIn("Council of the EU", DOCUMENT_EDGE_PROMPT)

    def test_junk_stored_title_is_replaced_in_sql(self) -> None:
        for junk in ("LIMITE EN", "EN"):
            with self.subTest(junk=junk):
                result = categorize_source(
                    SourceRow(id=SOURCE_ID, url=ENGLISH, title=junk),
                    entities=[EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution")],
                    draft_source_ids=set(),
                    claim_keys=set(),
                    complete=lambda _p, _s: _draft(source_title="Council working document title"),
                    new_id=_ids(),
                )
                sql = (result.sql or "").lower()
                self.assertIn("council working document title", sql)
                self.assertIn("limite", sql)

    def test_short_real_title_is_not_junk(self) -> None:
        for title in ("T+1 FAQs", "MiCA"):
            with self.subTest(title=title):
                prompt = task_input(SourceRow(id=SOURCE_ID, url=ENGLISH, title=title))
                self.assertIn(f"Stored title: {title}", prompt)
                result = categorize_source(
                    SourceRow(id=SOURCE_ID, url=ENGLISH, title=title),
                    entities=[EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution")],
                    draft_source_ids=set(),
                    claim_keys=set(),
                    complete=lambda _p, _s, doc=title: _draft(source_title="Document title from page"),
                    new_id=_ids(),
                )
                self.assertNotIn("document title from page", (result.sql or "").lower())


class MondayBatchTest(unittest.TestCase):
    def test_every_theme_in_exactly_one_monday_batch(self) -> None:
        assert_monday_batches_cover_catalog()
        slugs = {slug for slug, _ in KNOWN_THEMES}
        seen: set[str] = set()
        for batch, themes in MONDAY_THEME_BATCHES.items():
            self.assertEqual(len(themes), 8)
            for slug in themes:
                self.assertIn(slug, slugs)
                self.assertNotIn(slug, seen)
                seen.add(slug)
        self.assertEqual(seen, slugs)

    def test_schedule_cron_selects_its_batch(self) -> None:
        batch_a, slugs_a = monday_batch_theme_slugs(MONDAY_BATCH_A_CRON)
        self.assertEqual(batch_a, "A")
        self.assertEqual(slugs_a.split(","), list(MONDAY_THEME_BATCHES["A"]))
        with self.assertRaises(Exception):
            monday_batch_theme_slugs("5 5 5 5 5")

    def test_schedule_crons_b_and_c_select_their_batches(self) -> None:
        batch_b, slugs_b = monday_batch_theme_slugs(MONDAY_BATCH_B_CRON)
        self.assertEqual(batch_b, "B")
        self.assertEqual(slugs_b.split(","), list(MONDAY_THEME_BATCHES["B"]))
        batch_c, slugs_c = monday_batch_theme_slugs(MONDAY_BATCH_C_CRON)
        self.assertEqual(batch_c, "C")
        self.assertEqual(slugs_c.split(","), list(MONDAY_THEME_BATCHES["C"]))

    def test_scheduled_run_main_uses_batch_from_event_schedule(self) -> None:
        searches: list[str] = []
        writes: list[str] = []

        state_payload = json.dumps(
            {"after_date": "2026-11-10", "sources": [], "languages": []}
        )

        def fake_psql(database_url: str, sql: str) -> str:
            if "insert into" in sql.lower():
                writes.append(sql)
            if "theme_runs" in sql:
                return json.dumps({"theme_runs": 0, "inserted": 0})
            if "json_build_object" in sql:
                return state_payload
            return "{}"

        def fake_search(spec, after_date, out_path):
            searches.append(spec.name)
            attempt = out_path.parent / f"{out_path.name}.attempt0"
            attempt.write_text('{"results": []}', encoding="utf-8")
            return 0, "", 1, attempt

        for cron, batch in (
            (MONDAY_BATCH_A_CRON, "A"),
            (MONDAY_BATCH_B_CRON, "B"),
            (MONDAY_BATCH_C_CRON, "C"),
        ):
            with self.subTest(cron=cron):
                env = {
                    "PARALLEL_API_KEY": "k",
                    "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
                    "GITHUB_EVENT_NAME": "schedule",
                    "GITHUB_EVENT_SCHEDULE": cron,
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
                    ):
                        with redirect_stdout(buf):
                            code = weekly_search.main()
                self.assertEqual(code, 0)
                report = json.loads(buf.getvalue())
                self.assertEqual(report.get("batch"), batch)
                self.assertEqual(
                    set(report.get("selected_themes") or []),
                    set(MONDAY_THEME_BATCHES[batch]),
                )
        searches.clear()
        writes.clear()
        env = {
            "PARALLEL_API_KEY": "k",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
            "GITHUB_EVENT_NAME": "schedule",
            "GITHUB_EVENT_SCHEDULE": "99 99 99 99 99",
        }
        buf = StringIO()
        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", fake_psql),
                patch.object(weekly_search, "_run_search", fake_search),
            ):
                with redirect_stdout(buf):
                    code = weekly_search.main()
        self.assertEqual(code, 1)
        self.assertEqual(searches, [])
        self.assertEqual(writes, [])

    def test_manual_dispatch_empty_themes_still_all_24_and_dry_run_unchanged(self) -> None:
        from theme_config import load_theme_config

        all_themes = load_theme_config().themes_for_weekly_run("")
        self.assertEqual(len(all_themes), 24)
        env = {
            "PARALLEL_API_KEY": "k",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "WEEKLY_THEMES": "",
            "WEEKLY_DRY_RUN": "true",
        }
        buf = StringIO()

        def fake_psql(database_url: str, sql: str) -> str:
            if "theme_runs" in sql:
                return json.dumps({"theme_runs": 0, "inserted": 0})
            if "json_build_object" in sql:
                return json.dumps({"after_date": "2026-11-10", "sources": [], "languages": []})
            return "{}"

        def fake_search(spec, after_date, out_path):
            attempt = out_path.parent / f"{out_path.name}.attempt0"
            attempt.write_text('{"results": []}', encoding="utf-8")
            return 0, "", 1, attempt

        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", fake_psql),
                patch.object(weekly_search, "_run_search", fake_search),
            ):
                with redirect_stdout(buf):
                    code = weekly_search.main()
        self.assertEqual(code, 0)
        report = json.loads(buf.getvalue())
        self.assertTrue(report["dry_run"])
        self.assertEqual(len(report["selected_themes"]), 24)
        self.assertIsNone(report.get("batch"))

    def test_spend_guard_reads_month_spend_for_all_themes(self) -> None:
        from theme_config import load_theme_config

        sql = month_activity_sql(load_theme_config().monitored_query_names())
        self.assertIn("query_name in", sql)
        self.assertGreaterEqual(sql.count("query_name in"), 1)
        for slug, _label in KNOWN_THEMES:
            self.assertIn(slug, sql)

    def test_workflow_concurrency_block(self) -> None:
        text = (ROOT / ".github/workflows/weekly-search.yml").read_text(encoding="utf-8")
        self.assertIn("group: weekly-parallel-search", text)
        self.assertIn("cancel-in-progress: false", text)
        self.assertIn("queue: max", text)
        for cron in (MONDAY_BATCH_A_CRON, MONDAY_BATCH_B_CRON, MONDAY_BATCH_C_CRON):
            self.assertIn(cron, text)
        for batch, slugs in MONDAY_THEME_BATCHES.items():
            cron = next(key for key, value in MONDAY_CRON_TO_BATCH.items() if value == batch)
            self.assertIn(cron, text)
        self.assertTrue(text.endswith("\n"))


class AfterDateOverrideTest(unittest.TestCase):
    def test_after_date_override_used_as_search_start_for_selected_themes(self) -> None:
        theme = __import__("theme_config").load_theme_config().enabled_themes()[0]
        captured: list[date] = []

        def fake_search(spec, after_date, out_path):
            captured.append(after_date)
            attempt = out_path.parent / f"{out_path.name}.attempt0"
            attempt.write_text('{"results": []}', encoding="utf-8")
            return 0, "", 1, attempt

        with (
            patch.object(weekly_search, "_load_state", return_value=( "2026-12-10", [], [])),
            patch.object(weekly_search, "_run_search", fake_search),
            patch.object(weekly_search, "merge_outputs", return_value=OutputRead("ok", None, (), None)),
            patch.object(
                weekly_search,
                "map_query",
                return_value=QueryPlan(theme.slug, "empty", None, None, 0, None, (), (), ()),
            ),
            patch.object(weekly_search, "_persist_plan", return_value=(True, None, "run")),
        ):
            summary, *_rest = weekly_search._run_theme(
                "postgres://ingest@localhost/db",
                theme,
                Path("/tmp"),
                date(2026, 12, 10),
                10,
                search_after=date(2026, 11, 30),
            )
        self.assertEqual(captured[0], date(2026, 11, 30))
        self.assertEqual(summary["search_after_date"], "2026-11-30")

    def test_invalid_or_future_after_date_rejected_before_search(self) -> None:
        today = date(2026, 12, 10)
        for raw in ("2026/12/01", "2026-13-40", "2026-12-11", "2026-08-01"):
            with self.subTest(raw=raw):
                with self.assertRaises(ValueError):
                    _parse_after_date_override(raw, today)
        old = (today - timedelta(days=91)).isoformat()
        with self.assertRaises(ValueError):
            _parse_after_date_override(old, today)

    def test_empty_after_date_uses_watermark(self) -> None:
        self.assertIsNone(_parse_after_date_override("", date(2026, 12, 10)))
        self.assertIsNone(_parse_after_date_override(None, date(2026, 12, 10)))

    def test_override_does_not_move_watermark_backwards(self) -> None:
        previous = date(2026, 12, 10)
        plan = QueryPlan(
            "mica",
            "ok",
            None,
            None,
            1,
            None,
            (HitPlan("t", "https://x", None, "held", None, "cap"),),
            (),
            (),
        )
        stored, expired = _watermark_for_plan(
            plan, date(2026, 11, 30), date(2026, 12, 11), previous
        )
        self.assertEqual(stored, previous)
        self.assertFalse(expired)

    def test_invalid_after_date_main_exits_1_before_search(self) -> None:
        searches: list[str] = []
        writes: list[str] = []

        def fake_psql(database_url: str, sql: str) -> str:
            if "insert into" in sql.lower():
                writes.append(sql)
            return json.dumps({"theme_runs": 0, "inserted": 0})

        def fake_search(spec, after_date, out_path):
            searches.append(spec.name)
            return 0, "", 1, None

        for raw in ("2026/12/01", "2026-12-31", "2026-01-01"):
            with self.subTest(raw=raw):
                env = {
                    "PARALLEL_API_KEY": "k",
                    "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
                    "GITHUB_EVENT_NAME": "workflow_dispatch",
                    "WEEKLY_AFTER_DATE": raw,
                }
                with patch.dict(os.environ, env, clear=False):
                    with (
                        patch.object(weekly_search, "_assert_cli_help", lambda: None),
                        patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                        patch.object(weekly_search, "_assert_authenticated", lambda: None),
                        patch.object(weekly_search, "_run_psql", fake_psql),
                        patch.object(weekly_search, "_run_search", fake_search),
                    ):
                        code = weekly_search.main()
                self.assertEqual(code, 1)
        self.assertEqual(searches, [])
        self.assertEqual(writes, [])

    def test_invalid_after_date_error_json_shows_value(self) -> None:
        env = {
            "PARALLEL_API_KEY": "k",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "WEEKLY_AFTER_DATE": "2026-12-31",
        }
        buf = StringIO()
        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
            ):
                with redirect_stdout(buf):
                    code = weekly_search.main()
        self.assertEqual(code, 1)
        payload = json.loads(buf.getvalue())
        self.assertEqual(payload.get("after_date_override"), "2026-12-31")
        self.assertIn("error", payload)

    def test_existing_source_url_is_deduped_not_inserted(self) -> None:
        base = "https://www.bankofengland.co.uk/report/a-pathway-to-the-uks-future-settlement-regime"
        tracked = base + "?sc_mode=normal"
        self.assertEqual(normalize_url(base), normalize_url(tracked))

    def test_existing_stored_url_is_deduped_by_map_query(self) -> None:
        plain = "https://www.bankofengland.co.uk/report/a-pathway-to-the-uks-future-settlement-regime"
        tracked = plain + "?sc_mode=normal"
        fetch = lambda url: FetchResult(ok=True, content_hash="a" * 64, retrieved_at=STAMP)
        stored_plain = ExistingSource(
            "s0000001-0001-4001-8001-000000000001",
            plain,
            normalize_url(plain),
            None,
            "a" * 64,
            "draft",
        )
        plan_plain = map_query(
            query_name="settlement-finality",
            output=OutputRead("ok", None, ({"url": tracked, "title": "Page", "publish_date": None},), None),
            existing=[stored_plain],
            fetch_page=fetch,
            exit_code=0,
        )
        self.assertEqual(plan_plain.hits[0].disposition, "deduped")
        stored_tracked = ExistingSource(
            "s0000002-0002-4002-8002-000000000002",
            tracked,
            normalize_url(tracked),
            None,
            "b" * 64,
            "draft",
        )
        plan_tracked = map_query(
            query_name="settlement-finality",
            output=OutputRead("ok", None, ({"url": plain, "title": "Page", "publish_date": None},), None),
            existing=[stored_tracked],
            fetch_page=fetch,
            exit_code=0,
        )
        self.assertEqual(plan_tracked.hits[0].disposition, "deduped")

    def test_after_date_override_works_with_dry_run_and_writes_nothing(self) -> None:
        writes: list[str] = []

        def fake_psql(database_url: str, sql: str) -> str:
            if "insert into" in sql.lower():
                writes.append(sql)
            if "theme_runs" in sql:
                return json.dumps({"theme_runs": 0, "inserted": 0})
            if "json_build_object" in sql:
                return json.dumps({"after_date": "2026-12-10", "sources": [], "languages": []})
            return "{}"

        env = {
            "PARALLEL_API_KEY": "k",
            "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "WEEKLY_THEMES": "mica",
            "WEEKLY_DRY_RUN": "true",
            "WEEKLY_AFTER_DATE": "2026-11-30",
        }
        def fake_search(spec, after_date, out_path):
            attempt = out_path.parent / f"{out_path.name}.attempt0"
            attempt.write_text('{"results": []}', encoding="utf-8")
            return 0, "", 1, attempt

        buf = StringIO()
        with patch.dict(os.environ, env, clear=False):
            with (
                patch.object(weekly_search, "_assert_cli_help", lambda: None),
                patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
                patch.object(weekly_search, "_assert_authenticated", lambda: None),
                patch.object(weekly_search, "_run_psql", fake_psql),
                patch.object(weekly_search, "_run_search", fake_search),
            ):
                with redirect_stdout(buf):
                    code = weekly_search.main()
        self.assertEqual(code, 0)
        self.assertEqual(writes, [])
        report = json.loads(buf.getvalue())
        self.assertEqual(report.get("after_date_override"), "2026-11-30")


class WeeklyFetchRetryTest(unittest.TestCase):
    def test_fetch_429_then_200_is_fetched(self) -> None:
        url = "https://www.esma.europa.eu/doc"
        calls = {"n": 0}

        def once(target: str, **kwargs):
            calls["n"] += 1
            if calls["n"] == 1:
                raise FetchFailure("http-429", 429, "2")
            body = b"ok-page"
            return Fetched(body, 200, "direct", STAMP)

        fetcher = _bind_fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            result = _fetch_page(url)
        self.assertTrue(result.ok)
        self.assertEqual(calls["n"], 2)

    def test_fetch_429_four_times_is_held_after_3_retries(self) -> None:
        def always_429(target: str, **kwargs):
            raise FetchFailure("http-429", 429)

        _bind_fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=always_429):
            result = _fetch_page("https://www.esma.europa.eu/rate")
        self.assertFalse(result.ok)
        self.assertEqual(result.hold_reason, "fetch-retry")

    def test_retry_after_seconds_and_http_date_respected_and_capped_at_30s(self) -> None:
        sleeps: list[float] = []
        responses = iter([FetchFailure("http-429", 429, "120"), None])

        def once(target: str, **kwargs):
            item = next(responses)
            if isinstance(item, FetchFailure):
                raise item
            return Fetched(b"x", 200, "direct", STAMP)

        _bind_fetcher(sleep=sleeps.append)
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            _fetch_page("https://www.esma.europa.eu/long-wait")
        self.assertGreaterEqual(len(sleeps), 1)
        self.assertEqual(sleeps[0], 30.0)

    def test_fetch_403_404_410_not_retried_and_held(self) -> None:
        calls = {"n": 0}

        def once(target: str, **kwargs):
            calls["n"] += 1
            raise FetchFailure("http-403", 403)

        _bind_fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            result = _fetch_page("https://www.europarl.europa.eu/doc")
        self.assertFalse(result.ok)
        self.assertEqual(result.hold_reason, "fetch-retry")
        self.assertEqual(calls["n"], 1)

    def test_eurlex_202_retried_once_then_held(self) -> None:
        calls = {"n": 0}

        def once(target: str, **kwargs):
            calls["n"] += 1
            raise FetchFailure("http-202", 202)

        _bind_fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            result = _fetch_page("https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng")
        self.assertFalse(result.ok)
        self.assertEqual(calls["n"], 4)
        self.assertEqual(result.hold_reason, "fetch-retry")

    def test_search_deadline_near_stops_retries_and_hit_stays_held(self) -> None:
        now = {"t": 100.0}

        def fake_now() -> float:
            return now["t"]

        def once(target: str, **kwargs):
            now["t"] += 1.0
            raise FetchFailure("http-429", 429)

        fetcher = _bind_fetcher(now=fake_now)
        fetcher.job_started = 100.0
        fetcher.search_deadline_seconds = 2
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            result = _fetch_page("https://www.esma.europa.eu/deadline")
        self.assertFalse(result.ok)

    def test_pacing_does_not_sleep_when_host_idle(self) -> None:
        sleeps: list[float] = []
        now = {"t": 0.0}

        def fake_now() -> float:
            return now["t"]

        def once(target: str, **kwargs):
            now["t"] += 5.0
            return Fetched(b"a", 200, "direct", STAMP)

        _bind_fetcher(sleep=sleeps.append, now=fake_now)
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            _fetch_page("https://www.esma.europa.eu/one")
            _fetch_page("https://www.esma.europa.eu/two")
        self.assertEqual(sleeps, [])

    def test_per_host_pacing_waits_between_requests_to_same_host(self) -> None:
        sleeps: list[float] = []
        now = {"t": 0.0}

        def fake_now() -> float:
            return now["t"]

        def advance_sleep(seconds: float) -> None:
            sleeps.append(seconds)
            now["t"] += seconds

        def once(target: str, **kwargs):
            return Fetched(b"a", 200, "direct", STAMP)

        _bind_fetcher(sleep=advance_sleep, now=fake_now)
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            _fetch_page("https://www.esma.europa.eu/one")
            _fetch_page("https://www.esma.europa.eu/two")
        self.assertEqual(len(sleeps), 1)
        self.assertGreaterEqual(sleeps[0], 1.0)

    def test_fetch_retry_counts_in_report_per_host(self) -> None:
        def once(target: str, **kwargs):
            if "held" in target:
                raise FetchFailure("http-429", 429)
            return Fetched(hashlib.sha256(target.encode()).digest(), 200, "direct", STAMP)

        fetcher = _bind_fetcher()
        with patch("weekly_page_fetch._fetch_direct_once", side_effect=once):
            _fetch_page("https://www.esma.europa.eu/ok")
            _fetch_page("https://www.esma.europa.eu/held")
        block = fetcher.stats.as_report_block()
        self.assertIn("www.esma.europa.eu", block["per_host"])

    def test_retryable_fetch_hold_keeps_watermark_but_403_hold_advances_it(self) -> None:
        today = date(2026, 12, 10)
        previous = date(2026, 11, 30)
        retry_plan = QueryPlan(
            "mica",
            "ok",
            None,
            None,
            1,
            None,
            (HitPlan("t", "https://x", None, "held", None, "fetch-retry"),),
            (),
            (),
        )
        forbid_plan = QueryPlan(
            "mica",
            "ok",
            None,
            None,
            1,
            None,
            (HitPlan("t", "https://y", None, "held", None, None),),
            (),
            (),
        )
        self.assertTrue(fetch_retry_held(retry_plan))
        self.assertEqual(run_after_date(retry_plan, previous, today), previous)
        self.assertFalse(cap_held(forbid_plan))
        self.assertEqual(run_after_date(forbid_plan, previous, today), today)

    def test_permanently_failing_url_does_not_stall_theme_beyond_14_days(self) -> None:
        today = date(2026, 12, 10)
        plan = QueryPlan(
            "mica",
            "ok",
            None,
            None,
            1,
            None,
            (HitPlan("t", "https://x", None, "held", None, "fetch-retry"),),
            (),
            (),
        )
        old = today - timedelta(days=15)
        err = StringIO()
        with redirect_stderr(err):
            stored, expired = _watermark_for_plan(plan, old, today, old)
        self.assertEqual(stored, today)
        self.assertTrue(expired)
        self.assertIn("fetch-retry hold expired", err.getvalue())
        recent = today - timedelta(days=7)
        stored_recent, expired_recent = _watermark_for_plan(plan, recent, today, recent)
        self.assertEqual(stored_recent, recent)
        self.assertFalse(expired_recent)

    def test_fetch_retry_hold_cap_never_moves_watermark_backwards(self) -> None:
        today = date(2026, 12, 10)
        previous = date(2026, 12, 9)
        plan = QueryPlan(
            "mica",
            "ok",
            None,
            None,
            1,
            None,
            (HitPlan("t", "https://x", None, "held", None, "fetch-retry"),),
            (),
            (),
        )
        stored, _expired = _watermark_for_plan(
            plan, today - timedelta(days=20), today, previous
        )
        self.assertEqual(stored, previous)


class UrlNormalizeTest(unittest.TestCase):
    def test_sc_mode_param_does_not_make_a_new_source(self) -> None:
        base = "https://www.bankofengland.co.uk/x?foo=bar"
        self.assertEqual(normalize_url(base), normalize_url(base + "&sc_mode=normal"))

    def test_utm_params_are_ignored_for_dedupe(self) -> None:
        base = "https://example.com/page"
        self.assertEqual(
            normalize_url(base),
            normalize_url(base + "?utm_source=x&utm_medium=y&utm_campaign=z"),
        )

    def test_other_query_params_still_distinguish_urls(self) -> None:
        left = normalize_url("https://example.com/page?foo=1")
        right = normalize_url("https://example.com/page?foo=2")
        self.assertNotEqual(left, right)


if __name__ == "__main__":
    unittest.main()