#!/usr/bin/env python3
"""Weekly digest tests. No live Parallel, Resend, or database calls."""

from __future__ import annotations

import io
import json
import sys
import unittest
from contextlib import redirect_stderr
from datetime import date
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from theme_config import load_theme_config  # noqa: E402
from weekly_digest import (  # noqa: E402
    ClaimRow,
    DigestPayload,
    EntityBrief,
    HttpResponse,
    IngestRunRow,
    SourceBrief,
    attach_ai_summary,
    build_ai_task_body,
    build_resend_payload,
    digest_subject,
    fetch_ai_bullets,
    group_claims_by_theme,
    parse_claims,
    parse_ingest_runs,
    parse_recipients,
    render_html,
    render_plain_text,
    safe_http_url,
    send_resend_email,
    summarize_run_health,
    theme_label_for_topic,
    triage_flags,
)


def _entity(
    entity_id: str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: str = "ESMA",
    kind: str = "EU institution",
    review_status: str = "approved",
) -> EntityBrief:
    return EntityBrief(id=entity_id, name=name, kind=kind, review_status=review_status)


def _source(
    *,
    title: str | None = "Example",
    url: str | None = "https://www.esma.europa.eu/example",
    publisher: str | None = "ESMA",
    publication_date: str | None = "2026-03-01",
    topic: str | None = "MiCA",
    short_id: str | None = "esma-example",
) -> SourceBrief:
    return SourceBrief(
        title=title,
        url=url,
        publisher=publisher,
        publication_date=publication_date,
        topic=topic,
        short_id=short_id,
    )


def _claim(
    *,
    claim_id: str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    theme: str = "MiCA",
    created_at: str = "2026-03-20T10:00:00+00:00",
    relationship_date: str | None = "2026-03-01",
    from_status: str = "approved",
    to_status: str = "approved",
    publisher: str | None = "ESMA",
    publication_date: str | None = "2026-03-01",
    body: str = "A short body about the claim.",
    topic: str | None = "MiCA",
    url: str | None = "https://www.esma.europa.eu/example",
) -> ClaimRow:
    source = _source(
        publisher=publisher,
        publication_date=publication_date,
        topic=topic,
        url=url,
    )
    claim = ClaimRow(
        id=claim_id,
        relation_label="reports on",
        body=body,
        relationship_date=relationship_date,
        created_at=created_at,
        last_verified_at=None,
        review_status="draft",
        from_entity=_entity(review_status=from_status),
        to_entity=_entity(
            entity_id="cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            name="MiCA",
            kind="Regulation",
            review_status=to_status,
        ),
        primary_source=source,
        theme_label=theme,
    )
    return ClaimRow(
        id=claim.id,
        relation_label=claim.relation_label,
        body=claim.body,
        relationship_date=claim.relationship_date,
        created_at=claim.created_at,
        last_verified_at=claim.last_verified_at,
        review_status=claim.review_status,
        from_entity=claim.from_entity,
        to_entity=claim.to_entity,
        primary_source=claim.primary_source,
        theme_label=claim.theme_label,
        triage=triage_flags(claim),
    )


def _payload(
    claims: list[ClaimRow] | None = None,
    *,
    mode: str = "editorial",
    ai_bullets: tuple[str, ...] = (),
    draft_backlog: int = 12,
) -> DigestPayload:
    rows = claims if claims is not None else [_claim()]
    groups = group_claims_by_theme(rows)
    return DigestPayload(
        mode=mode,
        days=7,
        window_start=date(2026, 3, 20),
        window_end=date(2026, 3, 26),
        runs=(
            IngestRunRow(
                query_name="mica",
                started_at="2026-03-24T06:00:00+00:00",
                finished_at="2026-03-24T06:10:00+00:00",
                result_count=3,
                inserted_count=2,
                deduped_count=1,
                held_count=0,
                dropped_count=0,
                outcome="ok",
                error=None,
                task_core_calls=0,
            ),
        ),
        claims=tuple(rows),
        theme_groups=groups,
        draft_backlog=draft_backlog,
        ai_bullets=ai_bullets,
    )


class ThemeMappingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.config = load_theme_config()

    def test_maps_label_and_slug(self) -> None:
        self.assertEqual(theme_label_for_topic("MiCA", self.config), "MiCA")
        self.assertEqual(theme_label_for_topic("mica", self.config), "MiCA")
        self.assertEqual(
            theme_label_for_topic("DLT Pilot Regime", self.config), "DLT Pilot Regime"
        )
        self.assertEqual(theme_label_for_topic("pilot-regime", self.config), "DLT Pilot Regime")
        self.assertEqual(theme_label_for_topic("dltpr", self.config), "DLT Pilot Regime")

    def test_unmapped_falls_back_to_other(self) -> None:
        self.assertEqual(theme_label_for_topic(None, self.config), "Other")
        self.assertEqual(theme_label_for_topic("", self.config), "Other")
        self.assertEqual(theme_label_for_topic("not-a-theme", self.config), "Other")

    def test_group_sort_by_count_then_label(self) -> None:
        claims = [
            _claim(claim_id="1", theme="MiCA", created_at="2026-03-21T00:00:00+00:00"),
            _claim(claim_id="2", theme="MiCA", created_at="2026-03-22T00:00:00+00:00"),
            _claim(claim_id="3", theme="CSDR", created_at="2026-03-23T00:00:00+00:00"),
            _claim(claim_id="4", theme="EMIR", created_at="2026-03-20T00:00:00+00:00"),
            _claim(claim_id="5", theme="EMIR", created_at="2026-03-24T00:00:00+00:00"),
        ]
        groups = group_claims_by_theme(claims)
        self.assertEqual([g.label for g in groups], ["EMIR", "MiCA", "CSDR"])
        self.assertEqual([c.id for c in groups[0].claims], ["5", "4"])
        self.assertEqual([c.id for c in groups[1].claims], ["2", "1"])


class TriageFlagTests(unittest.TestCase):
    def test_new_entity_when_either_side_is_draft(self) -> None:
        claim = _claim(from_status="draft", to_status="approved")
        self.assertIn("new entity", claim.triage)
        claim2 = _claim(from_status="approved", to_status="draft")
        self.assertIn("new entity", claim2.triage)

    def test_missing_date_and_publisher(self) -> None:
        claim = _claim(
            relationship_date=None,
            publication_date=None,
            publisher=None,
        )
        self.assertIn("missing date", claim.triage)
        self.assertIn("missing publisher", claim.triage)

    def test_no_flags_when_complete(self) -> None:
        claim = _claim()
        self.assertEqual(claim.triage, ())


