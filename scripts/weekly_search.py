#!/usr/bin/env python3
"""Weekly Parallel Search for DLT Finance.

Enabled themes from scripts/theme_queries.json, Monday 06:00 UTC, from GitHub
Actions. Each theme's searches are merged into one map_query call, so the job
writes one ingest_runs row per theme (query_name is the theme slug). Each hit
that passes the theme's domain and path rules becomes a draft source, or a
draft_hits row when it is a duplicate, held, or dropped. Search does not
approve a row and does not set last_verified_at.

After those writes, categorization drafts 1 to 3 claims for each English source
the weekly search inserted that does not already have a draft claim. The
processor is base, then core only when the base draft is missing a required
field. The drafts are not approved and last_verified_at is not set. A re-run
does not insert another set for the same source.

An empty result is recorded as outcome empty. It is not verification.

A non-English hit is attached to the stored English source. When that English
URL is not stored yet, the hit is held and no source row is inserted.

max_new_sources_per_query is a per theme per run cap. One map_query covers a
theme's merged searches. The JSON key name is unchanged. The job stops
starting new themes after JOB_DEADLINE_SECONDS so categorization and the
spend printout still fit in the 90-minute workflow. A theme skipped for the
deadline gets no ingest_runs row, and its watermark stays.

The Parallel API key is read from PARALLEL_API_KEY. parallel-cli reads that
variable itself. It is never placed on a command line. The database password
is read from INGEST_DATABASE_URL and handed to libpq through the environment.
The session then switches to the ingest role and stops if it cannot.

    INGEST_DATABASE_URL=postgres://... PARALLEL_API_KEY=... python3 scripts/weekly_search.py
"""

from __future__ import annotations

import http.client
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
import uuid
from collections.abc import Callable
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from categorize import (
    SourceRow,
    TaskHttpClient,
    apply_drafts,
    cli_task_accepts_json_schema,
    entities_from_rows,
    load_candidates_sql,
    probe_task_help,
)
from fetch_m1_sources import FetchFailure, _psql_env
from search_mapper import (
    DATE_RE,
    ExistingLanguage,
    ExistingSource,
    FetchResult,
    QueryPlan,
    QuerySpec,
    FETCH_RETRY_HOLD_MAX_DAYS,
    build_search_argv,
    cap_held,
    cli_after_date,
    fetch_retry_held,
    map_query,
    merge_outputs,
    read_output,
    render_sql,
    run_after_date,
    search_spec,
    stored_after_date,
)
from theme_config import (
    SPEND_GUARD_ERROR,
    ThemeConfigError,
    ThemeSpec,
    assert_monday_batches_cover_catalog,
    estimate_spend_usd,
    load_theme_config,
    monday_batch_theme_slugs,
    month_search_calls,
    spend_printout,
    themes_blocked_by_spend,
)
from weekly_page_fetch import (
    BACKOFF_SECONDS,
    HOST_PACE_MAX_SECONDS,
    HOST_PACE_MIN_SECONDS,
    MAX_FETCH_RETRIES,
    PER_URL_WAIT_CAP_SECONDS,
    RETRY_AFTER_CAP_SECONDS,
    WeeklyPageFetcher,
)

# Leave time before the 90-minute workflow ends for categorization
# and the spend printout. A theme not started by then is skipped.
JOB_DEADLINE_SECONDS = 50 * 60
CATEGORIZE_DEADLINE_SECONDS = 75 * 60
SEARCH_TIMEOUT_SECONDS = 180
FETCH_TIMEOUT_SECONDS = 30
FETCH_UA = "eu-dlt-weekly/1.0"
# A dry run keeps the count keys so readers of the report keep working; this
# note says the counts are planned, not written.
DRY_RUN_COUNTS_NOTE = (
    "dry run: nothing was written; inserted_count, deduped_count, held_count "
    "and dropped_count are what the run would do"
)
_SEARCH_RETRY_DELAY_SECONDS = (5, 20)
_SEARCH_RETRY_PATTERN = re.compile(
    r"timed out|timeout|429|5\d\d|temporar|rate limit|connection",
    re.IGNORECASE,
)
HELP_FLAGS = (
    "--include-domains",
    "--after-date",
    "--json",
    "--max-results",
    "--excerpt-max-chars-total",
    "-q",
    "-o",
)


