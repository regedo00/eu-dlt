#!/usr/bin/env python3
"""Weekly post-search email digest for EU-DLT.

Reads ingest_runs and new claims over a lookback window (default 7 days),
groups claims by theme via sources.topic matched against
scripts/theme_queries.json, optionally asks Parallel Task (processor base)
for a short editorial summary, and sends HTML + plain-text email through
Resend.

The database session uses INGEST_DATABASE_URL and switches to the ingest
role, the same read pattern as scripts/weekly_search.py. This script never
writes to Postgres. It does not SELECT themes or entity_themes (ingest has
no grant on those tables). Theme labels come from scripts/theme_queries.json.

    INGEST_DATABASE_URL=postgres://... \\
    PARALLEL_API_KEY=... \\
    RESEND_API_KEY=... DIGEST_FROM_EMAIL=... DIGEST_TO_EMAIL=... \\
    python3 scripts/weekly_digest.py [--days 7] [--mode editorial|public]
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Callable

from fetch_m1_sources import FetchFailure, _psql_env
from theme_config import ThemeConfig, ThemeConfigError, load_theme_config

SITE_ORIGIN = "https://www.eu-dlt.com"
API_ORIGIN = "https://api.parallel.ai"
CREATE_URL = API_ORIGIN + "/v1/tasks/runs"
RESEND_URL = "https://api.resend.com/emails"
PROCESSOR_BASE = "base"
RUN_ID_RE = re.compile(r"^trun_[A-Za-z0-9_-]{8,80}$")
RESULT_TIMEOUT_SECONDS = 90
RESULT_ATTEMPTS = 2
BODY_EXCERPT_LIMIT = 280
DEFAULT_DAYS = 7
OTHER_THEME = "Other"
# Exact calendar day only. Year-only / year-month strings are not digest dates.
EXACT_PUBLICATION_DATE_RE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
# Compact AI prompt budget. Large weeks must not blow Parallel Task input limits.
AI_CLAIM_BODY_LIMIT = 180
AI_INPUT_MAX_CHARS = 14_000
PARALLEL_ERROR_DETAIL_LIMIT = 300
RESEND_ERROR_DETAIL_LIMIT = 300
# Cloudflare in front of Resend blocks Python's default Python-urllib User-Agent.
DIGEST_USER_AGENT = "eu-dlt-weekly-digest/1.0"
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")

HttpExchange = Callable[[urllib.request.Request, float], "HttpResponse"]


@dataclass(frozen=True)
class HttpResponse:
    status: int
    body: bytes


@dataclass(frozen=True)
class IngestRunRow:
    query_name: str
    started_at: str | None
    finished_at: str | None
    result_count: int | None
    inserted_count: int | None
    deduped_count: int | None
    held_count: int | None
    dropped_count: int | None
    outcome: str
    error: str | None
    task_core_calls: int | None


@dataclass(frozen=True)
class EntityBrief:
    id: str
    name: str
    kind: str | None
    review_status: str | None


@dataclass(frozen=True)
class SourceBrief:
    title: str | None
    url: str | None
    publisher: str | None
    publication_date: str | None
    topic: str | None
    short_id: str | None


@dataclass(frozen=True)
class ClaimRow:
    id: str
    relation_label: str | None
    body: str | None
    relationship_date: str | None
    created_at: str | None
    last_verified_at: str | None
    review_status: str | None
    from_entity: EntityBrief
    to_entity: EntityBrief
    primary_source: SourceBrief | None
    theme_label: str = OTHER_THEME
    triage: tuple[str, ...] = ()
    source_publication_dates: tuple[str, ...] = ()


@dataclass(frozen=True)
class ThemeGroup:
    label: str
    claims: tuple[ClaimRow, ...]

    @property
    def count(self) -> int:
        return len(self.claims)


@dataclass(frozen=True)
class RunHealth:
    runs_completed: int
    runs_errored: int
    inserted_sources: int
    new_claims: int
    deduped: int
    held: int
    errors: tuple[str, ...]
    claims_excluded_date: int = 0


@dataclass(frozen=True)
class DigestPayload:
    mode: str
    days: int
    window_start: date
    window_end: date
    runs: tuple[IngestRunRow, ...]
    claims: tuple[ClaimRow, ...]
    theme_groups: tuple[ThemeGroup, ...]
    draft_backlog: int
    ai_bullets: tuple[str, ...] = ()
    ai_skipped_reason: str | None = None
    claims_excluded_date: int = 0

    @property
    def health(self) -> RunHealth:
        return summarize_run_health(
            self.runs, len(self.claims), claims_excluded_date=self.claims_excluded_date
        )


class DigestError(RuntimeError):
    """Non-secret digest failure."""


def psql_argv() -> list[str]:
    """psql with no connection string and no password on the command line."""
    return ["psql", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A"]


def _redact(text: str) -> str:
    key = os.environ.get("PARALLEL_API_KEY") or ""
    if key:
        text = text.replace(key, "[redacted]")
    resend = os.environ.get("RESEND_API_KEY") or ""
    if resend:
        text = text.replace(resend, "[redacted]")
    database_url = os.environ.get("INGEST_DATABASE_URL") or ""
    if database_url:
        text = text.replace(database_url, "[redacted]")
    text = re.sub(r"://[^/\s]+@", "://[redacted]@", text)
    return EMAIL_RE.sub("[redacted-email]", text)


def _require_env(name: str) -> str:
    value = os.environ.get(name) or ""
    if value.strip() == "":
        raise SystemExit(f"{name} is not set")
    return value


def _run_psql(database_url: str, sql: str) -> str:
    """Run psql. A pooler host with no ?sslmode= gets PGSSLMODE=require."""
    try:
        env = _psql_env(database_url)
    except FetchFailure as error:
        raise RuntimeError(error.reason) from None
    env.pop("INGEST_DATABASE_URL", None)
    env.pop("PARALLEL_API_KEY", None)
    env.pop("RESEND_API_KEY", None)
    completed = subprocess.run(
        psql_argv(),
        input=sql,
        text=True,
        capture_output=True,
        env=env,
        check=False,
    )
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()
        raise RuntimeError(_redact(detail)[:500] or "database-command-failed")
    return completed.stdout


def assert_ingest_role(database_url: str) -> None:
    output = _run_psql(
        database_url,
        "begin;\nset local role ingest;\nselect current_user;\ncommit;\n",
    )
    rows = [line.strip() for line in output.splitlines() if line.strip() and line.strip() != "SET"]
    if rows != ["ingest"]:
        raise SystemExit("database session could not switch to the ingest role")


def _blank(value: object) -> bool:
    if value is None:
        return True
    if isinstance(value, str) and value.strip() == "":
        return True
    return False


def safe_http_url(value: object) -> str | None:
    """Return the URL when it is http(s); otherwise None."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    if text == "":
        return None
    parsed = urllib.parse.urlsplit(text)
    if parsed.scheme not in {"http", "https"}:
        return None
    if parsed.netloc == "":
        return None
    return text