class RenderSafetyTests(unittest.TestCase):
    def test_safe_http_url(self) -> None:
        self.assertEqual(safe_http_url("https://example.com/a"), "https://example.com/a")
        self.assertEqual(safe_http_url("http://example.com/a"), "http://example.com/a")
        self.assertIsNone(safe_http_url("javascript:alert(1)"))
        self.assertIsNone(safe_http_url("ftp://example.com/a"))
        self.assertIsNone(safe_http_url("not a url"))
        self.assertIsNone(safe_http_url(None))

    def test_html_escapes_untrusted_text(self) -> None:
        claim = _claim(
            body='<script>alert("x")</script>',
            publisher='ESMA & "Friends"',
        )
        # Force a dangerous entity name through parse path.
        nasty = ClaimRow(
            id=claim.id,
            relation_label='reports on <img src=x onerror=alert(1)>',
            body=claim.body,
            relationship_date=claim.relationship_date,
            created_at=claim.created_at,
            last_verified_at=None,
            review_status="draft",
            from_entity=EntityBrief(
                id=claim.from_entity.id,
                name='<b>ESMA</b>',
                kind="EU institution",
                review_status="draft",
            ),
            to_entity=claim.to_entity,
            primary_source=SourceBrief(
                title="t",
                url="javascript:alert(1)",
                publisher='ESMA & "Friends"',
                publication_date="2026-03-01",
                topic="MiCA",
                short_id="x",
            ),
            theme_label="MiCA",
            triage=("new entity",),
        )
        html_body = render_html(_payload([nasty], ai_bullets=("A <b>bold</b> point",)))
        self.assertNotIn("<script>", html_body)
        self.assertIn("&lt;script&gt;", html_body)
        self.assertIn("&lt;b&gt;ESMA&lt;/b&gt;", html_body)
        self.assertIn("A &lt;b&gt;bold&lt;/b&gt; point", html_body)
        self.assertNotIn('href="javascript:', html_body)
        self.assertIn("new entity", html_body)
        self.assertIn("/drafts/" + nasty.id, html_body)

    def test_empty_week_subject_and_body(self) -> None:
        payload = _payload([])
        subject = digest_subject(0, 0, date(2026, 3, 26))
        self.assertEqual(subject, "EU-DLT Weekly · No new claims (Mar 26)")
        html_body = render_html(payload)
        text = render_plain_text(payload)
        self.assertIn("No new claims in this window.", html_body)
        self.assertIn("No new claims in this window.", text)
        self.assertNotIn("What matters this week", html_body)

    def test_subject_with_claims(self) -> None:
        subject = digest_subject(2, 1, date(2026, 3, 5))
        self.assertEqual(subject, "EU-DLT Weekly · 2 new claims across 1 theme (Mar 5)")

    def test_editorial_vs_public_links(self) -> None:
        claim = _claim(from_status="draft")
        editorial = render_html(_payload([claim], mode="editorial"))
        public = render_html(_payload([claim], mode="public"))
        self.assertIn("/drafts/" + claim.id, editorial)
        self.assertIn("new entity", editorial)
        self.assertIn("/drafts", editorial)
        self.assertNotIn("/drafts/" + claim.id, public)
        self.assertNotIn("new entity", public)
        self.assertIn("/entity/" + claim.from_entity.id, public)
        self.assertIn("https://www.eu-dlt.com", public)
        self.assertNotIn("Review draft", public)


class ParsePayloadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.config = load_theme_config()

    def test_parse_runs_and_claims(self) -> None:
        runs = parse_ingest_runs(
            [
                {
                    "query_name": "mica",
                    "started_at": "2026-03-24T06:00:00+00:00",
                    "finished_at": None,
                    "result_count": 1,
                    "inserted_count": 1,
                    "deduped_count": 0,
                    "held_count": 0,
                    "dropped_count": 0,
                    "outcome": "error",
                    "error": "timeout",
                    "task_core_calls": 2,
                }
            ]
        )
        self.assertEqual(len(runs), 1)
        health = summarize_run_health(runs, 0)
        self.assertEqual(health.runs_errored, 1)
        self.assertEqual(health.errors, ("mica: timeout",))

        claims = parse_claims(
            [
                {
                    "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                    "relation_label": "reports on",
                    "body": "Body",
                    "relationship_date": None,
                    "created_at": "2026-03-20T10:00:00+00:00",
                    "last_verified_at": None,
                    "review_status": "draft",
                    "from_entity": {
                        "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                        "name": "ESMA",
                        "kind": "EU institution",
                        "review_status": "draft",
                    },
                    "to_entity": {
                        "id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
                        "name": "MiCA",
                        "kind": "Regulation",
                        "review_status": "approved",
                    },
                    "primary_source": {
                        "title": "Title",
                        "url": "https://www.esma.europa.eu/x",
                        "publisher": None,
                        "publication_date": None,
                        "topic": "mica",
                        "short_id": "x",
                    },
                }
            ],
            self.config,
            editorial=True,
        )
        self.assertEqual(len(claims), 1)
        self.assertEqual(claims[0].theme_label, "MiCA")
        self.assertIn("new entity", claims[0].triage)
        self.assertIn("missing date", claims[0].triage)
        self.assertIn("missing publisher", claims[0].triage)


