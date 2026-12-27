#!/usr/bin/env python3
"""Categorization tests. Fixture drafts only. No live Parallel call and no database."""

from __future__ import annotations

import csv
import datetime
import io
import json
import os
import re
import sys
import unittest
from contextlib import redirect_stderr
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from categorize import (  # noqa: E402
    TIER_APPROVED_FIRST,
    TIER_ALIAS_SEED,
    TIER_EXACT,
    apply_entity_alias_seeds,
    match_entity_with_tier,
    ALLOWED_PROCESSORS,
    DOCUMENT_EDGE_PROMPT,
    DRAFT_COLUMNS,
    LEGAL_STATES,
    PROCESSOR_BASE,
    PROCESSOR_CORE,
    STORED_ENTITY_KINDS,
    CandidateRow,
    CategorizeError,
    DraftClaim,
    EntityRef,
    SourceRow,
    TaskHttpClient,
    TaskRejected,
    apply_drafts,
    build_task_body,
    categorize_source,
    categorize_uncategorized_rows,
    claim_key_for,
    draft_from_content,
    canonical_entity_kind,
    stored_entity_kind_enum,
    _claim_date,
    _claim_missing,
    internal_note_markers,
    match_entity,
    output_schema,
    party_blocks,
    party_entity_suggestions,
    missing_required,
    normalize_name,
    render_draft_sql,
    task_input,
    cli_task_accepts_json_schema,
    is_english_source,
    load_candidates_sql,
    load_uncategorized_sql,
    select_uncategorized,
    sentence_count,
)
from weekly_search import task_calls_from_categorization  # noqa: E402
from categorize_uncategorized import outcome_lines  # noqa: E402
from fetch_m1_sources import _psql_env  # noqa: E402
from weekly_search import psql_argv  # noqa: E402
from search_mapper import render_sql  # noqa: E402

ENGLISH = (
    "https://finance.ec.europa.eu/news/"
    "eu-seeks-nominations-stakeholder-group-tokenisation-standards-finance-2026-11-09_en"
)
GERMAN = ENGLISH + "?prefLang=de"
ITALIAN = "https://eur-lex.europa.eu/eli/reg/2022/858/oj/ita"
ESMA = "https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/dlt-pilot-regime"
SOURCE_ID = "22222222-2222-4222-8222-222222222222"
ESMA_ID = "11111111-1111-4111-8111-111111111111"
RUN_ID = "trun_9907962f83aa4d9d98fd7f4bf745d654"
KEY = "test-parallel-key"

# https://docs.parallel.ai/task-api/guides/specify-a-task
PARALLEL_OUTPUT_SCHEMA_RULES = {
    "forbidden_keys": frozenset(
        {
            "contains",
            "format",
            "maxContains",
            "maxItems",
            "maxLength",
            "maxProperties",
            "maximum",
            "minContains",
            "minItems",
            "minLength",
            "minimum",
            "minProperties",
            "multipleOf",
            "pattern",
            "patternProperties",
            "propertyNames",
            "uniqueItems",
            "unevaluatedItems",
            "unevaluatedProperties",
        }
    ),
    "max_depth": 5,
    "max_properties": 100,
    "max_enum_values": 500,
    "max_schema_json_length": 15000,
    "max_schema_plus_input_length": 25000,
}


def _draft(**overrides) -> dict:
    content = {
        "entity_a": {"name": "ESMA", "kind": "EU institution"},
        "entity_b": {"name": "DLT Pilot Regime", "kind": "Regulation"},
        "relation": "reports on",
        "legal_state": "guidance",
        "body": "ESMA published a review of the regime. The report says uptake is limited.",
        "locator": "1 Executive Summary, p. 4",
        "source_title": "Tokenisation standards",
    }
    content.update(overrides)
    return content


def _source(url: str = ENGLISH, source_id: str = SOURCE_ID) -> SourceRow:
    return SourceRow(id=source_id, url=url, title="Tokenisation standards")


def _ids():
    values = iter(
        [
            "33333333-3333-4333-8333-333333333333",
            "44444444-4444-4444-8444-444444444444",
            "55555555-5555-4555-8555-555555555555",
            "66666666-6666-4666-8666-666666666666",
            "77777777-7777-4777-8777-777777777777",
            "88888888-8888-4888-8888-888888888888",
        ]
    )

    def new_id() -> str:
        return next(values)

    return new_id


DLT_PILOT_ID = "99999999-9999-4999-8999-999999999999"


def _draft_entities(*extra: EntityRef) -> list[EntityRef]:
    return [
        EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
        EntityRef(DLT_PILOT_ID, "DLT Pilot Regime", "approved", kind="Regulation"),
        *extra,
    ]


def _bare(sql: str) -> str:
    return re.sub(r"'(?:''|[^'])*'", "''", sql).lower()


def _assert_parallel_output_schema(schema: object) -> None:
    rules = PARALLEL_OUTPUT_SCHEMA_RULES
    if not isinstance(schema, dict):
        raise AssertionError("schema root must be an object")
    if schema.get("type") != "object":
        raise AssertionError("schema root must have type object")
    if "anyOf" in schema:
        raise AssertionError("schema root must not use anyOf")
    if schema.get("type") == "null":
        raise AssertionError("schema must not use a standalone null type")
    property_count = 0
    enum_count = 0

    def walk(node: object, depth: int, property_names: bool) -> None:
        nonlocal property_count, enum_count
        if depth > rules["max_depth"]:
            raise AssertionError("schema nesting exceeds Parallel depth limit")
        if not isinstance(node, dict):
            return
        if node.get("type") == "null":
            raise AssertionError("schema must not use a standalone null type")
        node_type = node.get("type")
        if isinstance(node_type, list):
            if node_type != ["string", "null"]:
                raise AssertionError("nullable fields must use type ['string', 'null']")
            return
        if node_type == "object":
            props = node.get("properties")
            required = node.get("required")
            if not isinstance(props, dict):
                raise AssertionError("object schema must define properties")
            if node.get("additionalProperties") is not False:
                raise AssertionError("object schema must set additionalProperties false")
            if not isinstance(required, list) or set(required) != set(props.keys()):
                raise AssertionError("object schema must require every property")
            property_count += len(props)
            for key, value in props.items():
                if key in rules["forbidden_keys"]:
                    raise AssertionError(f"forbidden schema key under properties: {key}")
                walk(value, depth + 1, False)
            return
        if node.get("type") == "array" and isinstance(node.get("items"), dict):
            walk(node["items"], depth + 1, False)
        enum = node.get("enum")
        if isinstance(enum, list):
            enum_count += len(enum)
        for key, value in node.items():
            if property_names:
                continue
            if key in rules["forbidden_keys"]:
                raise AssertionError(f"forbidden schema keyword: {key}")
            if key == "properties" and isinstance(value, dict):
                for prop_name, prop_schema in value.items():
                    if prop_name in rules["forbidden_keys"]:
                        raise AssertionError(f"forbidden property name: {prop_name}")
                    walk(prop_schema, depth + 1, False)
            elif key == "items" and isinstance(value, dict):
                walk(value, depth + 1, False)
            elif isinstance(value, dict) and key not in {"properties", "items"}:
                walk(value, depth + 1, False)

    walk(schema, 1, False)
    if property_count > rules["max_properties"]:
        raise AssertionError("schema exceeds Parallel property count limit")
    if enum_count > rules["max_enum_values"]:
        raise AssertionError("schema exceeds Parallel enum value limit")


def _claim_party_ids(sql: str) -> tuple[str, str]:
    block = sql.split("insert into claims", 1)[1].split("insert into claim_sources", 1)[0]
    uuids = re.findall(r"'([0-9a-f-]{36})'::uuid", block, re.IGNORECASE)
    return uuids[1], uuids[2]


def _date_literals_in_sql(sql: str) -> list[str]:
    return re.findall(r"'(\d{4}-\d{2}-\d{2})'::date", sql)


def _columns(sql: str, table: str) -> tuple[str, ...]:
    marker = f"insert into {table} ("
    start = sql.index(marker) + len(marker)
    end = sql.index(")", start)
    return tuple(part.strip() for part in sql[start:end].split(","))