def theme_label_for_topic(topic: object, config: ThemeConfig) -> str:
    """Map a source topic (slug or label) to a theme label; else Other."""
    if not isinstance(topic, str) or topic.strip() == "":
        return OTHER_THEME
    raw = topic.strip()
    by_slug = config.label_for(raw)
    if by_slug is not None:
        return by_slug
    lowered = raw.casefold()
    for theme in config.themes:
        if theme.topic_label.casefold() == lowered:
            return theme.topic_label
        if theme.slug.casefold() == lowered:
            return theme.topic_label
        for legacy in theme.legacy_query_names:
            if legacy.casefold() == lowered:
                return theme.topic_label
    return OTHER_THEME


def triage_flags(claim: ClaimRow) -> tuple[str, ...]:
    """Deterministic editorial triage pills for one claim."""
    flags: list[str] = []
    from_status = (claim.from_entity.review_status or "").strip()
    to_status = (claim.to_entity.review_status or "").strip()
    if from_status == "draft" or to_status == "draft":
        flags.append("new entity")
    source = claim.primary_source
    pub_date = source.publication_date if source is not None else None
    if _blank(claim.relationship_date) and _blank(pub_date):
        flags.append("missing date")
    publisher = source.publisher if source is not None else None
    if _blank(publisher):
        flags.append("missing publisher")
    return tuple(flags)


def _claim_sort_key(claim: ClaimRow) -> tuple:
    """Newest first; blank created_at sorts last."""
    created = claim.created_at or ""
    return (0 if created else 1, created, claim.id)


def group_claims_by_theme(claims: list[ClaimRow]) -> tuple[ThemeGroup, ...]:
    """Group by theme_label: count desc, then label asc; claims newest first."""
    buckets: dict[str, list[ClaimRow]] = {}
    for claim in claims:
        buckets.setdefault(claim.theme_label, []).append(claim)
    groups: list[ThemeGroup] = []
    for label, rows in buckets.items():
        ordered = sorted(rows, key=_claim_sort_key, reverse=True)
        groups.append(ThemeGroup(label=label, claims=tuple(ordered)))
    groups.sort(key=lambda g: (-g.count, g.label.casefold()))
    return tuple(groups)


def summarize_run_health(
    runs: tuple[IngestRunRow, ...] | list[IngestRunRow],
    new_claims: int,
    *,
    claims_excluded_date: int = 0,
) -> RunHealth:
    completed = 0
    errored = 0
    inserted = 0
    deduped = 0
    held = 0
    errors: list[str] = []
    for run in runs:
        outcome = (run.outcome or "").strip()
        if outcome == "error":
            errored += 1
        else:
            completed += 1
        if isinstance(run.inserted_count, int):
            inserted += run.inserted_count
        if isinstance(run.deduped_count, int):
            deduped += run.deduped_count
        if isinstance(run.held_count, int):
            held += run.held_count
        if not _blank(run.error):
            errors.append(f"{run.query_name}: {str(run.error).strip()}")
    return RunHealth(
        runs_completed=completed,
        runs_errored=errored,
        inserted_sources=inserted,
        new_claims=new_claims,
        deduped=deduped,
        held=held,
        errors=tuple(errors),
        claims_excluded_date=claims_excluded_date,
    )


def parse_exact_publication_date(value: object) -> date | None:
    """Accept only exact YYYY-MM-DD. Reject year-only, year-month, and garbage."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    if EXACT_PUBLICATION_DATE_RE.fullmatch(text) is None:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def publication_date_window(run_date: date, days: int) -> tuple[date, date]:
    """Inclusive source-date window: [run_date - days, run_date]."""
    if isinstance(days, bool) or not isinstance(days, int) or days < 1:
        raise ValueError("days must be a positive integer")
    return run_date - timedelta(days=days), run_date


def newest_publication_date_in_window(
    values: tuple[str, ...] | list[str],
    *,
    run_date: date,
    days: int,
) -> date | None:
    """Newest exact publication_date inside [run_date - days, run_date], else None."""
    start, end = publication_date_window(run_date, days)
    matched: list[date] = []
    for raw in values:
        parsed = parse_exact_publication_date(raw)
        if parsed is None:
            continue
        if start <= parsed <= end:
            matched.append(parsed)
    if not matched:
        return None
    return max(matched)


def filter_claims_by_publication_date(
    claims: list[ClaimRow] | tuple[ClaimRow, ...],
    *,
    run_date: date,
    days: int,
) -> tuple[list[ClaimRow], int]:
    """Keep claims with a linked source publication_date in the lookback window.

    Never falls back to claims.created_at or sources.retrieved_at. Undated,
    year-only, year-month, older-than-days, and future-dated sources are
    excluded. Returns (kept, excluded_count).
    """
    kept: list[ClaimRow] = []
    excluded = 0
    for claim in claims:
        dates = claim.source_publication_dates
        if not dates and claim.primary_source is not None:
            pub = claim.primary_source.publication_date
            dates = (pub,) if isinstance(pub, str) and pub.strip() else ()
        if newest_publication_date_in_window(dates, run_date=run_date, days=days) is None:
            excluded += 1
            continue
        kept.append(claim)
    return kept, excluded


def window_dates(days: int, today: date | None = None) -> tuple[date, date]:
    if isinstance(days, bool) or not isinstance(days, int) or days < 1:
        raise ValueError("days must be a positive integer")
    end = today or datetime.now(timezone.utc).date()
    start = end - timedelta(days=days - 1)
    return start, end


def digest_subject(claim_count: int, theme_count: int, on_day: date) -> str:
    stamp = on_day.strftime("%b %d").replace(" 0", " ")
    if claim_count <= 0:
        return f"EU-DLT Weekly · No new claims ({stamp})"
    claim_word = "claim" if claim_count == 1 else "claims"
    theme_word = "theme" if theme_count == 1 else "themes"
    return (
        f"EU-DLT Weekly · {claim_count} new {claim_word} "
        f"across {theme_count} {theme_word} ({stamp})"
    )


def _lookback_sql(days: int) -> str:
    if isinstance(days, bool) or not isinstance(days, int) or days < 1:
        raise ValueError("days")
    return f"(timezone('utc', now()) - interval '{days} days')"


def ingest_runs_sql(days: int) -> str:
    """Read-only: ingest_runs started in the lookback window."""
    since = _lookback_sql(days)
    return f"""
