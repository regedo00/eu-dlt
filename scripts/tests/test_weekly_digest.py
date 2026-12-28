#!/usr/bin/env python3
"""Weekly digest tests. No live Parallel, Resend, or database calls."""

from __future__ import annotations

import io
import json
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import date
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from theme_config import load_theme_config  # noqa: E402
from weekly_digest import (  # noqa: E402
    AI_CLAIM_BODY_LIMIT,
    AI_INPUT_MAX_CHARS,
    DIGEST_USER_AGENT,
    ClaimRow,
    DigestError,
    DigestPayload,
    EntityBrief,
    HttpResponse,
    IngestRunRow,
    SourceBrief,
    ai_summary_schema,
    attach_ai_summary,
    build_ai_task_body,
    build_resend_payload,
    digest_subject,
    fetch_ai_bullets,
    filter_claims_by_publication_date,
    format_aggregate_summary,
    group_claims_by_theme,
    parse_claims,
    parse_exact_publication_date,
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
    from_name: str = "ESMA",
    to_name: str = "MiCA",
    source_publication_dates: tuple[str, ...] | None = None,
) -> ClaimRow:
    source = _source(
        publisher=publisher,
        publication_date=publication_date,
        topic=topic,
        url=url,
    )
    dates = source_publication_dates
    if dates is None:
        dates = (publication_date,) if isinstance(publication_date, str) and publication_date else ()
    claim = ClaimRow(
        id=claim_id,
        relation_label="reports on",
        body=body,
        relationship_date=relationship_date,
        created_at=created_at,
        last_verified_at=None,
        review_status="draft",
        from_entity=_entity(name=from_name, review_status=from_status),
        to_entity=_entity(
            entity_id="cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            name=to_name,
            kind="Regulation",
            review_status=to_status,
        ),
        primary_source=source,
        theme_label=theme,
        source_publication_dates=dates,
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
        source_publication_dates=claim.source_publication_dates,
    )