class CategorizeDraftTest(unittest.TestCase):
    def test_processor_rule_is_base_then_core_only(self) -> None:
        self.assertEqual(ALLOWED_PROCESSORS, (PROCESSOR_BASE, PROCESSOR_CORE))
        self.assertEqual(ALLOWED_PROCESSORS, ("base", "core"))
        calls: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(processor)
            if processor == "base":
                return _draft(locator="")
            return _draft()

        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=complete,
            new_id=_ids(),
        )
        self.assertEqual(calls, ["base", "core"])
        self.assertEqual(result.outcome, "drafted")
        self.assertEqual(result.processor, "core")
        self.assertIsNotNone(result.sql)

        calls.clear()

        def complete_base(processor: str, source: SourceRow) -> dict:
            calls.append(processor)
            return _draft()

        ready = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=complete_base,
            new_id=_ids(),
        )
        self.assertEqual(calls, ["base"])
        self.assertEqual(ready.processor, "base")
        self.assertEqual(ready.outcome, "drafted")

    def test_processor_above_core_is_refused(self) -> None:
        for name in ("pro", "ultra", "core2x", "base-fast", "lite"):
            with self.assertRaises(ValueError):
                build_task_body(name, _source())
        body = build_task_body("base", _source())
        self.assertEqual(body["processor"], "base")
        self.assertNotIn("model", body)
        self.assertEqual(body["task_spec"]["output_schema"]["type"], "json")
        schema = body["task_spec"]["output_schema"]["json_schema"]
        self.assertEqual(schema["required"], ["source_title", "claims"])
        claims = schema["properties"]["claims"]
        self.assertNotIn("maxItems", claims)
        self.assertNotIn("minItems", claims)
        item = schema["properties"]["claims"]["items"]
        self.assertEqual(item["properties"]["legal_state"]["enum"], list(LEGAL_STATES))
        self.assertEqual(
            item["required"],
            [
                "entity_a",
                "entity_b",
                "relation",
                "legal_state",
                "body",
                "locator",
                "publication_date",
                "adopted_date",
                "applicable_from",
            ],
        )

    def test_core_does_not_run_when_the_base_call_fails(self) -> None:
        calls: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(processor)
            raise CategorizeError("task-timeout")

        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=complete,
        )
        self.assertEqual(calls, ["base"])
        self.assertEqual(result.outcome, "error")
        self.assertIsNone(result.sql)
        self.assertIn("task-timeout", result.reason or "")

    def test_incomplete_core_draft_is_not_written(self) -> None:
        def complete(processor: str, source: SourceRow) -> dict:
            return _draft(legal_state="amended")

        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=complete,
            new_id=_ids(),
        )
        self.assertEqual(result.processors, ("base", "core"))
        self.assertEqual(result.outcome, "error")
        self.assertIsNone(result.sql)
        self.assertIn("legal_state", result.reason or "")

    def test_source_without_an_english_url_is_not_categorized(self) -> None:
        calls: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(processor)
            return _draft()

        for url in (ITALIAN, GERMAN):
            result = categorize_source(
                _source(url),
                entities=[],
                draft_source_ids=set(),
                claim_keys=set(),
                complete=complete,
            )
            self.assertEqual(result.outcome, "skipped")
            self.assertEqual(result.reason, "no-english-url")
            self.assertIsNone(result.sql)
        self.assertEqual(calls, [])
        self.assertTrue(is_english_source(ENGLISH))
        self.assertTrue(is_english_source("https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng"))
        self.assertTrue(is_english_source(ESMA))
        self.assertFalse(is_english_source(ITALIAN))

    def test_existing_draft_claim_is_not_duplicated(self) -> None:
        calls: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(source.id)
            return _draft()

        first = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=complete,
            new_id=_ids(),
        )
        self.assertEqual(first.outcome, "drafted")
        second = categorize_source(
            _source(),
            entities=[],
            draft_source_ids={SOURCE_ID},
            claim_keys=set(),
            complete=complete,
            new_id=_ids(),
        )
        third = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys={claim_key_for(SOURCE_ID)},
            complete=complete,
        )
        self.assertEqual(calls, [SOURCE_ID])
        self.assertEqual(second.outcome, "skipped")
        self.assertEqual(second.reason, "draft-exists")
        self.assertIsNone(second.sql)
        self.assertEqual(third.outcome, "skipped")
        self.assertIsNone(third.sql)

    def test_same_entity_name_is_reused_and_rights_class_is_untouched(self) -> None:
        result = categorize_source(
            _source(),
            entities=_draft_entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(),
            new_id=_ids(),
        )
        sql = result.sql or ""
        bare = _bare(sql)
        self.assertNotIn("resolve_draft_entity", bare)
        self.assertIn(ESMA_ID, sql)
        self.assertIn(DLT_PILOT_ID, sql)
        self.assertNotIn("insert into entities", bare)
        self.assertEqual(_columns(sql, "claims"), DRAFT_COLUMNS["claims"])
        self.assertEqual(_columns(sql, "claim_sources"), DRAFT_COLUMNS["claim_sources"])
        self.assertNotIn("insert into entities", bare)
        self.assertNotIn("insert into entity_aliases", bare)
        self.assertNotIn("update entities", bare)
        self.assertEqual(bare.count("update sources"), 2)
        title_sql = bare.split("update sources", 1)[1].split(";", 1)[0]
        self.assertIn("set title =", title_sql)
        self.assertEqual(title_sql.count("set "), 1)
        publisher_sql = bare.split("update sources", 2)[2].split(";", 1)[0]
        self.assertIn("set publisher =", publisher_sql)
        self.assertEqual(publisher_sql.count("set "), 1)
        self.assertNotIn("update claims", bare)
        self.assertNotIn("rights_class", bare)
        self.assertNotIn("promote_", bare)
        self.assertNotIn("last_verified_at =", bare)
        self.assertNotIn("last_verified_at :=", bare)
        self.assertNotIn("approved", bare)
        self.assertNotIn("insert into events", bare)
        self.assertIn("last_verified_at is null", sql)
        self.assertIn("review_status = 'draft'", sql)
        self.assertIn("'guidance'::legal_state", sql)
        self.assertIn("1 Executive Summary, p. 4", sql)
        self.assertIn("categorization draft already exists", sql)
        self.assertNotIn("review_status", _columns(sql, "claims"))
        self.assertNotIn("last_verified_at", _columns(sql, "claims"))

    def test_normalized_name_merges_only_a_citation(self) -> None:
        short = "DLT Pilot Regime"
        self.assertEqual(normalize_name(short), normalize_name("DLT Pilot Regime (Reg. EU 2022/858)"))
        self.assertEqual(normalize_name(short), normalize_name("DLT Pilot Regime (CELEX:32022R0858)"))
        self.assertEqual(normalize_name(short), normalize_name("DLT Pilot Regime (eli/reg/2022/858)"))
        self.assertEqual(normalize_name(short), normalize_name("dlt-pilot regime"))
        self.assertNotEqual(
            normalize_name("European Commission"),
            normalize_name("European Commission (DG FISMA)"),
        )
        self.assertNotEqual(normalize_name("BaFin"), normalize_name("BaFin (DE)"))
        self.assertNotEqual(normalize_name(short), normalize_name("DLT Pilot Regime Advisory Group"))
        same = _draft(
            entity_a={"name": short, "kind": "Regulation"},
            entity_b={"name": "DLT Pilot Regime (Reg. EU 2022/858)", "kind": "Regulation"},
        )
        self.assertIn("entity_b", missing_required(same))
        kept = _draft(
            entity_a={"name": "European Commission", "kind": "EU institution"},
            entity_b={"name": "European Commission (DG FISMA)", "kind": "EU institution"},
        )
        self.assertNotIn("entity_b", missing_required(kept))
        prefix = _draft(
            entity_a={"name": short, "kind": "Regulation"},
            entity_b={"name": "DLT Pilot Regime Advisory Group", "kind": "Body"},
        )
        self.assertEqual(missing_required(prefix), ())

    def test_match_entity_requires_exactly_one_normalized_hit(self) -> None:
        regulation = "Regulation"
        rows = [
            EntityRef("1", "DLT Pilot Regime (Reg. EU 2022/858)", "approved", (), regulation),
            EntityRef("2", "European Commission (DG FISMA)", "draft"),
            EntityRef("9", "DLT Pilot Regime", "rejected"),
        ]
        matched = match_entity("DLT Pilot Regime", regulation, rows)
        self.assertIsNotNone(matched)
        assert matched is not None
        self.assertEqual(matched.id, "1")
        self.assertIsNone(match_entity("European Commission", "EU institution", rows))
        self.assertIsNone(match_entity("DLT Pilot Regime Advisory Group", regulation, rows))
        esma = EntityRef("7", "ESMA", "approved")
        matched_esma = match_entity(
            "European Securities and Markets Authority (ESMA)",
            "EU institution",
            [esma],
        )
        self.assertIsNotNone(matched_esma)
        assert matched_esma is not None
        self.assertEqual(matched_esma.id, "7")
        self.assertIsNone(
            match_entity(
                "European Commission",
                "EU institution",
                [esma, EntityRef("2", "European Commission (DG FISMA)", "draft")],
            )
        )
        two = rows + [EntityRef("3", "DLT Pilot Regime (CELEX:32022R0858)", "draft", (), regulation)]
        preferred = match_entity("DLT Pilot Regime", regulation, two)
        self.assertIsNotNone(preferred)
        assert preferred is not None
        self.assertEqual(preferred.id, "1")
        package = EntityRef("8", "Market Integration & Supervision Package", "approved")
        self.assertEqual(
            party_blocks(
                "market integration and supervision package (MISP)",
                "Policy package",
                [package],
            ),
            [],
        )
        self.assertIsNone(
            match_entity(
                "market integration and supervision package (MISP)",
                "Policy package",
                [package],
            )
        )
        self.assertEqual(party_blocks("Widget Regime", "Deal", [])[0][2], "unknown kind: Deal")

    def test_brand_new_party_inserts_hidden_draft_entity(self) -> None:
        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={"name": "New Authority", "kind": "National authority"},
                entity_b={"name": "Token ledger", "kind": "Topic"},
            ),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        sql = result.sql or ""
        bare = _bare(sql)
        self.assertIn("insert into entities", bare)
        self.assertNotIn("resolve_draft_entity", bare)
        self.assertNotIn("review_status", _columns(sql, "entities"))
        self.assertNotIn("last_verified_at =", bare)
        from_id, to_id = _claim_party_ids(sql)
        self.assertEqual(from_id, "33333333-3333-4333-8333-333333333333")
        self.assertEqual(to_id, "44444444-4444-4444-8444-444444444444")

    def test_exact_alias_reuses_without_entity_insert(self) -> None:
        entity_id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        result = categorize_source(
            _source(),
            entities=_draft_entities(
                EntityRef(
                    entity_id,
                    "Italian Securities Commission",
                    "approved",
                    ("Consob",),
                    kind="National authority",
                )
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={"name": "Consob", "kind": "National authority"},
            ),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        sql = result.sql or ""
        bare = _bare(sql)
        self.assertNotIn("insert into entities", bare)
        from_id, to_id = _claim_party_ids(sql)
        self.assertEqual(from_id, entity_id)
        self.assertEqual(to_id, DLT_PILOT_ID)

    def test_near_name_creates_draft_entity_and_suggestion(self) -> None:
        survivor = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        result = categorize_source(
            _source(),
            entities=[
                EntityRef(
                    survivor,
                    "European Securities and Markets Authority",
                    "approved",
                )
            ],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={
                    "name": "European Union Securities and Markets Authority",
                    "kind": "EU institution",
                },
            ),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        sql = result.sql or ""
        self.assertIn("insert into entities", _bare(sql))
        self.assertIn("record_entity_near_match", sql)
        self.assertIn("near entity match; draft entity created", sql)
        self.assertIn("insert into claims", sql.lower())
        from_id, to_id = _claim_party_ids(sql)
        self.assertEqual(from_id, "33333333-3333-4333-8333-333333333333")
        self.assertEqual(to_id, "44444444-4444-4444-8444-444444444444")

    def test_bracket_acronym_does_not_reuse_existing_entity(self) -> None:
        result = categorize_source(
            _source(),
            entities=_draft_entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={
                    "name": "European Securities and Markets Authority (ESMA)",
                    "kind": "EU institution",
                },
            ),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        sql = result.sql or ""
        self.assertNotIn("insert into entities", _bare(sql))
        from_id, _ = _claim_party_ids(sql)
        self.assertEqual(from_id, ESMA_ID)

    def test_claim_date_table(self) -> None:
        self.assertEqual(_claim_date("2026-03-15"), "2026-03-15")
        self.assertIsNone(_claim_date("2026-03"))
        self.assertIsNone(_claim_date("2026"))
        self.assertIsNone(_claim_date("2026-02-31"))
        self.assertIsNone(_claim_date("2026-13-45"))
        self.assertIsNone(_claim_date("null"))
        self.assertIsNone(_claim_date("N/A"))
        self.assertIsNone(_claim_date(None))

    def test_claim_dates_written_only_when_present(self) -> None:
        dated = _draft(
            publication_date="2026-03-15",
            adopted_date="2026-02-31",
            applicable_from="2026-03",
        )
        result = categorize_source(
            _source(),
            entities=_draft_entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: dated,
            new_id=_ids(),
        )
        sql = result.sql or ""
        self.assertIn("'2026-03-15'::date", sql)
        self.assertNotIn("'2026-03'::date", sql)
        self.assertNotIn("'2026'::date", sql)
        self.assertNotIn("'2026-02-31'::date", sql)
        for literal in _date_literals_in_sql(sql):
            datetime.date.fromisoformat(literal)
        plain = categorize_source(
            _source(),
            entities=_draft_entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(),
            new_id=_ids(),
        )
        self.assertEqual(_date_literals_in_sql(plain.sql or ""), [])

    def test_prompt_distinguishes_proposal_and_guidance(self) -> None:
        self.assertIn("Use legal_state proposal for formal legislative", DOCUMENT_EDGE_PROMPT)
        self.assertIn("Use guidance only for recommended practices", DOCUMENT_EDGE_PROMPT)

    def test_forward_looking_fixture_uses_guidance(self) -> None:
        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                legal_state="guidance",
                body=(
                    "The authority published a roadmap for future DLT rules. "
                    "The next step is a public consultation in 2027."
                ),
            ),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        self.assertIn("'guidance'::legal_state", result.sql or "")

    def test_reuse_amf_fr_country_suffix(self) -> None:
        fr_id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
        result = categorize_source(
            _source(),
            entities=_draft_entities(
                EntityRef(fr_id, "AMF (FR)", "approved", kind="National authority")
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={"name": "AMF", "kind": "National authority"},
            ),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        self.assertNotIn("insert into entities", _bare(result.sql or ""))
        self.assertIn(fr_id, result.sql or "")

    def test_amf_fr_exact_when_be_also_stored(self) -> None:
        fr_id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
        be_id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
        matched = match_entity(
            "AMF (FR)",
            "National authority",
            [
                EntityRef(fr_id, "AMF (FR)", "approved", kind="National authority"),
                EntityRef(be_id, "AMF (BE)", "approved", kind="National authority"),
            ],
        )
        self.assertIsNotNone(matched)
        assert matched is not None
        self.assertEqual(matched.id, fr_id)

    def test_bare_amf_ambiguous_when_fr_and_be_stored(self) -> None:
        fr_id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
        be_id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
        self.assertIsNone(
            match_entity(
                "AMF",
                "National authority",
                [
                    EntityRef(fr_id, "AMF (FR)", "approved", kind="National authority"),
                    EntityRef(be_id, "AMF (BE)", "approved", kind="National authority"),
                ],
            )
        )
        result = categorize_source(
            _source(),
            entities=_draft_entities(
                EntityRef(fr_id, "AMF (FR)", "approved", kind="National authority"),
                EntityRef(be_id, "AMF (BE)", "approved", kind="National authority"),
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={"name": "AMF", "kind": "National authority"},
            ),
            new_id=_ids(),
        )
        self.assertIn("insert into entities", _bare(result.sql or ""))

    def test_amf_be_not_reused_from_fr_only(self) -> None:
        fr_id = "a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0"
        result = categorize_source(
            _source(),
            entities=_draft_entities(
                EntityRef(fr_id, "AMF (FR)", "approved", kind="National authority")
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={"name": "AMF (BE)", "kind": "National authority"},
            ),
            new_id=_ids(),
        )
        self.assertIn("insert into entities", _bare(result.sql or ""))
        from_id, _ = _claim_party_ids(result.sql or "")
        self.assertNotEqual(from_id, fr_id)

    def test_finma_reuses_finma_ch(self) -> None:
        finma_id = "b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1"
        result = categorize_source(
            _source(),
            entities=_draft_entities(
                EntityRef(finma_id, "FINMA (CH)", "approved", kind="National authority")
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={"name": "FINMA", "kind": "National authority"},
            ),
            new_id=_ids(),
        )
        from_id, _ = _claim_party_ids(result.sql or "")
        self.assertEqual(from_id, finma_id)

    def test_dlt_pilot_regime_regulation_reuse(self) -> None:
        dlt_id = "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2"
        result = categorize_source(
            _source(),
            entities=[
                EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
                EntityRef(
                    dlt_id,
                    "DLT Pilot Regime (Reg. EU 2022/858)",
                    "approved",
                    ("DLT Pilot Regime", "Pilot Regime"),
                    kind="Regulation",
                ),
            ],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_b={"name": "DLT Pilot Regime Regulation", "kind": "Regulation"},
            ),
            new_id=_ids(),
        )
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertEqual(to_id, dlt_id)

    def test_settlement_topic_not_reused_for_settlement_regulation(self) -> None:
        topic_id = "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3"
        result = categorize_source(
            _source(),
            entities=_draft_entities(
                EntityRef(topic_id, "Settlement", "approved", kind="Topic")
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_b={"name": "Settlement Regulation", "kind": "Regulation"},
            ),
            new_id=_ids(),
        )
        _, to_id = _claim_party_ids(result.sql or "")
        self.assertNotEqual(to_id, topic_id)
        self.assertIn("insert into entities", _bare(result.sql or ""))

    def test_eu_bracket_is_not_country_suffix(self) -> None:
        self.assertIsNone(
            match_entity(
                "European Commission",
                "EU institution",
                [EntityRef("e1", "European Commission (EU)", "approved", kind="EU institution")],
            )
        )

    def test_reuse_ampersand_and_spelling(self) -> None:
        combo_id = "ffffffff-ffff-4fff-8fff-ffffffffffff"
        result = categorize_source(
            _source(),
            entities=_draft_entities(
                EntityRef(
                    combo_id,
                    "AMF & Consob",
                    "approved",
                    kind="National authority",
                )
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={"name": "AMF and Consob", "kind": "National authority"},
            ),
            new_id=_ids(),
        )
        self.assertNotIn("insert into entities", _bare(result.sql or ""))
        self.assertIn(combo_id, result.sql or "")

    def test_reuse_mica_regulation_against_citation_entity(self) -> None:
        mica_id = "12121212-1212-4121-8121-121212121212"
        result = categorize_source(
            _source(),
            entities=_draft_entities(
                EntityRef(
                    mica_id,
                    "MiCA (Reg. 2023/1114)",
                    "approved",
                    ("MiCA",),
                    kind="Regulation",
                )
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_b={"name": "MiCA Regulation", "kind": "Regulation"},
            ),
            new_id=_ids(),
        )
        self.assertNotIn("insert into entities", _bare(result.sql or ""))
        self.assertIn(mica_id, result.sql or "")

    def test_mica_regulation_does_not_reuse_other_regulation(self) -> None:
        other_id = "13131313-1313-4131-8131-131313131313"
        result = categorize_source(
            _source(),
            entities=_draft_entities(
                EntityRef(
                    other_id,
                    "Markets in Crypto-Assets",
                    "approved",
                    kind="Regulation",
                )
            ),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_b={"name": "MiCA Regulation", "kind": "Regulation"},
            ),
            new_id=_ids(),
        )
        self.assertIn("insert into entities", _bare(result.sql or ""))
        self.assertNotIn(other_id, result.sql or "")

    def test_unknown_kind_is_a_suggestion_not_a_new_entity(self) -> None:
        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(
                entity_a={"name": "UniCredit", "kind": "Bank"},
                entity_b={"name": "Italian minibond", "kind": "Deal"},
            ),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "skipped")
        self.assertEqual(result.reason, "unknown-kind")
        self.assertIsNotNone(result.sql)
        assert result.sql is not None
        self.assertIn("record_entity_near_match", result.sql)
        self.assertNotIn("resolve_draft_entity", result.sql)
        self.assertNotIn("insert into claims", result.sql.lower())

    def test_body_is_the_two_or_three_sentence_abstract(self) -> None:
        self.assertEqual(sentence_count("ESMA published a review. Uptake is limited."), 2)
        self.assertEqual(
            sentence_count("ESMA published a review. Uptake is limited. The threshold stays."),
            3,
        )
        self.assertEqual(sentence_count("Art. 14 applies. The report recommends a review."), 2)
        self.assertEqual(sentence_count("Only one sentence is here."), 1)
        self.assertEqual(missing_required(_draft(body="Only one sentence is here.")), ("body",))
        four = "One starts. Two follows. Three continues. Four ends."
        self.assertEqual(missing_required(_draft(body=four)), ("body",))
        self.assertEqual(missing_required(_draft(legal_state="adopted")), ())
        self.assertIn("legal_state", missing_required(_draft(legal_state="report")))
        spoken = _draft(
            body="The measure was approved by the council. It is not yet applicable."
        )
        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: spoken,
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        self.assertNotIn("approved", _bare(result.sql or ""))
        self.assertIn("The measure was approved by the council.", result.sql or "")
        dollar = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(body="The price is $$3. The rule applies."),
            new_id=_ids(),
        )
        blocks = re.findall(r"do \$\$.*?end \$\$;", dollar.sql or "", re.S)
        self.assertGreaterEqual(len(blocks), 2)
        for block in blocks:
            self.assertNotIn("$$3", block)
        self.assertIn("$$3", dollar.sql or "")

    def test_search_sql_still_does_not_write_claims(self) -> None:
        from search_mapper import QueryPlan

        plan = QueryPlan(
            query_name="dltpr",
            outcome="empty",
            error=None,
            warnings=None,
            result_count=0,
            exit_code=0,
            hits=(),
            inserts=(),
            updates=(),
        )
        sql = render_sql(
            plan,
            run_id="33333333-3333-4333-8333-333333333333",
            started_at="2026-11-17T06:00:00+00:00",
            finished_at="2026-11-17T06:00:02+00:00",
            after_date=__import__("datetime").date(2026, 11, 17),
            exit_code=0,
        )
        self.assertNotIn("insert into claims", sql.lower())
        self.assertNotIn("last_verified_at", sql.lower())

    def test_cli_without_a_task_schema_selects_http(self) -> None:
        documented = """
        usage: parallel-cli search [options]
        usage: parallel-cli research run [options]
        --processor  lite, base, core, pro, ultra
        usage: parallel-cli monitor create
        --output-schema
        """
        self.assertFalse(cli_task_accepts_json_schema(documented))
        self.assertFalse(cli_task_accepts_json_schema("Error: No such command 'task'."))
        self.assertFalse(cli_task_accepts_json_schema(""))
        self.assertTrue(
            cli_task_accepts_json_schema(
                "usage: parallel-cli task run [options]\n--json-schema FILE\n"
            )
        )

    def test_http_request_keeps_the_key_off_the_body_and_caps_the_processor(self) -> None:
        previous = os.environ.get("PARALLEL_API_KEY")
        os.environ["PARALLEL_API_KEY"] = KEY
        requests: list = []

        def exchange(request, timeout):
            requests.append(request)
            if request.get_method() == "POST":
                payload = {
                    "run_id": RUN_ID,
                    "status": "queued",
                    "processor": json.loads(request.data.decode("utf-8"))["processor"],
                }
                status = 202
            else:
                posted = json.loads(requests[0].data.decode("utf-8"))
                payload = {
                    "run": {"processor": posted["processor"], "status": "completed"},
                    "output": {"type": "json", "content": _draft(), "basis": []},
                }
                status = 200
            return type("Response", (), {"status": status, "body": json.dumps(payload).encode("utf-8")})()

        try:
            client = TaskHttpClient(exchange=exchange)
            content = client.complete("base", _source())
            self.assertEqual(content["legal_state"], "guidance")
            self.assertEqual(len(requests), 2)
            raw = requests[0].data.decode("utf-8")
            self.assertNotIn(KEY, raw)
            self.assertNotIn(KEY, requests[0].full_url)
            self.assertEqual(requests[0].get_header("X-api-key"), KEY)
            self.assertEqual(json.loads(raw)["processor"], "base")
            self.assertNotIn("model", json.loads(raw))
            with self.assertRaises(ValueError):
                client.complete("ultra", _source())
            self.assertEqual(len(requests), 2)
        finally:
            if previous is None:
                os.environ.pop("PARALLEL_API_KEY", None)
            else:
                os.environ["PARALLEL_API_KEY"] = previous

    def test_a_slow_base_run_is_not_retried_at_a_higher_processor(self) -> None:
        previous = os.environ.get("PARALLEL_API_KEY")
        os.environ["PARALLEL_API_KEY"] = KEY
        methods: list[str] = []

        def exchange(request, timeout):
            methods.append(request.get_method())
            if request.get_method() == "POST":
                body = json.dumps(
                    {"run_id": RUN_ID, "status": "running", "processor": "base"}
                ).encode("utf-8")
                return type("Response", (), {"status": 202, "body": body})()
            body = json.dumps(
                {"type": "error", "error": {"message": "Request timed out; run still active"}}
            ).encode("utf-8")
            return type("Response", (), {"status": 408, "body": body})()

        try:
            client = TaskHttpClient(exchange=exchange)
            result = categorize_source(
                _source(),
                entities=[],
                draft_source_ids=set(),
                claim_keys=set(),
                complete=client.complete,
            )
            self.assertEqual(methods, ["POST", "GET", "GET"])
            self.assertEqual(result.outcome, "error")
            self.assertIsNone(result.sql)
            self.assertEqual(result.processors, ("base",))
        finally:
            if previous is None:
                os.environ.pop("PARALLEL_API_KEY", None)
            else:
                os.environ["PARALLEL_API_KEY"] = previous

    def test_result_processor_above_core_is_refused(self) -> None:
        previous = os.environ.get("PARALLEL_API_KEY")
        os.environ["PARALLEL_API_KEY"] = KEY

        def exchange(request, timeout):
            if request.get_method() == "POST":
                body = json.dumps(
                    {"run_id": RUN_ID, "status": "queued", "processor": "base"}
                ).encode("utf-8")
                return type("Response", (), {"status": 202, "body": body})()
            body = json.dumps(
                {
                    "run": {"processor": "ultra", "status": "completed"},
                    "output": {"type": "json", "content": _draft()},
                }
            ).encode("utf-8")
            return type("Response", (), {"status": 200, "body": body})()

        try:
            client = TaskHttpClient(exchange=exchange)
            with self.assertRaises(CategorizeError):
                client.complete("base", _source())
        finally:
            if previous is None:
                os.environ.pop("PARALLEL_API_KEY", None)
            else:
                os.environ["PARALLEL_API_KEY"] = previous

    def test_planner_does_not_call_the_live_api(self) -> None:
        def explode(*args, **kwargs):
            raise AssertionError("live HTTP")

        original = urllib.request.urlopen
        urllib.request.urlopen = explode
        try:
            result = categorize_source(
                _source(),
                entities=[],
                draft_source_ids=set(),
                claim_keys=set(),
                complete=lambda processor, source: _draft(),
                new_id=_ids(),
            )
            self.assertEqual(result.outcome, "drafted")
        finally:
            urllib.request.urlopen = original

    def test_migration_grants_ingest_read_only_on_entity_aliases(self) -> None:
        text = (ROOT / "supabase/migrations/20261205180000_ingest_read_entity_aliases.sql").read_text(
            encoding="utf-8"
        )
        lowered = text.lower()
        self.assertIn("grant select on table public.entity_aliases to ingest", lowered)
        self.assertIn("entity_aliases_ingest_select", lowered)
        self.assertIn("for select to ingest", lowered)
        self.assertNotIn("grant insert", lowered)
        self.assertNotIn("grant update", lowered)
        self.assertNotIn("grant delete", lowered)
        self.assertNotIn("revoke", lowered)

    def test_migration_allows_a_draft_body_and_does_not_approve(self) -> None:
        text = (ROOT / "supabase/migrations/20261117233000_draft_claim_categorization.sql").read_text(
            encoding="utf-8"
        )
        lowered = text.lower()
        self.assertIn("grant insert (body) on claims to ingest", lowered)
        self.assertIn("grant insert (quote_or_locator) on claim_sources to ingest", lowered)
        self.assertNotIn("grant insert (last_verified_at)", lowered)
        self.assertNotIn("grant update (body)", lowered)
        self.assertNotIn("grant insert (rights_class)", lowered)
        self.assertIn("ingest cannot set last_verified_at", text)
        self.assertIn("ingest cannot set rights_class", text)
        self.assertIn("ingest cannot change body", text)
        self.assertIn("ingest cannot change quote_or_locator", text)
        self.assertNotIn("ingest cannot set body", text)
        self.assertNotIn("ingest cannot set quote_or_locator", text)
        self.assertIn("rows are not inserted as approved", text)
        self.assertNotIn("body is null", lowered)
        self.assertNotIn("quote_or_locator is null", lowered)
        self.assertIsNone(re.search(r"\bupdate\s+(sources|claims|entities|claim_sources|events)\b", lowered))
        self.assertNotIn("insert into", lowered)
        self.assertNotIn("promote_", lowered)
        self.assertEqual(lowered.count("new.last_verified_at := transaction_timestamp()"), 1)

    def test_candidates_are_inserted_english_sources_without_a_draft_claim(self) -> None:
        sql = load_candidates_sql().lower()
        self.assertIn("h.disposition = 'inserted'", sql)
        self.assertIn("s.review_status = 'draft'", sql)
        self.assertIn("c.review_status = 'draft'", sql)
        self.assertIn("categorize-", sql)
        self.assertNotIn("last_verified_at", sql)
        self.assertNotIn("rights_class", sql)
        self.assertNotIn("promote_", sql)
        self.assertNotIn("approved", sql)

    def test_weekly_workflow_categorizes_after_search_and_stays_weekly(self) -> None:
        weekly = (ROOT / "scripts/weekly_search.py").read_text(encoding="utf-8")
        main = weekly[weekly.index("def main"):]
        self.assertLess(main.index("for theme in selected_themes"), main.index("_categorize_pending"))
        setup = weekly[weekly.index("def _record_setup_failure"): weekly.index("def _categorize_pending")]
        self.assertNotIn("_categorize_pending", setup)
        workflow = (ROOT / ".github/workflows/weekly-search.yml").read_text(encoding="utf-8")
        self.assertIn('cron: "0 6 * * 1"', workflow)
        self.assertIn("python3 scripts/weekly_search.py", workflow)
        self.assertNotIn("processor: pro", workflow)
        self.assertNotIn("ultra", workflow)
        self.assertNotIn("load_uncategorized_sql", weekly)
        self.assertIn("load_candidates_sql(run_ids)", weekly)

    def test_uncategorized_selection_keeps_only_an_english_draft_with_no_claim(self) -> None:
        page_id = "77777777-7777-4777-8777-777777777777"
        italian_id = "66666666-6666-4666-8666-666666666666"
        claimed_id = "88888888-8888-4888-8888-888888888888"
        approved_id = "99999999-9999-4999-8999-999999999999"
        english = CandidateRow(SOURCE_ID, ENGLISH, "Tokenisation standards", "draft", "source", 0, ())
        language_page = CandidateRow(page_id, GERMAN, "Nominations DE", "draft", "language_page", 0, ())
        italian = CandidateRow(italian_id, ITALIAN, "Regolamento", "draft", "source", 0, ())
        claimed = CandidateRow(
            claimed_id,
            ESMA,
            "ESMA register",
            "draft",
            "source",
            1,
            ("manual-" + claimed_id,),
        )
        categorized = CandidateRow(
            ESMA_ID,
            ESMA,
            "Already categorized",
            "draft",
            "source",
            0,
            (claim_key_for(ESMA_ID),),
        )
        approved = CandidateRow(approved_id, ENGLISH, "Approved page", "approved", "source", 0, ())
        rows = [language_page, italian, claimed, categorized, approved, english]
        selected = select_uncategorized(rows)
        self.assertEqual([row.id for row in selected], [SOURCE_ID])

        calls: list[str] = []
        written: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(source.id)
            self.assertEqual(processor, "base")
            return _draft()

        summary = categorize_uncategorized_rows(
            rows,
            entities=[],
            complete=complete,
            run_sql=written.append,
            new_id=_ids(),
        )
        self.assertEqual(calls, [SOURCE_ID])
        self.assertEqual(summary["drafted"], 1)
        self.assertEqual(summary["skipped"], 5)
        self.assertEqual(summary["errors"], 0)
        self.assertEqual(outcome_lines(summary), ["drafted 1", "skipped 5"])
        reasons = {row["source_id"]: row["reason"] for row in summary["sources"] if row["outcome"] == "skipped"}
        self.assertEqual(reasons[page_id], "language-page")
        self.assertEqual(reasons[italian_id], "no-english-url")
        self.assertEqual(reasons[claimed_id], "has-claim")
        self.assertEqual(reasons[ESMA_ID], "already-categorized")
        self.assertEqual(reasons[approved_id], "not-draft")
        self.assertEqual(len(written), 1)
        self.assertIn(claim_key_for(SOURCE_ID), written[0])
        self.assertNotIn("insert into sources", written[0].lower())
        self.assertNotIn("rights_class", _bare(written[0]))
        self.assertIn("review_status = 'draft'", written[0])
        self.assertIn("last_verified_at is null", written[0])

        again = CandidateRow(
            SOURCE_ID,
            ENGLISH,
            "Tokenisation standards",
            "draft",
            "source",
            1,
            (claim_key_for(SOURCE_ID),),
        )
        self.assertEqual(select_uncategorized([again]), [])

    def test_uncategorized_sql_reads_draft_sources_and_does_not_write(self) -> None:
        sql = load_uncategorized_sql().lower()
        self.assertIn("from sources s", sql)
        self.assertIn("s.review_status = 'draft'", sql)
        self.assertIn("claim_count", sql)
        self.assertIn("categorize-", sql)
        self.assertNotIn("source_language_pages", sql)
        self.assertNotIn("draft_hits", sql)
        self.assertNotIn("c.review_status", sql)
        self.assertNotIn("insert into", sql)
        self.assertNotIn("update ", sql)
        self.assertNotIn("rights_class", sql)
        self.assertNotIn("last_verified_at", sql)
        self.assertNotIn("promote_", sql)

    def test_backfill_workflow_is_hand_started_and_uses_the_session_pooler(self) -> None:
        workflow = (ROOT / ".github/workflows/categorize-uncategorized-drafts.yml").read_text(
            encoding="utf-8"
        )
        script = (ROOT / "scripts/categorize_uncategorized.py").read_text(encoding="utf-8")
        self.assertIn("name: Categorize uncategorized drafts", workflow)
        self.assertIn("workflow_dispatch:", workflow)
        self.assertNotIn("cron:", workflow)
        self.assertNotIn("pull_request:", workflow)
        self.assertNotIn("push:", workflow)
        self.assertIn("python3 scripts/categorize_uncategorized.py", workflow)
        self.assertNotIn("weekly_search.py", workflow)
        self.assertIn("secrets.PARALLEL_API_KEY", workflow)
        self.assertIn("secrets.INGEST_DATABASE_URL", workflow)
        self.assertNotIn("ultra", workflow)
        self.assertNotIn("processor: pro", workflow)
        self.assertNotIn("QUERIES", script)
        self.assertNotIn("_run_query", script)
        self.assertNotIn("build_search_argv", script)
        self.assertNotIn("parallel-cli", script)
        self.assertNotIn("insert into sources", script.lower())
        self.assertNotIn("rights_class", script.lower())
        self.assertIn("load_uncategorized_sql", script)
        self.assertIn("categorize_uncategorized_rows", script)
        self.assertNotIn("sslmode-require", script)
        url = (
            "postgresql://postgres.example:s3cret@aws-1-eu-central-1.pooler.supabase.com"
            ":5432/postgres"
        )
        env = _psql_env(url)
        self.assertEqual(env["PGSSLMODE"], "require")
        self.assertEqual(env["PGPORT"], "5432")
        self.assertEqual(env["PGHOST"], "aws-1-eu-central-1.pooler.supabase.com")
        self.assertNotIn("sslmode", url)
        direct = "postgresql://postgres:s3cret@db.example.supabase.co:5432/postgres"
        self.assertEqual(_psql_env(direct)["PGSSLMODE"], "require")
        explicit = url + "?sslmode=verify-full"
        self.assertEqual(_psql_env(explicit)["PGSSLMODE"], "verify-full")
        joined = " ".join(psql_argv())
        self.assertNotIn(url, joined)
        self.assertNotIn("s3cret", joined)

    def test_ecb_collateral_release_keeps_the_named_subject(self) -> None:
        title = "ECB expands acceptance of DLT-based assets as eligible Eurosystem collateral"
        grounded = {
            "entity_a": {"name": "European Central Bank", "kind": "Central bank"},
            "entity_b": {"name": "DLT-based assets", "kind": "Asset class"},
            "relation": "expands acceptance of",
            "legal_state": "adopted",
            "body": (
                "The European Central Bank approved marketable assets issued on licensed "
                "DLT platforms as eligible Eurosystem collateral. Detailed requirements "
                "are planned to take effect in June 2027."
            ),
            "locator": "Press release, 23 November 2026",
            "source_title": title,
        }
        self.assertEqual(missing_required(grounded), ())
        empty = dict(grounded)
        empty["entity_b"] = {"name": "", "kind": "Asset class"}
        empty["relation"] = ""
        self.assertIn("entity_b", missing_required(empty))
        self.assertIn("relation", missing_required(empty))
        self.assertNotIn("Schnabel", json.dumps(grounded))
        self.assertEqual(canonical_entity_kind("Asset class"), "Topic")
        self.assertEqual(canonical_entity_kind("Central bank"), "Central bank")
        self.assertEqual(canonical_entity_kind("National authority"), "National authority")
        self.assertIsNone(canonical_entity_kind("Deal"))
        written: list[str] = []
        summary = categorize_uncategorized_rows(
            [
                CandidateRow(
                    "66666666-6666-4666-8666-666666666666",
                    "https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr261123~76b6f57b74.en.html",
                    "Untitled",
                    "draft",
                    "source",
                    0,
                    (),
                )
            ],
            entities=[],
            complete=lambda processor, source: grounded,
            run_sql=written.append,
            new_id=_ids(),
        )
        self.assertEqual(summary["drafted"], 1)
        self.assertEqual(written[0].count("'Topic'"), 1)
        self.assertNotIn("'Asset class'", written[0])
        self.assertNotIn("record_entity_near_match", written[0])

    def test_an_example_sentence_relation_is_rejected(self) -> None:
        iosco = "https://www.iosco.org/library/pubdocs/pdf/IOSCOPD832.pdf"
        iosco_id = "12121212-1212-4121-8121-121212121212"
        example = (
            "UniCredit and Cassa Depositi e Prestiti structured the first Italian "
            "minibond fully tokenised on a public blockchain."
        )
        calls: list[str] = []
        written: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(processor)
            return {
                "entity_a": {"name": "UniCredit", "kind": "Bank"},
                "entity_b": {"name": "Italian minibond", "kind": "Deal"},
                "relation": example,
                "legal_state": "guidance",
                "body": (
                    "UniCredit and Cassa Depositi e Prestiti structured the first "
                    "Italian minibond fully tokenised on a public blockchain. "
                    "The transaction digitised issuance for a technology-sector company."
                ),
                "locator": "Annex, 11 December 2025",
                "source_title": example,
            }

        summary = categorize_uncategorized_rows(
            [CandidateRow(iosco_id, iosco, "Untitled", "draft", "source", 0, ())],
            entities=[],
            complete=complete,
            run_sql=written.append,
            new_id=_ids(),
        )
        self.assertEqual(calls, ["base", "core"])
        self.assertEqual(written, [])
        self.assertEqual(summary["drafted"], 0)
        self.assertEqual(summary["errors"], 1)
        failed = summary["sources"][0]
        self.assertEqual(failed["outcome"], "error")
        self.assertIn("relation", failed["reason"])
        self.assertIsNone(failed.get("sql"))

    def test_a_document_reports_on_relation_stays_a_draft(self) -> None:
        iosco = "https://www.iosco.org/library/pubdocs/pdf/IOSCOPD832.pdf"
        iosco_id = "12121212-1212-4121-8121-121212121212"
        title = "Tokenization of Financial Assets: 2026 Monitoring Report"
        calls: list[str] = []
        written: list[str] = []

        def document(**overrides) -> dict:
            content = {
                "entity_a": {"name": "IOSCO", "kind": "International body"},
                "entity_b": {"name": "tokenization of financial assets", "kind": "Topic"},
                "relation": "reports on",
                "legal_state": "guidance",
                "body": (
                    "IOSCO reports on how tokenization of financial assets is developing. "
                    "The monitoring report finds that the market is still fragmented."
                ),
                "locator": "FR/06/2026",
                "source_title": title,
            }
            content.update(overrides)
            return content

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(processor)
            self.assertEqual(processor, "base")
            return document()

        summary = categorize_uncategorized_rows(
            [CandidateRow(iosco_id, iosco, "Untitled", "draft", "source", 0, ())],
            entities=[],
            complete=complete,
            run_sql=written.append,
            new_id=_ids(),
        )
        self.assertEqual(calls, ["base"])
        self.assertEqual(summary["drafted"], 1)
        self.assertEqual(summary["errors"], 0)
        self.assertEqual(len(written), 1)
        sql = written[0]
        bare = _bare(sql)
        self.assertIn("'reports on'", sql)
        self.assertIn(title, sql)
        self.assertIn("IOSCO", sql)
        self.assertIn("tokenization of financial assets", sql)
        self.assertNotIn("minibond", sql.lower())
        self.assertNotIn("UniCredit", sql)
        self.assertIn("review_status = 'draft'", sql)
        self.assertIn("last_verified_at is null", sql)
        self.assertIn("categorization left the source untitled", sql)
        self.assertNotIn("rights_class", bare)
        self.assertNotIn("approved", bare)
        self.assertNotIn("last_verified_at =", bare)
        self.assertNotIn("set review_status", bare)
        for phrase in ("is the operator of", "sets a framework for", "reports on"):
            self.assertEqual(missing_required(document(relation=phrase)), ())
        prompt = task_input(SourceRow(iosco_id, iosco, "Untitled"))
        rule, stored = prompt.split("\nStored title:", 1)
        self.assertIn("(none)", stored)
        self.assertNotIn("minibond", rule.lower())
        typescript = (ROOT / "lib/categorize-task.ts").read_text(encoding="utf-8")
        for phrase in (
            "short verb phrase",
            "is the operator of",
            "sets a framework for",
            "reports on",
            "not a full sentence",
            "not the document title",
            "case, a deal, or an example",
            "document as a whole",
            "publisher, or the institution the document speaks for",
            "subject of the document",
            "Do not invent a party",
            "asset class",
            "An asset class the document names is Topic",
            "National authority and Central bank stay themselves",
            "Do not leave entity_b empty",
            "Do not leave relation empty",
            "lower case",
            "source_title is the document's own title",
            "Untitled",
            "not an abstract of one example",
        ):
            self.assertIn(phrase, rule)
            self.assertIn(phrase, typescript)

        again = categorize_uncategorized_rows(
            [
                CandidateRow(
                    iosco_id,
                    iosco,
                    title,
                    "draft",
                    "source",
                    1,
                    (claim_key_for(iosco_id),),
                )
            ],
            entities=[],
            complete=complete,
            run_sql=written.append,
        )
        self.assertEqual(calls, ["base"])
        self.assertEqual(again["drafted"], 0)
        self.assertEqual(again["skipped"], 1)
        self.assertEqual(len(written), 1)

    def test_claim_keys_match_the_sql_function_for_slots_one_to_three(self) -> None:
        source_id = "00000000-0000-0000-0000-000000000001"
        self.assertEqual(
            claim_key_for(source_id, 1),
            "categorize-00000000-0000-0000-0000-000000000001",
        )
        self.assertEqual(
            claim_key_for(source_id, 2),
            "categorize-00000000-0000-0000-0000-000000000001-2",
        )
        self.assertEqual(
            claim_key_for(source_id, 3),
            "categorize-00000000-0000-0000-0000-000000000001-3",
        )
        self.assertEqual(claim_key_for(source_id), claim_key_for(source_id, 1))
        with self.assertRaises(ValueError):
            claim_key_for(source_id, 0)
        with self.assertRaises(ValueError):
            claim_key_for(source_id, True)  # type: ignore[arg-type]

    def test_three_claims_share_one_source_and_a_fourth_is_dropped(self) -> None:
        second = _draft(
            entity_b={"name": "MiCA", "kind": "Regulation"},
            relation="sets a framework for",
            locator="Article 1",
            body=(
                "MiCA sets licensing rules for crypto-asset service providers across the EU. "
                "The framework defines authorisation conditions for issuers and custodians."
            ),
        )
        third = _draft(
            entity_a={"name": "Consob", "kind": "National authority", "jurisdiction": "IT"},
            relation="is the operator of",
            locator="Article 2",
            body=(
                "Consob supervises tokenised instruments offered to Italian investors. "
                "The authority monitors disclosure and custody arrangements."
            ),
        )
        fourth = _draft(
            entity_b={"name": "DLT Pilot", "kind": "Topic"},
            relation="reports on",
            locator="Article 3",
            body=(
                "The pilot regime allows limited DLT market infrastructure for bonds. "
                "Participation remains subject to national competent authority approval."
            ),
        )
        content = {
            "source_title": "Tokenisation standards",
            "claims": [
                {key: value for key, value in _draft().items() if key != "source_title"},
                {key: value for key, value in second.items() if key != "source_title"},
                {key: value for key, value in third.items() if key != "source_title"},
                {key: value for key, value in fourth.items() if key != "source_title"},
            ],
        }
        self.assertEqual(missing_required(content), ())
        kept, dropped = draft_from_content(content)
        self.assertEqual(len(kept), 3)
        self.assertEqual(dropped, 1)
        values = iter(f"{index:08d}-0000-4000-8000-000000000000" for index in range(1, 10))
        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: content,
            new_id=lambda: next(values),
        )
        self.assertEqual(result.outcome, "drafted")
        self.assertEqual(result.dropped, 1)
        self.assertEqual(result.claim_keys[0], claim_key_for(SOURCE_ID, 1))
        self.assertEqual(result.claim_keys[2], claim_key_for(SOURCE_ID, 3))
        sql = result.sql or ""
        self.assertEqual(sql.lower().count("insert into claims"), 3)
        self.assertEqual(sql.lower().count("insert into claim_sources"), 3)
        self.assertEqual(sql.lower().count("update sources"), 2)
        self.assertIn(claim_key_for(SOURCE_ID, 2), sql)
        self.assertIn("true", sql)
        self.assertIn("body_ai_suggested", sql)
        later = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys={claim_key_for(SOURCE_ID, 2)},
            complete=lambda processor, source: content,
        )
        self.assertEqual(later.outcome, "skipped")
        self.assertEqual(later.reason, "draft-exists")
        self.assertIsNone(later.sql)

    def test_output_schema_matches_parallel_documented_rules(self) -> None:
        envelope = output_schema()
        schema = envelope["json_schema"]
        _assert_parallel_output_schema(schema)
        encoded = json.dumps(schema)
        self.assertLessEqual(len(encoded), PARALLEL_OUTPUT_SCHEMA_RULES["max_schema_json_length"])
        sample = _source()
        self.assertLessEqual(
            len(encoded) + len(task_input(sample)),
            PARALLEL_OUTPUT_SCHEMA_RULES["max_schema_plus_input_length"],
        )
        body = build_task_body("base", sample)
        self.assertEqual(body["task_spec"]["output_schema"], output_schema())

    def test_apply_drafts_reuses_inserted_entities_across_sources(self) -> None:
        entities = list(_draft_entities())
        stored_sql: list[str] = []
        party_content = _draft(
            entity_a={"name": "New Authority", "kind": "National authority"},
            entity_b={"name": "Token ledger", "kind": "Topic"},
        )
        sources = [
            SourceRow(
                f"{index:08d}-0000-4000-8000-0000000005{index:02d}",
                ENGLISH,
                "Standards",
            )
            for index in range(3)
        ]
        values = iter(
            f"{index:08d}-0000-4000-8000-00000000{index:04d}" for index in range(1, 20)
        )

        apply_drafts(
            sources,
            entities=entities,
            complete=lambda processor, source: party_content,
            run_sql=stored_sql.append,
            new_id=lambda: next(values),
        )
        self.assertEqual(len(stored_sql), 3)
        new_authority_inserts = [
            sql
            for sql in stored_sql
            if "insert into entities" in sql.lower() and "New Authority" in sql
        ]
        self.assertEqual(len(new_authority_inserts), 1)
        first_from, _ = _claim_party_ids(stored_sql[0])
        for sql in stored_sql[1:]:
            later_from, _ = _claim_party_ids(sql)
            self.assertEqual(later_from, first_from)

        fail_sql: list[str] = []
        fail_sources = [
            SourceRow("00000001-0000-4000-8000-000000000001", ENGLISH, "A"),
            SourceRow("00000002-0000-4000-8000-000000000002", ENGLISH, "B"),
        ]
        values2 = iter(
            f"{index:08d}-0000-4000-8000-00000000aa{index:02d}" for index in range(1, 20)
        )

        attempts = {"count": 0}

        def run_sql_fail_first(sql: str) -> None:
            attempts["count"] += 1
            if attempts["count"] == 1:
                raise RuntimeError("first source failed")
            fail_sql.append(sql)

        apply_drafts(
            fail_sources,
            entities=list(_draft_entities()),
            complete=lambda processor, source: party_content,
            run_sql=run_sql_fail_first,
            new_id=lambda: next(values2),
        )
        self.assertEqual(len(fail_sql), 1)
        self.assertIn("New Authority", fail_sql[0])

    def test_apply_drafts_stops_on_three_identical_errors(self) -> None:
        calls: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(source.id)
            raise TaskRejected("Invalid output schema")

        sources = [
            SourceRow(id=f"{index:08d}-0000-4000-8000-000000000101", url=ENGLISH, title="A")
            for index in range(10)
        ]
        rows = apply_drafts(
            sources,
            entities=[],
            complete=complete,
            run_sql=lambda sql: None,
        )
        self.assertEqual(len(calls), 3)
        self.assertEqual(len(rows), 4)
        self.assertEqual(rows[3]["reason"], "aborted-repeated-error")
        self.assertEqual(rows[3]["detail"], "Invalid output schema")
        self.assertEqual(rows[3]["remaining"], 7)
        self.assertTrue(all(row.get("rejected") for row in rows[:3]))

    def test_apply_drafts_keeps_going_after_per_document_errors(self) -> None:
        calls: list[str] = []
        written: list[str] = []
        empty = {"source_title": "Tokenisation standards", "claims": []}

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(source.id)
            index = int(source.id[:8], 16) % 16
            if index < 4:
                return empty
            return _draft()

        sources = [
            SourceRow(id=f"{index:08x}-0000-4000-8000-000000000301", url=ENGLISH, title="A")
            for index in range(10)
        ]
        values = iter(f"{index:08d}-0000-4000-8000-00000000aa{index:02d}" for index in range(1, 40))

        rows = apply_drafts(
            sources,
            entities=[],
            complete=complete,
            run_sql=written.append,
            new_id=lambda: next(values),
        )
        self.assertFalse(any(row.get("reason") == "aborted-repeated-error" for row in rows))
        self.assertEqual(len([row for row in rows if row.get("outcome") == "drafted"]), 6)
        self.assertEqual(len(written), 6)
        self.assertEqual(len({row["source_id"] for row in rows}), 10)

    def test_apply_drafts_resets_rejected_streak_on_document_errors(self) -> None:
        calls: list[str] = []
        sources = [
            SourceRow(id=f"{index:08d}-0000-4000-8000-000000000401", url=ENGLISH, title="A")
            for index in range(4)
        ]
        order = {source.id: index for index, source in enumerate(sources)}

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(source.id)
            index = order[source.id]
            if index in (0, 1, 3):
                raise TaskRejected("Invalid output schema")
            return {"source_title": "Tokenisation standards", "claims": []}

        rows = apply_drafts(
            sources,
            entities=[],
            complete=complete,
            run_sql=lambda sql: None,
            new_id=_ids(),
        )
        self.assertFalse(any(row.get("reason") == "aborted-repeated-error" for row in rows))
        self.assertEqual(len(calls), 5)
        self.assertTrue(rows[0].get("rejected"))
        self.assertTrue(rows[1].get("rejected"))
        self.assertNotIn("rejected", rows[2])
        self.assertIn("claims", rows[2].get("reason", ""))
        self.assertTrue(rows[3].get("rejected"))

    def test_apply_drafts_does_not_abort_when_errors_differ(self) -> None:
        calls: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(source.id)
            raise TaskRejected(f"Invalid output schema {len(calls)}")

        sources = [
            SourceRow(id=f"{index:08d}-0000-4000-8000-000000000201", url=ENGLISH, title="A")
            for index in range(5)
        ]
        rows = apply_drafts(
            sources,
            entities=[],
            complete=complete,
            run_sql=lambda sql: None,
        )
        self.assertEqual(len(calls), 5)
        self.assertFalse(any(row.get("reason") == "aborted-repeated-error" for row in rows))

    def test_task_rejection_is_not_counted_as_a_billed_call(self) -> None:
        previous = os.environ.get("PARALLEL_API_KEY")
        os.environ["PARALLEL_API_KEY"] = KEY

        def exchange(request, timeout):
            body = json.dumps(
                {"error": {"message": "Invalid output schema: 2 errors"}}
            ).encode("utf-8")
            return type("Response", (), {"status": 422, "body": body})()

        try:
            client = TaskHttpClient(exchange=exchange)
            with self.assertRaises(TaskRejected):
                client.complete("base", _source())
            result = categorize_source(
                _source(),
                entities=[],
                draft_source_ids=set(),
                claim_keys=set(),
                complete=client.complete,
            )
            self.assertEqual(result.outcome, "error")
            self.assertEqual(result.processors, ())
            self.assertTrue(result.rejected)
            counts = task_calls_from_categorization({"sources": [{"processors": list(result.processors)}]})
            self.assertEqual(counts, (0, 0))
        finally:
            if previous is None:
                os.environ.pop("PARALLEL_API_KEY", None)
            else:
                os.environ["PARALLEL_API_KEY"] = previous