def psql_argv() -> list[str]:
    """psql with no connection string and no password on the command line."""
    return ["psql", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A"]


def _monotonic() -> float:
    """Clock for the job deadline. Tests replace this."""
    return time.monotonic()


def _stamp(moment: datetime | None = None) -> str:
    current = moment or datetime.now(timezone.utc)
    return current.astimezone(timezone.utc).isoformat()


def _redact(text: str) -> str:
    key = os.environ.get("PARALLEL_API_KEY") or ""
    if key:
        text = text.replace(key, "[redacted]")
    database_url = os.environ.get("INGEST_DATABASE_URL") or ""
    if database_url:
        text = text.replace(database_url, "[redacted]")
    return re.sub(r"://[^/\s]+@", "://[redacted]@", text)


def _require_env(name: str) -> str:
    value = os.environ.get(name) or ""
    if value.strip() == "":
        raise SystemExit(f"{name} is not set")
    return value


def _weekly_dry_run() -> bool:
    value = (os.environ.get("WEEKLY_DRY_RUN") or "").strip().casefold()
    return value in {"1", "true", "yes", "on"}


def _unknown_theme_message(error: ThemeConfigError) -> str:
    message = str(error)
    if message.startswith("unknown theme slug"):
        return message
    return message


def _run_psql(database_url: str, sql: str) -> str:
    """Run psql. A pooler host with no ?sslmode= gets PGSSLMODE=require."""
    try:
        env = _psql_env(database_url)
    except FetchFailure as error:
        raise RuntimeError(error.reason) from None
    env.pop("INGEST_DATABASE_URL", None)
    env.pop("PARALLEL_API_KEY", None)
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


def _assert_ingest_role(database_url: str) -> None:
    output = _run_psql(
        database_url,
        "begin;\nset local role ingest;\nselect current_user;\ncommit;\n",
    )
    rows = [line.strip() for line in output.splitlines() if line.strip() and line.strip() != "SET"]
    if rows != ["ingest"]:
        raise SystemExit("database session could not switch to the ingest role")


def _assert_cli_help() -> None:
    completed = subprocess.run(
        ["parallel-cli", "search", "--help"],
        capture_output=True,
        text=True,
        check=False,
    )
    help_text = completed.stdout + completed.stderr
    missing = [flag for flag in HELP_FLAGS if flag not in help_text]
    if completed.returncode != 0 or missing:
        raise SystemExit("parallel-cli search --help does not match the weekly search command")


def _assert_authenticated() -> None:
    completed = subprocess.run(
        ["parallel-cli", "auth", "--json"],
        capture_output=True,
        text=True,
        check=False,
    )
    try:
        payload = json.loads(completed.stdout)
    except json.JSONDecodeError as error:
        raise SystemExit("parallel-cli auth did not return JSON") from error
    authenticated = payload.get("authenticated")
    method = payload.get("method")
    if authenticated is not True or method != "environment":
        raise SystemExit("parallel-cli auth is not using PARALLEL_API_KEY")
    print("authenticated=true")
    print("method=environment")


def watermark_sql(names: tuple[str, ...]) -> str:
    """Latest ok/empty after_date across a theme slug and its legacy names.

    No rows are rewritten. The greatest after_date wins, then the latest start.
    """
    if not names:
        raise ValueError("query")
    listed = ", ".join(_sql_name(name) for name in names)
    return f"""
begin;
set local role ingest;
select json_build_object(
  'after_date', (
    select after_date::text
    from ingest_runs
    where query_name in ({listed})
      and outcome in ('ok', 'empty')
    order by after_date desc nulls last, started_at desc
    limit 1
  ),
  'sources', coalesce((
    select json_agg(json_build_object(
      'id', id::text,
      'url', url,
      'url_normalized', url_normalized,
      'celex', celex,
      'content_hash', content_hash,
      'review_status', review_status::text
    ))
    from sources
    where review_status <> 'rejected'
  ), '[]'::json),
  'languages', coalesce((
    select json_agg(json_build_object(
      'id', p.id::text,
      'source_id', p.source_id::text,
      'language_code', p.language_code,
      'url', p.url,
      'url_normalized', p.url_normalized,
      'content_hash', p.content_hash,
      'title', p.title
    ))
    from source_language_pages p
    join sources s on s.id = p.source_id
    where s.review_status <> 'rejected'
  ), '[]'::json)
);
commit;
"""


def month_activity_sql(names: tuple[str, ...]) -> str:
    """Count this calendar month's theme runs and inserted sources.

    theme_runs is a row count. Callers turn it into Search calls with
    month_search_calls, which multiplies by three. One row is not one call.
    inserted approximates past Task base calls. Past Task core calls are read
    from ingest_runs.task_core_calls when that column exists. to_jsonb keeps
    the sum at zero before the migration is applied. Rows with error
    spend-guard, and setup errors that never called search (exit_code is
    null), are left out. The proxy is approximate.
    """
    if not names:
        raise ValueError("query")
    listed = ", ".join(_sql_name(name) for name in names)
    window = (
        "started_at >= date_trunc('month', timezone('utc', now())) "
        "and started_at < date_trunc('month', timezone('utc', now())) + interval '1 month'"
    )
    return f"""
begin;
set local role ingest;
select json_build_object(
  'theme_runs', (
    select count(*)::int
    from ingest_runs
    where query_name in ({listed})
      and {window}
      and coalesce(error, '') <> '{SPEND_GUARD_ERROR}'
      and (
        outcome in ('ok', 'empty')
        or exit_code is not null
      )
  ),
  'inserted', (
    select coalesce(sum(inserted_count), 0)::int
    from ingest_runs
    where query_name in ({listed})
      and {window}
      and outcome in ('ok', 'empty')
  ),
  'task_core_calls', (
    select coalesce(sum(nullif(to_jsonb(ingest_runs)->>'task_core_calls','')::int),0)
    from ingest_runs
    where query_name in ({listed})
      and {window}
      and outcome in ('ok', 'empty')
  )
);
commit;
"""


def _load_state(
    database_url: str, query_name: str
) -> tuple[str | None, list[ExistingSource], list[ExistingLanguage]]:
    theme = load_theme_config().theme_for(query_name)
    if theme is None:
        raise ValueError("query")
    raw = _run_psql(database_url, watermark_sql(theme.watermark_names())).strip()
    payload = json.loads(raw)
    sources = []
    for row in payload["sources"]:
        sources.append(
            ExistingSource(
                id=row["id"],
                url=row["url"],
                url_normalized=row["url_normalized"],
                celex=row["celex"],
                content_hash=row["content_hash"],
                review_status=row["review_status"],
            )
        )
    languages = []
    for row in payload["languages"]:
        languages.append(
            ExistingLanguage(
                id=row["id"],
                source_id=row["source_id"],
                language_code=row["language_code"],
                url=row["url"],
                url_normalized=row["url_normalized"],
                content_hash=row["content_hash"],
                title=row["title"],
            )
        )
    after = payload["after_date"]
    if after is not None and not DATE_RE.fullmatch(after):
        raise RuntimeError("watermark-date")
    return after, sources, languages


def _sql_name(query_name: str) -> str:
    return "'" + query_name.replace("'", "''") + "'"


def _log_fetch_error(url: str, reason: str) -> None:
    host = urllib.parse.urlparse(url).hostname or "unknown"
    print(f"fetch-error host={host} reason={reason}", file=sys.stderr)


_PAGE_FETCHER: WeeklyPageFetcher | None = None


def _fetch_page(url: str) -> FetchResult:
    fetcher = _PAGE_FETCHER
    if fetcher is None:
        raise RuntimeError("weekly-fetch-not-initialized")
    try:
        result = fetcher.fetch(url)
    except (OSError, http.client.HTTPException) as error:
        _log_fetch_error(url, repr(error))
        return FetchResult(ok=False, error="fetch-error")
    if not result.ok:
        _log_fetch_error(url, result.error or "fetch-error")
    return result


def _cli_error_text(stdout: str, stderr: str) -> str:
    for blob in (stderr, stdout):
        text = blob.strip()
        if text == "":
            continue
        try:
            payload = json.loads(text)
        except json.JSONDecodeError:
            return _redact(text)[:500]
        if isinstance(payload, dict):
            err = payload.get("error")
            if isinstance(err, dict) and isinstance(err.get("message"), str) and err["message"].strip():
                return _redact(err["message"].strip())[:500]
            if isinstance(err, str) and err.strip():
                return _redact(err.strip())[:500]
        return _redact(text)[:500]
    return ""


def _search_attempt_retryable(code: int, message: str) -> bool:
    if code == 5 and message == "timeout":
        return True
    return bool(_SEARCH_RETRY_PATTERN.search(message))


def _run_search_once(
    spec: QuerySpec,
    after_date,
    out_path: Path,
    *,
    run: Callable[..., subprocess.CompletedProcess[str]] | None = None,
) -> tuple[int, str]:
    runner = subprocess.run if run is None else run
    argv = build_search_argv(spec, after_date, str(out_path))
    secret = os.environ.get("PARALLEL_API_KEY") or ""
    if secret and any(secret in part for part in argv):
        raise SystemExit("refusing to pass PARALLEL_API_KEY on the command line")
    if out_path.exists():
        raise SystemExit("refusing to reuse a search output path")
    child_env = os.environ.copy()
    child_env.pop("INGEST_DATABASE_URL", None)
    try:
        completed = runner(
            argv,
            capture_output=True,
            text=True,
            timeout=SEARCH_TIMEOUT_SECONDS,
            check=False,
            env=child_env,
        )
    except subprocess.TimeoutExpired:
        return 5, "timeout"
    message = ""
    if completed.returncode != 0:
        message = _cli_error_text(completed.stdout, completed.stderr) or f"exit {completed.returncode}"
    return completed.returncode, message


def _search_attempt_path(out_path: Path, attempt_index: int) -> Path:
    return out_path.parent / f"{out_path.name}.attempt{attempt_index}"


def _unlink_attempt(path: Path) -> None:
    try:
        path.unlink()
    except OSError:
        pass


def _run_search(
    spec: QuerySpec,
    after_date,
    out_path: Path,
    *,
    sleep: Callable[[float], None] = time.sleep,
    run: Callable[..., subprocess.CompletedProcess[str]] | None = None,
) -> tuple[int, str, int, Path | None]:
    """Returns exit code, CLI message, attempt count, and the output path on success."""
    attempts = 0
    code = 1
    message = ""
    failed_paths: list[Path] = []
    for index in range(3):
        attempts += 1
        attempt_path = _search_attempt_path(out_path, index)
        _unlink_attempt(attempt_path)
        try:
            code, message = _run_search_once(spec, after_date, attempt_path, run=run)
        except SystemExit as error:
            for leftover in failed_paths:
                _unlink_attempt(leftover)
            _unlink_attempt(attempt_path)
            return 1, str(error) or "search-aborted", attempts, None
        if code == 0:
            for leftover in failed_paths:
                _unlink_attempt(leftover)
            return code, message, attempts, attempt_path
        failed_paths.append(attempt_path)
        if index == 2 or not _search_attempt_retryable(code, message):
            for leftover in failed_paths:
                _unlink_attempt(leftover)
            return code, message, attempts, None
        sleep(_SEARCH_RETRY_DELAY_SECONDS[index])
    for leftover in failed_paths:
        _unlink_attempt(leftover)
    return code, message, attempts, None


def _write_plan(
    database_url: str,
    plan: QueryPlan,
    *,
    run_id: str,
    started_at: str,
    finished_at: str,
    after_date,
    exit_code: int | None,
) -> None:
    sql = render_sql(
        plan,
        run_id=run_id,
        started_at=started_at,
        finished_at=finished_at,
        after_date=after_date,
        exit_code=exit_code,
    )
    _run_psql(database_url, sql)


def _error_plan(query_name: str, message: str, exit_code: int | None, warnings=None) -> QueryPlan:
    return QueryPlan(
        query_name=query_name,
        outcome="error",
        error=message[:500],
        warnings=warnings,
        result_count=None,
        exit_code=exit_code,
        hits=(),
        inserts=(),
        updates=(),
    )


def spend_guard_plan(query_name: str) -> QueryPlan:
    """The ingest_runs error row written when the monthly cap would be exceeded."""
    return _error_plan(query_name, SPEND_GUARD_ERROR, None)


def _watermark_for_plan(
    plan: QueryPlan,
    cli_after: date,
    today: date,
    previous_watermark: date | None,
) -> tuple[date, bool]:
    expired = (
        fetch_retry_held(plan)
        and (today - cli_after).days > FETCH_RETRY_HOLD_MAX_DAYS
        and plan.outcome in ("ok", "empty")
        and not cap_held(plan)
    )
    effective_cli_after = cli_after
    if previous_watermark is not None and previous_watermark > cli_after:
        effective_cli_after = previous_watermark
    computed = run_after_date(plan, effective_cli_after, today)
    if previous_watermark is not None and computed < previous_watermark:
        stored = previous_watermark
    else:
        stored = computed
    if expired:
        print(
            "fetch-retry hold expired "
            f"theme={plan.query_name} previous_after_date={cli_after.isoformat()} "
            f"stored_after_date={stored.isoformat()}",
            file=sys.stderr,
        )
    if previous_watermark is not None and computed < previous_watermark:
        return previous_watermark, expired
    return computed, expired


def _plan_summary(
    plan: QueryPlan,
    *,
    wrote: bool,
    exit_code: int | None,
    write_error: str | None,
    search_after_date: str | None = None,
    fetch_retry_hold_expired: bool = False,
    dry_run: bool = False,
) -> dict:
    summary = {
        "query_name": plan.query_name,
        "outcome": plan.outcome if wrote else "error",
        "exit_code": exit_code,
        "result_count": plan.result_count,
        "inserted_count": sum(1 for hit in plan.hits if hit.disposition == "inserted") if wrote else 0,
        "deduped_count": sum(1 for hit in plan.hits if hit.disposition == "deduped") if wrote else 0,
        "held_count": sum(1 for hit in plan.hits if hit.disposition == "held") if wrote else 0,
        "dropped_count": sum(1 for hit in plan.hits if hit.disposition == "dropped") if wrote else 0,
    }
    if dry_run:
        summary["counts_note"] = DRY_RUN_COUNTS_NOTE
    if search_after_date is not None:
        summary["search_after_date"] = search_after_date
    if fetch_retry_hold_expired:
        summary["fetch_retry_hold_expired"] = True
    dedupe_extra = getattr(plan, "dedupe_extra", ())
    if dedupe_extra:
        summary["dedupe_extra"] = {
            "count": len(dedupe_extra),
            "examples": list(dedupe_extra[:10]),
        }
    if wrote:
        filtered = [hit for hit in plan.hits if hit.drop_reason]
        if filtered:
            reasons: dict[str, int] = {}
            for hit in filtered:
                reasons[hit.drop_reason] = reasons.get(hit.drop_reason, 0) + 1
            summary["dropped_reasons"] = reasons
            summary["dropped_urls"] = [
                {
                    "url": _redact(hit.url),
                    "title": _redact((hit.title or "")[:200]),
                    "reason": hit.drop_reason,
                }
                for hit in filtered
            ]
    if plan.error and plan.outcome == "error":
        summary["error"] = plan.error
    if write_error:
        summary["error"] = write_error
    return summary


def _persist_plan(
    database_url: str,
    plan: QueryPlan,
    *,
    query_name: str,
    started_at: str,
    after,
    today,
    exit_code: int | None,
    previous_watermark: date | None = None,
) -> tuple[bool, str | None, str | None]:
    """Write the plan. On a failed write of a non-error plan, record an error row."""
    run_id = str(uuid.uuid4())
    stored_after, fetch_retry_hold_expired = _watermark_for_plan(
        plan, after, today, previous_watermark
    )
    try:
        _write_plan(
            database_url,
            plan,
            run_id=run_id,
            started_at=started_at,
            finished_at=_stamp(),
            after_date=stored_after,
            exit_code=exit_code,
        )
        return True, None, run_id
    except (RuntimeError, ValueError) as error:
        write_error = _redact(str(error))[:500]
        if plan.outcome != "error" or plan.inserts or plan.updates:
            fallback = _error_plan(query_name, write_error or "database-write-failed", exit_code)
            try:
                _write_plan(
                    database_url,
                    fallback,
                    run_id=str(uuid.uuid4()),
                    started_at=started_at,
                    finished_at=_stamp(),
                    after_date=stored_after_date("error", after, today),
                    exit_code=exit_code,
                )
            except (RuntimeError, ValueError):
                pass
        return False, write_error, None


def _run_theme(
    database_url: str,
    theme: ThemeSpec,
    out_dir: Path,
    today,
    weekly_remaining: int,
    *,
    dry_run: bool = False,
    search_after: date | None = None,
) -> tuple[dict, int, int, str | None]:
    """Search every query for one theme and map the merged hits once.

    Returns the summary, the number of source rows inserted, and the number
    of Search calls made. A failed search does not map a partial result, so
    the watermark stays on the previous ok or empty row.
    """
    started = datetime.now(timezone.utc)
    started_at = _stamp(started)
    watermark, sources, languages = _load_state(database_url, theme.slug)
    latest = date.fromisoformat(watermark) if watermark else None
    after = search_after if search_after is not None else cli_after_date(latest, today)
    search_after_label = after.isoformat()
    search_calls = 0
    exit_code = 0
    failure: str | None = None
    failure_warnings = None
    parts = []
    for index, query in enumerate(theme.queries):
        spec = search_spec(theme, query)
        out_path = out_dir / (
            f"{theme.slug}-{index}-{started.strftime('%Y%m%dT%H%M%S')}-{uuid.uuid4().hex}.json"
        )
        code, cli_message, attempts, result_path = _run_search(spec, after, out_path)
        search_calls += attempts
        if code != 0:
            exit_code = code
            failure = cli_message or f"exit {code}"
            break
        if result_path is None:
            exit_code = 1
            failure = "search-missing-output"
            break
        loaded = read_output(code, result_path)
        if loaded.outcome == "error":
            exit_code = code
            failure = loaded.error or "api-error"
            failure_warnings = loaded.warnings
            break
        parts.append(loaded)
    if failure is not None:
        plan = _error_plan(theme.slug, failure, exit_code, failure_warnings)
    else:
        merged = merge_outputs(tuple(parts))
        if merged.outcome == "error":
            plan = _error_plan(theme.slug, merged.error or "api-error", exit_code, merged.warnings)
        else:
            try:
                plan = map_query(
                    query_name=theme.slug,
                    output=merged,
                    existing=sources,
                    languages=languages,
                    fetch_page=_fetch_page,
                    exit_code=exit_code,
                    max_new_sources=theme.max_new_sources_per_query,
                    weekly_remaining=weekly_remaining,
                )
            except (OSError, RuntimeError, ValueError, http.client.HTTPException) as error:
                plan = _error_plan(theme.slug, _redact(str(error))[:500], exit_code)
    run_id: str | None = None
    if dry_run:
        wrote = True
        write_error = None
    else:
        wrote, write_error, run_id = _persist_plan(
            database_url,
            plan,
            query_name=theme.slug,
            started_at=started_at,
            after=after,
            today=today,
            exit_code=exit_code,
            previous_watermark=latest,
        )
    inserted = len(plan.inserts) if wrote and not dry_run else 0
    _stored_after, fetch_retry_hold_expired = _watermark_for_plan(plan, after, today, latest)
    return (
        _plan_summary(
            plan,
            wrote=wrote,
            exit_code=exit_code,
            write_error=write_error,
            search_after_date=search_after_label,
            fetch_retry_hold_expired=fetch_retry_hold_expired,
            dry_run=dry_run,
        ),
        inserted,
        search_calls,
        run_id,
    )


def _record_spend_guard(database_url: str, theme: ThemeSpec, today: date) -> dict:
    """One error row. Search is not called, and the watermark does not move."""
    plan = spend_guard_plan(theme.slug)
    started_at = _stamp()
    try:
        watermark, _ignored_sources, _ignored_languages = _load_state(database_url, theme.slug)
        latest = date.fromisoformat(watermark) if watermark else None
    except (RuntimeError, ValueError, json.JSONDecodeError):
        latest = None
    after = cli_after_date(latest, today)
    wrote, write_error, _run_id = _persist_plan(
        database_url,
        plan,
        query_name=theme.slug,
        started_at=started_at,
        after=after,
        today=today,
        exit_code=None,
    )
    summary = _plan_summary(plan, wrote=wrote, exit_code=None, write_error=write_error)
    if not wrote and write_error:
        summary["error"] = write_error
    return summary


def _load_month_spend(database_url: str) -> tuple[int, int, int]:
    """Month-to-date Search calls, Task base calls, and Task core calls.

    Search calls are three times the theme-run rows. Task base calls are the
    inserted-source count. Task core calls are the stored task_core_calls sum.
    A payload without that key, or a database without the column, counts as
    zero. Approximate.
    """
    config = load_theme_config()
    raw = _run_psql(database_url, month_activity_sql(config.monitored_query_names())).strip()
    payload = json.loads(raw)
    if not isinstance(payload, dict):
        raise RuntimeError("spend-state")
    runs = payload.get("theme_runs")
    inserted = payload.get("inserted")
    core = payload.get("task_core_calls", 0)
    if isinstance(runs, bool) or not isinstance(runs, int) or runs < 0:
        raise RuntimeError("spend-state")
    if isinstance(inserted, bool) or not isinstance(inserted, int) or inserted < 0:
        raise RuntimeError("spend-state")
    if core is None:
        core = 0
    if isinstance(core, bool) or not isinstance(core, int) or core < 0:
        raise RuntimeError("spend-state")
    return month_search_calls(runs), inserted, core


def build_spend_report(
    *,
    month_search_calls: int,
    month_task_base_calls: int,
    month_task_core_calls: int,
    job_search_calls: int,
    job_task_base_calls: int,
    job_task_core_calls: int,
    cap_usd: float,
) -> dict[str, object]:
    """Month-to-date spend plus this job. Existing keys stay; scope is added."""
    estimated = estimate_spend_usd(
        month_search_calls + job_search_calls,
        month_task_base_calls + job_task_base_calls,
        month_task_core_calls + job_task_core_calls,
    )
    job_usd = estimate_spend_usd(
        job_search_calls,
        job_task_base_calls,
        job_task_core_calls,
    )
    spend = spend_printout(estimated)
    spend["search_calls"] = month_search_calls + job_search_calls
    spend["task_base_calls"] = month_task_base_calls + job_task_base_calls
    spend["task_core_calls"] = month_task_core_calls + job_task_core_calls
    spend["job_search_calls"] = job_search_calls
    spend["monthly_spend_cap_usd"] = cap_usd
    spend["scope"] = "month_to_date"
    spend["month_to_date_usd"] = estimated
    spend["job_usd"] = job_usd
    spend["job_task_base_calls"] = job_task_base_calls
    spend["job_task_core_calls"] = job_task_core_calls
    return spend


def spend_stdout_line(spend: dict[str, object]) -> str:
    cap = spend["monthly_spend_cap_usd"]
    cap_text = str(int(cap)) if float(cap) == int(float(cap)) else f"{float(cap):.2f}"
    return (
        f"spend month-to-date ${float(spend['month_to_date_usd']):.2f} "
        f"(this job ${float(spend['job_usd']):.2f}, cap ${cap_text})"
    )


def _task_core_run_id(run_ids: list[str], outcomes: list[str]) -> str:
    """First ok or empty ingest_runs row of this job, else the first row.

    The monthly reader sums task_core_calls only on ok and empty rows. An
    error row would hide the count. When every row errored, the first id
    is the fallback.
    """
    for run_id, outcome in zip(run_ids, outcomes):
        if outcome in ("ok", "empty"):
            return run_id
    return run_ids[0]


def _store_task_core_calls(database_url: str, run_id: str, task_core: int) -> None:
    """Write this job's core calls on one ingest_runs row. Failure is non-fatal."""
    try:
        parsed = uuid.UUID(run_id)
    except (TypeError, ValueError):
        print("warning: task_core_calls update skipped", file=sys.stderr)
        return
    if isinstance(task_core, bool) or not isinstance(task_core, int) or task_core < 0:
        return
    sql = (
        "begin;\n"
        "set local role ingest;\n"
        f"update ingest_runs set task_core_calls = {task_core} where id = '{parsed}';\n"
        "commit;\n"
    )
    try:
        _run_psql(database_url, sql)
    except Exception as error:
        print(
            f"warning: task_core_calls update failed: {_redact(str(error))[:500]}",
            file=sys.stderr,
        )


def task_calls_from_categorization(summary: dict) -> tuple[int, int]:
    """Count Task base and core calls recorded on a categorization summary."""
    base = 0
    core = 0
    for row in summary.get("sources") or []:
        if not isinstance(row, dict):
            continue
        names = row.get("processors") or []
        if not names and isinstance(row.get("processor"), str):
            names = [row["processor"]]
        for name in names:
            if name == "base":
                base += 1
            elif name == "core":
                core += 1
    return base, core


def _record_setup_failure(database_url: str, today: date, message: str, *, dry_run: bool = False) -> int:
    """Record an error row per enabled theme without calling search. The watermark stays put."""
    if dry_run:
        print(json.dumps({"error": message, "dry_run": True}, indent=2))
        return 1
    summaries = []
    started_at = _stamp()
    for theme in load_theme_config().enabled_themes():
        plan = _error_plan(theme.slug, message, None)
        try:
            watermark, _ignored_sources, _ignored_languages = _load_state(database_url, theme.slug)
            latest = date.fromisoformat(watermark) if watermark else None
        except (RuntimeError, ValueError, json.JSONDecodeError):
            latest = None
        after = cli_after_date(latest, today)
        try:
            _write_plan(
                database_url,
                plan,
                run_id=str(uuid.uuid4()),
                started_at=started_at,
                finished_at=_stamp(),
                after_date=stored_after_date("error", after, today),
                exit_code=None,
            )
            summaries.append({"query_name": theme.slug, "outcome": "error", "exit_code": None, "error": message})
        except (RuntimeError, ValueError) as error:
            summaries.append(
                {
                    "query_name": theme.slug,
                    "outcome": "error",
                    "exit_code": None,
                    "error": _redact(str(error))[:500],
                }
            )
    print(json.dumps({"queries": summaries}, indent=2))
    return 1


def _is_categorization_warning_row(row: dict) -> bool:
    if row.get("outcome") != "error":
        return False
    if row.get("rejected"):
        return False
    reason = row.get("reason")
    if reason == "aborted-repeated-error":
        return False
    return isinstance(reason, str) and reason != ""


def _categorization_warning_rows(rows: list[dict]) -> list[dict]:
    warned: list[dict] = []
    for row in rows:
        if not _is_categorization_warning_row(row):
            continue
        warned.append(
            {
                "source_id": row.get("source_id"),
                "reason": row.get("reason"),
            }
        )
    return warned


def _categorization_write_failure_rows(rows: list[dict]) -> list[dict]:
    failures: list[dict] = []
    for row in rows:
        if not isinstance(row, dict) or row.get("outcome") != "error":
            continue
        if row.get("rejected"):
            continue
        if row.get("reason") == "aborted-repeated-error":
            continue
        if _is_categorization_warning_row(row):
            continue
        failures.append(row)
    return failures


def _categorization_fails_job(categorization: dict) -> bool:
    if categorization.get("error"):
        return True
    rows = categorization.get("sources") or []
    if _categorization_write_failure_rows(rows):
        return True
    for row in rows:
        if not isinstance(row, dict) or row.get("outcome") != "error":
            continue
        if row.get("rejected"):
            return True
        if row.get("reason") == "aborted-repeated-error":
            return True
    return False


def job_exit_code(summaries: list[dict], categorization: dict) -> int:
    """Non-zero when the weekly job should fail CI."""
    if any(row.get("outcome") not in ("ok", "empty") for row in summaries):
        return 1
    if _categorization_fails_job(categorization):
        return 1
    return 0


def _categorize_pending(
    database_url: str,
    *,
    job_started: float | None = None,
    run_ids: tuple[str, ...] = (),
) -> dict:
    """Draft 1 to 3 claims for inserted English sources that do not already have one.

    The Task HTTP API is used. parallel-cli is only asked whether `task` help
    offers a JSON schema; the key is not passed as an argument. Nothing here
    sets review_status to approved or sets last_verified_at.
    """
    help_text = probe_task_help()
    schema_cli = cli_task_accepts_json_schema(help_text)
    summary: dict = {"transport": "http", "task_schema_cli": schema_cli, "sources": []}
    if not run_ids:
        return summary
    try:
        raw = _run_psql(database_url, load_candidates_sql(run_ids)).strip()
        payload = json.loads(raw)
    except (RuntimeError, json.JSONDecodeError, OSError) as error:
        summary["error"] = _redact(str(error))[:500]
        return summary
    if not isinstance(payload, dict):
        summary["error"] = "categorization-state"
        return summary
    sources: list[SourceRow] = []
    for row in payload.get("sources") or []:
        if not isinstance(row, dict):
            continue
        sources.append(
            SourceRow(
                id=str(row.get("id") or ""),
                url=str(row.get("url") or ""),
                title=row.get("title") if isinstance(row.get("title"), str) else None,
            )
        )
    deadline = None
    if job_started is not None:
        deadline = job_started + CATEGORIZE_DEADLINE_SECONDS
    summary["sources"] = apply_drafts(
        sources,
        entities=entities_from_rows(payload.get("entities")),
        complete=TaskHttpClient().complete,
        run_sql=lambda sql: _run_psql(database_url, sql),
        workers=4,
        deadline=deadline,
        now=_monotonic,
    )
    return summary


def _github_event_name() -> str:
    return os.environ.get("GITHUB_EVENT_NAME", "").strip()


def _weekly_theme_slugs_from_env() -> tuple[str, str | None]:
    event = _github_event_name()
    if event == "workflow_dispatch":
        return os.environ.get("WEEKLY_THEMES", ""), None
    if event == "schedule":
        cron = os.environ.get("GITHUB_EVENT_SCHEDULE", "").strip()
        batch, slugs = monday_batch_theme_slugs(cron)
        return slugs, batch
    return os.environ.get("WEEKLY_THEMES", ""), None


def _parse_after_date_override(raw: str | None, today: date) -> date | None:
    text = (raw or "").strip()
    if text == "":
        return None
    if not DATE_RE.fullmatch(text):
        raise ValueError(f"invalid after_date {text!r}")
    try:
        parsed = date.fromisoformat(text)
    except ValueError as error:
        raise ValueError(f"invalid after_date {text!r}") from error
    if parsed > today:
        raise ValueError(f"invalid after_date {text!r}")
    if today - parsed > timedelta(days=90):
        raise ValueError(f"invalid after_date {text!r}")
    return parsed


def main() -> int:
    global _PAGE_FETCHER
    dry_run = _weekly_dry_run()
    _require_env("PARALLEL_API_KEY")
    database_url = _require_env("INGEST_DATABASE_URL")
    _assert_cli_help()
    _assert_ingest_role(database_url)
    today = datetime.now(timezone.utc).date()
    try:
        assert_monday_batches_cover_catalog()
    except ThemeConfigError as error:
        print(str(error), file=sys.stderr)
        print(json.dumps({"error": str(error)}, indent=2))
        return 1
    after_override: date | None = None
    if _github_event_name() == "workflow_dispatch":
        try:
            after_override = _parse_after_date_override(os.environ.get("WEEKLY_AFTER_DATE"), today)
        except ValueError as error:
            message = str(error)
            print(message, file=sys.stderr)
            raw_override = (os.environ.get("WEEKLY_AFTER_DATE") or "").strip() or None
            print(
                json.dumps(
                    {
                        "after_date_override": raw_override,
                        "error": message,
                        "selected_themes": [],
                        "dry_run": dry_run,
                    },
                    indent=2,
                )
            )
            return 1
    try:
        _assert_authenticated()
    except SystemExit as error:
        print(str(error), file=sys.stderr)
        return _record_setup_failure(database_url, today, str(error), dry_run=dry_run)
    config = load_theme_config()
    try:
        theme_slugs, batch_label = _weekly_theme_slugs_from_env()
        selected_themes = config.themes_for_weekly_run(theme_slugs)
    except ThemeConfigError as error:
        message = _unknown_theme_message(error)
        print(message, file=sys.stderr)
        payload = {"error": message, "selected_themes": [], "dry_run": dry_run}
        if _github_event_name() == "schedule":
            payload["batch"] = None
        print(json.dumps(payload, indent=2))
        return 1
    selected_theme_slugs = [theme.slug for theme in selected_themes]
    job_started = _monotonic()
    _PAGE_FETCHER = WeeklyPageFetcher(
        user_agent=FETCH_UA,
        timeout=FETCH_TIMEOUT_SECONDS,
        job_started=job_started,
        search_deadline_seconds=JOB_DEADLINE_SECONDS,
        now=_monotonic,
    )
    try:
        month_search, month_base, month_core = _load_month_spend(database_url)
    except (RuntimeError, ValueError, json.JSONDecodeError, OSError) as error:
        print(_redact(str(error)), file=sys.stderr)
        return _record_setup_failure(database_url, today, _redact(str(error))[:500], dry_run=dry_run)
    summaries = []
    job_search = 0
    inserted_total = 0
    job_run_ids: list[str] = []
    job_run_outcomes: list[str] = []
    weekly_cap = config.defaults.weekly_new_sources_cap
    finished: set[str] = set()
    spend_blocked = False
    deadline_skipped: list[str] = []
    with tempfile.TemporaryDirectory(prefix="dlt-search-") as directory:
        out_dir = Path(directory)
        for theme in selected_themes:
            if _monotonic() - job_started >= JOB_DEADLINE_SECONDS:
                deadline_skipped = [
                    item.slug for item in selected_themes if item.slug not in finished
                ]
                print("skipped themes: " + ", ".join(deadline_skipped))
                break
            weekly_remaining = max(0, weekly_cap - inserted_total)
            remaining = tuple(item for item in selected_themes if item.slug not in finished)
            running, _blocked = themes_blocked_by_spend(
                remaining,
                month_search_calls=month_search,
                month_task_base_calls=month_base,
                month_task_core_calls=month_core,
                job_search_calls=job_search,
                weekly_remaining=weekly_remaining,
                cap_usd=config.defaults.monthly_spend_cap_usd,
            )
            if not running or running[0].slug != theme.slug:
                if not dry_run:
                    summaries.append(_record_spend_guard(database_url, theme, today))
                else:
                    summaries.append(
                        {
                            "query_name": theme.slug,
                            "outcome": "error",
                            "exit_code": None,
                            "error": SPEND_GUARD_ERROR,
                        }
                    )
                spend_blocked = True
                break
            try:
                summary, inserted, calls, run_id = _run_theme(
                    database_url,
                    theme,
                    out_dir,
                    today,
                    weekly_remaining,
                    dry_run=dry_run,
                    search_after=after_override,
                )
                job_search += calls
                if not dry_run:
                    inserted_total += inserted
                    if run_id:
                        job_run_ids.append(run_id)
                        job_run_outcomes.append(str(summary.get("outcome") or ""))
                finished.add(theme.slug)
                summaries.append(summary)
            except (RuntimeError, ValueError, json.JSONDecodeError, OSError) as error:
                summaries.append(
                    {
                        "query_name": theme.slug,
                        "outcome": "error",
                        "exit_code": None,
                        "error": _redact(str(error))[:500],
                    }
                )
                finished.add(theme.slug)
    if dry_run or spend_blocked:
        categorization = {"transport": "http", "sources": []}
        if spend_blocked:
            categorization["skipped"] = "spend-guard"
    else:
        try:
            categorization = _categorize_pending(
                database_url,
                job_started=job_started,
                run_ids=tuple(job_run_ids),
            )
        except Exception as error:
            categorization = {
                "transport": "http",
                "sources": [],
                "error": _redact(str(error))[:500],
            }
    task_base, task_core = task_calls_from_categorization(categorization)
    if not dry_run and task_core != 0 and job_run_ids:
        _store_task_core_calls(
            database_url,
            _task_core_run_id(job_run_ids, job_run_outcomes),
            task_core,
        )
    spend = build_spend_report(
        month_search_calls=month_search,
        month_task_base_calls=month_base,
        month_task_core_calls=month_core,
        job_search_calls=job_search,
        job_task_base_calls=task_base,
        job_task_core_calls=task_core,
        cap_usd=config.defaults.monthly_spend_cap_usd,
    )
    # max_new_sources_per_query is a per theme per run cap.
    report = {
        "queries": summaries,
        "categorization": categorization,
        "spend": spend,
        "selected_themes": selected_theme_slugs,
        "batch": batch_label,
        "dry_run": dry_run,
        **({"counts_note": DRY_RUN_COUNTS_NOTE} if dry_run else {}),
        "after_date_override": after_override.isoformat() if after_override else None,
        "fetch_retries": _PAGE_FETCHER.stats.as_report_block() if _PAGE_FETCHER else {},
        "insert_cap": {
            "scope": "per job",
            "max_new_sources_per_query": config.defaults.max_new_sources_per_query,
            "weekly_new_sources_cap": weekly_cap,
        },
    }
    if deadline_skipped:
        report["skipped_themes"] = deadline_skipped
        report["skipped_reason"] = "deadline"
    source_rows = categorization.get("sources") or []
    warn_rows = _categorization_warning_rows(source_rows)
    if warn_rows:
        report["categorization_warnings"] = {
            "count": len(warn_rows),
            "documents": warn_rows[:20],
        }
        print(f"::warning::categorization produced {len(warn_rows)} non-fatal document error(s)")
    write_fail_rows = _categorization_write_failure_rows(source_rows)
    if write_fail_rows:
        report["categorization_write_failures"] = {
            "count": len(write_fail_rows),
            "source_ids": [
                str(row.get("source_id"))
                for row in write_fail_rows
                if row.get("source_id") is not None
            ][:20],
        }
    print(spend_stdout_line(spend), file=sys.stderr)
    print(json.dumps(report, indent=2))
    if dry_run:
        return 0
    return job_exit_code(summaries, categorization)


if __name__ == "__main__":
    raise SystemExit(main())