begin;
set local role ingest;
select coalesce(json_agg(row_to_json(r) order by r.started_at desc), '[]'::json)
from (
  select
    query_name,
    started_at::text as started_at,
    finished_at::text as finished_at,
    result_count,
    inserted_count,
    deduped_count,
    held_count,
    dropped_count,
    outcome,
    error,
    nullif(to_jsonb(ingest_runs)->>'task_core_calls','')::int as task_core_calls
  from ingest_runs
  where started_at >= {since}
) r;
commit;
"""


def draft_claims_sql(days: int) -> str:
    """Editorial: draft claims created in the lookback window."""
    since = _lookback_sql(days)
    return f"""
begin;
set local role ingest;
select coalesce(json_agg(row_to_json(r) order by r.created_at desc), '[]'::json)
from (
  select
    c.id::text as id,
    c.relation_label,
    c.body,
    c.relationship_date,
    c.created_at::text as created_at,
    c.last_verified_at::text as last_verified_at,
    c.review_status::text as review_status,
    json_build_object(
      'id', fe.id::text,
      'name', fe.name,
      'kind', fe.kind,
      'review_status', fe.review_status::text
    ) as from_entity,
    json_build_object(
      'id', te.id::text,
      'name', te.name,
      'kind', te.kind,
      'review_status', te.review_status::text
    ) as to_entity,
    (
      select json_build_object(
        'title', s.title,
        'url', s.url,
        'publisher', s.publisher,
        'publication_date', s.publication_date,
        'topic', s.topic,
        'short_id', s.short_id
      )
      from claim_sources cs
      join sources s on s.id = cs.source_id
      where cs.claim_id = c.id
      order by
        case
          when s.publication_date ~ '^[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}$' then 0
          else 1
        end,
        case when s.topic is not null and btrim(s.topic) <> '' then 0 else 1 end,
        s.publication_date desc nulls last,
        s.short_id nulls last
      limit 1
    ) as primary_source,
    (
      select coalesce(json_agg(s.publication_date order by s.publication_date desc nulls last), '[]'::json)
      from claim_sources cs
      join sources s on s.id = cs.source_id
      where cs.claim_id = c.id
    ) as source_publication_dates
  from claims c
  join entities fe on fe.id = c.from_entity_id
  join entities te on te.id = c.to_entity_id
  where c.review_status = 'draft'
    and c.created_at >= {since}
) r;
commit;
"""


def public_claims_sql(days: int) -> str:
    """Public: current approved claims created or verified in the window."""
    since = _lookback_sql(days)
    return f"""
begin;
set local role ingest;
select coalesce(json_agg(row_to_json(r) order by r.created_at desc), '[]'::json)
from (
  select
    c.id::text as id,
    c.relation_label,
    c.body,
    c.relationship_date,
    c.created_at::text as created_at,
    c.last_verified_at::text as last_verified_at,
    c.review_status::text as review_status,
    json_build_object(
      'id', fe.id::text,
      'name', fe.name,
      'kind', fe.kind,
      'review_status', fe.review_status::text
    ) as from_entity,
    json_build_object(
      'id', te.id::text,
      'name', te.name,
      'kind', te.kind,
      'review_status', te.review_status::text
    ) as to_entity,
    (
      select json_build_object(
        'title', s.title,
        'url', s.url,
        'publisher', s.publisher,
        'publication_date', s.publication_date,
        'topic', s.topic,
        'short_id', s.short_id
      )
      from claim_sources cs
      join sources s on s.id = cs.source_id
      where cs.claim_id = c.id
      order by
        case
          when s.publication_date ~ '^[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}$' then 0
          else 1
        end,
        case when s.topic is not null and btrim(s.topic) <> '' then 0 else 1 end,
        s.publication_date desc nulls last,
        s.short_id nulls last
      limit 1
    ) as primary_source,
    (
      select coalesce(json_agg(s.publication_date order by s.publication_date desc nulls last), '[]'::json)
      from claim_sources cs
      join sources s on s.id = cs.source_id
      where cs.claim_id = c.id
    ) as source_publication_dates
  from claims c
  join entities fe on fe.id = c.from_entity_id
  join entities te on te.id = c.to_entity_id
  where c.review_status = 'approved'
    and fe.review_status = 'approved'
    and te.review_status = 'approved'
    and not exists (
      select 1
      from claims newer
      where newer.claim_key = c.claim_key
        and newer.version > c.version
        and newer.review_status = 'approved'
    )
    and (
      c.created_at >= {since}
      or c.last_verified_at >= {since}
    )
) r;
commit;
"""


def draft_backlog_sql() -> str:
    return """