LEAKED_CLAIM_BODIES: tuple[str, ...] = (
    "The Law of 20 December 2024 is said to require persons wishing to act as control agents in Luxembourg to notify the CSSF before operating. The official Legilux ELI page is a JavaScript shell with no law text and an unstable official-UA hash, and no official JO PDF was found, so the French locator was not verified on this URL. This source and claim stay an unhashed draft.",
    "The Bundesbank names the Pontes Market DLT Operator only as 'Clearstream' and, in the same paragraph, says the bond is settled on Clearstream's D7 DLT platform. The claim is attached to the existing legal CSD Clearstream Europe AG (alias Clearstream Banking AG), not to the D7 platform and not to a new Clearstream entity or alias. A same-day ESM release (S217) mentions the operator role in a claim body, and trade-press S52 already has Clearstream D7 'cash leg via' Pontes; this is a different relation.",
    "The Bundesbank's 26 October 2026 release says it supports the ESM digital bond as issuing and paying agent and has been onboarded to Pontes as a market participant. That participant role is distinct from its existing approved Pontes service-provider role (S211) and from the issuing-and-paying-agent claim already stored from the same-day ESM release (S217).",
    "The Official Journal memorial entry for the Law of 20 December 2024 is reported to record that the law also amends the 1998 law that set up the CSSF, with entry into force on 31 December 2024. The official Legilux memorial ELI page is a JavaScript shell with no law text, and no official JO PDF was found, so the locator and the 27/31 December dates were not verified on this URL. This source and claim stay an unhashed draft.",
    "At the 30 April 2026 Synchronisation thematic engagement working group, the Bank of England listed design topics for industry input on its RT2 synchronisation capability, including earmark lifecycle and settlement models, and said it would have legal relationships with both synchronisation operators and account holders. The minutes page prints Published on 04 June 2026, which is the source publication_date and the claim relationship_date (not the 30 April meeting date). The official-UA HTML hash is unstable, so this source and claim stay an unhashed draft.",
    "ST GROUP is reported to have issued new shares in tokenised form in an IPO on LISE DLT TSS, with trading from 25 April 2026. Official-UA and default-UA both returned HTTP 503 for the issuer PDF, so the quote and printed date were not verified. The submitted date 2026-04-24 comes from the title and filename only. This source and claim stay an unhashed draft.",
    "This IMF working paper (WP/26/136) is reported to find that tokenisation is more likely to reconfigure financial market infrastructures than to eliminate them. Official-UA and default-UA both returned HTTP 403, so the quote and printed month were not verified. The submitted date 2026-07 was not confirmed on a readable copy. This source and claim stay an unhashed draft. The paper is described as the authors' views rather than an official IMF position.",
    "The current official English BaFin page (the original URL returns HTTP 404) sets out KWG authorisation for crypto securities registrars and lists the eWpG as a legal basis; applications must show that eWpG requirements are met. The live page does not reprint section 16 eWpG.",
    "On 16 October 2025 the Bank of England published terms of participation for a Synchronisation Lab, launched so that prospective synchronisation operators and users can demonstrate use cases before the Bank takes consequential decisions on the design and delivery of a future live RT2 synchronisation capability. The Lab was expected to launch in spring 2026 and run for about six months. The official-UA HTML hash is unstable, so this source and claim stay an unhashed draft. The submitted /payment-and-settlement/ URL was a 404; this row uses the official /payments/ URL.",
    "These Council remarks after the 9 July 2026 Eurogroup meeting are reported to say that the savings and investment union is one of four strategic priorities of a new Eurogroup work programme, and that a common digital finance statement was adopted. Official-UA and default-UA both returned HTTP 403, so the quote and printed date were not verified. This source and claim stay an unhashed draft.",
    "Chapter 3 of the IMF's October 2026 Global Financial Stability Report looks at the constraints on wider adoption of tokenised markets and at new vulnerabilities as they grow. It ends with policy recommendations. The relationship date is the printed edition month, October 2026. The official chapter PDF and the eLibrary page are official-UA HTTP 403, so this source stays an unhashed draft.",
)

