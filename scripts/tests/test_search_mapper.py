#!/usr/bin/env python3
"""Mapper tests for the weekly search. Fixture JSON, no network."""

from __future__ import annotations

import hashlib
import io
import json
import os
import re
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from unittest.mock import patch
from dataclasses import asdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from search_mapper import (  # noqa: E402
    dedupe_url_key,
    ExistingLanguage,
    ExistingSource,
    FetchResult,
    HitPlan,
    LanguageInsert,
    LanguageUpdate,
    OutputRead,
    QueryPlan,
    SourceInsert,
    SourceUpdate,
    build_search_argv,
    classify_page,
    cli_after_date,
    _apply_known,
    _matches,
    map_query,
    normalize_url,
    relevance_drop_reason,
    _esma_language_variant_drop,
    previous_week_monday,
    read_output,
    render_sql,
    search_spec,
    stored_after_date,
)
from theme_config import load_theme_config  # noqa: E402
import weekly_search  # noqa: E402
import urllib.parse

from weekly_search import psql_argv  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"
RUN_ID = "33333333-3333-4333-8333-333333333333"
STARTED = "2026-11-17T06:00:00+00:00"
FINISHED = "2026-11-17T06:00:02+00:00"
NEW_ID = "22222222-2222-4222-8222-222222222222"
S1_HASH = "58b18cee8aabd9efad74a528a5062b5a684ddf335b3119392a0f645dbb560cca"
ESMA_URL = "https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/dlt-pilot-regime"
APPROVED_ESMA_ID = "5f3c20d6-10f3-4b5d-87d7-c865f4bcd513"
HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
SQL_REFUSAL = (
    "last_verified_at",
    "promote_",
    "insert into claims",
    "insert into events",
    "insert into entities",
    "approved",
)


def _sources(rows: list[dict]) -> list[ExistingSource]:
    return [
        ExistingSource(
            id=row["id"],
            url=row["url"],
            url_normalized=row["url_normalized"],
            celex=row.get("celex"),
            content_hash=row.get("content_hash"),
            review_status=row["review_status"],
        )
        for row in rows
    ]


def _fetch_from_fixture(fixture: dict):
    calls: list[str] = []

    def fetch_page(url: str) -> FetchResult:
        calls.append(url)
        item = fixture["fetches"].get(url)
        if item is None:
            raise AssertionError(f"unexpected fetch {url}")
        if "body" in item:
            content_hash = hashlib.sha256(item["body"].encode("utf-8")).hexdigest()
        else:
            content_hash = item["content_hash"]
        return FetchResult(ok=True, content_hash=content_hash, retrieved_at=item["retrieved_at"])

    return fetch_page, calls


def _load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def _map(fixture: dict, output=None, exit_code: int | None = 0):
    fetch_page, calls = _fetch_from_fixture(fixture)
    if output is None:
        raw = json.dumps(fixture["output"])
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", delete=False) as handle:
            handle.write(raw)
            path = handle.name
        try:
            output = read_output(0, path)
        finally:
            os.unlink(path)
    plan = map_query(
        query_name=fixture["query_name"],
        output=output,
        existing=_sources(fixture["existing"]),
        fetch_page=fetch_page,
        exit_code=exit_code,
        new_id=lambda: NEW_ID,
    )
    return plan, calls


def _sql(plan, after: date | None = None, exit_code: int | None = 0) -> str:
    return render_sql(
        plan,
        run_id=RUN_ID,
        started_at=STARTED,
        finished_at=FINISHED,
        after_date=after or date(2026, 11, 17),
        exit_code=exit_code if exit_code is not None else plan.exit_code,
    )