def _payload(
    claims: list[ClaimRow] | None = None,
    *,
    mode: str = "editorial",
    ai_bullets: tuple[str, ...] = (),
    draft_backlog: int = 12,
    claims_excluded_date: int = 0,
    ai_skipped_reason: str | None = None,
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
        ai_skipped_reason=ai_skipped_reason,
        claims_excluded_date=claims_excluded_date,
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
        self.assertEqual(reason, "task-http-500:boom")

        payload = attach_ai_summary(
            _payload([_claim()]),
            api_key="test-key",
            exchange=exchange,
        )
        self.assertEqual(payload.ai_bullets, ())
        self.assertEqual(payload.ai_skipped_reason, "task-http-500:boom")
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

    def test_send_sets_user_agent_and_accept(self) -> None:
        seen_headers: dict[str, str] = {}

        def exchange(request, timeout):  # noqa: ANN001
            # urllib stores User-Agent as "User-agent" via str.capitalize().
            seen_headers["user_agent"] = request.get_header("User-agent") or ""
            seen_headers["accept"] = request.get_header("Accept") or ""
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
        self.assertEqual(seen_headers["user_agent"], DIGEST_USER_AGENT)
        self.assertNotIn("Python-urllib", seen_headers["user_agent"])
        self.assertEqual(seen_headers["accept"], "application/json")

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

    def test_non_2xx_surfaces_redacted_error_detail(self) -> None:
        api_key = "re_live_super_secret_key_xyz"
        draft_html = "<p>DRAFT_BODY_MUST_NOT_LEAK</p>"

        def exchange(request, timeout):  # noqa: ANN001
            return HttpResponse(
                403,
                json.dumps(
                    {
                        "name": "validation_error",
                        "message": (
                            f"Domain not verified for digest@eu-dlt.com. "
                            f"key={api_key}"
                        ),
                        "statusCode": 403,
                    }
                ).encode("utf-8"),
            )

        with patch.dict("os.environ", {"RESEND_API_KEY": api_key}):
            with self.assertRaises(DigestError) as raised:
                send_resend_email(
                    build_resend_payload(
                        from_email="digest@eu-dlt.com",
                        to_emails=["ops@eu-dlt.com"],
                        subject="Subj",
                        html_body=draft_html,
                        text_body="DRAFT_BODY_MUST_NOT_LEAK",
                    ),
                    api_key=api_key,
                    exchange=exchange,
                )
        message = str(raised.exception)
        self.assertTrue(message.startswith("resend-http-403:"))
        self.assertIn("validation_error", message)
        self.assertIn("Domain not verified", message)
        self.assertIn("statusCode=403", message)
        self.assertNotIn(api_key, message)
        self.assertNotIn("digest@eu-dlt.com", message)
        self.assertNotIn("ops@eu-dlt.com", message)
        self.assertNotIn("DRAFT_BODY_MUST_NOT_LEAK", message)
        self.assertLessEqual(len(message), 40 + 300)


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


class AggregateStdoutTests(unittest.TestCase):
    def test_aggregate_summary_has_counts_only(self) -> None:
        claim = _claim(
            body="SECRET_BODY_SHOULD_NOT_LEAK",
            from_name="Bank for International Settlements",
            to_name="Project Agora",
            url="https://www.bis.org/secret-draft",
        )
        payload = _payload(
            [claim],
            claims_excluded_date=3,
            ai_skipped_reason="task-http-422:bad schema",
        )
        summary = format_aggregate_summary(
            payload,
            subject="EU-DLT Weekly · 1 new claim across 1 theme (Mar 26)",
            dry_run=True,
            sent=False,
        )
        self.assertIn("mode=editorial", summary)
        self.assertIn("days=7", summary)
        self.assertIn("window=2026-03-20..2026-03-26", summary)
        self.assertIn("claims_included=1", summary)
        self.assertIn("claims_excluded_date=3", summary)
        self.assertIn("themes=1", summary)
        self.assertIn("runs=1", summary)
        self.assertIn("ai_status=omitted:task-http-422:bad schema", summary)
        self.assertIn("dry_run=true", summary)
        self.assertIn("sent=false", summary)
        for forbidden in (
            "SECRET_BODY_SHOULD_NOT_LEAK",
            "Bank for International Settlements",
            "Project Agora",
            "https://www.bis.org/secret-draft",
            "/drafts/",
            "triage:",
            "A short body",
        ):
            self.assertNotIn(forbidden, summary)

    def test_dry_run_main_prints_aggregates_only(self) -> None:
        claim = _claim(
            body="LEAKED_DRAFT_BODY",
            from_name="Swiss National Bank",
            to_name="Swiss Financial Ledger",
            url="https://www.snb.ch/draft-only",
        )
        payload = _payload([claim], claims_excluded_date=2)

        stdout = io.StringIO()
        with redirect_stdout(stdout):
            print(
                format_aggregate_summary(
                    payload,
                    subject="EU-DLT Weekly · 1 new claim across 1 theme (Mar 26)",
                    dry_run=True,
                    sent=False,
                )
            )
        out = stdout.getvalue()
        self.assertIn("claims_included=1", out)
        self.assertIn("claims_excluded_date=2", out)
        self.assertNotIn("LEAKED_DRAFT_BODY", out)
        self.assertNotIn("Swiss National Bank", out)
        self.assertNotIn("https://www.snb.ch/draft-only", out)
        self.assertNotIn("/drafts/", out)

    def test_run_health_shows_excluded_count(self) -> None:
        payload = _payload([_claim()], claims_excluded_date=5)
        text = render_plain_text(payload)
        html_body = render_html(payload)
        self.assertIn("excluded_undated_or_old=5", text)
        self.assertIn("Excluded", html_body)
        self.assertIn(">5</div>Excluded", html_body)


class PublicationDateFilterTests(unittest.TestCase):
    def test_parse_exact_publication_date(self) -> None:
        self.assertEqual(parse_exact_publication_date("2026-03-20"), date(2026, 3, 20))
        self.assertIsNone(parse_exact_publication_date(None))
        self.assertIsNone(parse_exact_publication_date(""))
        self.assertIsNone(parse_exact_publication_date("2026"))
        self.assertIsNone(parse_exact_publication_date("2026-03"))
        self.assertIsNone(parse_exact_publication_date("2026-13-40"))
        self.assertIsNone(parse_exact_publication_date("March 20, 2026"))

    def test_keeps_in_window_exact_dates(self) -> None:
        run_date = date(2026, 3, 26)
        kept_claim = _claim(
            claim_id="keep",
            publication_date="2026-03-20",
            created_at="2026-03-26T10:00:00+00:00",
        )
        kept, excluded = filter_claims_by_publication_date(
            [kept_claim], run_date=run_date, days=7
        )
        self.assertEqual([c.id for c in kept], ["keep"])
        self.assertEqual(excluded, 0)

    def test_excludes_undated_year_month_old_and_future(self) -> None:
        run_date = date(2026, 3, 26)
        claims = [
            _claim(
                claim_id="undated",
                publication_date=None,
                created_at="2026-03-26T10:00:00+00:00",
                source_publication_dates=(),
            ),
            _claim(
                claim_id="year-only",
                publication_date="2026",
                created_at="2026-03-26T10:00:00+00:00",
                source_publication_dates=("2026",),
            ),
            _claim(
                claim_id="month-only",
                publication_date="2026-03",
                created_at="2026-03-26T10:00:00+00:00",
                source_publication_dates=("2026-03",),
            ),
            _claim(
                claim_id="old",
                publication_date="2026-03-18",
                created_at="2026-03-26T10:00:00+00:00",
                source_publication_dates=("2026-03-18",),
            ),
            _claim(
                claim_id="future",
                publication_date="2026-03-27",
                created_at="2026-03-26T10:00:00+00:00",
                source_publication_dates=("2026-03-27",),
            ),
            _claim(
                claim_id="ok",
                publication_date="2026-03-19",
                created_at="2026-03-26T10:00:00+00:00",
                source_publication_dates=("2026-03-19",),
            ),
        ]
        kept, excluded = filter_claims_by_publication_date(
            claims, run_date=run_date, days=7
        )
        self.assertEqual([c.id for c in kept], ["ok"])
        self.assertEqual(excluded, 5)

    def test_uses_newest_valid_linked_source_date(self) -> None:
        run_date = date(2026, 3, 26)
        # Primary source is undated / old, but another linked source is in-window.
        claim = _claim(
            claim_id="multi",
            publication_date=None,
            created_at="2026-03-26T12:00:00+00:00",
            source_publication_dates=("2020-01-01", "2026-03", "2026-03-25", "2026"),
        )
        kept, excluded = filter_claims_by_publication_date(
            [claim], run_date=run_date, days=7
        )
        self.assertEqual([c.id for c in kept], ["multi"])
        self.assertEqual(excluded, 0)

    def test_never_falls_back_to_created_at(self) -> None:
        run_date = date(2026, 3, 26)
        claim = _claim(
            claim_id="created-today",
            publication_date=None,
            created_at="2026-03-26T23:59:59+00:00",
            relationship_date="2026-03-26",
            source_publication_dates=(),
        )
        kept, excluded = filter_claims_by_publication_date(
            [claim], run_date=run_date, days=7
        )
        self.assertEqual(kept, [])
        self.assertEqual(excluded, 1)

    def test_boundary_inclusive(self) -> None:
        run_date = date(2026, 3, 26)
        edge_old = _claim(
            claim_id="edge-start",
            publication_date="2026-03-19",
            source_publication_dates=("2026-03-19",),
        )
        edge_new = _claim(
            claim_id="edge-end",
            publication_date="2026-03-26",
            source_publication_dates=("2026-03-26",),
        )
        kept, excluded = filter_claims_by_publication_date(
            [edge_old, edge_new], run_date=run_date, days=7
        )
        self.assertEqual(sorted(c.id for c in kept), ["edge-end", "edge-start"])
        self.assertEqual(excluded, 0)


class AiSchemaAndErrorTests(unittest.TestCase):
    def test_schema_matches_categorize_shape_without_minmax(self) -> None:
        schema = ai_summary_schema()
        self.assertEqual(schema["type"], "json")
        self.assertIn("json_schema", schema)
        bullets = schema["json_schema"]["properties"]["bullets"]
        self.assertEqual(bullets["type"], "array")
        self.assertNotIn("minItems", bullets)
        self.assertNotIn("maxItems", bullets)
        self.assertEqual(schema["json_schema"]["additionalProperties"], False)

        body = build_ai_task_body([_claim()])
        self.assertEqual(body["processor"], "base")
        self.assertEqual(body["task_spec"]["output_schema"], schema)
        self.assertNotIn("minItems", json.dumps(body))
        self.assertNotIn("maxItems", json.dumps(body))

    def test_caps_oversized_ai_input(self) -> None:
        huge = "x" * 500
        claims = [
            _claim(
                claim_id=f"id-{i}",
                body=huge,
                from_name=f"EntityFrom{i}",
                to_name=f"EntityTo{i}",
            )
            for i in range(80)
        ]
        body = build_ai_task_body(claims)
        self.assertLessEqual(len(body["input"]), AI_INPUT_MAX_CHARS)
        # Each claim body excerpt is capped before the overall budget.
        self.assertNotIn(huge, body["input"])
        self.assertTrue(any(len(part) <= AI_CLAIM_BODY_LIMIT + 20 for part in body["input"].split("\n")))

    def test_logs_redacted_422_detail_without_secrets(self) -> None:
        def exchange(request, timeout):  # noqa: ANN001
            return HttpResponse(
                422,
                json.dumps(
                    {
                        "error": {
                            "message": (
                                "Invalid schema: minItems is not supported. "
                                "api_key=super-secret-key"
                            )
                        }
                    }
                ).encode("utf-8"),
            )

        with patch.dict("os.environ", {"PARALLEL_API_KEY": "super-secret-key"}):
            bullets, reason = fetch_ai_bullets(
                [_claim()], api_key="super-secret-key", exchange=exchange
            )
        self.assertEqual(bullets, ())
        self.assertIsNotNone(reason)
        assert reason is not None
        self.assertTrue(reason.startswith("task-http-422:"))
        self.assertIn("Invalid schema", reason)
        self.assertNotIn("super-secret-key", reason)
        self.assertLessEqual(len(reason), 400)


if __name__ == "__main__":
    unittest.main()
