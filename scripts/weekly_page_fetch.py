#!/usr/bin/env python3
"""Page fetch with retries and per-host pacing for the weekly search job."""

from __future__ import annotations

import email.utils
import random
import re
import time
import urllib.parse
from collections.abc import Callable
from dataclasses import dataclass, field

from fetch_m1_sources import FetchFailure, _OPENER, _fetch_direct_once
from search_mapper import FetchResult, hostname

# A Radware challenge page is not document content. The title is served with
# HTTP 200, and the challenge host is validate.perfdrive.com.
_BOT_CHALLENGE_MARKER = b"Radware Bot Manager Captcha"
_BOT_CHALLENGE_HOST = "validate.perfdrive.com"

# Retries after the first attempt (3 retries → 4 attempts total).
MAX_FETCH_RETRIES = 3
RETRY_AFTER_CAP_SECONDS = 30.0
PER_URL_WAIT_CAP_SECONDS = 60.0
HOST_PACE_MIN_SECONDS = 1.0
HOST_PACE_MAX_SECONDS = 2.0
EURLEX_202_MAX_RETRIES = 3
EURLEX_202_BACKOFF_SECONDS = (5.0, 10.0, 20.0)
# After this many EUR-Lex URLs use up their 202 retries in one job, later
# EUR-Lex 202 responses are not retried. Those hits still hold with fetch-retry.
EURLEX_202_JOB_URL_BUDGET = 3
BACKOFF_SECONDS = (2.0, 5.0, 10.0)

_RETRYABLE_HTTP = frozenset({429, 502, 503, 504})
_TIMEOUT_REASONS = frozenset({"read-timeout", "connect-timeout"})


@dataclass
class FetchRetryStats:
    per_host: dict[str, dict[str, int]] = field(default_factory=dict)
    held_by_status: dict[str, int] = field(default_factory=dict)

    def record_fetch(self, host: str) -> None:
        bucket = self.per_host.setdefault(host, {"fetched": 0, "retried": 0, "recovered": 0, "held": 0})
        bucket["fetched"] += 1

    def record_retry(self, host: str) -> None:
        bucket = self.per_host.setdefault(host, {"fetched": 0, "retried": 0, "recovered": 0, "held": 0})
        bucket["retried"] += 1

    def record_recovered(self, host: str) -> None:
        bucket = self.per_host.setdefault(host, {"fetched": 0, "retried": 0, "recovered": 0, "held": 0})
        bucket["recovered"] += 1

    def record_held(self, host: str, reason: str) -> None:
        bucket = self.per_host.setdefault(host, {"fetched": 0, "retried": 0, "recovered": 0, "held": 0})
        bucket["held"] += 1
        self.held_by_status[reason] = self.held_by_status.get(reason, 0) + 1

    def as_report_block(self) -> dict[str, object]:
        return {"per_host": dict(self.per_host), "held_by_status": dict(self.held_by_status)}


def _parse_retry_after(header: str | None, now: Callable[[], float]) -> float | None:
    if not header or not str(header).strip():
        return None
    text = str(header).strip()
    if re.fullmatch(r"\d+", text):
        return float(text)
    try:
        stamp = email.utils.parsedate_to_datetime(text)
    except (TypeError, ValueError, OverflowError):
        return None
    if stamp.tzinfo is None:
        return None
    delay = stamp.timestamp() - now()
    return delay if delay > 0 else 0.0


def _retryable_failure(
    reason: str,
    status: int | None,
    host: str,
    eurlex_202_attempts: int,
    *,
    eurlex_job_retries_open: bool = True,
) -> bool:
    if reason in _TIMEOUT_REASONS:
        return True
    if reason == "request-failed" or reason == "read-failed":
        return True
    if status in _RETRYABLE_HTTP:
        return True
    if (
        status == 202
        and hostname(f"https://{host}/") == "eur-lex.europa.eu"
        and eurlex_202_attempts < EURLEX_202_MAX_RETRIES
        and eurlex_job_retries_open
    ):
        return True
    return False


def _challenge_host(url: str | None) -> bool:
    """True when url's host is the Radware challenge host. A leading www. matches."""
    if not isinstance(url, str) or url.strip() == "":
        return False
    host = hostname(url)
    if host.startswith("www."):
        host = host[4:]
    return host == _BOT_CHALLENGE_HOST


def _is_bot_challenge(body: bytes, final_url: str | None) -> bool:
    """True when a completed response is a Radware captcha, not page content."""
    if _BOT_CHALLENGE_MARKER in body:
        return True
    return _challenge_host(final_url)


def _fetch_retry_hold(
    reason: str,
    status: int | None,
    host: str,
    eurlex_202_attempts: int,
    *,
    eurlex_job_retries_open: bool = True,
) -> bool:
    """True when this run should keep the hit for a later job.

    Everything _retryable_failure accepts is a later-run hold. HTTP 403 is too,
    but it is not retried inside the job. A bot-challenge page is the same hold:
    HTTP 200 whose body is the Radware captcha, or a response whose final host
    is the challenge host. An EUR-Lex 202 stays a hold after its in-job retries
    are used up, and after the job-wide 202 budget is closed.
    """
    if status == 403 or reason == "bot-challenge":
        return True
    if _retryable_failure(
        reason,
        status,
        host,
        eurlex_202_attempts,
        eurlex_job_retries_open=eurlex_job_retries_open,
    ):
        return True
    return status == 202 and host == "eur-lex.europa.eu"