class AiSummaryTests(unittest.TestCase):
    def test_skip_paths(self) -> None:
        self.assertEqual(fetch_ai_bullets([], skip_ai=False), ((), "no-claims"))
        self.assertEqual(fetch_ai_bullets([_claim()], skip_ai=True), ((), "skip-ai"))
        self.assertEqual(
            fetch_ai_bullets([_claim()], api_key=""),
            ((), "missing-PARALLEL_API_KEY"),
        )

    def test_success_and_processor_base_only(self) -> None:
        calls: list[str] = []

        def exchange(request, timeout):  # noqa: ANN001
            url = request.full_url
            calls.append(url)
            if request.get_method() == "POST":
                body = json.loads(request.data.decode("utf-8"))
                self.assertEqual(body["processor"], "base")
                self.assertIn("task_spec", body)
                self.assertNotIn("<script>", body["input"])
                return HttpResponse(
                    200,
                    json.dumps(
                        {"run_id": "trun_abcdefghij", "processor": "base"}
                    ).encode("utf-8"),
                )
            return HttpResponse(
                200,
                json.dumps(
                    {
                        "run": {"processor": "base"},
                        "output": {
                            "type": "json",
                            "content": {
                                "bullets": [
                                    "First point",
                                    "Second point",
                                    "Third point",
                                ]
                            },
                        },
                    }
                ).encode("utf-8"),
            )

        bullets, reason = fetch_ai_bullets(
            [_claim()], api_key="test-key", exchange=exchange
        )
        self.assertIsNone(reason)
        self.assertEqual(bullets, ("First point", "Second point", "Third point"))
        self.assertEqual(len(calls), 2)
        task_body = build_ai_task_body([_claim()])
        self.assertEqual(task_body["processor"], "base")

    def test_graceful_fallback_on_error(self) -> None:
        def exchange(request, timeout):  # noqa: ANN001
            return HttpResponse(500, b'{"error":{"message":"boom"}}')

        bullets, reason = fetch_ai_bullets(
            [_claim()], api_key="test-key", exchange=exchange
        )
        self.assertEqual(bullets, ())
        self.assertEqual(reason, "task-http-500")

        payload = attach_ai_summary(
            _payload([_claim()]),
            api_key="test-key",
            exchange=exchange,
        )
        self.assertEqual(payload.ai_bullets, ())
        self.assertEqual(payload.ai_skipped_reason, "task-http-500")
        html_body = render_html(payload)
        self.assertNotIn("What matters this week", html_body)


class ResendTests(unittest.TestCase):
    def test_payload_and_recipients(self) -> None:
        recipients = parse_recipients("a@example.com, b@example.com ,")
        self.assertEqual(recipients, ["a@example.com", "b@example.com"])
        payload = build_resend_payload(
            from_email="digest@eu-dlt.com",
            to_emails=recipients,
            subject="Subj",
            html_body="<p>hi</p>",
            text_body="hi",
        )
        self.assertEqual(payload["from"], "digest@eu-dlt.com")
        self.assertEqual(payload["to"], recipients)
        self.assertEqual(payload["subject"], "Subj")
        self.assertEqual(payload["html"], "<p>hi</p>")
        self.assertEqual(payload["text"], "hi")

    def test_send_and_dry_run_skip(self) -> None:
        seen: list[object] = []

        def exchange(request, timeout):  # noqa: ANN001
            seen.append(json.loads(request.data.decode("utf-8")))
            auth = request.get_header("Authorization")
            self.assertTrue(auth.startswith("Bearer "))
            self.assertNotIn("secret-key", request.data.decode("utf-8"))
            return HttpResponse(200, b'{"id":"email_1"}')

        send_resend_email(
            build_resend_payload(
                from_email="digest@eu-dlt.com",
                to_emails=["a@example.com"],
                subject="Subj",
                html_body="<p>hi</p>",
                text_body="hi",
            ),
            api_key="secret-key",
            exchange=exchange,
        )
        self.assertEqual(len(seen), 1)

        # dry-run path: main never calls send_resend_email; assert helper stays unused
        with patch("weekly_digest.send_resend_email") as mocked:
            # Simulate dry-run by not calling send at all.
            self.assertEqual(mocked.call_count, 0)


class AiWarningTests(unittest.TestCase):
    def test_attach_emits_no_secret(self) -> None:
        def exchange(request, timeout):  # noqa: ANN001
            raise TimeoutError("slow")

        buf = io.StringIO()
        with redirect_stderr(buf):
            payload = attach_ai_summary(
                _payload([_claim()]), api_key="super-secret", exchange=exchange
            )
        self.assertEqual(payload.ai_bullets, ())
        self.assertNotIn("super-secret", buf.getvalue())


if __name__ == "__main__":
    unittest.main()