class WeeklySearchMapperTest(unittest.TestCase):
    def test_eurlex_celex_query_folds_to_one_key(self) -> None:
        encoded = "https://eur-lex.europa.eu/legal-content/EN/TXT?uri=celex%3A52025PC0943"
        plain = "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943"
        self.assertEqual(normalize_url(encoded), normalize_url(plain))
        stored = ExistingSource(
            id="11111111-1111-4111-8111-111111111111",
            url=plain,
            url_normalized=normalize_url(plain),
            celex=None,
            content_hash=None,
            review_status="approved",
        )
        matched, _extras = _matches([stored], "52025PC0943", encoded)
        self.assertEqual(matched[0].id, stored.id)
        self.assertEqual(
            normalize_url("https://example.test/a?Id=AbC"),
            "https://example.test/a?id=AbC",
        )

    def test_empty_results_do_not_set_last_verified_at(self) -> None:
        fixture = _load("empty_results.json")
        plan, calls = _map(fixture)
        sql = _sql(plan)

        self.assertEqual(plan.outcome, "empty")
        self.assertEqual(plan.result_count, 0)
        self.assertEqual(plan.hits, ())
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.updates, ())
        self.assertEqual(calls, [])
        self.assertNotIn("last_verified_at", sql)
        self.assertNotIn("update sources", sql)
        self.assertNotIn("insert into sources", sql)
        self.assertIn("'empty'", sql)
        self.assertEqual(fixture["existing"][0]["last_verified_at"], None)

    def test_duplicate_of_s1_does_not_insert_another_source(self) -> None:
        fixture = _load("duplicate_s1.json")
        plan, calls = _map(fixture)
        dumped = json.dumps(asdict(plan))
        sql = _sql(plan)

        self.assertEqual(plan.outcome, "ok")
        self.assertEqual(len(plan.hits), 1)
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(plan.hits[0].source_id, fixture["existing"][0]["id"])
        self.assertEqual(plan.hits[0].publish_date, "2022-06-02")
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.updates, ())
        self.assertEqual(
            calls,
            ["https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858"],
        )
        self.assertNotIn("do-not-store-this-excerpt", dumped)
        self.assertNotIn("do-not-store-this-excerpt", sql)
        self.assertNotIn("last_verified_at", sql)
        self.assertNotIn("insert into sources", sql)
        self.assertNotIn("insert into claims", sql.lower())
        self.assertNotIn("insert into events", sql.lower())
        self.assertEqual(fixture["existing"][0]["last_verified_at"], None)
        self.assertEqual(fixture["existing"][0]["content_hash"], S1_HASH)

    def test_new_hash_on_s1_updates_the_draft_and_does_not_insert(self) -> None:
        fixture = _load("duplicate_s1.json")
        fixture["existing"][0]["content_hash"] = None
        fixture["fetches"] = {
            "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858": {
                "body": "changed-bytes",
                "retrieved_at": "2026-11-17T12:00:00+00:00",
            }
        }
        plan, _calls = _map(fixture)
        expected = hashlib.sha256(b"changed-bytes").hexdigest()

        self.assertEqual(plan.inserts, ())
        self.assertEqual(len(plan.updates), 1)
        self.assertEqual(plan.updates[0].id, fixture["existing"][0]["id"])
        self.assertEqual(plan.updates[0].content_hash, expected)
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertNotIn("last_verified_at", _sql(plan))
        self.assertIsNone(fixture["existing"][0]["last_verified_at"])

    def test_approved_esma_new_hash_is_held(self) -> None:
        fixture = _load("approved_esma_new_hash.json")
        plan, calls = _map(fixture)
        sql = _sql(plan)
        bare = re.sub(r"'(?:''|[^'])*'", "''", sql).lower()

        self.assertEqual(calls, [ESMA_URL])
        self.assertEqual(len(plan.hits), 1)
        self.assertEqual(plan.hits[0].disposition, "held")
        self.assertEqual(plan.hits[0].source_id, APPROVED_ESMA_ID)
        self.assertEqual(plan.hits[0].title, "DLT Pilot Regime")
        self.assertEqual(plan.hits[0].url, ESMA_URL)
        self.assertEqual(plan.hits[0].publish_date, "2026-11-30")
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.updates, ())
        self.assertNotIn("insert into sources", sql)
        self.assertNotIn("update sources", sql)
        self.assertNotIn("rights_class", sql)
        self.assertNotIn("do-not-store-this-excerpt", sql)
        for token in SQL_REFUSAL:
            self.assertNotIn(token, bare)
        self.assertEqual(fixture["existing"][0]["content_hash"], HASH_A)
        self.assertEqual(fixture["existing"][0]["review_status"], "approved")
        self.assertIsNone(fixture["existing"][0]["last_verified_at"])
        self.assertIsNone(fixture["existing"][0]["rights_class"])

    def test_held_approved_hit_does_not_append_a_phantom_draft(self) -> None:
        fixture = _load("approved_esma_new_hash.json")
        fixture["output"]["results"].append(dict(fixture["output"]["results"][0]))
        plan, _calls = _map(fixture)
        self.assertEqual([hit.disposition for hit in plan.hits], ["held", "held"])
        self.assertEqual([hit.source_id for hit in plan.hits], [APPROVED_ESMA_ID, APPROVED_ESMA_ID])
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.updates, ())

        sources = _sources(fixture["existing"])
        fetched = FetchResult(ok=True, content_hash=HASH_B, retrieved_at="2026-11-30T06:00:00+00:00")
        hit, insert, update = _apply_known(
            list(sources),
            title="DLT Pilot Regime",
            url=ESMA_URL,
            hit_url=ESMA_URL,
            publish_date="2026-11-30",
            normalized=normalize_url(ESMA_URL),
            celex=None,
            fetched=fetched,
            sources=sources,
            inserts=[],
            new_id=lambda: NEW_ID,
        )
        self.assertEqual(hit.disposition, "held")
        self.assertEqual(hit.source_id, APPROVED_ESMA_ID)
        self.assertIsNone(insert)
        self.assertIsNone(update)
        self.assertEqual([row.id for row in sources], [APPROVED_ESMA_ID])
        self.assertEqual(sources[0].content_hash, HASH_A)
        self.assertEqual(sources[0].review_status, "approved")

    def test_approved_same_hash_is_still_deduped(self) -> None:
        fixture = _load("approved_esma_new_hash.json")
        fixture["fetches"][ESMA_URL]["content_hash"] = HASH_A
        plan, _calls = _map(fixture)
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(plan.hits[0].source_id, APPROVED_ESMA_ID)
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.updates, ())

    def test_needs_review_new_hash_is_still_deduped(self) -> None:
        fixture = _load("approved_esma_new_hash.json")
        fixture["existing"][0]["review_status"] = "needs_review"
        plan, _calls = _map(fixture)
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(plan.hits[0].source_id, APPROVED_ESMA_ID)
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.updates, ())
        self.assertNotIn("update sources", _sql(plan))

    def test_celex_only_new_url_still_inserts_a_superseding_draft(self) -> None:
        approved_id = "44444444-4444-4444-8444-444444444444"
        stored = "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng"
        hit_url = "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858"
        fixture = {
            "query_name": "dltpr",
            "output": {
                "results": [
                    {
                        "url": hit_url,
                        "title": "Regulation (EU) 2022/858",
                        "publish_date": "2022-06-02",
                    }
                ]
            },
            "existing": [
                {
                    "id": approved_id,
                    "url": stored,
                    "url_normalized": stored,
                    "celex": "32022R0858",
                    "content_hash": HASH_A,
                    "review_status": "approved",
                    "last_verified_at": None,
                }
            ],
            "fetches": {
                hit_url: {
                    "content_hash": HASH_B,
                    "retrieved_at": "2026-11-30T06:00:00+00:00",
                }
            },
        }
        plan, calls = _map(fixture)
        sql = _sql(plan)

        self.assertEqual(calls, [hit_url])
        self.assertEqual(plan.hits[0].disposition, "inserted")
        self.assertEqual(plan.updates, ())
        self.assertEqual(len(plan.inserts), 1)
        insert = plan.inserts[0]
        self.assertEqual(insert.supersedes_source_id, approved_id)
        self.assertEqual(insert.url_normalized, normalize_url(hit_url))
        self.assertNotEqual(insert.url_normalized, stored)
        self.assertEqual(insert.content_hash, HASH_B)
        self.assertEqual(insert.celex, "32022R0858")
        self.assertIn("insert into sources", sql)
        self.assertNotIn("update sources", sql)
        self.assertIn(approved_id, sql)
        self.assertEqual(fixture["existing"][0]["content_hash"], HASH_A)

    def test_draft_is_preferred_over_approved_for_the_same_url(self) -> None:
        fixture = _load("approved_esma_new_hash.json")
        draft_id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        fixture["existing"].append(
            {
                "id": draft_id,
                "url": ESMA_URL,
                "url_normalized": ESMA_URL,
                "celex": None,
                "content_hash": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
                "review_status": "draft",
                "last_verified_at": None,
            }
        )
        plan, _calls = _map(fixture)
        sql = _sql(plan)

        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(plan.hits[0].source_id, draft_id)
        self.assertEqual(plan.inserts, ())
        self.assertEqual(len(plan.updates), 1)
        self.assertEqual(plan.updates[0].id, draft_id)
        self.assertEqual(plan.updates[0].content_hash, HASH_B)
        self.assertIn("update sources", sql)
        self.assertNotIn("insert into sources", sql)
        self.assertNotIn(APPROVED_ESMA_ID, sql)
        self.assertEqual(fixture["existing"][0]["content_hash"], HASH_A)
        self.assertEqual(fixture["existing"][0]["review_status"], "approved")

    def test_a_hit_with_no_date_inserts_a_source_with_no_publication_date(self) -> None:
        for raw in (None, "", "2026-13-45", "15 January 2026"):
            fixture = _load("new_allowlisted.json")
            result = fixture["output"]["results"][0]
            if raw is None:
                del result["publish_date"]
            else:
                result["publish_date"] = raw
            plan, _calls = _map(fixture)
            sql = _sql(plan)

            self.assertEqual(len(plan.inserts), 1, raw)
            self.assertIsNone(plan.inserts[0].publication_date, raw)
            self.assertEqual(plan.inserts[0].publisher, "ESMA", raw)
            self.assertEqual(plan.hits[0].disposition, "inserted", raw)
            values = sql.split("insert into sources (", 1)[1].split(") values (", 1)[1].split(");", 1)[0]
            self.assertTrue(values.rstrip().endswith("null,\n  null,\n  'ESMA'"), raw)

    def test_new_allowlisted_url_becomes_a_draft_source(self) -> None:
        fixture = _load("new_allowlisted.json")
        plan, calls = _map(fixture)
        dumped = json.dumps(asdict(plan))
        sql = _sql(plan)
        expected_hash = hashlib.sha256(b"official-page").hexdigest()
        column_list = sql.split("insert into sources (", 1)[1].split(") values", 1)[0]

        self.assertEqual(plan.outcome, "ok")
        self.assertEqual(calls, [
            "https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/dlt-pilot-regime",
        ])
        self.assertEqual(len(plan.inserts), 1)
        insert = plan.inserts[0]
        self.assertEqual(insert.id, NEW_ID)
        self.assertEqual(insert.content_hash, expected_hash)
        self.assertIsNone(insert.celex)
        self.assertIsNone(insert.supersedes_source_id)
        self.assertEqual(insert.title, "ESMA's DLT Pilot Regime")
        self.assertEqual(plan.hits[0].disposition, "inserted")
        self.assertEqual(plan.hits[0].publish_date, "2026-01-15")
        self.assertEqual(insert.publication_date, "2026-01-15")
        self.assertEqual(insert.publisher, "ESMA")
        self.assertEqual(plan.updates, ())
        self.assertNotIn("publish_date", column_list)
        self.assertIn("publication_date", column_list)
        self.assertIn("publisher", column_list)
        self.assertIn("'2026-01-15',\n  'ESMA'\n);", sql)
        self.assertNotIn("rights_class", column_list)
        self.assertNotIn("review_status", column_list)
        self.assertNotIn("last_verified_at", sql)
        self.assertNotIn("'); drop table sources; --", dumped)
        self.assertNotIn("'); drop table sources; --", sql)
        self.assertIn("ESMA''s DLT Pilot Regime", sql)
        self.assertIn("set local role ingest;", sql)
        self.assertNotIn("approved", sql.lower().replace("'esma''s dlt pilot regime'", ""))
        self.assertNotIn("insert into claims", sql.lower())
        self.assertNotIn("insert into events", sql.lower())
        self.assertNotIn("promote_", sql.lower())

    def test_new_allowlisted_insert_sets_the_mapped_theme_label(self) -> None:
        fixture = _load("new_allowlisted.json")
        plan, _calls = _map(fixture)
        sql = _sql(plan)
        column_list = sql.split("insert into sources (", 1)[1].split(") values", 1)[0]
        values = sql.split("insert into sources (", 1)[1].split(") values (", 1)[1].split(");", 1)[0]
        topic_value = [line.strip().rstrip(",") for line in values.strip().splitlines()][7]

        self.assertEqual(len(plan.inserts), 1)
        self.assertIsNone(plan.inserts[0].supersedes_source_id)
        config = load_theme_config()
        self.assertEqual(plan.inserts[0].topic, config.label_for("dltpr"))
        self.assertEqual(config.label_for("dltpr"), config.label_for("pilot-regime"))
        self.assertEqual(config.label_for("dltpr"), "DLT Pilot Regime")
        self.assertIn("topic", column_list)
        self.assertNotIn("rights_class", column_list)
        self.assertNotIn("review_status", column_list)
        self.assertEqual(topic_value, "'DLT Pilot Regime'")
        self.assertNotIn("source_themes", sql)
        self.assertNotIn("entity_themes", sql)
        self.assertNotIn("last_verified_at", sql)
        bare = re.sub(r"'(?:''|[^'])*'", "''", sql).lower()
        for token in SQL_REFUSAL:
            self.assertNotIn(token, bare)

    def test_each_weekly_query_tags_a_new_insert_with_its_theme_label(self) -> None:
        config = load_theme_config()
        self.assertEqual(config.label_for("dltpr"), "DLT Pilot Regime")
        self.assertEqual(config.label_for("misp"), "Market Integration & Supervision Package")
        self.assertEqual(config.label_for("pontes-appia"), "Interoperability & bridges to TARGET")
        for theme in config.enabled_themes():
            self.assertEqual(config.label_for(theme.slug), theme.topic_label)
            for legacy in theme.legacy_query_names:
                self.assertEqual(config.label_for(legacy), theme.topic_label)
        cases = (
            (
                "misp",
                "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52025PC0943",
            ),
            (
                "pontes-appia",
                "https://www.ecb.europa.eu/paym/target/pontes/html/index.en.html",
            ),
            (
                "pilot-regime",
                "https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/dlt-pilot-regime",
            ),
            (
                "mica",
                "https://www.esma.europa.eu/press-news/mica-note",
            ),
        )
        for query_name, url in cases:
            label = config.label_for(query_name)
            plan, _calls = _map_urls(
                query_name,
                [(url, "Official page")],
                sources=[],
                bodies={url: f"bytes-{query_name}"},
            )
            sql = _sql(plan)
            column_list = sql.split("insert into sources (", 1)[1].split(") values", 1)[0]
            self.assertEqual(len(plan.inserts), 1, query_name)
            self.assertIsNone(plan.inserts[0].supersedes_source_id, query_name)
            self.assertEqual(plan.inserts[0].topic, label, query_name)
            self.assertIn("topic", column_list)
            self.assertIn(f"'{label}'", sql)
            self.assertNotIn("source_themes", sql)
            self.assertNotIn("entity_themes", sql)
            bare = re.sub(r"'(?:''|[^'])*'", "''", sql).lower()
            for token in SQL_REFUSAL:
                self.assertNotIn(token, bare, query_name)

    def test_superseding_insert_does_not_set_topic(self) -> None:
        approved_id = "44444444-4444-4444-8444-444444444444"
        stored = "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng"
        hit_url = "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858"
        plan, _calls = _map_urls(
            "dltpr",
            [(hit_url, "Regulation (EU) 2022/858")],
            sources=[
                ExistingSource(
                    id=approved_id,
                    url=stored,
                    url_normalized=stored,
                    celex="32022R0858",
                    content_hash=HASH_A,
                    review_status="approved",
                )
            ],
            bodies={hit_url: "new-celex-bytes"},
        )
        sql = _sql(plan)
        values = sql.split("insert into sources (", 1)[1].split(") values (", 1)[1].split(");", 1)[0]
        topic_value = [line.strip().rstrip(",") for line in values.strip().splitlines()][7]

        self.assertEqual(len(plan.inserts), 1)
        self.assertEqual(plan.inserts[0].supersedes_source_id, approved_id)
        self.assertIsNone(plan.inserts[0].topic)
        self.assertEqual(topic_value, "null")
        self.assertNotIn("DLT Pilot Regime", sql)
        self.assertNotIn("update sources", sql)
        self.assertNotIn("source_themes", sql)
        self.assertNotIn("entity_themes", sql)
        bare = re.sub(r"'(?:''|[^'])*'", "''", sql).lower()
        for token in SQL_REFUSAL:
            self.assertNotIn(token, bare)

    def test_dedup_and_held_paths_do_not_write_topic(self) -> None:
        duplicate = _load("duplicate_s1.json")
        deduped, _calls = _map(duplicate)
        deduped_sql = _sql(deduped)
        self.assertEqual(deduped.hits[0].disposition, "deduped")
        self.assertEqual(deduped.inserts, ())
        self.assertEqual(deduped.updates, ())
        self.assertNotIn("topic", deduped_sql)

        held = _load("approved_esma_new_hash.json")
        held_plan, _calls = _map(held)
        held_sql = _sql(held_plan)
        self.assertEqual(held_plan.hits[0].disposition, "held")
        self.assertEqual(held_plan.inserts, ())
        self.assertEqual(held_plan.updates, ())
        self.assertNotIn("topic", held_sql)
        self.assertNotIn("insert into sources", held_sql)

        changed = _load("duplicate_s1.json")
        changed["existing"][0]["content_hash"] = None
        changed["fetches"] = {
            "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858": {
                "body": "changed-bytes",
                "retrieved_at": "2026-11-17T12:00:00+00:00",
            }
        }
        updated, _calls = _map(changed)
        updated_sql = _sql(updated)
        self.assertEqual(updated.inserts, ())
        self.assertEqual(len(updated.updates), 1)
        self.assertIn("update sources", updated_sql)
        self.assertNotIn("topic", updated_sql)
        self.assertNotIn("last_verified_at", updated_sql)

    def test_off_domain_url_is_dropped(self) -> None:
        fixture = _load("off_domain.json")
        plan, calls = _map(fixture)
        sql = _sql(plan)

        self.assertEqual(plan.outcome, "ok")
        self.assertEqual(calls, [])
        self.assertEqual(len(plan.hits), 1)
        self.assertEqual(plan.hits[0].disposition, "dropped")
        self.assertIsNone(plan.hits[0].source_id)
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.updates, ())
        self.assertNotIn("insert into sources", sql)
        self.assertNotIn("off-domain-excerpt", sql)
        self.assertNotIn("last_verified_at", sql)

    def test_nonzero_exit_does_not_read_old_output(self) -> None:
        path = FIXTURES / "stale_output.json"
        opened: list[str] = []
        real_open = open

        def opener(file, *args, **kwargs):
            opened.append(str(file))
            return real_open(file, *args, **kwargs)

        os.chmod(path, 0)
        try:
            loaded = read_output(7, path, opener=opener)
        finally:
            os.chmod(path, 0o644)

        self.assertEqual(opened, [])
        self.assertEqual(loaded.outcome, "error")
        self.assertEqual(loaded.results, ())
        self.assertIsNone(loaded.warnings)
        fixture = {
            "query_name": "dltpr",
            "existing": [],
            "fetches": {},
        }
        plan, calls = _map(fixture, output=loaded, exit_code=7)
        sql = _sql(plan, exit_code=7)
        self.assertEqual(calls, [])
        self.assertEqual(plan.outcome, "error")
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.hits, ())
        self.assertNotIn("stale-excerpt-must-not-be-read", sql)
        self.assertNotIn("Should not be read", sql)
        self.assertNotIn("insert into sources", sql)
        self.assertIn("'error'", sql)

    def test_search_commands_match_the_plan(self) -> None:
        config = load_theme_config()
        self.assertEqual(len(config.enabled_themes()), 24)
        secret = "super-secret-key"
        for theme in config.enabled_themes():
            for query in theme.queries:
                argv = build_search_argv(
                    search_spec(theme, query),
                    date(2026, 11, 9),
                    f"/tmp/{theme.slug}.json",
                )
                quoted = [argv[index + 1] for index, flag in enumerate(argv) if flag == "-q"]
                self.assertEqual(argv[0:2], ["parallel-cli", "search"])
                self.assertEqual(quoted, list(query.keywords))
                self.assertNotIn("--mode", argv)
                self.assertNotIn("--location", argv)
                self.assertNotIn("--session-id", argv)
                self.assertNotIn("monitor", argv)
                self.assertNotIn(secret, argv)
                self.assertNotIn("PARALLEL_API_KEY", argv)
                self.assertEqual(
                    argv[argv.index("--include-domains") + 1],
                    ",".join(theme.include_domains),
                )
                self.assertEqual(argv[argv.index("--after-date") + 1], "2026-11-09")
                self.assertEqual(argv[argv.index("--max-results") + 1], "10")
                self.assertEqual(argv[argv.index("--excerpt-max-chars-total") + 1], "27000")
                self.assertIn("--json", argv)

    def test_watermark_does_not_advance_on_error(self) -> None:
        tuesday = date(2026, 11, 17)
        monday = date(2026, 11, 16)
        self.assertEqual(previous_week_monday(tuesday), date(2026, 11, 9))
        self.assertEqual(previous_week_monday(monday), date(2026, 11, 9))
        first = cli_after_date(None, tuesday)
        self.assertEqual(first, date(2026, 11, 9))
        self.assertEqual(stored_after_date("ok", first, tuesday), tuesday)
        self.assertEqual(stored_after_date("empty", first, tuesday), tuesday)
        self.assertEqual(stored_after_date("error", first, tuesday), first)
        self.assertEqual(cli_after_date(tuesday, date(2026, 11, 24)), tuesday)

    def test_workflow_is_weekly_and_psql_has_no_url(self) -> None:
        text = (ROOT / ".github/workflows/weekly-search.yml").read_text(encoding="utf-8")
        crons = [line.strip() for line in text.splitlines() if "cron" in line]
        self.assertEqual(
            crons,
            ['- cron: "0 6 * * 1"', '- cron: "0 7 * * 1"', '- cron: "0 8 * * 1"'],
        )
        self.assertIn("queue: max", text)
        self.assertIn("workflow_dispatch:", text)
        self.assertNotIn("parallel-cli monitor", text)
        self.assertNotIn("--mode", text)
        self.assertNotIn("--location", text)
        self.assertNotIn("--session-id", text)
        self.assertIn("secrets.PARALLEL_API_KEY", text)
        self.assertIn("secrets.INGEST_DATABASE_URL", text)
        argv = psql_argv()
        joined = " ".join(argv)
        self.assertNotIn("postgres://", joined)
        self.assertNotIn("INGEST_DATABASE_URL", joined)
        self.assertNotIn("PARALLEL_API_KEY", joined)

    def test_language_markers_for_the_live_pages(self) -> None:
        german = classify_page(
            "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de"
        )
        slovak = classify_page(
            "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_sk"
        )
        forum = classify_page(
            "https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en?prefLang=de"
        )
        english = classify_page(
            "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en"
        )
        ita = classify_page("https://eur-lex.europa.eu/eli/reg/2022/858/oj/ita")
        eng = classify_page("https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng")
        self.assertIsNotNone(german)
        self.assertEqual(german.language_code, "de")
        self.assertEqual(
            german.english_url,
            "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en",
        )
        self.assertIsNotNone(slovak)
        self.assertEqual(slovak.language_code, "sk")
        self.assertEqual(slovak.english_url, german.english_url)
        self.assertIsNotNone(forum)
        self.assertEqual(forum.language_code, "de")
        self.assertEqual(
            forum.english_url,
            "https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en",
        )
        self.assertIsNotNone(english)
        self.assertEqual(english.language_code, "en")
        self.assertEqual(english.english_url, german.english_url)
        self.assertIsNotNone(ita)
        self.assertEqual(ita.language_code, "it")
        self.assertEqual(ita.english_url, "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng")
        self.assertIsNotNone(eng)
        self.assertEqual(eng.language_code, "en")
        self.assertEqual(eng.english_url, ita.english_url)

    def test_german_hit_attaches_to_the_english_source(self) -> None:
        english = "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en"
        german = english + "?prefLang=de"
        plan, calls = _map_urls(
            "misp",
            [(german, "Nominations DE")],
            sources=[_english_source(english)],
            bodies={german: "german-bytes"},
        )
        sql = _sql(plan)

        self.assertEqual(calls, [german])
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.updates, ())
        self.assertEqual(len(plan.language_inserts), 1)
        page = plan.language_inserts[0]
        self.assertEqual(page.language_code, "de")
        self.assertEqual(page.source_id, "11111111-1111-4111-8111-111111111111")
        self.assertEqual(page.url, german)
        self.assertEqual(page.content_hash, hashlib.sha256(b"german-bytes").hexdigest())
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(plan.hits[0].source_id, page.source_id)
        self.assertNotIn("insert into sources", sql)
        self.assertNotIn("update sources", sql)
        self.assertNotIn("last_verified_at", sql)
        self.assertNotIn("rights_class", sql)
        self.assertIn("insert into source_language_pages", sql)
        self.assertIn("'de'", sql)

    def test_slovak_hit_attaches_under_the_english_page(self) -> None:
        english = "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en"
        slovak = english[:-3] + "_sk"
        plan, _calls = _map_urls(
            "misp",
            [(slovak, "Nominations SK")],
            sources=[_english_source(english)],
            bodies={slovak: "slovak-bytes"},
        )
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.language_inserts[0].language_code, "sk")
        self.assertEqual(plan.language_inserts[0].source_id, "11111111-1111-4111-8111-111111111111")
        self.assertNotIn("insert into sources", _sql(plan))

    def test_language_hit_is_held_when_english_is_not_stored(self) -> None:
        german = "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de"
        plan, calls = _map_urls("misp", [(german, "Nominations DE")], sources=[], bodies={})
        sql = _sql(plan)
        self.assertEqual(calls, [])
        self.assertEqual(plan.hits[0].disposition, "held")
        self.assertIsNone(plan.hits[0].source_id)
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.language_inserts, ())
        self.assertNotIn("insert into sources", sql)
        self.assertNotIn("source_language_pages", sql)

    def test_ecb_language_hit_is_rewritten_to_the_english_page(self) -> None:
        german = "https://www.ecb.europa.eu/paym/target/pontes/html/pr261109.de.html"
        english = "https://www.ecb.europa.eu/paym/target/pontes/html/pr261109.en.html"
        plan, calls = _map_urls(
            "pontes-appia",
            [(german, "Pontes DE")],
            sources=[],
            bodies={english: "english-bytes"},
        )
        sql = _sql(plan)
        self.assertEqual(calls, [english])
        self.assertEqual(len(plan.inserts), 1)
        self.assertEqual(plan.inserts[0].url, english)
        self.assertEqual(plan.inserts[0].url_normalized, english)
        self.assertEqual(plan.inserts[0].content_hash, hashlib.sha256(b"english-bytes").hexdigest())
        self.assertEqual(plan.language_inserts, ())
        self.assertEqual(plan.hits[0].disposition, "inserted")
        self.assertEqual(plan.hits[0].url, german)
        self.assertEqual(plan.hits[0].source_id, plan.inserts[0].id)
        self.assertIn(f"'{english}'", sql)
        self.assertNotIn("source_language_pages", sql)

    def test_ecb_italian_hit_dedupes_onto_the_english_page_found_in_the_same_run(self) -> None:
        italian = "https://www.ecb.europa.eu/paym/dlt/appia/html/index.it.html"
        english = "https://www.ecb.europa.eu/paym/dlt/appia/html/index.en.html"
        plan, calls = _map_urls(
            "pontes-appia",
            [(english, "Appia EN"), (italian, "Appia IT")],
            sources=[],
            bodies={english: "english-bytes", italian: "italian-bytes"},
        )
        self.assertEqual(calls, [english, italian])
        self.assertEqual(len(plan.inserts), 1)
        self.assertEqual([hit.disposition for hit in plan.hits], ["inserted", "deduped"])
        self.assertEqual(plan.language_inserts[0].language_code, "it")
        self.assertEqual(plan.language_inserts[0].source_id, plan.inserts[0].id)

    def test_ecb_rewritten_hit_is_dropped_when_the_english_page_is_404(self) -> None:
        german = "https://www.ecb.europa.eu/paym/target/pontes/html/pr261109.de.html"
        english = "https://www.ecb.europa.eu/paym/target/pontes/html/pr261109.en.html"
        plan, calls = _map_urls(
            "pontes-appia",
            [(german, "Pontes DE")],
            sources=[],
            bodies={english: FetchResult(ok=False, error="http-404")},
        )
        sql = _sql(plan)
        self.assertEqual(calls, [english])
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.hits[0].disposition, "dropped")
        self.assertEqual(plan.hits[0].url, german)
        self.assertIsNone(plan.hits[0].source_id)
        self.assertNotIn("insert into sources", sql)

    def test_ecb_rewritten_hit_is_held_when_the_english_fetch_fails_otherwise(self) -> None:
        german = "https://www.ecb.europa.eu/paym/target/pontes/html/pr261109.de.html"
        english = "https://www.ecb.europa.eu/paym/target/pontes/html/pr261109.en.html"
        plan, calls = _map_urls(
            "pontes-appia",
            [(german, "Pontes DE")],
            sources=[],
            bodies={english: FetchResult(ok=False, error="http-503")},
        )
        self.assertEqual(calls, [english])
        self.assertEqual(plan.hits[0].disposition, "held")
        self.assertEqual(plan.inserts, ())

    def test_ecb_language_hit_still_attaches_when_english_is_stored(self) -> None:
        german = "https://www.ecb.europa.eu/paym/target/pontes/html/pr261109.de.html"
        english = "https://www.ecb.europa.eu/paym/target/pontes/html/pr261109.en.html"
        plan, calls = _map_urls(
            "pontes-appia",
            [(german, "Pontes DE")],
            sources=[_english_source(english)],
            bodies={german: "german-bytes"},
        )
        self.assertEqual(calls, [german])
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.language_inserts[0].language_code, "de")
        self.assertEqual(plan.language_inserts[0].source_id, "11111111-1111-4111-8111-111111111111")

    def test_ecb_language_hit_stored_as_its_own_source_is_not_rewritten(self) -> None:
        german = "https://www.ecb.europa.eu/paym/target/pontes/html/pr261109.de.html"
        plan, calls = _map_urls(
            "pontes-appia",
            [(german, "Pontes DE")],
            sources=[_english_source(german)],
            bodies={},
        )
        self.assertEqual(calls, [])
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(plan.inserts, ())

    def test_non_ecb_language_hit_is_not_rewritten(self) -> None:
        slovak = "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_sk"
        plan, calls = _map_urls("misp", [(slovak, "Nominations SK")], sources=[], bodies={})
        self.assertEqual(calls, [])
        self.assertEqual(plan.hits[0].disposition, "held")
        self.assertEqual(plan.inserts, ())

    def test_later_language_hit_in_the_same_run_attaches_to_the_new_english_source(self) -> None:
        english = "https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en"
        german = english + "?prefLang=de"
        ids = iter(
            [
                "22222222-2222-4222-8222-222222222222",
                "44444444-4444-4444-8444-444444444444",
            ]
        )
        plan, calls = _map_urls(
            "misp",
            [(english, "Forum EN"), (german, "Forum DE")],
            sources=[],
            bodies={english: "english-bytes", german: "german-bytes"},
            new_id=lambda: next(ids),
        )
        self.assertEqual(calls, [english, german])
        self.assertEqual(len(plan.inserts), 1)
        self.assertEqual(plan.inserts[0].url, english)
        self.assertEqual(len(plan.language_inserts), 1)
        self.assertEqual(plan.language_inserts[0].source_id, plan.inserts[0].id)
        self.assertEqual(plan.language_inserts[0].language_code, "de")
        self.assertEqual([hit.disposition for hit in plan.hits], ["inserted", "deduped"])
        sql = _sql(plan)
        self.assertLess(sql.index("insert into sources"), sql.index("insert into source_language_pages"))
        self.assertNotIn("last_verified_at", sql)

    def test_language_before_english_in_the_same_run_stays_held(self) -> None:
        english = "https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en"
        german = english + "?prefLang=de"
        plan, calls = _map_urls(
            "misp",
            [(german, "Forum DE"), (english, "Forum EN")],
            sources=[],
            bodies={english: "english-bytes"},
        )
        self.assertEqual(calls, [english])
        self.assertEqual(plan.hits[0].disposition, "held")
        self.assertEqual(plan.hits[1].disposition, "inserted")
        self.assertEqual(plan.language_inserts, ())
        self.assertEqual(len(plan.inserts), 1)

    def test_eurlex_italian_page_does_not_replace_the_english_hash(self) -> None:
        italian = "https://eur-lex.europa.eu/eli/reg/2022/858/oj/ita"
        plan, calls = _map_urls(
            "dltpr",
            [(italian, "Regolamento")],
            sources=[
                _english_source(
                    "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng",
                    celex="32022R0858",
                    content_hash=S1_HASH,
                )
            ],
            bodies={italian: "italian-bytes"},
        )
        self.assertEqual(calls, [italian])
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.updates, ())
        self.assertEqual(plan.language_inserts[0].language_code, "it")
        self.assertEqual(plan.language_inserts[0].source_id, "11111111-1111-4111-8111-111111111111")
        self.assertNotEqual(plan.language_inserts[0].content_hash, S1_HASH)
        self.assertNotIn("update sources", _sql(plan))

    def test_eurlex_italian_legal_content_attaches_by_celex(self) -> None:
        italian = "https://eur-lex.europa.eu/legal-content/IT/TXT/?uri=CELEX:32022R0858"
        plan, _calls = _map_urls(
            "dltpr",
            [(italian, "Regolamento")],
            sources=[
                _english_source(
                    "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng",
                    celex="32022R0858",
                    content_hash=S1_HASH,
                )
            ],
            bodies={italian: "italian-txt"},
        )
        self.assertEqual(plan.updates, ())
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.language_inserts[0].language_code, "it")
        self.assertEqual(plan.language_inserts[0].source_id, "11111111-1111-4111-8111-111111111111")

    def test_repeat_language_hash_does_not_write(self) -> None:
        english = "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en"
        german = english + "?prefLang=de"
        digest = hashlib.sha256(b"german-bytes").hexdigest()
        plan, _calls = _map_urls(
            "misp",
            [(german, "Nominations DE")],
            sources=[_english_source(english)],
            bodies={german: "german-bytes"},
            languages=[
                ExistingLanguage(
                    id="55555555-5555-4555-8555-555555555555",
                    source_id="11111111-1111-4111-8111-111111111111",
                    language_code="de",
                    url=german,
                    url_normalized=german,
                    content_hash=digest,
                    title="Nominations DE",
                )
            ],
        )
        self.assertEqual(plan.language_inserts, ())
        self.assertEqual(plan.language_updates, ())
        self.assertEqual(plan.inserts, ())
        self.assertEqual(plan.hits[0].disposition, "deduped")

    def test_new_language_hash_updates_the_draft_page_only(self) -> None:
        english = "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en"
        german = english + "?prefLang=de"
        plan, _calls = _map_urls(
            "misp",
            [(german, "Nominations DE")],
            sources=[_english_source(english, content_hash=S1_HASH)],
            bodies={german: "changed-german"},
            languages=[
                ExistingLanguage(
                    id="55555555-5555-4555-8555-555555555555",
                    source_id="11111111-1111-4111-8111-111111111111",
                    language_code="de",
                    url=german,
                    url_normalized=german,
                    content_hash=S1_HASH,
                    title="old",
                )
            ],
        )
        self.assertEqual(plan.updates, ())
        self.assertEqual(plan.language_inserts, ())
        self.assertEqual(len(plan.language_updates), 1)
        self.assertEqual(plan.language_updates[0].id, "55555555-5555-4555-8555-555555555555")
        self.assertEqual(
            plan.language_updates[0].content_hash,
            hashlib.sha256(b"changed-german").hexdigest(),
        )
        sql = _sql(plan)
        self.assertIn("update source_language_pages", sql)
        self.assertNotIn("update sources", sql)
        self.assertNotIn("last_verified_at", sql)

    def test_same_new_url_twice_dedupes_without_update(self) -> None:
        url = (
            "https://finance.ec.europa.eu/publications/"
            "weekly-search-dedup-same-url-2026_en"
        )
        bodies = iter(["hash-a-bytes", "hash-b-bytes"])
        calls: list[str] = []

        def fetch_page(fetch_url: str) -> FetchResult:
            calls.append(fetch_url)
            body = next(bodies)
            return FetchResult(
                ok=True,
                content_hash=hashlib.sha256(body.encode("utf-8")).hexdigest(),
                retrieved_at="2026-11-17T12:00:00+00:00",
            )

        output = OutputRead(
            outcome="ok",
            error=None,
            results=tuple(
                {"url": url, "title": title, "publish_date": "2026-11-09"}
                for title in ("Once", "Twice")
            ),
            warnings=None,
        )
        plan = map_query(
            query_name="misp",
            output=output,
            existing=[],
            fetch_page=fetch_page,
            exit_code=0,
            new_id=lambda: NEW_ID,
        )
        self.assertEqual(calls, [url])
        self.assertEqual(len(plan.inserts), 1)
        self.assertEqual(plan.updates, ())
        self.assertEqual([hit.disposition for hit in plan.hits], ["inserted", "deduped"])

    def test_www_and_bare_host_variant_dedupes_without_update(self) -> None:
        with_www = "https://www.esma.europa.eu/sites/default/files/weekly-dedup-www.pdf"
        bare = "https://esma.europa.eu/sites/default/files/weekly-dedup-www.pdf"
        plan, calls = _map_urls(
            "misp",
            [(with_www, "WWW"), (bare, "Bare")],
            sources=[],
            bodies={with_www: "www-bytes", bare: "bare-bytes"},
        )
        self.assertEqual(len(calls), 2)
        self.assertEqual(len(plan.inserts), 1)
        self.assertEqual(plan.updates, ())
        self.assertEqual([hit.disposition for hit in plan.hits], ["inserted", "deduped"])

    def test_same_celex_two_urls_dedupes_without_update(self) -> None:
        first = "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858"
        second = "https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng"
        plan, calls = _map_urls(
            "dltpr",
            [(first, "TXT"), (second, "ELI")],
            sources=[],
            bodies={first: "txt-bytes", second: "eli-bytes"},
        )
        self.assertEqual(len(calls), 2)
        self.assertEqual(len(plan.inserts), 1)
        self.assertEqual(plan.updates, ())
        self.assertEqual([hit.disposition for hit in plan.hits], ["inserted", "deduped"])

    def test_repeat_language_page_in_the_same_run_dedupes_without_update(self) -> None:
        english = "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en"
        german = english + "?prefLang=de"
        plan, calls = _map_urls(
            "misp",
            [(german, "DE once"), (german, "DE twice")],
            sources=[_english_source(english)],
            bodies={german: "german-once"},
        )
        self.assertEqual(calls, [german])
        self.assertEqual(len(plan.language_inserts), 1)
        self.assertEqual(plan.language_updates, ())
        self.assertEqual([hit.disposition for hit in plan.hits], ["deduped", "deduped"])

    def test_render_sql_rejects_updates_for_rows_also_inserted(self) -> None:
        source_id = NEW_ID
        bad = QueryPlan(
            query_name="misp",
            outcome="ok",
            error=None,
            warnings=None,
            result_count=1,
            exit_code=0,
            hits=(
                HitPlan("T", "https://example.test/a", None, "inserted", source_id),
            ),
            inserts=(
                SourceInsert(
                    id=source_id,
                    url="https://example.test/a",
                    url_normalized="https://example.test/a",
                    title="T",
                    celex=None,
                    content_hash=HASH_A,
                    retrieved_at="2026-11-17T12:00:00+00:00",
                    supersedes_source_id=None,
                    publication_date=None,
                    topic=None,
                ),
            ),
            updates=(SourceUpdate(source_id, HASH_B, "2026-11-17T12:00:00+00:00"),),
            language_inserts=(),
            language_updates=(),
        )
        with self.assertRaises(ValueError):
            _sql(bad)

    def test_render_sql_rejects_language_updates_for_rows_also_inserted(self) -> None:
        page_id = "66666666-6666-4666-8666-666666666666"
        source_id = "11111111-1111-4111-8111-111111111111"
        bad = QueryPlan(
            query_name="misp",
            outcome="ok",
            error=None,
            warnings=None,
            result_count=1,
            exit_code=0,
            hits=(
                HitPlan("DE", "https://example.test/de", None, "deduped", source_id),
            ),
            inserts=(),
            updates=(),
            language_inserts=(
                LanguageInsert(
                    id=page_id,
                    source_id=source_id,
                    language_code="de",
                    url="https://example.test/de",
                    url_normalized="https://example.test/de",
                    title="DE",
                    content_hash=HASH_A,
                    retrieved_at="2026-11-17T12:00:00+00:00",
                ),
            ),
            language_updates=(
                LanguageUpdate(page_id, HASH_B, "2026-11-17T12:00:00+00:00", "DE"),
            ),
        )
        with self.assertRaises(ValueError):
            _sql(bad)

    def test_language_migration_does_not_approve_or_stamp_a_source(self) -> None:
        text = (ROOT / "supabase/migrations/20261117213000_source_language_pages.sql").read_text(
            encoding="utf-8"
        )
        lowered = text.lower()
        self.assertIn("source_language_pages", lowered)
        self.assertEqual(lowered.count("select move_language_variant_sources()"), 1)
        self.assertNotIn("select restore_language_variant_sources()", lowered)
        self.assertNotIn("promote_", lowered)
        self.assertNotIn("review_status = 'approved'", lowered)
        self.assertNotIn("review_status='approved'", lowered)
        self.assertIsNone(__import__("re").search(r"update\s+sources\s+set[^;]*last_verified_at", lowered))
        self.assertIn("esma-dltpr-art14-report", text)
        self.assertIn("1 Executive Summary, p. 4", text)
        self.assertIn("last_verified_at = s.retrieved_at", text)
        for url in (
            "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en?prefLang=de",
            "https://finance.ec.europa.eu/news/eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_sk",
            "https://finance.ec.europa.eu/publications/sixth-meeting-joint-eu-uk-financial-regulatory-forum-november-2026_en?prefLang=de",
        ):
            self.assertIn(url, text)
        weekly = (ROOT / "scripts/weekly_search.py").read_text(encoding="utf-8")
        self.assertIn("source_language_pages", weekly)
        self.assertIn("languages=languages", weekly)


