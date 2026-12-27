#!/usr/bin/env python3
"""Regression: distinct surface names that resolve to one UUID are skipped."""

from __future__ import annotations

import sys
import unittest
from io import StringIO
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import MagicMock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from categorize import (  # noqa: E402
    EntityRef,
    SeededAlias,
    categorize_source,
)
from tests.test_categorize import (  # noqa: E402
    ENGLISH,
    SOURCE_ID,
    _draft,
    _source,
)


EBSI_ID = "d33459e1-5818-49e7-ba8b-89247877703b"
ESMA_ID = "11111111-1111-4111-8111-111111111111"


def _ids():
    values = iter(
        [
            "33333333-3333-4333-8333-333333333333",
            "44444444-4444-4444-8444-444444444444",
            "55555555-5555-4555-8555-555555555555",
            "66666666-6666-4666-8666-666666666666",
        ]
    )

    def new_id() -> str:
        return next(values)

    return new_id


class SelfLinkSkipTest(unittest.TestCase):
    def test_two_aliases_resolving_to_same_uuid_skip_without_insert(self) -> None:
        """EBSI and EUROPEUM-EDIC both resolve to EBSI / Europeum-EDIC."""
        entities = [
            EntityRef(
                EBSI_ID,
                "EBSI / Europeum-EDIC",
                "approved",
                aliases=("EBSI", "EUROPEUM-EDIC"),
                kind="EU digital infrastructure",
                seeded_aliases=(
                    SeededAlias("EBSI"),
                    SeededAlias("EUROPEUM-EDIC"),
                ),
            )
        ]
        content = _draft(
            entity_a={"name": "EBSI", "kind": "EU digital infrastructure"},
            entity_b={"name": "EUROPEUM-EDIC", "kind": "EU digital infrastructure"},
            relation="operates",
            body=(
                "EBSI and EUROPEUM-EDIC describe the same infrastructure. "
                "The document treats them as one network."
            ),
        )
        err = StringIO()
        with redirect_stderr(err):
            result = categorize_source(
                _source(),
                entities=entities,
                draft_source_ids=set(),
                claim_keys=set(),
                complete=lambda processor, source: content,
                new_id=_ids(),
            )
        self.assertEqual(result.outcome, "skipped")
        self.assertEqual(result.reason, "self-link")
        self.assertEqual(result.dropped, 1)
        self.assertIsNone(result.sql)
        self.assertIn("reason=self-link", err.getvalue())
        self.assertIn("EBSI", err.getvalue())
        self.assertIn("EUROPEUM-EDIC", err.getvalue())
        self.assertIn(EBSI_ID, err.getvalue())

    def test_self_link_claim_is_dropped_while_sibling_claim_is_drafted(self) -> None:
        entities = [
            EntityRef(
                EBSI_ID,
                "EBSI / Europeum-EDIC",
                "approved",
                aliases=("EBSI", "EUROPEUM-EDIC"),
                kind="EU digital infrastructure",
                seeded_aliases=(
                    SeededAlias("EBSI"),
                    SeededAlias("EUROPEUM-EDIC"),
                ),
            ),
            EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
        ]
        content = {
            "source_title": "Tokenisation standards",
            "claims": [
                {
                    "entity_a": {"name": "EBSI", "kind": "EU digital infrastructure"},
                    "entity_b": {
                        "name": "EUROPEUM-EDIC",
                        "kind": "EU digital infrastructure",
                    },
                    "relation": "operates",
                    "legal_state": "guidance",
                    "body": (
                        "EBSI and EUROPEUM-EDIC name the same infrastructure. "
                        "This claim must be skipped after resolution."
                    ),
                    "locator": "1 Executive Summary, p. 4",
                },
                {
                    "entity_a": {"name": "ESMA", "kind": "EU institution"},
                    "entity_b": {
                        "name": "EBSI",
                        "kind": "EU digital infrastructure",
                    },
                    "relation": "reports on",
                    "legal_state": "guidance",
                    "body": (
                        "ESMA reports on the EBSI infrastructure. "
                        "The second claim must still be drafted."
                    ),
                    "locator": "2 Overview, p. 8",
                },
            ],
        }
        run_sql = MagicMock()
        err = StringIO()
        with redirect_stderr(err):
            result = categorize_source(
                _source(url=ENGLISH, source_id=SOURCE_ID),
                entities=entities,
                draft_source_ids=set(),
                claim_keys=set(),
                complete=lambda processor, source: content,
                new_id=_ids(),
            )
        self.assertEqual(result.outcome, "drafted")
        self.assertEqual(result.dropped, 1)
        self.assertIsNotNone(result.sql)
        sql = (result.sql or "").lower()
        self.assertIn("insert into claims", sql)
        self.assertEqual(sql.count("insert into claims"), 1)
        self.assertIn(ESMA_ID, result.sql or "")
        self.assertIn(EBSI_ID, result.sql or "")
        self.assertNotIn(f"{EBSI_ID}',\n  '{EBSI_ID}'", result.sql or "")
        self.assertIn("reason=self-link", err.getvalue())
        # Guard: callers must not reach the DB insert for the skipped claim.
        run_sql.assert_not_called()

    def test_publisher_backfill_on_known_host_when_drafting(self) -> None:
        entities = [
            EntityRef(ESMA_ID, "ESMA", "approved", kind="EU institution"),
            EntityRef(
                "99999999-9999-4999-8999-999999999999",
                "DLT Pilot Regime",
                "approved",
                kind="Regulation",
            ),
        ]
        result = categorize_source(
            _source(
                url="https://www.esma.europa.eu/document/dlt-pilot-regime",
                source_id=SOURCE_ID,
            ),
            entities=entities,
            draft_source_ids=set(),
            claim_keys=set(),
            complete=lambda processor, source: _draft(),
            new_id=_ids(),
        )
        self.assertEqual(result.outcome, "drafted")
        sql = result.sql or ""
        self.assertIn("set publisher = 'ESMA'", sql)
        self.assertIn("publisher is null or btrim(publisher) = ''", sql)


if __name__ == "__main__":
    unittest.main()