begin;
set local role ingest;
select count(*)::int
from claims
where review_status = 'draft';
commit;
"""


def _parse_entity(raw: object) -> EntityBrief:
    if not isinstance(raw, dict):
        return EntityBrief(id="", name="(unknown)", kind=None, review_status=None)
    entity_id = raw.get("id")
    name = raw.get("name")
    return EntityBrief(
        id=entity_id if isinstance(entity_id, str) else "",
        name=name if isinstance(name, str) and name.strip() else "(unknown)",
        kind=raw.get("kind") if isinstance(raw.get("kind"), str) else None,
        review_status=(
            raw.get("review_status")
            if isinstance(raw.get("review_status"), str)
            else None
        ),
    )


def _parse_source(raw: object) -> SourceBrief | None:
    if not isinstance(raw, dict):
        return None
    return SourceBrief(
        title=raw.get("title") if isinstance(raw.get("title"), str) else None,
        url=raw.get("url") if isinstance(raw.get("url"), str) else None,
        publisher=raw.get("publisher") if isinstance(raw.get("publisher"), str) else None,
        publication_date=(
            raw.get("publication_date")
            if isinstance(raw.get("publication_date"), str)
            else None
        ),
        topic=raw.get("topic") if isinstance(raw.get("topic"), str) else None,
        short_id=raw.get("short_id") if isinstance(raw.get("short_id"), str) else None,
    )


def _as_int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    return None


def parse_ingest_runs(payload: object) -> list[IngestRunRow]:
    if not isinstance(payload, list):
        raise DigestError("ingest_runs payload")
    rows: list[IngestRunRow] = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        query_name = item.get("query_name")
        outcome = item.get("outcome")
        if not isinstance(query_name, str) or not isinstance(outcome, str):
            continue
        rows.append(
            IngestRunRow(
                query_name=query_name,
                started_at=item.get("started_at") if isinstance(item.get("started_at"), str) else None,
                finished_at=(
                    item.get("finished_at") if isinstance(item.get("finished_at"), str) else None
                ),
                result_count=_as_int(item.get("result_count")),
                inserted_count=_as_int(item.get("inserted_count")),
                deduped_count=_as_int(item.get("deduped_count")),
                held_count=_as_int(item.get("held_count")),
                dropped_count=_as_int(item.get("dropped_count")),
                outcome=outcome,
                error=item.get("error") if isinstance(item.get("error"), str) else None,
                task_core_calls=_as_int(item.get("task_core_calls")),
            )
        )
    return rows


def _parse_source_publication_dates(raw: object, source: SourceBrief | None) -> tuple[str, ...]:
    dates: list[str] = []
    if isinstance(raw, list):
        for item in raw:
            if isinstance(item, str) and item.strip():
                dates.append(item.strip())
    if not dates and source is not None and isinstance(source.publication_date, str):
        if source.publication_date.strip():
            dates.append(source.publication_date.strip())
    return tuple(dates)


def parse_claims(payload: object, config: ThemeConfig, *, editorial: bool) -> list[ClaimRow]:
    if not isinstance(payload, list):
        raise DigestError("claims payload")
    claims: list[ClaimRow] = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        claim_id = item.get("id")
        if not isinstance(claim_id, str) or claim_id.strip() == "":
            continue
        source = _parse_source(item.get("primary_source"))
        topic = source.topic if source is not None else None
        theme = theme_label_for_topic(topic, config)
        source_dates = _parse_source_publication_dates(
            item.get("source_publication_dates"), source
        )
        claim = ClaimRow(
            id=claim_id,
            relation_label=(
                item.get("relation_label")
                if isinstance(item.get("relation_label"), str)
                else None
            ),
            body=item.get("body") if isinstance(item.get("body"), str) else None,
            relationship_date=(
                item.get("relationship_date")
                if isinstance(item.get("relationship_date"), str)
                else None
            ),
            created_at=item.get("created_at") if isinstance(item.get("created_at"), str) else None,
            last_verified_at=(
                item.get("last_verified_at")
                if isinstance(item.get("last_verified_at"), str)
                else None
            ),
            review_status=(
                item.get("review_status")
                if isinstance(item.get("review_status"), str)
                else None
            ),
            from_entity=_parse_entity(item.get("from_entity")),
            to_entity=_parse_entity(item.get("to_entity")),
            primary_source=source,
            theme_label=theme,
            source_publication_dates=source_dates,
        )
        flags = triage_flags(claim) if editorial else ()
        claims.append(
            ClaimRow(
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
                triage=flags,
                source_publication_dates=claim.source_publication_dates,
            )
        )
    return claims


def _json_from_psql(output: str) -> object:
    lines = [line.strip() for line in output.splitlines() if line.strip() and line.strip() != "SET"]
    if not lines:
        raise DigestError("empty-psql-output")
    text = "\n".join(lines)
    try:
        return json.loads(text)
    except json.JSONDecodeError as error:
        raise DigestError("psql-json") from error


def load_digest_data(
    database_url: str,
    *,
    days: int,
    mode: str,
    config: ThemeConfig | None = None,
    run_psql: Callable[[str, str], str] | None = None,
) -> DigestPayload:
    if mode not in {"editorial", "public"}:
        raise ValueError("mode must be editorial or public")
    theme_config = config or load_theme_config()
    runner = run_psql or _run_psql
    window_start, window_end = window_dates(days)

    runs_raw = _json_from_psql(runner(database_url, ingest_runs_sql(days)))
    claims_sql = draft_claims_sql(days) if mode == "editorial" else public_claims_sql(days)
    claims_raw = _json_from_psql(runner(database_url, claims_sql))
    backlog_raw = runner(database_url, draft_backlog_sql())
    backlog_lines = [
        line.strip()
        for line in backlog_raw.splitlines()
        if line.strip() and line.strip() != "SET"
    ]
    try:
        draft_backlog = int(backlog_lines[-1]) if backlog_lines else 0
    except ValueError as error:
        raise DigestError("draft-backlog") from error

    runs = parse_ingest_runs(runs_raw)
    claims = parse_claims(claims_raw, theme_config, editorial=(mode == "editorial"))
    claims, excluded_date = filter_claims_by_publication_date(
        claims, run_date=window_end, days=days
    )
    groups = group_claims_by_theme(claims)
    return DigestPayload(
        mode=mode,
        days=days,
        window_start=window_start,
        window_end=window_end,
        runs=tuple(runs),
        claims=tuple(claims),
        theme_groups=groups,
        draft_backlog=draft_backlog,
        claims_excluded_date=excluded_date,
    )


def claim_summary_for_ai(claim: ClaimRow) -> dict[str, str]:
    """Structured claim fields for the Task input. Never includes HTML."""
    source = claim.primary_source
    # Prefer an exact publication_date already accepted for the digest window.
    pub = None
    if source is not None:
        pub = parse_exact_publication_date(source.publication_date)
    date_value = ""
    if pub is not None:
        date_value = pub.isoformat()
    elif isinstance(claim.relationship_date, str) and claim.relationship_date.strip():
        date_value = claim.relationship_date.strip()
    body = " ".join((claim.body or "").split())
    if len(body) > AI_CLAIM_BODY_LIMIT:
        body = body[: max(0, AI_CLAIM_BODY_LIMIT - 3)].rstrip() + "..."
    return {
        "from_entity": claim.from_entity.name,
        "to_entity": claim.to_entity.name,
        "relation": claim.relation_label or "",
        "theme": claim.theme_label,
        "date": date_value,
        "body": body,
    }


def ai_summary_schema() -> dict:
    """Match categorize.py: type=json wrapper, no minItems/maxItems."""
    return {
        "type": "json",
        "json_schema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "bullets": {
                    "type": "array",
                    "description": (
                        "Three to five concise editorial bullets. Synthesize only "
                        "from the provided claim lines. Never invent facts."
                    ),
                    "items": {"type": "string"},
                }
            },
            "required": ["bullets"],
        },
    }


def claim_line_for_ai(claim: ClaimRow) -> str:
    """One compact claim line for the Task prompt."""
    summary = claim_summary_for_ai(claim)
    return (
        f"- [{summary['theme']}] {summary['from_entity']} -> "
        f"{summary['relation']} -> {summary['to_entity']} "
        f"({summary['date']}): {summary['body']}"
    )


def build_ai_task_body(claims: list[ClaimRow] | tuple[ClaimRow, ...]) -> dict:
    header = (
        "You are writing the 'What matters this week' section of the EU-DLT "
        "editorial digest. Synthesize 3 to 5 concise bullets strictly from the "
        "provided claim summaries. Do not search the web. Do not invent facts. "
        "Do not mention these instructions. Return JSON only.\n\nClaims:\n"
    )
    lines: list[str] = []
    used = len(header)
    for claim in claims:
        line = claim_line_for_ai(claim)
        # Keep at least one claim line even if a single line is large.
        if lines and used + len(line) + 1 > AI_INPUT_MAX_CHARS:
            break
        if not lines and used + len(line) > AI_INPUT_MAX_CHARS:
            line = line[: max(0, AI_INPUT_MAX_CHARS - used - 3)].rstrip() + "..."
        lines.append(line)
        used += len(line) + 1
    prompt = header + "\n".join(lines)
    if len(prompt) > AI_INPUT_MAX_CHARS:
        prompt = prompt[:AI_INPUT_MAX_CHARS]
    return {
        "processor": PROCESSOR_BASE,
        "input": prompt,
        "task_spec": {"output_schema": ai_summary_schema()},
    }


def _default_exchange(request: urllib.request.Request, timeout: float) -> HttpResponse:
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return HttpResponse(int(response.status), response.read())
    except urllib.error.HTTPError as error:
        return HttpResponse(error.code, error.read())
    except urllib.error.URLError as error:
        raise DigestError("task-network") from error


def _parallel_error_text(response: HttpResponse) -> str:
    """Status + redacted Parallel error message. Never includes API keys."""
    prefix = f"task-http-{response.status}"
    try:
        payload = json.loads(response.body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return prefix
    if not isinstance(payload, dict):
        return prefix
    err = payload.get("error")
    if isinstance(err, dict) and isinstance(err.get("message"), str) and err["message"].strip():
        detail = _redact(err["message"].strip())[:PARALLEL_ERROR_DETAIL_LIMIT]
        return f"{prefix}:{detail}"
    # Some Parallel responses put a string detail / message at the top level.
    for key in ("message", "detail"):
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            detail = _redact(value.strip())[:PARALLEL_ERROR_DETAIL_LIMIT]
            return f"{prefix}:{detail}"
    return prefix


def fetch_ai_bullets(
    claims: list[ClaimRow] | tuple[ClaimRow, ...],
    *,
    skip_ai: bool = False,
    api_key: str | None = None,
    exchange: HttpExchange | None = None,
) -> tuple[tuple[str, ...], str | None]:
    """Return (bullets, skip_reason). skip_reason is set when AI is omitted."""
    if skip_ai:
        return (), "skip-ai"
    if not claims:
        return (), "no-claims"
    key = api_key if api_key is not None else (os.environ.get("PARALLEL_API_KEY") or "")
    if key.strip() == "":
        return (), "missing-PARALLEL_API_KEY"
    sender = exchange or _default_exchange
    try:
        created = _send_parallel(
            "POST",
            CREATE_URL,
            build_ai_task_body(claims),
            60,
            key=key,
            exchange=sender,
        )
        if created.status not in (200, 202):
            raise DigestError(_parallel_error_text(created))
        payload = json.loads(created.body.decode("utf-8"))
        if not isinstance(payload, dict):
            raise DigestError("task-output")
        if payload.get("processor") != PROCESSOR_BASE:
            raise DigestError("processor-refused")
        run_id = payload.get("run_id")
        if not isinstance(run_id, str) or RUN_ID_RE.fullmatch(run_id) is None:
            raise DigestError("task-run-id")
        result_url = (
            f"{API_ORIGIN}/v1/tasks/runs/{run_id}/result?timeout={RESULT_TIMEOUT_SECONDS}"
        )
        result: HttpResponse | None = None
        for _attempt in range(RESULT_ATTEMPTS):
            result = _send_parallel(
                "GET", result_url, None, RESULT_TIMEOUT_SECONDS + 30, key=key, exchange=sender
            )
            if result.status != 408:
                break
        if result is None or result.status == 408:
            raise DigestError("task-timeout")
        if result.status != 200:
            raise DigestError(_parallel_error_text(result))
        body = json.loads(result.body.decode("utf-8"))
        if not isinstance(body, dict):
            raise DigestError("task-output")
        output = body.get("output")
        if not isinstance(output, dict) or output.get("type") != "json":
            raise DigestError("task-output")
        content = output.get("content")
        if not isinstance(content, dict):
            raise DigestError("task-output")
        bullets_raw = content.get("bullets")
        if not isinstance(bullets_raw, list):
            raise DigestError("task-bullets")
        bullets: list[str] = []
        for item in bullets_raw:
            if isinstance(item, str) and item.strip():
                bullets.append(" ".join(item.split()))
        if len(bullets) < 3:
            raise DigestError("task-bullets-short")
        return tuple(bullets[:5]), None
    except (DigestError, UnicodeDecodeError, json.JSONDecodeError, TimeoutError, OSError) as error:
        reason = str(error) if str(error) else "task-failed"
        return (), _redact(reason)[: 40 + PARALLEL_ERROR_DETAIL_LIMIT]


def _send_parallel(
    method: str,
    url: str,
    body: dict | None,
    timeout: float,
    *,
    key: str,
    exchange: HttpExchange,
) -> HttpResponse:
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname != "api.parallel.ai":
        raise DigestError("task-url")
    data = None
    if body is not None:
        encoded = json.dumps(body, ensure_ascii=True).encode("utf-8")
        if key.encode("utf-8") in encoded:
            raise DigestError("refusing to send the API key in the body")
        data = encoded
    if key in url:
        raise DigestError("refusing to send the API key in the URL")
    request = urllib.request.Request(url, data=data, method=method)
    request.add_header("User-Agent", DIGEST_USER_AGENT)
    request.add_header("Accept", "application/json")
    request.add_header("content-type", "application/json")
    request.add_header("x-api-key", key)
    return exchange(request, timeout)


def _escape(value: object) -> str:
    return html.escape("" if value is None else str(value), quote=True)


def _trim_body(body: str | None, limit: int = BODY_EXCERPT_LIMIT) -> str:
    text = " ".join((body or "").split())
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 3)].rstrip() + "..."


def _source_link_label(source: SourceBrief | None) -> str:
    if source is None:
        return "Source"
    publisher = (source.publisher or "").strip()
    pub_date = (source.publication_date or "").strip()
    if publisher and pub_date:
        return f"{publisher} · {pub_date}"
    if publisher:
        return publisher
    if pub_date:
        return pub_date
    title = (source.title or "").strip()
    return title or "Source"


def _claim_headline(claim: ClaimRow) -> str:
    relation = (claim.relation_label or "related to").strip() or "related to"
    return f"{claim.from_entity.name} → {relation} → {claim.to_entity.name}"


def render_plain_text(payload: DigestPayload) -> str:
    lines: list[str] = [
        "EU-DLT Weekly Digest",
        f"Window: {payload.window_start.isoformat()} → {payload.window_end.isoformat()}",
        f"Mode: {payload.mode}",
        "",
    ]
    if payload.ai_bullets:
        lines.append("What matters this week")
        for bullet in payload.ai_bullets:
            lines.append(f"- {bullet}")
        lines.append("")
    health = payload.health
    lines.extend(
        [
            "Run Health",
            (
                f"completed={health.runs_completed} errored={health.runs_errored} "
                f"inserted={health.inserted_sources} claims={health.new_claims} "
                f"excluded_undated_or_old={health.claims_excluded_date} "
                f"deduped={health.deduped} held={health.held}"
            ),
        ]
    )
    for err in health.errors:
        lines.append(f"error: {err}")
    lines.append("")
    if not payload.theme_groups:
        lines.append("No new claims in this window.")
    else:
        lines.append("New Claims by Theme")
        for group in payload.theme_groups:
            lines.append(f"\n{group.label} ({group.count})")
            for claim in group.claims:
                lines.append(f"  {_claim_headline(claim)}")
                excerpt = _trim_body(claim.body)
                if excerpt:
                    lines.append(f"    {excerpt}")
                source = claim.primary_source
                url = safe_http_url(source.url if source else None)
                label = _source_link_label(source)
                if url:
                    lines.append(f"    {label}: {url}")
                else:
                    lines.append(f"    {label}")
                if payload.mode == "editorial" and claim.triage:
                    lines.append(f"    triage: {', '.join(claim.triage)}")
                    lines.append(f"    review: {SITE_ORIGIN}/drafts/{claim.id}")
                elif payload.mode == "public" and claim.from_entity.id:
                    lines.append(f"    entity: {SITE_ORIGIN}/entity/{claim.from_entity.id}")
    lines.append("")
    if payload.mode == "editorial":
        lines.append(
            f"Open drafts backlog: {payload.draft_backlog} — {SITE_ORIGIN}/drafts"
        )
    else:
        lines.append(SITE_ORIGIN)
    return "\n".join(lines) + "\n"


def render_html(payload: DigestPayload) -> str:
    health = payload.health
    badge = "Editorial" if payload.mode == "editorial" else "Public"
    window = (
        f"{_escape(payload.window_start.isoformat())} → "
        f"{_escape(payload.window_end.isoformat())}"
    )
    parts: list[str] = [
        "<!DOCTYPE html>",
        '<html lang="en"><head><meta charset="utf-8">',
        "<title>EU-DLT Weekly Digest</title></head>",
        '<body style="margin:0;padding:0;background:#f4f6f8;'
        "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;"
        'color:#1a1a1a;">',
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        'style="background:#f4f6f8;padding:24px 12px;">',
        "<tr><td align=\"center\">",
        '<table role="presentation" width="640" cellpadding="0" cellspacing="0" '
        'style="max-width:640px;width:100%;background:#ffffff;border-radius:8px;'
        'overflow:hidden;border:1px solid #e5e7eb;">',
        # Header
        '<tr><td style="padding:28px 28px 20px;background:#0f172a;color:#f8fafc;">',
        '<div style="font-size:22px;font-weight:700;letter-spacing:-0.02em;">'
        "EU-DLT Weekly Digest</div>",
        f'<div style="margin-top:8px;font-size:13px;color:#cbd5e1;">{window}</div>',
        f'<div style="display:inline-block;margin-top:12px;padding:4px 10px;'
        f"border-radius:999px;background:#1e293b;color:#e2e8f0;font-size:12px;"
        f'font-weight:600;">{_escape(badge)}</div>',
        "</td></tr>",
    ]

    if payload.ai_bullets:
        parts.append('<tr><td style="padding:24px 28px 8px;">')
        parts.append(
            '<div style="font-size:16px;font-weight:700;margin-bottom:12px;">'
            "What matters this week</div>"
        )
        parts.append('<ul style="margin:0;padding-left:20px;color:#334155;line-height:1.5;">')
        for bullet in payload.ai_bullets:
            parts.append(f"<li style=\"margin-bottom:8px;\">{_escape(bullet)}</li>")
        parts.append("</ul></td></tr>")

    # Run health
    parts.append('<tr><td style="padding:20px 28px;">')
    parts.append(
        '<div style="font-size:16px;font-weight:700;margin-bottom:12px;">Run Health</div>'
    )
    parts.append(
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        'style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;">'
        "<tr>"
    )
    for label, value in (
        ("Completed", health.runs_completed),
        ("Errored", health.runs_errored),
        ("Inserted", health.inserted_sources),
        ("Claims", health.new_claims),
        ("Excluded", health.claims_excluded_date),
        ("Deduped", health.deduped),
        ("Held", health.held),
    ):
        parts.append(
            '<td style="padding:12px 8px;text-align:center;font-size:12px;color:#64748b;">'
            f'<div style="font-size:18px;font-weight:700;color:#0f172a;">{value}</div>'
            f"{_escape(label)}</td>"
        )
    parts.append("</tr></table>")
    if health.errors:
        parts.append(
            '<div style="margin-top:12px;font-size:12px;color:#b91c1c;line-height:1.4;">'
        )
        for err in health.errors:
            parts.append(f"<div>{_escape(err)}</div>")
        parts.append("</div>")
    parts.append("</td></tr>")

    # Claims by theme
    parts.append('<tr><td style="padding:8px 28px 24px;">')
    parts.append(
        '<div style="font-size:16px;font-weight:700;margin-bottom:16px;">'
        "New Claims by Theme</div>"
    )
    if not payload.theme_groups:
        parts.append(
            '<div style="color:#64748b;font-size:14px;">No new claims in this window.</div>'
        )
    else:
        for group in payload.theme_groups:
            parts.append(
                '<div style="margin:0 0 18px;">'
                '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">'
                f'<span style="font-size:14px;font-weight:700;">{_escape(group.label)}</span>'
                f'<span style="display:inline-block;padding:2px 8px;border-radius:999px;'
                f"background:#e2e8f0;color:#334155;font-size:11px;font-weight:700;\">"
                f"{group.count}</span></div>"
            )
            for claim in group.claims:
                parts.append(_render_claim_card_html(claim, payload.mode))
            parts.append("</div>")
    parts.append("</td></tr>")

    # Footer
    parts.append(
        '<tr><td style="padding:18px 28px 28px;border-top:1px solid #e5e7eb;'
        'font-size:13px;color:#64748b;">'
    )
    if payload.mode == "editorial":
        parts.append(
            f'Open draft backlog: <strong>{payload.draft_backlog}</strong> · '
            f'<a href="{SITE_ORIGIN}/drafts" style="color:#1d4ed8;text-decoration:none;">'
            f"Review drafts →</a>"
        )
    else:
        parts.append(
            f'<a href="{SITE_ORIGIN}" style="color:#1d4ed8;text-decoration:none;">'
            f"{SITE_ORIGIN}</a>"
        )
    parts.append("</td></tr>")
    parts.append("</table></td></tr></table></body></html>")
    return "".join(parts)


def _render_claim_card_html(claim: ClaimRow, mode: str) -> str:
    headline = _escape(_claim_headline(claim))
    excerpt = _escape(_trim_body(claim.body))
    source = claim.primary_source
    url = safe_http_url(source.url if source else None)
    label = _escape(_source_link_label(source))
    parts = [
        '<div style="border:1px solid #e5e7eb;border-radius:6px;padding:14px 16px;'
        'margin-bottom:10px;background:#ffffff;">',
        f'<div style="font-size:14px;font-weight:700;line-height:1.35;">{headline}</div>',
    ]
    if excerpt:
        parts.append(
            f'<div style="margin-top:8px;font-size:13px;color:#475569;line-height:1.45;">'
            f"{excerpt}</div>"
        )
    if url:
        parts.append(
            f'<div style="margin-top:8px;font-size:12px;">'
            f'<a href="{_escape(url)}" style="color:#1d4ed8;text-decoration:none;">'
            f"{label}</a></div>"
        )
    else:
        parts.append(
            f'<div style="margin-top:8px;font-size:12px;color:#64748b;">{label}</div>'
        )
    if mode == "editorial":
        if claim.triage:
            pills = "".join(
                f'<span style="display:inline-block;margin:8px 6px 0 0;padding:2px 8px;'
                f"border-radius:999px;background:#fef3c7;color:#92400e;font-size:11px;"
                f'font-weight:600;">{_escape(flag)}</span>'
                for flag in claim.triage
            )
            parts.append(f"<div>{pills}</div>")
        parts.append(
            f'<div style="margin-top:10px;font-size:12px;">'
            f'<a href="{SITE_ORIGIN}/drafts/{_escape(claim.id)}" '
            f'style="color:#1d4ed8;text-decoration:none;font-weight:600;">'
            f"Review draft →</a></div>"
        )
    elif claim.from_entity.id:
        parts.append(
            f'<div style="margin-top:10px;font-size:12px;">'
            f'<a href="{SITE_ORIGIN}/entity/{_escape(claim.from_entity.id)}" '
            f'style="color:#1d4ed8;text-decoration:none;">View entity →</a></div>'
        )
    parts.append("</div>")
    return "".join(parts)


def parse_recipients(raw: str) -> list[str]:
    recipients = [part.strip() for part in raw.split(",") if part.strip()]
    if not recipients:
        raise DigestError("DIGEST_TO_EMAIL has no recipients")
    return recipients


def build_resend_payload(
    *,
    from_email: str,
    to_emails: list[str],
    subject: str,
    html_body: str,
    text_body: str,
) -> dict:
    return {
        "from": from_email,
        "to": to_emails,
        "subject": subject,
        "html": html_body,
        "text": text_body,
    }


def _resend_error_text(response: HttpResponse, *, api_key: str = "") -> str:
    """Status + redacted Resend/Cloudflare detail. Never includes API keys or emails."""
    prefix = f"resend-http-{response.status}"
    try:
        raw = response.body.decode("utf-8", errors="replace")
    except Exception:
        return prefix
    detail = ""
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        payload = None
    if isinstance(payload, dict):
        bits: list[str] = []
        name = payload.get("name")
        message = payload.get("message")
        status_code = payload.get("statusCode")
        if isinstance(name, str) and name.strip():
            bits.append(name.strip())
        if isinstance(message, str) and message.strip():
            bits.append(message.strip())
        if status_code is not None and str(status_code).strip():
            bits.append(f"statusCode={status_code}")
        detail = " | ".join(bits)
    if not detail:
        detail = " ".join(raw.split())
    if not detail:
        return prefix
    if api_key:
        detail = detail.replace(api_key, "[redacted]")
    detail = _redact(detail)[:RESEND_ERROR_DETAIL_LIMIT]
    return f"{prefix}:{detail}"


def send_resend_email(
    payload: dict,
    *,
    api_key: str | None = None,
    exchange: HttpExchange | None = None,
) -> None:
    key = api_key if api_key is not None else _require_env("RESEND_API_KEY")
    if key.strip() == "":
        raise DigestError("RESEND_API_KEY is not set")
    encoded = json.dumps(payload, ensure_ascii=True).encode("utf-8")
    if key.encode("utf-8") in encoded:
        raise DigestError("refusing to send the API key in the body")
    request = urllib.request.Request(RESEND_URL, data=encoded, method="POST")
    # Explicit UA: Cloudflare blocks Python-urllib/* with HTTP 403 / error 1010.
    request.add_header("User-Agent", DIGEST_USER_AGENT)
    request.add_header("Accept", "application/json")
    request.add_header("content-type", "application/json")
    request.add_header("authorization", f"Bearer {key}")
    sender = exchange or _default_exchange
    response = sender(request, 60)
    if response.status not in (200, 201):
        raise DigestError(_resend_error_text(response, api_key=key))


def attach_ai_summary(
    payload: DigestPayload,
    *,
    skip_ai: bool = False,
    api_key: str | None = None,
    exchange: HttpExchange | None = None,
) -> DigestPayload:
    bullets, reason = fetch_ai_bullets(
        payload.claims, skip_ai=skip_ai, api_key=api_key, exchange=exchange
    )
    return DigestPayload(
        mode=payload.mode,
        days=payload.days,
        window_start=payload.window_start,
        window_end=payload.window_end,
        runs=payload.runs,
        claims=payload.claims,
        theme_groups=payload.theme_groups,
        draft_backlog=payload.draft_backlog,
        ai_bullets=bullets,
        ai_skipped_reason=reason,
        claims_excluded_date=payload.claims_excluded_date,
    )


def ai_status_label(payload: DigestPayload) -> str:
    if payload.ai_skipped_reason:
        return f"omitted:{payload.ai_skipped_reason}"
    if payload.ai_bullets:
        return f"ok:{len(payload.ai_bullets)}"
    return "ok:0"


def format_aggregate_summary(
    payload: DigestPayload,
    *,
    subject: str,
    dry_run: bool,
    sent: bool,
) -> str:
    """Stdout / Actions summary: counts and status only. No draft bodies."""
    return "\n".join(
        [
            f"mode={payload.mode}",
            f"days={payload.days}",
            f"window={payload.window_start.isoformat()}..{payload.window_end.isoformat()}",
            f"claims_included={len(payload.claims)}",
            f"claims_excluded_date={payload.claims_excluded_date}",
            f"themes={len(payload.theme_groups)}",
            f"runs={len(payload.runs)}",
            f"ai_status={ai_status_label(payload)}",
            f"subject={subject}",
            f"dry_run={'true' if dry_run else 'false'}",
            f"sent={'true' if sent else 'false'}",
        ]
    )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Send the EU-DLT weekly digest email.")
    parser.add_argument("--days", type=int, default=DEFAULT_DAYS, help="Lookback window in days")
    parser.add_argument(
        "--mode",
        choices=("editorial", "public"),
        default="editorial",
        help="editorial drafts (default) or public approved claims",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Render only; do not call Resend",
    )
    parser.add_argument(
        "--skip-ai",
        action="store_true",
        help="Skip the Parallel AI summary block",
    )
    parser.add_argument(
        "--preview-html",
        default="",
        help="Write HTML preview to this path (useful with --dry-run)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.days < 1:
        print("days must be a positive integer", file=sys.stderr)
        return 2
    try:
        config = load_theme_config()
    except ThemeConfigError as error:
        print(_redact(str(error)), file=sys.stderr)
        return 2

    database_url = _require_env("INGEST_DATABASE_URL")
    assert_ingest_role(database_url)
    payload = load_digest_data(
        database_url, days=args.days, mode=args.mode, config=config
    )
    payload = attach_ai_summary(payload, skip_ai=args.skip_ai)
    if payload.ai_skipped_reason:
        print(
            f"warning: AI summary omitted ({payload.ai_skipped_reason})",
            file=sys.stderr,
        )

    subject = digest_subject(
        len(payload.claims), len(payload.theme_groups), payload.window_end
    )
    html_body = render_html(payload)
    text_body = render_plain_text(payload)

    # Local-only HTML preview. Never print its contents to stdout/stderr —
    # public Actions logs must not contain draft claim bodies.
    if args.preview_html:
        Path(args.preview_html).write_text(html_body, encoding="utf-8")

    if args.dry_run:
        print(
            format_aggregate_summary(
                payload, subject=subject, dry_run=True, sent=False
            )
        )
        return 0

    from_email = _require_env("DIGEST_FROM_EMAIL")
    to_emails = parse_recipients(_require_env("DIGEST_TO_EMAIL"))
    resend_payload = build_resend_payload(
        from_email=from_email,
        to_emails=to_emails,
        subject=subject,
        html_body=html_body,
        text_body=text_body,
    )
    send_resend_email(resend_payload)
    print(
        format_aggregate_summary(
            payload, subject=subject, dry_run=False, sent=True
        )
    )
    print(f"recipients={len(to_emails)}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except DigestError as error:
        print(_redact(str(error)), file=sys.stderr)
        raise SystemExit(1) from None
    except RuntimeError as error:
        print(_redact(str(error)), file=sys.stderr)
        raise SystemExit(1) from None