def _backoff_seconds(attempt_index: int, jitter: Callable[[float, float], float]) -> float:
    index = min(attempt_index, len(BACKOFF_SECONDS) - 1)
    base = BACKOFF_SECONDS[index]
    return jitter(0.0, 0.35 * base) + base


def _pace_wait(
    host: str,
    last_request: dict[str, float],
    now: Callable[[], float],
    sleep: Callable[[float], None],
    jitter: Callable[[float, float], float],
) -> None:
    previous = last_request.get(host)
    if previous is None:
        return
    elapsed = now() - previous
    if elapsed >= HOST_PACE_MAX_SECONDS:
        return
    target_gap = HOST_PACE_MIN_SECONDS + jitter(
        0.0, HOST_PACE_MAX_SECONDS - HOST_PACE_MIN_SECONDS
    )
    wait = target_gap - elapsed
    if wait > 0:
        sleep(wait)


class WeeklyPageFetcher:
    """Injectable fetch for weekly_search._fetch_page."""

    def __init__(
        self,
        *,
        user_agent: str,
        timeout: int,
        job_started: float,
        search_deadline_seconds: int,
        now: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
        jitter: Callable[[float, float], float] = random.uniform,
        opener=None,
    ) -> None:
        self.user_agent = user_agent
        self.timeout = timeout
        self.job_started = job_started
        self.search_deadline_seconds = search_deadline_seconds
        self.now = now
        self.sleep = sleep
        self.jitter = jitter
        self.opener = opener if opener is not None else _OPENER
        self.stats = FetchRetryStats()
        self._last_request: dict[str, float] = {}
        self._eurlex_202_attempts: dict[str, int] = {}
        self._eurlex_202_exhausted: set[str] = set()

    def _deadline_remaining(self) -> float:
        return self.search_deadline_seconds - (self.now() - self.job_started)

    def _can_wait(self, seconds: float) -> bool:
        return self._deadline_remaining() > seconds

    def fetch(self, url: str) -> FetchResult:
        host = urllib.parse.urlparse(url).hostname or "unknown"
        attempts_left = MAX_FETCH_RETRIES + 1
        total_wait = 0.0
        last_reason = "fetch-error"
        last_status: int | None = None
        retried = False
        eurlex_202 = self._eurlex_202_attempts.get(url, 0)
        eurlex_job_open = len(self._eurlex_202_exhausted) < EURLEX_202_JOB_URL_BUDGET

        while attempts_left > 0:
            if self._deadline_remaining() <= 0:
                last_reason = last_reason if retried else "deadline"
                break
            _pace_wait(host, self._last_request, self.now, self.sleep, self.jitter)
            self._last_request[host] = self.now()
            try:
                fetched = _fetch_direct_once(
                    url,
                    user_agent=self.user_agent,
                    cookie=None,
                    timeout=self.timeout,
                    opener=self.opener,
                )
            except FetchFailure as failure:
                last_reason = failure.reason
                last_status = failure.http_status
                if _challenge_host(getattr(failure, "location", None)):
                    last_reason = "bot-challenge"
                attempts_left -= 1
                eurlex_key = url
                if last_status == 202 and host == "eur-lex.europa.eu":
                    eurlex_202 = self._eurlex_202_attempts.get(eurlex_key, 0)
                retryable = _retryable_failure(
                    last_reason,
                    last_status,
                    host,
                    eurlex_202,
                    eurlex_job_retries_open=eurlex_job_open,
                )
                if not retryable or attempts_left == 0:
                    break
                retried = True
                self.stats.record_retry(host)
                wait = _backoff_seconds(MAX_FETCH_RETRIES - attempts_left, self.jitter)
                if last_status == 202 and host == "eur-lex.europa.eu":
                    index = min(eurlex_202, len(EURLEX_202_BACKOFF_SECONDS) - 1)
                    wait = EURLEX_202_BACKOFF_SECONDS[index]
                    self._eurlex_202_attempts[eurlex_key] = eurlex_202 + 1
                    eurlex_202 += 1
                retry_after = _parse_retry_after(failure.retry_after, self.now)
                if retry_after is not None:
                    wait = min(retry_after, RETRY_AFTER_CAP_SECONDS)
                if total_wait + wait > PER_URL_WAIT_CAP_SECONDS:
                    break
                if not self._can_wait(wait):
                    break
                self.sleep(wait)
                total_wait += wait
                continue
            else:
                final_url = getattr(fetched, "final_url", None) or url
                if _is_bot_challenge(fetched.body, final_url):
                    last_reason = "bot-challenge"
                    last_status = fetched.http_status
                    attempts_left -= 1
                    break
                self.stats.record_fetch(host)
                if retried:
                    self.stats.record_recovered(host)
                return FetchResult(
                    ok=True,
                    content_hash=fetched.content_hash,
                    retrieved_at=fetched.retrieved_at,
                )

        if (
            last_status == 202
            and host == "eur-lex.europa.eu"
            and eurlex_202 >= EURLEX_202_MAX_RETRIES
        ):
            self._eurlex_202_exhausted.add(url)
        self.stats.record_held(host, last_reason)
        retryable_hold = _fetch_retry_hold(
            last_reason,
            last_status,
            host,
            eurlex_202,
            eurlex_job_retries_open=eurlex_job_open,
        )
        return FetchResult(
            ok=False,
            error=last_reason,
            hold_reason="fetch-retry" if retryable_hold else None,
        )