class UrlDedupeKeyTest(unittest.TestCase):
    def test_dedupe_key_ignores_trk_scheme_case_and_trailing_slash(self) -> None:
        with_trk = (
            "https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/"
            "dlt-pilot-regime?trk=article-ssr-frontend-pulse_little-text-block"
        )
        plain = ESMA_URL
        self.assertEqual(dedupe_url_key(with_trk), dedupe_url_key(plain))
        fca_https = (
            "https://www.fca.org.uk/publication/corporate/"
            "tokenisation-roadmap-our-plan-wholesale-markets.pdf"
        )
        fca_http = "http://www.fca.org.uk/publication/corporate/tokenisation-roadmap-our-plan-wholesale-markets.pdf"
        self.assertEqual(dedupe_url_key(fca_https), dedupe_url_key(fca_http))
        speech_lower = "https://ec.europa.eu/commission/presscorner/detail/en/speech_26_2682"
        speech_upper = "https://ec.europa.eu/commission/presscorner/detail/en/SPEECH_26_2682"
        self.assertEqual(dedupe_url_key(speech_lower), dedupe_url_key(speech_upper))
        self.assertEqual(
            dedupe_url_key("https://example.test/path/"),
            dedupe_url_key("https://example.test/path"),
        )

    def test_dedupe_key_keeps_content_params(self) -> None:
        url = (
            "https://www.cnmv.es/portal/aldia/notasprensa?lang=en&uri=x&filename=y&"
            "reference=z&t=1&id=2&contentId=3&destination=home&sc_lang=en&la=es&"
            "tipoNP=1&full=1&page=2"
        )
        key = dedupe_url_key(url)
        for piece in (
            "lang=en",
            "uri=x",
            "filename=y",
            "reference=z",
            "t=1",
            "id=2",
            "contentid=3",
            "destination=home",
            "sc_lang=en",
            "la=es",
            "tiponp=1",
            "full=1",
            "page=2",
        ):
            self.assertIn(piece, key)

    def test_dedupe_key_does_not_split_encoded_ampersand(self) -> None:
        first = "https://example.test/a?q=a%26b%3dc"
        second = "https://example.test/a?q=a&b=c"
        self.assertNotEqual(dedupe_url_key(first), dedupe_url_key(second))

    def test_dedupe_key_drops_empty_whitespace_param(self) -> None:
        junk = "https://www.gov.uk/path?%20target="
        self.assertNotIn("target", dedupe_url_key(junk))
        self.assertEqual(
            dedupe_url_key("https://www.cnmv.es/x?page=0&tipoNP=1"),
            dedupe_url_key("https://www.cnmv.es/x?tipoNP=1"),
        )

    def test_hit_with_trk_matches_approved_row_and_is_not_inserted(self) -> None:
        hit = (
            "https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/"
            "dlt-pilot-regime?trk=article-ssr-frontend-pulse_little-text-block"
        )
        body = "esma-dlt-body"
        stored_hash = hashlib.sha256(body.encode("utf-8")).hexdigest()
        stored = ExistingSource(
            id=APPROVED_ESMA_ID,
            url=ESMA_URL,
            url_normalized=normalize_url(ESMA_URL),
            celex=None,
            content_hash=stored_hash,
            review_status="approved",
        )
        plan, _calls = _map_urls(
            "dltpr",
            [(hit, "DLT Pilot")],
            [stored],
            {hit: body},
        )
        self.assertEqual(plan.hits[0].disposition, "deduped")
        self.assertEqual(len(plan.inserts), 0)

    def test_variant_of_approved_row_with_new_hash_is_held_not_superseded(self) -> None:
        stored = ExistingSource(
            id=APPROVED_ESMA_ID,
            url=ESMA_URL,
            url_normalized=normalize_url(ESMA_URL),
            celex=None,
            content_hash=HASH_A,
            review_status="approved",
        )
        variant = ESMA_URL + "?trk=variant"
        plan, _calls = _map_urls(
            "dltpr",
            [(variant, "DLT Pilot")],
            [stored],
            {variant: "new-body"},
        )
        self.assertEqual(plan.hits[0].disposition, "held")
        self.assertEqual(len(plan.inserts), 0)

    def test_two_variants_in_one_job_insert_once(self) -> None:
        first = ESMA_URL + "?trk=a"
        second = ESMA_URL + "?trk=b"
        plan, _calls = _map_urls(
            "dltpr",
            [(first, "A"), (second, "B")],
            [],
            {first: "one", second: "two"},
            new_id=lambda: NEW_ID,
        )
        self.assertEqual(sum(1 for hit in plan.hits if hit.disposition == "inserted"), 1)
        self.assertEqual(plan.hits[1].disposition, "deduped")

    def test_esma_language_and_print_variants_are_dropped(self) -> None:
        rules = load_theme_config().relevance
        urls = (
            "https://www.esma.europa.eu/cs/node/215602",
            "https://www.esma.europa.eu/mt/node/200097",
            "https://www.esma.europa.eu/ga/print/view/pdf/esma_q_a_search_page/page_2",
        )
        for url in urls:
            self.assertTrue(_esma_language_variant_drop(url))
        with patch("search_mapper._path_allowed", return_value=True):
            for url in urls:
                plan, _calls = _map_urls("dltpr", [(url, "x")], [], {})
                self.assertEqual(plan.hits[0].drop_reason, "language-variant")
                self.assertEqual(plan.hits[0].disposition, "dropped")
                self.assertEqual(_calls, [])
        self.assertIsNone(relevance_drop_reason(rules, ESMA_URL, "DLT Pilot"))

    def test_cnmv_listing_pages_are_hub_pages(self) -> None:
        rules = load_theme_config().relevance
        listings = (
            "https://www.cnmv.es/portal/AlDia/NotasPrensa?lang=en&tipoNP=1",
            "https://www.cnmv.es/portal/aldia/notasprensa?lang=en&tipoNP=1",
            "https://www.cnmv.es/portal/aldia/notasprensa?lang=en&page=0&tipoNP=1",
        )
        for url in listings:
            self.assertEqual(relevance_drop_reason(rules, url, "CNMV - Press releases"), "hub-page")
        press = "https://www.cnmv.es/portal/aldia/notasprensa/2024-0615-en.pdf"
        self.assertIsNone(
            relevance_drop_reason(rules, press, "CNMV publishes 2024 supervisory report on DLT")
        )

    def test_dedupe_extra_reports_trk_hit_on_approved_row(self) -> None:
        hit = ESMA_URL + "?trk=article-ssr-frontend-pulse_little-text-block"
        stored = ExistingSource(
            id=APPROVED_ESMA_ID,
            url=ESMA_URL,
            url_normalized=normalize_url(ESMA_URL),
            celex=None,
            content_hash=HASH_A,
            review_status="approved",
        )
        buffer = io.StringIO()
        with redirect_stderr(buffer):
            plan, _calls = _map_urls("dltpr", [(hit, "t")], [stored], {hit: "x"})
        summary = weekly_search._plan_summary(plan, wrote=True, exit_code=0, write_error=None)
        self.assertEqual(summary["dedupe_extra"]["count"], 1)
        self.assertEqual(summary["dedupe_extra"]["examples"][0]["reason"], "param:trk")
        self.assertIn("dedupe-extra theme=dltpr", buffer.getvalue())

    def test_dedupe_extra_counts_more_than_ten(self) -> None:
        stored = ExistingSource(
            id=APPROVED_ESMA_ID,
            url=ESMA_URL,
            url_normalized=normalize_url(ESMA_URL),
            celex=None,
            content_hash=HASH_A,
            review_status="approved",
        )
        results = [(ESMA_URL + f"?trk=n{i}", f"t{i}") for i in range(12)]
        plan, _calls = _map_urls(
            "dltpr",
            results,
            [stored],
            {url: "x" for url, _title in results},
        )
        summary = weekly_search._plan_summary(plan, wrote=True, exit_code=0, write_error=None)
        self.assertEqual(summary["dedupe_extra"]["count"], 12)
        self.assertEqual(len(summary["dedupe_extra"]["examples"]), 10)

    def test_dedupe_extra_is_reported_in_dry_run(self) -> None:
        stored_url = "https://ec.europa.eu/commission/presscorner/detail/en/SPEECH_26_2682"
        hit_url = "https://ec.europa.eu/commission/presscorner/detail/en/speech_26_2682"
        stored = ExistingSource(
            id="093e5707-0000-4000-8000-000000000001",
            url=stored_url,
            url_normalized=normalize_url(stored_url),
            celex=None,
            content_hash=HASH_A,
            review_status="approved",
        )
        buffer = io.StringIO()
        with redirect_stderr(buffer):
            plan, _calls = _map_urls("dltpr", [(hit_url, "t")], [stored], {hit_url: "x"})
        summary = weekly_search._plan_summary(plan, wrote=True, exit_code=0, write_error=None)
        self.assertEqual(summary["dedupe_extra"]["count"], 1)
        self.assertEqual(summary["dedupe_extra"]["examples"][0]["reason"], "case")
        self.assertIn("dedupe-extra theme=dltpr", buffer.getvalue())

    def test_case_and_scheme_variant_of_approved_row_with_new_hash_is_held(self) -> None:
        stored_pdf = (
            "https://www.fca.org.uk/publication/corporate/"
            "tokenisation-roadmap-our-plan-wholesale-markets.pdf"
        )
        hit_pdf = (
            "http://www.fca.org.uk/Publication/Corporate/"
            "tokenisation-roadmap-our-plan-wholesale-markets.pdf"
        )
        stored = ExistingSource(
            id="ef32ca52-0000-4000-8000-000000000001",
            url=stored_pdf,
            url_normalized=normalize_url(stored_pdf),
            celex=None,
            content_hash=HASH_A,
            review_status="approved",
        )
        plan, _calls = _map_urls(
            "dltpr",
            [(hit_pdf, "FCA roadmap")],
            [stored],
            {hit_pdf: "other-body"},
        )
        self.assertEqual(plan.hits[0].disposition, "held")
        self.assertEqual(len(plan.inserts), 0)
        self.assertEqual(len(plan.updates), 0)

    def test_stored_url_and_url_normalized_formats_unchanged(self) -> None:
        self.assertEqual(
            normalize_url(ESMA_URL),
            (
                "https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/"
                "dlt-pilot-regime"
            ),
        )
        trk_hit = ESMA_URL + "?trk=test"
        self.assertEqual(normalize_url(trk_hit), normalize_url(ESMA_URL))
        self.assertEqual(
            normalize_url("https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858"),
            "https://eur-lex.europa.eu/legal-content/EN/TXT?uri=celex:32022r0858",
        )
        self.assertEqual(
            normalize_url("https://www.bankofengland.co.uk/paper/2024?sc_mode=normal"),
            "https://www.bankofengland.co.uk/paper/2024",
        )


def _english_source(url: str, celex: str | None = None, content_hash: str | None = S1_HASH) -> ExistingSource:
    return ExistingSource(
        id="11111111-1111-4111-8111-111111111111",
        url=url,
        url_normalized=url,
        celex=celex,
        content_hash=content_hash,
        review_status="draft",
    )


def _map_urls(query_name, results, sources, bodies, languages=None, new_id=None):
    calls: list[str] = []

    def fetch_page(url: str) -> FetchResult:
        calls.append(url)
        body = bodies[url]
        if isinstance(body, FetchResult):
            return body
        return FetchResult(
            ok=True,
            content_hash=hashlib.sha256(body.encode("utf-8")).hexdigest(),
            retrieved_at="2026-11-17T12:00:00+00:00",
        )

    output = OutputRead(
        outcome="ok",
        error=None,
        results=tuple({"url": url, "title": title, "publish_date": "2026-11-09"} for url, title in results),
        warnings=None,
    )
    plan = map_query(
        query_name=query_name,
        output=output,
        existing=list(sources),
        languages=list(languages or []),
        fetch_page=fetch_page,
        exit_code=0,
        new_id=new_id or (lambda: NEW_ID),
    )
    return plan, calls


if __name__ == "__main__":
    unittest.main()