CLEAN_PUBLIC_BODY = (
    "The Bundesbank supports the ESM digital bond as issuing and paying agent and has been onboarded "
    "to Pontes as a market participant. The release describes onboarding steps for market infrastructure."
)

CATEGORIZE_NEGATIVES_FIXTURE = (
    ROOT / "scripts" / "tests" / "fixtures" / "categorize_negatives_fixture.csv"
)


def categorize_negative_fixture_bodies() -> tuple[str, ...]:
    """Batch-1 categorize-* claim bodies. Fixture only; no database."""
    bodies: list[str] = []
    with CATEGORIZE_NEGATIVES_FIXTURE.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            claim_key = row.get("claim_key", "")
            if not claim_key.startswith("categorize-"):
                raise ValueError(f"unexpected claim_key in fixture: {claim_key!r}")
            body = row.get("body", "")
            if body == "":
                raise ValueError(f"empty body for {claim_key}")
            bodies.append(body)
    return tuple(bodies)


def _envelope_output(*claims: dict, title: str = "Tokenisation standards") -> dict:
    return {"source_title": title, "claims": list(claims)}


class InternalNoteMarkerTest(unittest.TestCase):
    def test_leaked_import_bodies_are_flagged(self) -> None:
        for body in LEAKED_CLAIM_BODIES:
            with self.subTest(body=body[:48]):
                self.assertTrue(internal_note_markers(body), body[:80])
                gaps = _claim_missing(_draft(body=body), "Tokenisation standards")
                self.assertIn("body_internal_note", gaps)

    def test_public_negatives_are_not_flagged(self) -> None:
        negatives = [
            CLEAN_PUBLIC_BODY,
            "Under the Law of 20 December 2024, persons wishing to act as control agents in Luxembourg must notify the CSSF before starting. The law sets notification duties before operations begin.",
            (
                "The Pontes Pilot guarantees all-or-none DvP and PvP settlement with market DLT platforms "
                "through the Hash Link Protocol, built on hash-time locked contracts. A Hash-Link Contract "
                "on the market platform locks the asset, and a trusted oracle releases an execution or "
                "cancellation key."
            ),
            (
                "Rapporteur Markus Ferber's draft report treats the DLT Pilot Regime as a permanent "
                "mainstream regime. The report summarises stakeholder feedback on the pilot."
            ),
            (
                "ESMA explains in its annual report that draft technical standards have been submitted "
                "to the European Commission for adoption. The standards cover risk controls on DLT platforms."
            ),
            "Article 140 of the regulation sets transitional provisions. Regulation (EU) 2022/858 defines the pilot.",
            "The programme size is EUR 100 billion and WP/26/136 is cited as background reading only.",
            "Supervisors verified the figures in the annual report before publication.",
        ]
        fixture_bodies = categorize_negative_fixture_bodies()
        self.assertGreater(len(fixture_bodies), 0)
        negatives.extend(fixture_bodies)
        for body in negatives:
            with self.subTest(body=body[:48]):
                self.assertEqual(internal_note_markers(body), (), body)

    def test_leaked_only_claim_errors_after_core_retry(self) -> None:
        leaked = LEAKED_CLAIM_BODIES[0]
        calls: list[str] = []

        def complete(processor: str, source: SourceRow) -> dict:
            calls.append(processor)
            return _envelope_output(_draft(body=leaked))

        result = categorize_source(
            _source(),
            entities=[],
            draft_source_ids=set(),
            claim_keys=set(),
            complete=complete,
            new_id=_ids(),
        )
        self.assertEqual(calls, ["base", "core"])
        self.assertEqual(result.outcome, "error")
        self.assertIsNone(result.sql)
        self.assertTrue((result.reason or "").startswith("missing:body_internal_note"))

    def test_mixed_claims_drop_leaked_and_keep_clean(self) -> None:
        leaked = LEAKED_CLAIM_BODIES[2]
        clean = _draft(
            body=(
                "The Bundesbank release supports the ESM digital bond programme as issuing and paying agent. "
                "It also reports onboarding to Pontes as a market participant for settlement services."
            ),
            relation="supports",
        )
        result = categorize_source(
            _source(),
            entities=_draft_entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _envelope_output(_draft(body=leaked), clean),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        self.assertIsNotNone(result.sql)
        self.assertEqual(result.dropped, 1)
        self.assertNotIn(leaked[:40], result.sql or "")

    def test_render_draft_sql_refuses_internal_notes(self) -> None:
        source = _source()
        draft = DraftClaim(
            entity_a_name="ESMA",
            entity_a_kind="EU institution",
            entity_b_name="DLT Pilot Regime",
            entity_b_kind="Regulation",
            entity_a_jurisdiction=None,
            entity_b_jurisdiction=None,
            relation="reports on",
            legal_state="guidance",
            published_at=None,
            adopted_at=None,
            applicable_from=None,
            body=LEAKED_CLAIM_BODIES[0],
            locator="Section 1",
            source_title="Tokenisation standards",
        )
        with self.assertRaises(ValueError) as raised:
            render_draft_sql(
                source,
                [draft],
                claim_ids=["33333333-3333-4333-8333-333333333333"],
                entity_a_ids=[ESMA_ID],
                entity_b_ids=[DLT_PILOT_ID],
            )
        self.assertEqual(str(raised.exception), "internal-note")

    def test_render_draft_sql_refuses_leaked_locator(self) -> None:
        source = _source()
        draft = DraftClaim(
            entity_a_name="ESMA",
            entity_a_kind="EU institution",
            entity_b_name="DLT Pilot Regime",
            entity_b_kind="Regulation",
            entity_a_jurisdiction=None,
            entity_b_jurisdiction=None,
            relation="reports on",
            legal_state="guidance",
            published_at=None,
            adopted_at=None,
            applicable_from=None,
            body=(
                "ESMA published a review of the regime. The report says uptake is limited. "
                "Institutions should read the full report for detail."
            ),
            locator="Article 1; official-UA hash is unstable; this source stay an unhashed draft",
            source_title="Tokenisation standards",
        )
        with self.assertRaises(ValueError) as raised:
            render_draft_sql(
                source,
                [draft],
                claim_ids=["33333333-3333-4333-8333-333333333333"],
                entity_a_ids=[ESMA_ID],
                entity_b_ids=[DLT_PILOT_ID],
            )
        self.assertEqual(str(raised.exception), "internal-note")


class WeeklyCategorizationScopeTest(unittest.TestCase):
    def test_candidates_sql_limited_to_this_jobs_runs(self) -> None:
        run_id = "22222222-2222-4222-8222-222222222222"
        sql = load_candidates_sql((run_id,)).lower()
        self.assertIn("h.ingest_run_id in", sql)
        self.assertIn(run_id, sql)

    def test_no_run_ids_means_no_task_calls(self) -> None:
        import weekly_search

        with unittest.mock.patch.object(weekly_search, "_run_psql") as psql:
            summary = weekly_search._categorize_pending(
                "postgres://ingest@localhost/db",
                run_ids=(),
            )
        self.assertEqual(summary.get("sources"), [])
        psql.assert_not_called()

    def test_old_skipped_source_is_not_sent_again(self) -> None:
        job_run = "11111111-1111-4111-8111-111111111111"
        scoped = load_candidates_sql((job_run,)).lower()
        unscoped = load_candidates_sql(()).lower()
        self.assertIn(job_run, scoped)
        self.assertIn("and false", unscoped)


class EntityKindPromptTest(unittest.TestCase):
    def test_schema_kind_enum_equals_canonical_kinds(self) -> None:
        schema_enum = set(_entity_schema_kind_enum())
        canonical_values = set(STORED_ENTITY_KINDS)
        self.assertEqual(schema_enum, canonical_values)

    def test_prompt_lists_all_14_kinds(self) -> None:
        for kind in STORED_ENTITY_KINDS:
            self.assertIn(kind, DOCUMENT_EDGE_PROMPT)

    def test_safe_kind_synonyms_map(self) -> None:
        self.assertEqual(canonical_entity_kind("Directive"), "Regulation")
        self.assertEqual(canonical_entity_kind("Regime"), "Regulation")
        self.assertEqual(canonical_entity_kind("Platform"), "Market platform")
        self.assertEqual(canonical_entity_kind("Guidelines"), "Policy")

    def test_institution_authority_person_stay_unknown_kind(self) -> None:
        for kind in ("Institution", "Authority", "Organization", "Person", "Legislative body"):
            with self.subTest(kind=kind):
                blocks = party_blocks("Example Body", kind, [])
                self.assertEqual(len(blocks), 1)
                self.assertIn("unknown kind", blocks[0][2])


def _entity_schema_kind_enum() -> list[str]:
    props = output_schema()["json_schema"]["properties"]["claims"]["items"]["properties"]
    return props["entity_a"]["properties"]["kind"]["enum"]


class TopicStubTest(unittest.TestCase):
    def _topic_entities(self) -> list[EntityRef]:
        return [
            EntityRef("aaaa0000-0000-4000-8000-000000000000", "ESMA", "approved", kind="EU institution"),
            EntityRef("aaaa0001-0001-4001-8001-000000000001", "Stablecoins", "approved", kind="Topic"),
            EntityRef(
                "aaaa0002-0002-4002-8002-000000000002",
                "Crypto-asset service providers (CASPs)",
                "approved",
                kind="Topic",
            ),
            EntityRef(
                "aaaa0003-0003-4003-8003-000000000003",
                "Tokenization of Financial Assets",
                "approved",
                kind="Topic",
            ),
        ]

    def _draft_topic(self, name: str) -> dict:
        return {
            "source_title": "Supervisory note",
            "claims": [
                {
                    "entity_a": {"name": "ESMA", "kind": "EU institution", "jurisdiction": "EU"},
                    "entity_b": {"name": name, "kind": "Topic", "jurisdiction": None},
                    "relation": "reports on",
                    "legal_state": "guidance",
                    "body": (
                        "ESMA published a short supervisory note on market developments. "
                        "The note summarises observed trends without naming individual firms."
                    ),
                    "locator": "Executive summary",
                    "publication_date": None,
                    "adopted_date": None,
                    "applicable_from": None,
                }
            ],
        }

    def test_topic_stub_names_from_5_to_7_dec_create_no_entity(self) -> None:
        drafted_to_topic = {
            "Crypto-Asset Service Providers (CASPs)' digital operational resilience for custody": (
                "aaaa0002-0002-4002-8002-000000000002"
            ),
            "Tokenisation": "aaaa0003-0003-4003-8003-000000000003",
        }
        blocked = (
            "stablecoin market developments",
            "tokenised securities and on-chain settlement",
            "financial innovation in the EU banking and payments sector",
            "crypto-asset services involving non-MiCA-compliant stablecoins",
        )
        entities = self._topic_entities()
        for name, topic_id in drafted_to_topic.items():
            with self.subTest(name=name):
                result = categorize_source(
                    _source(),
                    entities=entities,
                    draft_source_ids=set(),
                    claim_keys=set(),
                    complete=lambda _processor, _source, fragment=name: self._draft_topic(fragment),  # noqa: ARG005
                    new_id=_ids(),
                )
                self.assertEqual(result.outcome, "drafted", name)
                sql = (result.sql or "").lower()
                self.assertNotIn("insert into entities", sql, name)
                self.assertIn(topic_id, result.sql or "", name)
        stub_maps_to_approved = {
            "stablecoins, including EMTs, in DeFi": "aaaa0001-0001-4001-8001-000000000001",
        }
        for name, topic_id in stub_maps_to_approved.items():
            with self.subTest(name=name):
                result = categorize_source(
                    _source(),
                    entities=entities,
                    draft_source_ids=set(),
                    claim_keys=set(),
                    complete=lambda _processor, _source, fragment=name: self._draft_topic(fragment),  # noqa: ARG005
                    new_id=_ids(),
                )
                self.assertEqual(result.outcome, "drafted", name)
                sql = (result.sql or "").lower()
                self.assertNotIn("insert into entities", sql, name)
                self.assertIn(topic_id, result.sql or "", name)
        for name in blocked:
            with self.subTest(name=name):
                result = categorize_source(
                    _source(),
                    entities=entities,
                    draft_source_ids=set(),
                    claim_keys=set(),
                    complete=lambda _processor, _source, fragment=name: self._draft_topic(fragment),
                    new_id=_ids(),
                )
                sql = (result.sql or "").lower()
                self.assertNotIn("insert into entities", sql, name)
                self.assertNotIn("insert into claims", sql, name)

    def test_tokenisation_maps_to_tokenization_topic(self) -> None:
        result = categorize_source(
            _source(),
            entities=self._topic_entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _processor, _source: self._draft_topic("Tokenisation"),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        sql = result.sql or ""
        self.assertIn("aaaa0003-0003-4003-8003-000000000003", sql)

    def test_clean_topic_name_still_creates_hidden_draft(self) -> None:
        result = categorize_source(
            _source(),
            entities=self._topic_entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _processor, _source: self._draft_topic("Token ledger"),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        self.assertIn("insert into entities", (result.sql or "").lower())

    def test_stub_with_no_matching_topic_records_near_match_and_drafts_no_claim(self) -> None:
        result = categorize_source(
            _source(),
            entities=self._topic_entities(),
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda _processor, _source: self._draft_topic(
                "novel decentralised lending primitives in wholesale markets"
            ),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "skipped")
        self.assertEqual(result.reason, "topic-stub")
        sql = result.sql or ""
        self.assertIn("record_entity_near_match", sql)
        self.assertNotIn("insert into claims", sql.lower())


class EntityMatchingUpgradeTest(unittest.TestCase):
    def _approved_fixture(self) -> list[EntityRef]:
        return apply_entity_alias_seeds(
            [
                EntityRef(
                    "083f99f6-0000-4000-8000-000000000001",
                    "DLT Pilot Regime (Reg. EU 2022/858)",
                    "approved",
                    ("DLT Pilot Regime", "Pilot Regime"),
                    "Regulation",
                ),
                EntityRef(
                    "76ad8488-0000-4000-8000-000000000002",
                    "MiCA (Reg. 2023/1114)",
                    "approved",
                    ("MiCA", "Markets in Crypto-Assets Regulation", "MiCA Regulation"),
                    "Regulation",
                ),
                EntityRef(
                    "7f628525-0000-4000-8000-000000000003",
                    "FCA (UK)",
                    "approved",
                    (),
                    "National authority",
                ),
                EntityRef(
                    "54ed7593-0000-4000-8000-000000000004",
                    "AMF (FR)",
                    "approved",
                    (),
                    "National authority",
                ),
                EntityRef(
                    "e79a5308-0000-4000-8000-000000000005",
                    "Settlement Finality Directive (Dir. 98/26/EC)",
                    "approved",
                    (),
                    "Regulation",
                ),
                EntityRef(
                    "a4faa6ee-0000-4000-8000-000000000006",
                    "Digital Securities Sandbox (UK)",
                    "approved",
                    (),
                    "Policy",
                ),
                EntityRef(
                    "b40ba9ff-0000-4000-8000-000000000007",
                    "Federal Council (CH)",
                    "approved",
                    (),
                    "EU institution",
                ),
                EntityRef(
                    "bc086c9f-0000-4000-8000-000000000008",
                    "European Commission",
                    "approved",
                    (),
                    "EU institution",
                ),
                EntityRef(
                    "39b111b9-0000-4000-8000-000000000009",
                    "HQLAx",
                    "approved",
                    (),
                    "Regulation",
                ),
                EntityRef(
                    "csdr-approved",
                    "CSDR (Reg. 909/2014)",
                    "approved",
                    (),
                    "Regulation",
                ),
                EntityRef("clr-eu", "Clearstream Europe AG", "approved", (), "Market platform"),
                EntityRef("clr-d7", "Clearstream D7", "approved", (), "DLT market infrastructure"),
                EntityRef("six-de", "SIX Digital Exchange", "approved", (), "Market platform"),
                EntityRef("six-sis", "SIX SIS AG", "approved", (), "Market platform"),
                EntityRef("mifid-combo", "MiFID II / MiFIR", "approved", (), "Regulation"),
                EntityRef(
                    "bis",
                    "Bank for International Settlements (BIS)",
                    "approved",
                    (),
                    "International body",
                ),
                EntityRef("dir-2002-47", "Directive 2002/47/EC", "approved", (), "Regulation"),
            ]
        )

    def test_approved_beats_same_name_draft_csdr(self) -> None:
        entities = self._approved_fixture() + [
            EntityRef(
                "csdr-draft",
                "Central Securities Depositories Regulation (CSDR)",
                "draft",
                (),
                "Regulation",
            )
        ]
        matched = match_entity(
            "Central Securities Depositories Regulation (CSDR)",
            "Regulation",
            entities,
        )
        self.assertIsNotNone(matched)
        assert matched is not None
        self.assertEqual(matched.id, "csdr-approved")

    def test_ambiguous_approved_does_not_fall_back_to_draft(self) -> None:
        entities = [
            EntityRef("a1", "Alpha Pilot (EU)", "approved", ("DLT Pilot",), "Regulation"),
            EntityRef("a2", "Beta Pilot (EU)", "approved", ("DLT Pilot",), "Regulation"),
            EntityRef("draft", "DLT Pilot", "draft", (), "Regulation"),
        ]
        self.assertIsNone(match_entity("DLT Pilot", "Regulation", entities))

    def test_same_name_draft_reused_when_no_approved_match(self) -> None:
        entities = [
            EntityRef("draft", "Novel Widget Act", "draft", (), "Regulation"),
        ]
        matched = match_entity("Novel Widget Act", "Regulation", entities)
        self.assertIsNotNone(matched)
        assert matched is not None
        self.assertEqual(matched.id, "draft")

    def test_dlt_pilot_variants_reuse_approved(self) -> None:
        entities = self._approved_fixture()
        target = "083f99f6-0000-4000-8000-000000000001"
        for name in ("EU\u2019s DLT Pilot regime", "EU DLT Pilot Regime", "DLT Pilot"):
            matched = match_entity(name, "Regulation", entities)
            self.assertIsNotNone(matched, name)
            assert matched is not None
            self.assertEqual(matched.id, target, name)

    def test_mica_variants_reuse_approved(self) -> None:
        entities = self._approved_fixture()
        target = "76ad8488-0000-4000-8000-000000000002"
        for name in ("Markets in Crypto-Asset (MiCA) Regulation", "MiCAR"):
            matched = match_entity(name, "Regulation", entities)
            self.assertIsNotNone(matched, name)
            assert matched is not None
            self.assertEqual(matched.id, target, name)

    def test_fca_amf_commission_reuse_approved_via_alias_seed(self) -> None:
        entities = self._approved_fixture()
        fca = match_entity("Financial Conduct Authority", "National authority", entities)
        self.assertIsNotNone(fca)
        assert fca is not None
        self.assertEqual(fca.id, "7f628525-0000-4000-8000-000000000003")
        detail = match_entity_with_tier("Financial Conduct Authority", "National authority", entities)
        self.assertIsNotNone(detail)
        assert detail is not None
        self.assertEqual(detail[1], TIER_ALIAS_SEED)
        amf = match_entity("Autorité des marchés financiers", "National authority", entities)
        self.assertIsNotNone(amf)
        commission = match_entity("the Commission", "EU institution", entities)
        self.assertIsNotNone(commission)
        assert commission is not None
        self.assertEqual(commission.id, "bc086c9f-0000-4000-8000-000000000008")
        self.assertIsNone(match_entity("Commission", "Topic", entities))

    def test_alias_seed_missing_target_is_ignored_and_logged(self) -> None:
        buffer = io.StringIO()
        with redirect_stderr(buffer):
            rows = apply_entity_alias_seeds(
                [EntityRef("1", "Only Entity", "approved", (), "Topic")]
            )
        self.assertEqual(len(rows), 1)
        self.assertIn("alias seed target not found: FCA (UK)", buffer.getvalue())

    def test_sfd_acronym_reuses_legacy_citation_entity(self) -> None:
        entities = self._approved_fixture()
        matched = match_entity("Settlement Finality Directive (SFD)", "Regulation", entities)
        self.assertIsNotNone(matched)
        assert matched is not None
        self.assertEqual(matched.id, "e79a5308-0000-4000-8000-000000000005")

    def test_dss_and_swiss_federal_council_reuse_country_bracket_entities(self) -> None:
        entities = self._approved_fixture()
        dss = match_entity("Digital Securities Sandbox (DSS)", "Policy", entities)
        self.assertIsNotNone(dss)
        assert dss is not None
        self.assertEqual(dss.id, "a4faa6ee-0000-4000-8000-000000000006")
        swiss = match_entity("Swiss Federal Council", "National authority", entities)
        self.assertIsNotNone(swiss)
        assert swiss is not None
        self.assertEqual(swiss.id, "b40ba9ff-0000-4000-8000-000000000007")

    def test_hqla_x_reuses_hqlax(self) -> None:
        entities = self._approved_fixture()
        matched = match_entity("HQLA X", "Market platform", entities)
        self.assertIsNotNone(matched)
        assert matched is not None
        self.assertEqual(matched.id, "39b111b9-0000-4000-8000-000000000009")

    def test_group_names_are_not_merged_into_subsidiaries(self) -> None:
        entities = self._approved_fixture()
        for name in ("Clearstream", "D7 DLT", "SIX", "Digital Asset Platform"):
            self.assertIsNone(match_entity(name, "Market platform", entities))

    def test_derivative_acts_are_not_reused(self) -> None:
        entities = self._approved_fixture()
        for name in (
            "European Market Infrastructure Regulation (EMIR 3)",
            "Commission Delegated Regulation 153/2013 (RTS 153/2013)",
            "MiFID II / MiFIR review",
            "Commission Delegated Regulation (EU) 2023/1234 supplementing Regulation (EU) 2022/858",
            "Regulation (EU) No 600/2014",
        ):
            self.assertIsNone(match_entity(name, "Regulation", entities), name)
        for name in (
            "MiFID II",
            "Markets in Financial Instruments Directive II (MiFID II)",
        ):
            matched = match_entity(name, "Regulation", entities)
            self.assertIsNotNone(matched, name)
            assert matched is not None
            self.assertEqual(matched.id, "mifid-combo", name)

    def test_mid_bracket_acronym_requires_act_word_and_initials(self) -> None:
        entities = self._approved_fixture()
        matched = match_entity("Markets in Crypto-Asset (MiCA) Regulation", "Regulation", entities)
        self.assertIsNotNone(matched)
        assert matched is not None
        self.assertEqual(matched.id, "76ad8488-0000-4000-8000-000000000002")
        for name, kind in (
            ("Q&A on MiCA (MiCA)", "Policy"),
            ("Delegated act under MiCA (MiCA) on stablecoins", "Regulation"),
            ("CASPs supervision under MiCA (MiCA)", "Policy"),
        ):
            self.assertIsNone(match_entity(name, kind, entities), name)

    def test_acronym_in_the_middle_does_not_reuse_topic(self) -> None:
        entities = self._approved_fixture() + [
            EntityRef(
                "casps-topic",
                "Crypto-asset service providers (CASPs)",
                "approved",
                (),
                "Topic",
            ),
            EntityRef("ccps-draft", "Central Counterparties (CCPs)", "draft", (), "Topic"),
        ]
        self.assertIsNone(
            match_entity(
                "Crypto-Asset Service Providers (CASPs)' digital operational resilience for custody",
                "Topic",
                entities,
            )
        )
        self.assertIsNone(
            match_entity(
                "Regulatory Technical Standards (RTS) concerning the central counterparties' "
                "(CCPs) admission criteria elements",
                "Regulation",
                entities,
            )
        )
        self.assertIsNone(
            match_entity("Technical standards on CCPs (CCPs) margin", "Regulation", entities)
        )

    def test_bare_acronym_is_not_reused_through_a_stored_bracket(self) -> None:
        entities = self._approved_fixture() + [
            EntityRef(
                "casps-topic",
                "Crypto-asset service providers (CASPs)",
                "approved",
                (),
                "Topic",
            ),
            EntityRef(
                "dora",
                "Digital Operational Resilience Act (DORA)",
                "approved",
                (),
                "Regulation",
            ),
        ]
        self.assertIsNone(match_entity("CASPs", "Topic", entities))
        dora = match_entity("DORA", "Regulation", entities)
        self.assertIsNotNone(dora)
        assert dora is not None
        self.assertEqual(dora.id, "dora")

    def test_plain_exact_reuse_is_labelled_exact(self) -> None:
        entities = self._approved_fixture()
        buffer = io.StringIO()
        with redirect_stderr(buffer):
            detail = match_entity_with_tier("European Commission", "EU institution", entities)
        self.assertIsNotNone(detail)
        assert detail is not None
        self.assertEqual(detail[1], TIER_EXACT)
        self.assertEqual(buffer.getvalue(), "")

    def test_approved_first_label_only_when_draft_would_have_won(self) -> None:
        entities = self._approved_fixture() + [
            EntityRef(
                "csdr-draft",
                "Central Securities Depositories Regulation (CSDR)",
                "draft",
                (),
                "Regulation",
            )
        ]
        detail = match_entity_with_tier(
            "Central Securities Depositories Regulation (CSDR)",
            "Regulation",
            entities,
        )
        self.assertIsNotNone(detail)
        assert detail is not None
        self.assertEqual(detail[1], TIER_APPROVED_FIRST)

    def test_recent_drafts_resolution_set_is_exact(self) -> None:
        entities = self._approved_fixture()
        expected_ids = {
            "the Commission": "bc086c9f-0000-4000-8000-000000000008",
            "Settlement Finality Directive (SFD)": "e79a5308-0000-4000-8000-000000000005",
            "Digital Securities Sandbox (DSS)": "a4faa6ee-0000-4000-8000-000000000006",
            "Swiss Federal Council": "b40ba9ff-0000-4000-8000-000000000007",
            "DLT Pilot": "083f99f6-0000-4000-8000-000000000001",
            "Markets in Crypto-Asset (MiCA) Regulation": "76ad8488-0000-4000-8000-000000000002",
            "Autorité des marchés financiers": "54ed7593-0000-4000-8000-000000000004",
            "EU\u2019s DLT Pilot regime": "083f99f6-0000-4000-8000-000000000001",
            "Financial Conduct Authority": "7f628525-0000-4000-8000-000000000003",
            "MiCAR": "76ad8488-0000-4000-8000-000000000002",
            "HQLA X": "39b111b9-0000-4000-8000-000000000009",
            "EU DLT Pilot Regime": "083f99f6-0000-4000-8000-000000000001",
            "Regulation (EU) 2022/858 (DLTR)": "083f99f6-0000-4000-8000-000000000001",
            "Regulation (EU) 2022/858 (DLT Pilot Regime Regulation)": "083f99f6-0000-4000-8000-000000000001",
            "Regulation (EU) 2022/858 - DLT Pilot Regime Regulation (DLTR)": "083f99f6-0000-4000-8000-000000000001",
            "Directive 2002/47/EC": "dir-2002-47",
            "Directive 98/26/EC": "e79a5308-0000-4000-8000-000000000005",
            "Central Securities Depositories Regulation (CSDR)": "csdr-approved",
            "Bank for International Settlements (BIS)": "bis",
        }
        must_resolve = set(expected_ids)
        must_stay_separate = {
            "Clearstream",
            "D7 DLT",
            "SIX",
            "Digital Asset Platform",
            "Regulation (EU) No 600/2014",
            "European Market Infrastructure Regulation (EMIR 3)",
            "Commission Delegated Regulation 153/2013 (RTS 153/2013)",
            "MiFID II / MiFIR review",
            "Commission Delegated Regulation (EU) 2023/1234 supplementing Regulation (EU) 2022/858",
            "Q&A on MiCA (MiCA)",
            "CASPs supervision under MiCA (MiCA)",
            "Crypto-Asset Service Providers (CASPs)' digital operational resilience for custody",
        }
        kinds = {
            "the Commission": "EU institution",
            "Settlement Finality Directive (SFD)": "Regulation",
            "Digital Securities Sandbox (DSS)": "Policy",
            "Swiss Federal Council": "National authority",
            "DLT Pilot": "Regulation",
            "Markets in Crypto-Asset (MiCA) Regulation": "Regulation",
            "Autorité des marchés financiers": "National authority",
            "EU\u2019s DLT Pilot regime": "Regulation",
            "Financial Conduct Authority": "National authority",
            "MiCAR": "Regulation",
            "HQLA X": "Market platform",
            "EU DLT Pilot Regime": "Regulation",
            "Regulation (EU) 2022/858 (DLTR)": "Regulation",
            "Regulation (EU) 2022/858 (DLT Pilot Regime Regulation)": "Regulation",
            "Regulation (EU) 2022/858 - DLT Pilot Regime Regulation (DLTR)": "Regulation",
            "Directive 2002/47/EC": "Regulation",
            "Directive 98/26/EC": "Regulation",
            "Central Securities Depositories Regulation (CSDR)": "Regulation",
            "Bank for International Settlements (BIS)": "International body",
            "Q&A on MiCA (MiCA)": "Policy",
            "CASPs supervision under MiCA (MiCA)": "Policy",
            "Crypto-Asset Service Providers (CASPs)' digital operational resilience for custody": "Topic",
            "Clearstream": "Market platform",
            "SIX": "DLT market infrastructure",
        }
        for name in must_resolve | must_stay_separate:
            kind = kinds.get(name, "Regulation")
            matched = match_entity(name, kind, entities)
            if name in must_resolve:
                self.assertIsNotNone(matched, name)
                assert matched is not None
                self.assertEqual(matched.id, expected_ids[name], name)
            else:
                self.assertIsNone(matched, name)

    def test_document_edge_prompt_discourages_generic_entities(self) -> None:
        self.assertIn("Do not name a generic class", DOCUMENT_EDGE_PROMPT)
        self.assertIn("Article 39a", DOCUMENT_EDGE_PROMPT)


if __name__ == "__main__":
    unittest.main()
