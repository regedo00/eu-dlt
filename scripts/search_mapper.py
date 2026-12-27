#!/usr/bin/env python3
"""Map one Parallel Search payload onto draft sources.

The mapper does not open the network, does not call Parallel, and does not
write to Postgres. It reads title, url, and publish_date from a search result.
It does not read excerpts, and it does not create a claim or an event.

Dedupe order for an English hit that passes the domain and path filters:

1. CELEX, when the URL contains one (a CELEX: parameter, or the ELI for 2022/858).
2. Normalised URL, then URL plus content hash after a fetch.

URL matching folds a leading www. on the host. The stored url and
url_normalized stay the hit's own URL. sources_url_normalized_active_uidx
is unchanged.

A new hash for a row that is still draft updates that draft. A new hash for an
approved row inserts a new draft with supersedes_source_id set. An empty result
and a failed search produce no source write. Nothing here sets last_verified_at
or rights_class.

A first insert (no supersedes row) sets sources.topic to that query's theme
label from scripts/theme_queries.json. The slug and each legacy query name
map to the theme label. The labels are the public.themes labels. Ingest has
no SELECT on themes, so the file is not read from the database. A superseding
insert, a deduped hit, and a held hit leave topic unset, and a hash update
does not change topic on a row that already exists.

A non-English page is not another source. When the English source is already
stored, the hit is attached under that source with its own URL and content
hash. When the English URL is not stored yet, the hit is held. rights_class
stays on the source. An ECB page ending in .{lang}.html is the exception: with
no stored English source it is mapped as its .en.html page, and dropped when
that page answers 404.
"""

from __future__ import annotations

import json
import re
import sys
import urllib.parse
import uuid
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Callable

from publisher_infer import infer_publisher
from theme_config import (
    PathRule,
    RelevanceFilter,
    ThemeQuery,
    ThemeSpec,
    domain_allowed,
    host_key,
    load_theme_config,
    rule_for_host,
)

# Fallback when a theme omits max_new_sources_per_query. That JSON key is a
# per theme per run cap: one map_query covers the theme's merged searches.
MAX_NEW_SOURCES = 10

OPEN_OR_APPROVED = frozenset({"draft", "needs_review", "approved"})
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
STAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?\+00:00$")
HASH_RE = re.compile(r"^[0-9a-f]{64}$")
UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)
CELEX_PARAM_RE = re.compile(r"CELEX:([0-9A-Za-z]+)", re.IGNORECASE)
ELI_2022_858_RE = re.compile(r"/eli/reg/2022/858(?:/|$)", re.IGNORECASE)
CELEX_VALUE_RE = re.compile(r"^[0-9A-Z]+$")
LEGAL_CONTENT_LANG_RE = re.compile(r"/legal-content/([A-Za-z]{2})(?=/|$)")
PATH_SUFFIX_LANG_RE = re.compile(r"_([A-Za-z]{2})(?=\.pdf$|$)")
DETAIL_LANG_RE = re.compile(r"(/detail/)([A-Za-z]{2})(/)")
ECB_LANG_RE = re.compile(r"\.([A-Za-z]{2})\.html$")

# Official EU language codes. English stays on sources.url.
EU_LANGUAGE_CODES = frozenset({
    "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hr",
    "hu", "it", "lt", "lv", "mt", "nl", "pl", "pt", "ro", "sk", "sl", "sv",
})
NON_ENGLISH_LANGUAGE_CODES = frozenset(EU_LANGUAGE_CODES - {"en"})
# EUR-Lex ELI uses ISO 639-2 bibliographic codes in the last path segment.
ELI_LANGUAGE_CODES = {
    "bul": "bg",
    "ces": "cs",
    "dan": "da",
    "deu": "de",
    "ell": "el",
    "eng": "en",
    "spa": "es",
    "est": "et",
    "fin": "fi",
    "fra": "fr",
    "gle": "ga",
    "hrv": "hr",
    "hun": "hu",
    "ita": "it",
    "lit": "lt",
    "lav": "lv",
    "mlt": "mt",
    "nld": "nl",
    "pol": "pl",
    "por": "pt",
    "ron": "ro",
    "slk": "sk",
    "slv": "sl",
    "swe": "sv",
}

FORBIDDEN_SEARCH_FLAGS = ("--mode", "--location", "--session-id")


@dataclass(frozen=True)
class QuerySpec:
    name: str
    objective: str
    keywords: tuple[str, ...]
    include_domains: tuple[str, ...]
    path_rules: tuple[PathRule, ...] = ()
    max_new_sources: int = MAX_NEW_SOURCES
    topic_label: str = ""
    relevance: RelevanceFilter | None = None


def search_spec(theme: ThemeSpec, query: ThemeQuery) -> QuerySpec:
    """One Parallel search for a theme query. The ingest row uses the theme slug."""
    relevance = load_theme_config().relevance
    return QuerySpec(
        name=theme.slug,
        objective=query.objective,
        keywords=query.keywords,
        include_domains=theme.include_domains,
        path_rules=theme.path_rules,
        max_new_sources=theme.max_new_sources_per_query,
        topic_label=theme.topic_label,
        relevance=relevance,
    )


def query_by_name(name: str) -> QuerySpec:
    """Domain, path, cap, and label for a theme slug or a legacy query name."""
    theme = load_theme_config().theme_for(name)
    if theme is None:
        raise KeyError(name)
    query = theme.queries[0]
    relevance = load_theme_config().relevance
    return QuerySpec(
        name=name,
        objective=query.objective,
        keywords=query.keywords,
        include_domains=theme.include_domains,
        path_rules=theme.path_rules,
        max_new_sources=theme.max_new_sources_per_query,
        topic_label=theme.topic_label,
        relevance=relevance,
    )


def _topic_for_insert(query_name: str | None, supersedes: str | None) -> str | None:
    """Theme label for a first insert. A superseding draft leaves topic unset."""
    if supersedes is not None or not query_name:
        return None
    return load_theme_config().label_for(query_name)


@dataclass(frozen=True)
class ExistingSource:
    id: str
    url: str
    url_normalized: str
    celex: str | None
    content_hash: str | None
    review_status: str


@dataclass(frozen=True)
class ExistingLanguage:
    id: str
    source_id: str
    language_code: str
    url: str
    url_normalized: str
    content_hash: str | None
    title: str | None


@dataclass(frozen=True)
class PageLanguage:
    """A page whose language marker points at one English source URL."""

    language_code: str
    english_url: str
    english_url_normalized: str


@dataclass(frozen=True)
class FetchResult:
    ok: bool
    content_hash: str | None = None
    retrieved_at: str | None = None
    error: str | None = None
    hold_reason: str | None = None


@dataclass(frozen=True)
class OutputRead:
    """A search file the runner is allowed to trust, or a refusal to read one."""

    outcome: str
    error: str | None
    results: tuple[dict, ...]
    warnings: tuple[dict, ...] | None


@dataclass(frozen=True)
class HitPlan:
    title: str | None
    url: str
    publish_date: str | None
    disposition: str
    source_id: str | None
    # "cap" when the per theme per run cap or the weekly cap held this hit.
    # "fetch-retry" when a later run should retry the fetch, including HTTP 403.
    # A translation's failed fetch leaves this unset: it is not a content loss.
    hold_reason: str | None = None
    # Set when a pre-fetch filter drops the hit (relevance, domain, path, scheme, …).
    # Not stored in Postgres.
    drop_reason: str | None = None


@dataclass(frozen=True)
class SourceInsert:
    id: str
    url: str
    url_normalized: str
    title: str | None
    celex: str | None
    content_hash: str
    retrieved_at: str
    supersedes_source_id: str | None
    publication_date: str | None = None
    topic: str | None = None
    publisher: str | None = None


@dataclass(frozen=True)
class SourceUpdate:
    id: str
    content_hash: str
    retrieved_at: str


@dataclass(frozen=True)
class LanguageInsert:
    id: str
    source_id: str
    language_code: str
    url: str
    url_normalized: str
    title: str | None
    content_hash: str
    retrieved_at: str


@dataclass(frozen=True)
class LanguageUpdate:
    id: str
    content_hash: str
    retrieved_at: str
    title: str | None


@dataclass(frozen=True)
class QueryPlan:
    query_name: str
    outcome: str
    error: str | None
    warnings: tuple[dict, ...] | None
    result_count: int | None
    exit_code: int | None
    hits: tuple[HitPlan, ...]
    inserts: tuple[SourceInsert, ...]
    updates: tuple[SourceUpdate, ...]
    language_inserts: tuple[LanguageInsert, ...] = ()
    language_updates: tuple[LanguageUpdate, ...] = ()
    dedupe_extra: tuple[dict[str, str], ...] = ()


def previous_week_monday(today: date) -> date:
    """Monday that starts the ISO week before the week containing today."""
    this_monday = today - timedelta(days=today.weekday())
    return this_monday - timedelta(days=7)


def cli_after_date(latest_success_after: date | None, today: date) -> date:
    """The --after-date for this run.

    It is the after_date of the latest ok or empty ingest_runs row, or the
    Monday of the previous week when no such row exists. An error row is not
    a latest success, so a failed run does not move this date.
    """
    if latest_success_after is None:
        return previous_week_monday(today)
    return latest_success_after


def stored_after_date(outcome: str, cli_after: date, today: date) -> date:
    """The after_date written on this run's ingest_runs row.

    ok and empty store today's UTC date, which is the watermark the next run
    reads. error stores the date this run already searched after, and the
    next run ignores the row because its outcome is not ok or empty.
    """
    if outcome in ("ok", "empty"):
        return today
    return cli_after


def cap_held(plan: QueryPlan) -> bool:
    """True when a per theme per run cap or the weekly cap held a hit."""
    return any(hit.hold_reason == "cap" for hit in plan.hits)


FETCH_RETRY_HOLD_MAX_DAYS = 14


def fetch_retry_held(plan: QueryPlan) -> bool:
    """True when a hit stayed held after retryable fetch failures were used up."""
    return any(hit.hold_reason == "fetch-retry" for hit in plan.hits)


def fetch_retry_holds_watermark(plan: QueryPlan, cli_after: date, today: date) -> bool:
    """True when a fetch-retry hold should keep the previous watermark (within the cap)."""
    if not fetch_retry_held(plan):
        return False
    return (today - cli_after).days <= FETCH_RETRY_HOLD_MAX_DAYS


def run_after_date(plan: QueryPlan, cli_after: date, today: date) -> date:
    """Watermark stored for this plan.

    ok and empty advance to today. A cap-held hit, or a fetch-retry hold within
    FETCH_RETRY_HOLD_MAX_DAYS, keeps the previous after_date. Older fetch-retry
    holds advance like a normal ok run. A hold for another reason still advances.
    """
    if plan.outcome in ("ok", "empty") and not cap_held(plan) and not fetch_retry_holds_watermark(
        plan, cli_after, today
    ):
        return today
    return cli_after


def build_search_argv(spec: QuerySpec, after_date: date, out_path: str) -> list[str]:
    """The search command from the plan. The API key is not an argument."""
    if not DATE_RE.fullmatch(after_date.isoformat()):
        raise ValueError("after-date")
    if not spec.keywords or len(spec.keywords) > 3:
        raise ValueError("keywords")
    argv = ["parallel-cli", "search", spec.objective]
    for keyword in spec.keywords:
        if not isinstance(keyword, str) or keyword.strip() == "":
            raise ValueError("keywords")
        argv.extend(["-q", keyword])
    argv.extend([
        "--include-domains",
        ",".join(spec.include_domains),
        "--after-date",
        after_date.isoformat(),
        "--json",
        "--max-results",
        "10",
        "--excerpt-max-chars-total",
        "27000",
        "-o",
        out_path,
    ])
    present = set(argv)
    for flag in FORBIDDEN_SEARCH_FLAGS:
        if flag in present:
            raise ValueError(f"refusing {flag}")
    if "monitor" in argv:
        raise ValueError("refusing monitor")
    return argv


def www_match_url(normalized: str) -> str:
    """Comparison key. One leading www. on the host is ignored.

    This does not change the URL that is stored. hostname() and normalize_url
    still keep a leading www.
    """
    parts = urllib.parse.urlsplit(normalized)
    host = host_key(parts.hostname or "")
    netloc = f"{host}:{parts.port}" if parts.port else host
    return urllib.parse.urlunsplit((parts.scheme, netloc, parts.path, parts.query, ""))


def hostname(url: str) -> str:
    """Lowercased host of a URL. A leading www. is kept."""
    host = urllib.parse.urlsplit(url.strip()).hostname
    if not host:
        return ""
    host = host.lower().rstrip(".")
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError:
        return host
    return host


_URL_TRACKING_PARAMS = frozenset(
    {
        "sc_mode",
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_term",
        "utm_content",
        "fbclid",
        "gclid",
    }
)

_URL_DEDUPE_DROP_PARAMS = _URL_TRACKING_PARAMS | frozenset(
    {
        "trk",
        "trkinfo",
        "msclkid",
        "mc_cid",
        "mc_eid",
        "sfvrsn",
    }
)


def _legacy_drop_tracking_params(query: str) -> str:
    """Tracking-parameter drop set used on master before dedupe-url expansion."""
    if query == "":
        return ""
    kept: list[str] = []
    for piece in query.split("&"):
        if "=" not in piece:
            if piece.casefold() not in _URL_TRACKING_PARAMS:
                kept.append(piece)
            continue
        key, value = piece.split("=", 1)
        if key.casefold() in _URL_TRACKING_PARAMS:
            continue
        kept.append(f"{key}={value}")
    return "&".join(kept)


def _legacy_fold_query(query: str, host: str) -> str:
    decoded = _legacy_drop_tracking_params(urllib.parse.unquote(query))
    if decoded == "":
        return ""
    if host.lower() == "eur-lex.europa.eu":
        return decoded.lower()
    folded: list[str] = []
    for piece in decoded.split("&"):
        if "=" not in piece:
            folded.append(piece.lower())
            continue
        key, value = piece.split("=", 1)
        folded.append(f"{key.lower()}={value}")
    return "&".join(folded)


def _legacy_normalize_url(url: str) -> str:
    parts = urllib.parse.urlsplit(url.strip())
    scheme = parts.scheme.lower()
    host = parts.hostname
    if not host or scheme not in ("http", "https"):
        return url.strip()
    host = host.lower().rstrip(".")
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError:
        pass
    netloc = f"{host}:{parts.port}" if parts.port else host
    path = parts.path or ""
    if len(path) > 1 and path.endswith("/"):
        path = path.rstrip("/")
    return urllib.parse.urlunsplit((scheme, netloc, path, _legacy_fold_query(parts.query, host), ""))


def _dedupe_param_dropped(
    key: str,
    value: str,
    *,
    valueless: bool,
    present_keys: set[str],
) -> bool:
    """Shared drop rule for stored-URL folding and the dedupe comparison key.

    prefLang stays. format and url drop only as a pair. A lone format=pdf stays.
    """
    key_fold = key.casefold()
    if key_fold in _URL_DEDUPE_DROP_PARAMS or key_fold == "_cb":
        return True
    if valueless and (key_fold.startswith("utm") or key_fold.startswith(".")):
        return True
    if key_fold == "com.dotmarketing.htmlpage.language" and value == "1":
        return True
    folded_present = {item.casefold() for item in present_keys}
    if key_fold in {"format", "url"} and "format" in folded_present and "url" in folded_present:
        return True
    if key != key.strip() and value == "":
        return True
    if key_fold == "page" and value == "0":
        return True
    return False


def _split_query_pieces(query: str) -> list[tuple[str, str, bool]]:
    pieces: list[tuple[str, str, bool]] = []
    for piece in query.split("&"):
        if piece == "":
            continue
        if "=" not in piece:
            pieces.append((piece, "", True))
            continue
        key, value = piece.split("=", 1)
        pieces.append((key, value, False))
    return pieces


def _drop_tracking_params(query: str) -> str:
    if query == "":
        return ""
    pieces = _split_query_pieces(query)
    present = {key for key, _value, _valueless in pieces}
    kept: list[str] = []
    for key, value, valueless in pieces:
        if _dedupe_param_dropped(key, value, valueless=valueless, present_keys=present):
            continue
        if valueless:
            kept.append(key)
        else:
            kept.append(f"{key}={value}")
    return "&".join(kept)


def _fold_query(query: str, host: str) -> str:
    """Percent-decode a query. EUR-Lex is case-folded. Other hosts lowercase keys only.

    A plus sign stays a plus sign.
    """
    decoded = _drop_tracking_params(urllib.parse.unquote(query))
    if decoded == "":
        return ""
    if host.lower() == "eur-lex.europa.eu":
        return decoded.lower()
    folded: list[str] = []
    for piece in decoded.split("&"):
        if "=" not in piece:
            folded.append(piece.lower())
            continue
        key, value = piece.split("=", 1)
        folded.append(f"{key.lower()}={value}")
    return "&".join(folded)


def _dedupe_query_pairs(query: str) -> list[tuple[str, str]]:
    if query == "":
        return []
    pairs = urllib.parse.parse_qsl(query, keep_blank_values=True)
    decoded = [
        (urllib.parse.unquote(key), urllib.parse.unquote(value))
        for key, value in pairs
    ]
    present = {key for key, _value in decoded}
    kept: list[tuple[str, str]] = []
    for key, value in decoded:
        if _dedupe_param_dropped(key, value, valueless=value == "", present_keys=present):
            continue
        kept.append((key.casefold(), value))
    kept.sort(key=lambda item: item[0])
    return kept


def _legacy_query_pair_map(query: str) -> dict[str, str]:
    if query == "":
        return {}
    pairs = urllib.parse.parse_qsl(query, keep_blank_values=True)
    kept: dict[str, str] = {}
    for key, value in pairs:
        if key.casefold() in _URL_TRACKING_PARAMS:
            continue
        kept[key.casefold()] = urllib.parse.unquote(value)
    return kept


def dedupe_url_key(url: str) -> str:
    """Comparison key for source URL dedupe. Does not change stored URLs."""
    parts = urllib.parse.urlsplit(url.strip())
    scheme = parts.scheme.lower()
    if scheme not in ("http", "https"):
        return url.strip()
    host = parts.hostname
    if not host:
        return url.strip()
    key_host = host_key(host.rstrip("."))
    try:
        key_host = key_host.encode("idna").decode("ascii")
    except UnicodeError:
        pass
    port = parts.port
    if port in (80, 443):
        port = None
    netloc = f"{key_host}:{port}" if port else key_host
    path = urllib.parse.unquote(parts.path or "")
    if len(path) > 1 and path.endswith("/"):
        path = path.rstrip("/")
    path = path.casefold()
    pairs = _dedupe_query_pairs(parts.query)
    query = urllib.parse.urlencode(pairs, doseq=True)
    return urllib.parse.urlunsplit(("", netloc, path, query, ""))


def _source_dedupe_key(row: ExistingSource) -> str:
    raw = row.url if row.url else row.url_normalized
    return dedupe_url_key(raw)


def _legacy_url_keys_match(row: ExistingSource, hit_url: str) -> bool:
    stored_raw = row.url if row.url else row.url_normalized
    stored_norm = _legacy_normalize_url(stored_raw)
    hit_norm = _legacy_normalize_url(hit_url)
    return www_match_url(stored_norm) == www_match_url(hit_norm)


def _dedupe_extra_reason(row: ExistingSource, hit_url: str) -> str:
    stored_raw = row.url if row.url else row.url_normalized
    stored_parts = urllib.parse.urlsplit(stored_raw.strip())
    hit_parts = urllib.parse.urlsplit(hit_url.strip())
    if stored_parts.scheme.lower() != hit_parts.scheme.lower():
        return "scheme"
    stored_path_raw = urllib.parse.unquote(stored_parts.path or "")
    hit_path_raw = urllib.parse.unquote(hit_parts.path or "")
    if stored_path_raw.casefold() != hit_path_raw.casefold():
        if stored_path_raw.casefold().rstrip("/") == hit_path_raw.casefold().rstrip("/"):
            return "trailing-slash"
        return "case"
    stored_pairs = _legacy_query_pair_map(stored_parts.query)
    hit_pairs = _legacy_query_pair_map(hit_parts.query)
    for name in sorted(set(stored_pairs) | set(hit_pairs)):
        if stored_pairs.get(name) == hit_pairs.get(name):
            continue
        if name == "page" and hit_pairs.get(name) == "0" and name not in stored_pairs:
            return "page-zero"
        return f"param:{name}"
    return "case"


def normalize_url(url: str) -> str:
    """Lowercase scheme and host, drop the fragment and trailing slash, fold the query."""
    parts = urllib.parse.urlsplit(url.strip())
    scheme = parts.scheme.lower()
    host = parts.hostname
    if not host or scheme not in ("http", "https"):
        return url.strip()
    host = host.lower().rstrip(".")
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError:
        pass
    netloc = f"{host}:{parts.port}" if parts.port else host
    path = parts.path or ""
    if len(path) > 1 and path.endswith("/"):
        path = path.rstrip("/")
    return urllib.parse.urlunsplit((scheme, netloc, path, _fold_query(parts.query, host), ""))


def _commission_host(host: str) -> bool:
    return host == "ec.europa.eu" or host.endswith(".ec.europa.eu")


# English words that must not be read as a language. "item" starts with the
# Italian code. "legislation" is absent, so hrlegislation still maps to hr.
_PREF_LANG_COMMON_WORDS = frozenset({
    "about", "after", "again", "all", "also", "and", "any", "are", "back",
    "been", "but", "can", "data", "date", "day", "default", "detail", "each",
    "else", "end", "even", "ever", "file", "final", "find", "first", "for",
    "free", "from", "front", "have", "here", "home", "into", "item", "its",
    "just", "last", "less", "list", "made", "make", "many", "more", "most",
    "much", "name", "need", "new", "news", "next", "none", "not", "now",
    "only", "other", "over", "page", "part", "plan", "please", "plus",
    "point", "policy", "public", "report", "result", "right", "role", "rule",
    "same", "some", "such", "text", "than", "that", "the", "them", "then",
    "there", "these", "they", "this", "time", "true", "very", "were", "what",
    "when", "with", "your",
})


def _recognised_pref_lang(value: str) -> str | None:
    """Exact EU code, or a code plus letters that are not another code or a word.

    hrlegislation maps to hr. item stays unrecognised: it is a common word, not
    Italian. deen stays unrecognised because the remainder is the code en.
    """
    folded = value.strip().lower()
    if folded in EU_LANGUAGE_CODES:
        return folded
    if len(folded) <= 2 or not folded[2:].isalpha() or folded[:2] not in EU_LANGUAGE_CODES:
        return None
    remainder = folded[2:]
    if (
        remainder in EU_LANGUAGE_CODES
        or remainder in _PREF_LANG_COMMON_WORDS
        or folded in _PREF_LANG_COMMON_WORDS
    ):
        return None
    return folded[:2]


def _drop_pref_lang(query: str) -> tuple[str | None, str]:
    """Return a recognised prefLang and the query string with that parameter removed."""
    pref = None
    kept = []
    for key, value in urllib.parse.parse_qsl(query, keep_blank_values=True):
        if key.lower() == "preflang" and pref is None:
            code = _recognised_pref_lang(value)
            if code is not None:
                pref = code
                continue
        kept.append((key, value))
    return pref, urllib.parse.urlencode(kept)


def _english_leading_lang_path(path: str) -> tuple[str | None, str]:
    """A leading /sl/ or /en/ segment on a Commission host, rewritten to /en/."""
    match = re.match(r"^/([A-Za-z]{2})(?=/|$)", path)
    if match is None:
        return None, path
    lang = match.group(1).lower()
    if lang not in EU_LANGUAGE_CODES:
        return None, path
    return lang, "/en" + path[match.end(1) :]


def _english_suffix_path(path: str) -> tuple[str | None, str]:
    match = PATH_SUFFIX_LANG_RE.search(path)
    if match is None or match.group(1).lower() not in EU_LANGUAGE_CODES:
        return None, path
    lang = match.group(1).lower()
    return lang, path[: match.start(1)] + "en" + path[match.end(1) :]


def _english_detail_path(path: str) -> tuple[str | None, str]:
    match = DETAIL_LANG_RE.search(path)
    if match is None or match.group(2).lower() not in EU_LANGUAGE_CODES:
        return None, path
    lang = match.group(2).lower()
    return lang, path[: match.start(2)] + "en" + path[match.end(2) :]


def _page(language_code: str, parts, path: str, query: str) -> PageLanguage:
    english_url = urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, query, ""))
    return PageLanguage(language_code, english_url, normalize_url(english_url))


_KFW_GERMAN_PREFIX = "/Über-die-KfW/Newsroom/Aktuelles/"
_KFW_ENGLISH_PREFIX = "/About-KfW/Newsroom/Latest-News/"

# Hosts whose first path segment "fr" is a language twin of the English page.
# /en/ on these hosts is kept. Do not guess other hosts.
LANGUAGE_VARIANT_DROP_HOSTS = frozenset({"www.banque-france.fr"})


def _kfw_language_page(host: str, parts) -> PageLanguage | None:
    if host != "www.kfw.de":
        return None
    decoded = urllib.parse.unquote(parts.path or "")
    if decoded.startswith(_KFW_GERMAN_PREFIX):
        suffix = decoded[len(_KFW_GERMAN_PREFIX) :]
        return _page("de", parts, _KFW_ENGLISH_PREFIX + suffix, parts.query)
    if decoded.startswith(_KFW_ENGLISH_PREFIX):
        return _page("en", parts, decoded, parts.query)
    return None


def classify_page(url: str) -> PageLanguage | None:
    """Language of a page, and the English URL that source row should use.

    English is not a nested page: the caller keeps it on sources. A URL with
    no language marker returns None and is stored as its own source. EUR-Lex
    /eng and /ita, Commission _en / _sk / prefLang, and ECB index.en.html are
    recognised. rights_class is not chosen here.
    """
    parts = urllib.parse.urlsplit(url.strip())
    host = hostname(url)
    path = parts.path or ""
    if host == "eur-lex.europa.eu":
        legal = LEGAL_CONTENT_LANG_RE.search(path)
        if legal is not None and legal.group(1).lower() in EU_LANGUAGE_CODES:
            lang = legal.group(1).lower()
            english_path = path[: legal.start(1)] + "EN" + path[legal.end(1) :]
            return _page(lang, parts, english_path, parts.query)
        stripped = path[:-1] if len(path) > 1 and path.endswith("/") else path
        if "/eli/" in stripped.lower():
            head, sep, last = stripped.rpartition("/")
            lang = ELI_LANGUAGE_CODES.get(last.lower()) if sep else None
            if lang is not None:
                return _page(lang, parts, head + "/eng", parts.query)
        return None
    if host == "www.ecb.europa.eu":
        match = ECB_LANG_RE.search(path)
        if match is None or match.group(1).lower() not in EU_LANGUAGE_CODES:
            return None
        lang = match.group(1).lower()
        english_path = path[: match.start(1)] + "en" + path[match.end(1) :]
        return _page(lang, parts, english_path, parts.query)
    kfw = _kfw_language_page(host, parts)
    if kfw is not None:
        return kfw
    if not _commission_host(host):
        return None
    pref, english_query = _drop_pref_lang(parts.query)
    suffix, suffix_path = _english_suffix_path(path)
    detail, detail_path = _english_detail_path(path)
    leading, leading_path = _english_leading_lang_path(path)
    if pref is not None and pref != "en":
        if leading is not None and leading != "en":
            english_path = leading_path
        elif suffix is not None:
            english_path = suffix_path
        else:
            english_path = detail_path
        return _page(pref, parts, english_path, english_query)
    if leading is not None and leading != "en":
        return _page(leading, parts, leading_path, english_query)
    if suffix is not None and suffix != "en":
        return _page(suffix, parts, suffix_path, english_query)
    if detail is not None and detail != "en":
        return _page(detail, parts, detail_path, english_query)
    if pref == "en" or suffix == "en" or detail == "en" or leading == "en":
        if leading == "en":
            english_path = leading_path
        elif suffix is not None:
            english_path = suffix_path
        elif detail is not None:
            english_path = detail_path
        else:
            english_path = path
        return _page("en", parts, english_path, english_query)
    return None


def celex_from_url(url: str) -> str | None:
    """CELEX from a CELEX: parameter, or 32022R0858 for that regulation's ELI.

    Other ELI paths are not turned into a CELEX. Search does not invent one.
    """
    decoded = urllib.parse.unquote(url)
    match = CELEX_PARAM_RE.search(decoded)
    if match:
        value = match.group(1).upper()
        if CELEX_VALUE_RE.fullmatch(value):
            return value
        return None
    path = urllib.parse.urlsplit(url).path or ""
    if ELI_2022_858_RE.search(path):
        return "32022R0858"
    return None


def _path_allowed(spec: QuerySpec, url: str) -> bool:
    """True when the host is allowlisted and the theme's path rule matches.

    A host with no path rule may use any path. example.com and www.example.com
    are the same host for the allowlist and for path rules. hostname() itself
    does not strip www.
    """
    host = hostname(url)
    if not domain_allowed(host, spec.include_domains):
        return False
    rule = rule_for_host(spec.path_rules, host)
    if rule is None:
        return True
    path = urllib.parse.urlsplit(url).path or ""
    bare = path[:-1] if len(path) > 1 and path.endswith("/") else path
    if any(path == exact or bare == exact for exact in rule.exact):
        return True
    decoded = urllib.parse.unquote(url).casefold()
    return any(_path_substring_matches(decoded, piece) for piece in rule.any_of_substrings)


_DLT_PATH_TOKEN_RE = re.compile(
    r"(?:"
    r"/dlt(?:/|$|[-_.])|"
    r"[-_.]dlt(?:[-_.]|/|$)|"
    r"dlt-pilot|"
    r"distributed-ledger|"
    r"(?<![a-z])dltr(?![a-z])|"
    r"(?<![a-z])dlt(?![a-z])"
    r")",
    re.IGNORECASE,
)
_LANG_ONLY_QUERY_KEYS = frozenset({"lang", "locale", "l"})
_LANG_SEGMENT_RE = re.compile(r"^[a-z]{2}(?:-[a-z]{2})?$", re.IGNORECASE)
_INDEX_HOME_SEGMENT_RE = re.compile(
    r"^(?:index|home)(?:\.(?:html|htm|aspx|php|jsp))?$",
    re.IGNORECASE,
)
_RELEVANCE_REGEX_CACHE: dict[str, re.Pattern[str]] = {}


def _relevance_regex(pattern: str) -> re.Pattern[str]:
    compiled = _RELEVANCE_REGEX_CACHE.get(pattern)
    if compiled is None:
        compiled = re.compile(pattern)
        _RELEVANCE_REGEX_CACHE[pattern] = compiled
    return compiled


def _url_path_segments(path: str) -> list[str]:
    trimmed = (path or "").strip("/")
    if trimmed == "":
        return []
    return trimmed.split("/")


def _last_path_segment_stem(path: str) -> str:
    segments = _url_path_segments(path)
    if not segments:
        return ""
    last = segments[-1]
    if "." in last:
        last = last.rsplit(".", 1)[0]
    return last.casefold()


def _path_substring_matches(decoded_url: str, piece: str) -> bool:
    needle = piece.casefold()
    if needle in decoded_url:
        return True
    if needle == "/dlt" and _DLT_PATH_TOKEN_RE.search(decoded_url):
        return True
    return False


def _is_print_view_path(path: str) -> bool:
    bare = (path or "").casefold()
    if bare.startswith("/print/"):
        return True
    segments = _url_path_segments(path)
    if not segments:
        return False
    if segments[0].casefold() == "print":
        return True
    index = 0
    if segments[0].casefold() in EU_LANGUAGE_CODES and segments[0].casefold() != "en":
        index = 1
    for offset in range(2):
        position = index + offset
        if position < len(segments) and segments[position].casefold() == "print":
            return True
    return False


def _esma_host(host: str) -> bool:
    return host_key(host) == "esma.europa.eu"


def _listed_language_variant_drop(url: str) -> bool:
    """Drop a /fr/ twin on LANGUAGE_VARIANT_DROP_HOSTS. /en/ is kept."""
    host = hostname(url)
    if host not in LANGUAGE_VARIANT_DROP_HOSTS:
        return False
    segments = _url_path_segments(urllib.parse.urlsplit(url).path or "")
    return bool(segments) and segments[0].casefold() == "fr"


def _esma_language_variant_drop(url: str) -> bool:
    host = hostname(url)
    if not _esma_host(host):
        return False
    path = urllib.parse.urlsplit(url).path or ""
    segments = _url_path_segments(path)
    if len(segments) < 2:
        return False
    lang = segments[0].casefold()
    if lang not in NON_ENGLISH_LANGUAGE_CODES:
        return False
    second = segments[1].casefold()
    return second in {"node", "print"}


def _consilium_host(host: str) -> bool:
    key = host_key(host)
    return key == "consilium.europa.eu" or key.endswith(".consilium.europa.eu")


def video_event_drop_reason(url: str) -> str | None:
    """Drop Consilium live-stream / video event watch pages (drop_reason: video-event).

    Council document PDFs (data.consilium), policy pages (www.consilium), and other
    consilium.europa.eu subdomains are unchanged. Known URLs skip this in map_query.
    """
    host = hostname(url)
    if not _consilium_host(host):
        return None
    key = host_key(host)
    if key == "video.consilium.europa.eu" or key.startswith("video."):
        return "video-event"
    path = urllib.parse.urlsplit(url).path or ""
    segments = _url_path_segments(path)
    if segments and segments[0].casefold() == "event":
        return "video-event"
    return None


def _query_is_language_only(query: str) -> bool:
    if query == "":
        return True
    params = urllib.parse.parse_qsl(query, keep_blank_values=True)
    if not params:
        return True
    return all(key.casefold() in _LANG_ONLY_QUERY_KEYS for key, _value in params)


def _is_site_home_url(parsed: urllib.parse.SplitResult) -> bool:
    if parsed.query and not _query_is_language_only(parsed.query):
        return False
    segments = _url_path_segments(parsed.path)
    if not segments:
        return True
    if len(segments) <= 2 and _INDEX_HOME_SEGMENT_RE.fullmatch(segments[-1]):
        return True
    if len(segments) == 1:
        segment = segments[0]
        if _LANG_SEGMENT_RE.fullmatch(segment):
            return True
        if _INDEX_HOME_SEGMENT_RE.fullmatch(segment):
            return True
        return False
    if len(segments) == 2:
        language, rest = segments
        if _LANG_SEGMENT_RE.fullmatch(language) and _INDEX_HOME_SEGMENT_RE.fullmatch(rest):
            return True
    return False


def relevance_drop_reason(rules: RelevanceFilter, url: str, title: str) -> str | None:
    """Return a drop reason for obvious non-content pages, or None to keep the hit."""
    if not rules.enabled:
        return None
    parsed = urllib.parse.urlsplit(url)
    host = host_key(hostname(url))
    if host == "emeeting.europarl.europa.eu":
        return "agenda"
    if host in rules.protected_hosts:
        return None
    if _is_site_home_url(parsed):
        if host not in rules.home_keep_hosts:
            return "site-home"
        return None
    path = parsed.path or ""
    stem = _last_path_segment_stem(path)
    if stem and _relevance_regex(rules.agenda_stem_regex).fullmatch(stem):
        return "agenda"
    decoded_path = urllib.parse.unquote(path).casefold()
    if path.casefold().endswith(".pdf"):
        return None
    if any(piece in decoded_path for piece in rules.protected_path_substrings):
        return None
    if stem in rules.hub_segments:
        if _relevance_regex(rules.specific_title_regex).search(title or ""):
            return None
        return "hub-page"
    return None


def read_output(exit_code: int, path, opener: Callable = open) -> OutputRead:
    """Parse -o only when this run's exit code is 0.

    A non-zero exit returns before the file is opened. An older file at the
    same path is not a result. Stdout is not accepted here.
    """
    if exit_code != 0:
        return OutputRead("error", f"exit {exit_code}", (), None)
    with opener(path, "r", encoding="utf-8") as handle:
        raw = handle.read()
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return OutputRead("error", "unreadable-json", (), None)
    if not isinstance(payload, dict):
        return OutputRead("error", "unreadable-json", (), None)
    status = payload.get("status")
    if payload.get("type") == "error" or (status is not None and status != "ok"):
        return OutputRead("error", _payload_error(payload), (), _warnings(payload))
    if "results" not in payload and isinstance(payload.get("error"), (dict, str)):
        return OutputRead("error", _payload_error(payload), (), _warnings(payload))
    results = payload.get("results")
    if not isinstance(results, list):
        return OutputRead("error", "unreadable-json", (), None)
    warnings = _warnings(payload)
    if len(results) == 0:
        return OutputRead("empty", None, (), warnings)
    copied = tuple(item for item in results if isinstance(item, dict))
    if len(copied) != len(results):
        return OutputRead("error", "unreadable-json", (), None)
    return OutputRead("ok", None, copied, warnings)


def _warnings(payload: dict) -> tuple[dict, ...] | None:
    raw = payload.get("warnings")
    if not isinstance(raw, list) or len(raw) == 0:
        return None
    kept = tuple(item for item in raw if isinstance(item, dict))
    return kept or None


def _payload_error(payload: dict) -> str:
    err = payload.get("error")
    if isinstance(err, dict):
        message = err.get("message")
        if isinstance(message, str) and message.strip():
            return message.strip()[:500]
    if isinstance(err, str) and err.strip():
        return err.strip()[:500]
    return "api-error"


def _new_uuid() -> str:
    return str(uuid.uuid4())


def merge_outputs(parts: tuple[OutputRead, ...]) -> OutputRead:
    """Join one theme's search files into the single payload map_query reads."""
    results: list[dict] = []
    warnings: list[dict] = []
    seen_urls: set[str] = set()
    for part in parts:
        if part.outcome == "error":
            return part
        if part.outcome not in ("ok", "empty"):
            raise ValueError("outcome")
        for item in part.results:
            if not isinstance(item, dict):
                results.append(item)
                continue
            url = item.get("url")
            if isinstance(url, str):
                if url in seen_urls:
                    continue
                seen_urls.add(url)
            results.append(item)
        if part.warnings:
            warnings.extend(part.warnings)
    stored = tuple(warnings) or None
    if not results:
        return OutputRead("empty", None, (), stored)
    return OutputRead("ok", None, tuple(results), stored)


def _insert_limit(per_query: int, weekly_remaining: int | None) -> int:
    """How many new source rows this map_query call may still insert.

    per_query is the per theme per run cap (config key max_new_sources_per_query,
    fallback MAX_NEW_SOURCES). One map_query covers a theme's merged searches.
    The weekly remaining budget, when passed, can only make that smaller.
    """
    if isinstance(per_query, bool) or not isinstance(per_query, int) or per_query < 0:
        raise ValueError("cap")
    limit = per_query
    if weekly_remaining is None:
        return limit
    if isinstance(weekly_remaining, bool) or not isinstance(weekly_remaining, int):
        raise ValueError("cap")
    return min(limit, max(weekly_remaining, 0))


def map_query(
    *,
    query_name: str,
    output: OutputRead,
    existing: list[ExistingSource],
    fetch_page: Callable[[str], FetchResult],
    exit_code: int | None,
    new_id: Callable[[], str] = _new_uuid,
    languages: list[ExistingLanguage] | None = None,
    max_new_sources: int | None = None,
    weekly_remaining: int | None = None,
) -> QueryPlan:
    """Turn one theme's merged searches into draft writes.

    max_new_sources is the per theme per run cap. Does not set last_verified_at.
    """
    if output.outcome != "ok":
        return QueryPlan(
            query_name=query_name,
            outcome=output.outcome,
            error=output.error,
            warnings=output.warnings,
            result_count=0 if output.outcome == "empty" else None,
            exit_code=exit_code,
            hits=(),
            inserts=(),
            updates=(),
        )

    spec = query_by_name(query_name)
    insert_limit = _insert_limit(
        spec.max_new_sources if max_new_sources is None else max_new_sources,
        weekly_remaining,
    )
    sources = list(existing)
    pages = list(languages or [])
    hits: list[HitPlan] = []
    inserts: list[SourceInsert] = []
    updates: list[SourceUpdate] = []
    language_inserts: list[LanguageInsert] = []
    language_updates: list[LanguageUpdate] = []
    dedupe_extra: list[dict[str, str]] = []
    fetch_cache: dict[str, FetchResult] = {}

    def cached_fetch(url: str) -> FetchResult:
        cached = fetch_cache.get(url)
        if cached is None:
            cached = fetch_page(url)
            fetch_cache[url] = cached
        return cached

    for item in output.results:
        title, url, publish_date = _result_fields(item)
        if url is None:
            return QueryPlan(
                query_name=query_name,
                outcome="error",
                error="result-without-url",
                warnings=output.warnings,
                result_count=None,
                exit_code=exit_code,
                hits=(),
                inserts=(),
                updates=(),
            )
        hit, insert, update, language_insert, language_update = _map_hit(
            spec,
            title=title,
            url=url,
            publish_date=publish_date,
            sources=sources,
            languages=pages,
            fetch_page=cached_fetch,
            inserts=inserts,
            language_inserts=language_inserts,
            new_id=new_id,
            insert_limit=insert_limit,
            dedupe_extra=dedupe_extra,
            query_name=query_name,
        )
        hits.append(hit)
        if insert is not None:
            inserts.append(insert)
        if update is not None:
            updates.append(update)
        if language_insert is not None:
            language_inserts.append(language_insert)
        if language_update is not None:
            language_updates.append(language_update)

    return QueryPlan(
        query_name=query_name,
        outcome="ok",
        error=None,
        warnings=output.warnings,
        result_count=len(output.results),
        exit_code=exit_code,
        hits=tuple(hits),
        inserts=tuple(inserts),
        updates=tuple(updates),
        language_inserts=tuple(language_inserts),
        language_updates=tuple(language_updates),
        dedupe_extra=tuple(dedupe_extra),
    )


def _result_fields(item: dict) -> tuple[str | None, str | None, str | None]:
    raw_url = item.get("url")
    if not isinstance(raw_url, str) or raw_url.strip() == "" or "\x00" in raw_url:
        return None, None, None
    raw_title = item.get("title")
    title = raw_title.strip() if isinstance(raw_title, str) else ""
    raw_date = item.get("publish_date")
    publish_date = raw_date if isinstance(raw_date, str) and DATE_RE.fullmatch(raw_date) else None
    return (title or None), raw_url.strip(), publish_date


def _prefetch_drop(
    title: str | None,
    url: str,
    publish_date: str | None,
    reason: str,
) -> tuple[HitPlan, SourceInsert | None, SourceUpdate | None, LanguageInsert | None, LanguageUpdate | None]:
    return (
        HitPlan(title, url, publish_date, "dropped", None, drop_reason=reason),
        None,
        None,
        None,
        None,
    )


def _known_on_hit(sources: list[ExistingSource], url: str) -> bool:
    matched, _extras = _matches(sources, celex_from_url(url), url)
    return bool(matched)


def _map_hit(
    spec: QuerySpec,
    *,
    title: str | None,
    url: str,
    publish_date: str | None,
    sources: list[ExistingSource],
    languages: list[ExistingLanguage],
    fetch_page: Callable[[str], FetchResult],
    inserts: list[SourceInsert],
    language_inserts: list[LanguageInsert],
    new_id: Callable[[], str],
    insert_limit: int,
    dedupe_extra: list[dict[str, str]] | None = None,
    query_name: str | None = None,
) -> tuple[HitPlan, SourceInsert | None, SourceUpdate | None, LanguageInsert | None, LanguageUpdate | None]:
    scheme = urllib.parse.urlsplit(url).scheme.lower()
    if scheme not in ("http", "https"):
        return _prefetch_drop(title, url, publish_date, "not-http")
    host = hostname(url)
    skip_prefetch = _known_on_hit(sources, url)
    if not skip_prefetch:
        if not domain_allowed(host, spec.include_domains):
            return _prefetch_drop(title, url, publish_date, "not-in-domain")
        if not _path_allowed(spec, url):
            return _prefetch_drop(title, url, publish_date, "path-rule")
        path = urllib.parse.urlsplit(url).path or ""
        if _esma_language_variant_drop(url) or _listed_language_variant_drop(url):
            return _prefetch_drop(title, url, publish_date, "language-variant")
        if _is_print_view_path(path):
            return _prefetch_drop(title, url, publish_date, "print-view")
        video_drop = video_event_drop_reason(url)
        if video_drop is not None:
            return _prefetch_drop(title, url, publish_date, video_drop)
        if spec.relevance is not None:
            dropped = relevance_drop_reason(spec.relevance, url, title or "")
            if dropped is not None:
                return _prefetch_drop(title, url, publish_date, dropped)

    hit_url = url
    classified = classify_page(url)
    rewritten = (
        classified is not None
        and classified.language_code != "en"
        and _ecb_rewrite(host, url, classified, sources)
    )
    if classified is not None and classified.language_code != "en" and not rewritten:
        return _map_language_hit(
            classified,
            title=title,
            url=url,
            publish_date=publish_date,
            sources=sources,
            languages=languages,
            fetch_page=fetch_page,
            language_inserts=language_inserts,
            new_id=new_id,
        )
    if classified is not None:
        url = classified.english_url

    celex = celex_from_url(url)
    normalized = normalize_url(url)
    chosen, extra_rows = _matches(sources, celex, url)
    if dedupe_extra is not None:
        for row in extra_rows:
            dedupe_extra.append(row)
            print(
                "dedupe-extra "
                f"theme={query_name or ''} "
                f"hit={row['hit_url']} "
                f"source={row['source_id']} "
                f"status={row['source_status']} "
                f"reason={row['reason']}",
                file=sys.stderr,
            )
    fetched = fetch_page(url)
    hash_ok = (
        fetched.ok
        and fetched.content_hash is not None
        and fetched.retrieved_at is not None
        and HASH_RE.fullmatch(fetched.content_hash) is not None
        and STAMP_RE.fullmatch(fetched.retrieved_at) is not None
    )
    if not hash_ok:
        if chosen:
            return HitPlan(title, hit_url, publish_date, "deduped", _prefer(chosen).id), None, None, None, None
        if rewritten and fetched.error == "http-404":
            return _prefetch_drop(title, hit_url, publish_date, "http-404")
        hold_reason = fetched.hold_reason if fetched.hold_reason else None
        return HitPlan(title, hit_url, publish_date, "held", None, hold_reason), None, None, None, None

    if chosen:
        hit, insert, update = _apply_known(
            chosen,
            title=title,
            url=url,
            hit_url=hit_url,
            publish_date=publish_date,
            normalized=normalized,
            celex=celex,
            fetched=fetched,
            sources=sources,
            inserts=inserts,
            new_id=new_id,
            query_name=spec.name,
            insert_limit=insert_limit,
        )
        return hit, insert, update, None, None

    if len(inserts) >= insert_limit:
        return HitPlan(title, hit_url, publish_date, "held", None, "cap"), None, None, None, None
    hit, insert, _update = _insert_new(
        title=title,
        url=url,
        hit_url=hit_url,
        publish_date=publish_date,
        normalized=normalized,
        celex=celex,
        fetched=fetched,
        sources=sources,
        supersedes=None,
        new_id=new_id,
        query_name=spec.name,
    )
    return hit, insert, None, None, None


def _ecb_rewrite(
    host: str,
    url: str,
    classified: PageLanguage,
    sources: list[ExistingSource],
) -> bool:
    """An ECB .{lang}.html hit with no stored row is mapped as its .en.html page.

    A translation that is still its own source, or whose English source is
    stored, keeps the language-page path.
    """
    if host != "www.ecb.europa.eu":
        return False
    normalized = normalize_url(url)
    if any(row.review_status in OPEN_OR_APPROVED and row.url_normalized == normalized for row in sources):
        return False
    return _english_parent(sources, classified, celex_from_url(url)) is None


def _english_parent(
    sources: list[ExistingSource],
    classified: PageLanguage,
    celex: str | None,
) -> ExistingSource | None:
    """The stored English source for this page, or None when it is not stored yet."""
    active = [row for row in sources if row.review_status in OPEN_OR_APPROVED]
    by_url = [row for row in active if row.url_normalized == classified.english_url_normalized]
    if by_url:
        return _prefer(by_url)
    if not celex:
        return None
    by_celex = []
    for row in active:
        if not row.celex or row.celex.upper() != celex.upper():
            continue
        # A translation that is still stored as its own source is not the English row.
        marker = classify_page(row.url)
        if marker is not None and marker.language_code != "en":
            continue
        by_celex.append(row)
    if not by_celex:
        return None
    return _prefer(by_celex)


def _language_for(
    languages: list[ExistingLanguage],
    source_id: str,
    language_code: str,
    normalized: str,
) -> ExistingLanguage | None:
    for page in languages:
        if page.url_normalized == normalized:
            return page
        if page.source_id == source_id and page.language_code == language_code:
            return page
    return None


def _map_language_hit(
    classified: PageLanguage,
    *,
    title: str | None,
    url: str,
    publish_date: str | None,
    sources: list[ExistingSource],
    languages: list[ExistingLanguage],
    fetch_page: Callable[[str], FetchResult],
    language_inserts: list[LanguageInsert],
    new_id: Callable[[], str],
) -> tuple[HitPlan, None, None, LanguageInsert | None, LanguageUpdate | None]:
    """Attach a translation to the English source, or hold it when that source is absent."""
    normalized = normalize_url(url)
    if any(
        row.review_status in OPEN_OR_APPROVED and row.url_normalized == normalized
        for row in sources
    ):
        # Still stored as its own source. Do not insert a second one. The
        # migration moves the known drafts; a later run attaches new hits.
        match = _prefer(
            [
                row
                for row in sources
                if row.review_status in OPEN_OR_APPROVED and row.url_normalized == normalized
            ]
        )
        return HitPlan(title, url, publish_date, "deduped", match.id), None, None, None, None

    parent = _english_parent(sources, classified, celex_from_url(url))
    if parent is None:
        return HitPlan(title, url, publish_date, "held", None), None, None, None, None

    fetched = fetch_page(url)
    hash_ok = (
        fetched.ok
        and fetched.content_hash is not None
        and fetched.retrieved_at is not None
        and HASH_RE.fullmatch(fetched.content_hash) is not None
        and STAMP_RE.fullmatch(fetched.retrieved_at) is not None
    )
    current = _language_for(languages, parent.id, classified.language_code, normalized)
    if not hash_ok:
        if current is not None:
            return HitPlan(title, url, publish_date, "deduped", parent.id), None, None, None, None
        # Translations are not content losses. A failed fetch stays a plain hold
        # (hold_reason None) and does not keep the watermark.
        return HitPlan(title, url, publish_date, "held", None), None, None, None, None
    if current is not None and current.content_hash == fetched.content_hash:
        return HitPlan(title, url, publish_date, "deduped", parent.id), None, None, None, None
    if current is not None and any(page.id == current.id for page in language_inserts):
        return HitPlan(title, url, publish_date, "deduped", parent.id), None, None, None, None
    if current is not None:
        if parent.review_status != "draft":
            return HitPlan(title, url, publish_date, "deduped", parent.id), None, None, None, None
        updated = LanguageUpdate(
            current.id,
            fetched.content_hash or "",
            fetched.retrieved_at or "",
            title,
        )
        _replace_language(languages, updated, url, normalized)
        return HitPlan(title, url, publish_date, "deduped", parent.id), None, None, None, updated

    page_id = new_id()
    inserted = LanguageInsert(
        id=page_id,
        source_id=parent.id,
        language_code=classified.language_code,
        url=url,
        url_normalized=normalized,
        title=title,
        content_hash=fetched.content_hash or "",
        retrieved_at=fetched.retrieved_at or "",
    )
    languages.append(
        ExistingLanguage(
            id=page_id,
            source_id=parent.id,
            language_code=classified.language_code,
            url=url,
            url_normalized=normalized,
            content_hash=inserted.content_hash,
            title=title,
        )
    )
    return HitPlan(title, url, publish_date, "deduped", parent.id), None, None, inserted, None


def _replace_language(
    languages: list[ExistingLanguage],
    updated: LanguageUpdate,
    url: str,
    normalized: str,
) -> None:
    for index, page in enumerate(languages):
        if page.id != updated.id:
            continue
        languages[index] = ExistingLanguage(
            id=page.id,
            source_id=page.source_id,
            language_code=page.language_code,
            url=url,
            url_normalized=normalized,
            content_hash=updated.content_hash,
            title=updated.title if updated.title is not None else page.title,
        )
        return


def _stored_celex(row: ExistingSource) -> str:
    if row.celex:
        return row.celex.upper()
    found = celex_from_url(row.url)
    return found or ""


def _matches(
    sources: list[ExistingSource],
    celex: str | None,
    hit_url: str,
) -> tuple[list[ExistingSource], list[dict[str, str]]]:
    active = [row for row in sources if row.review_status in OPEN_OR_APPROVED]
    if celex:
        by_celex = [row for row in active if _stored_celex(row) == celex.upper()]
        if by_celex:
            return by_celex, []
    hit_key = dedupe_url_key(hit_url)
    by_url = [row for row in active if _source_dedupe_key(row) == hit_key]
    extras: list[dict[str, str]] = []
    for row in by_url:
        if _legacy_url_keys_match(row, hit_url):
            continue
        extras.append(
            {
                "hit_url": hit_url,
                "source_id": row.id,
                "source_status": row.review_status,
                "reason": _dedupe_extra_reason(row, hit_url),
            }
        )
    return by_url, extras


def _prefer(rows: list[ExistingSource]) -> ExistingSource:
    for status in ("draft", "needs_review", "approved"):
        for row in rows:
            if row.review_status == status:
                return row
    return rows[0]


def _apply_known(
    chosen: list[ExistingSource],
    *,
    title: str | None,
    url: str,
    hit_url: str,
    publish_date: str | None,
    normalized: str,
    celex: str | None,
    fetched: FetchResult,
    sources: list[ExistingSource],
    inserts: list[SourceInsert],
    new_id: Callable[[], str],
    query_name: str | None = None,
    insert_limit: int | None = None,
) -> tuple[HitPlan, SourceInsert | None, SourceUpdate | None]:
    # A hash that already belongs to one of these rows is the same document.
    # Updating a draft onto an approved row's hash would collide with the
    # unique (url, hash) index.
    same = [row for row in chosen if row.content_hash == fetched.content_hash]
    if same:
        return HitPlan(title, hit_url, publish_date, "deduped", _prefer(same).id), None, None
    target = _prefer(chosen)
    if any(insert.id == target.id for insert in inserts):
        return HitPlan(title, hit_url, publish_date, "deduped", target.id), None, None
    if target.review_status == "needs_review":
        return HitPlan(title, hit_url, publish_date, "deduped", target.id), None, None
    if target.review_status == "draft":
        updated = SourceUpdate(target.id, fetched.content_hash or "", fetched.retrieved_at or "")
        _replace_hash(sources, target.id, fetched.content_hash)
        return HitPlan(title, hit_url, publish_date, "deduped", target.id), None, updated
    # Approved, and the hash is new. An open row for this document would have
    # been preferred above. sources_url_normalized_active_uidx allows one
    # non-rejected row per normalised URL, so a second draft for this URL
    # cannot be inserted and the approved hash is left unchanged. Hold the
    # hit on the approved row. A CELEX-only match whose URL is not stored
    # can still insert a superseding draft.
    hit_key = dedupe_url_key(url)
    if any(
        row.review_status != "rejected" and _source_dedupe_key(row) == hit_key
        for row in sources
    ):
        return HitPlan(title, hit_url, publish_date, "held", target.id), None, None
    limit = MAX_NEW_SOURCES if insert_limit is None else insert_limit
    if len(inserts) >= limit:
        return HitPlan(title, hit_url, publish_date, "held", None, "cap"), None, None
    return _insert_new(
        title=title,
        url=url,
        hit_url=hit_url,
        publish_date=publish_date,
        normalized=normalized,
        celex=celex or (target.celex.upper() if target.celex else None),
        fetched=fetched,
        sources=sources,
        supersedes=target.id,
        new_id=new_id,
        query_name=query_name,
    )


def _insert_new(
    *,
    title: str | None,
    url: str,
    publish_date: str | None,
    normalized: str,
    celex: str | None,
    fetched: FetchResult,
    sources: list[ExistingSource],
    supersedes: str | None,
    new_id: Callable[[], str],
    hit_url: str | None = None,
    query_name: str | None = None,
) -> tuple[HitPlan, SourceInsert, None]:
    source_id = new_id()
    insert = SourceInsert(
        id=source_id,
        url=url,
        url_normalized=normalized,
        title=title,
        celex=celex,
        content_hash=fetched.content_hash or "",
        retrieved_at=fetched.retrieved_at or "",
        supersedes_source_id=supersedes,
        publication_date=_calendar_day(publish_date),
        topic=_topic_for_insert(query_name, supersedes),
        publisher=infer_publisher(url),
    )
    sources.append(
        ExistingSource(
            id=source_id,
            url=url,
            url_normalized=normalized,
            celex=celex,
            content_hash=insert.content_hash,
            review_status="draft",
        )
    )
    return HitPlan(title, hit_url or url, publish_date, "inserted", source_id), insert, None


def _calendar_day(value: str | None) -> str | None:
    """The hit date as a source publication_date, or None. Never a made-up day."""
    if value is None or not DATE_RE.fullmatch(value):
        return None
    try:
        date.fromisoformat(value)
    except ValueError:
        return None
    return value


def _replace_hash(sources: list[ExistingSource], source_id: str, content_hash: str | None) -> None:
    for index, row in enumerate(sources):
        if row.id == source_id:
            sources[index] = ExistingSource(
                id=row.id,
                url=row.url,
                url_normalized=row.url_normalized,
                celex=row.celex,
                content_hash=content_hash,
                review_status=row.review_status,
            )
            return


def render_sql(
    plan: QueryPlan,
    *,
    run_id: str,
    started_at: str,
    finished_at: str,
    after_date: date,
    exit_code: int | None,
) -> str:
    """SQL for one query. Draft inserts only. No approval and no claim or event."""
    _require_uuid(run_id)
    _require_stamp(started_at)
    _require_stamp(finished_at)
    if plan.outcome not in ("ok", "empty", "error"):
        raise ValueError("outcome")
    if load_theme_config().theme_for(plan.query_name) is None:
        raise ValueError("query")
    insert_ids = {insert.id for insert in plan.inserts} | {
        insert.id for insert in plan.language_inserts
    }
    for update in plan.updates:
        if update.id in insert_ids:
            raise ValueError("weekly search update targets a row this plan also inserts")
    for update in plan.language_updates:
        if update.id in insert_ids:
            raise ValueError("weekly search update targets a row this plan also inserts")
    counts = _counts(plan)
    lines = [
        "begin;",
        "set local role ingest;",
        "set local statement_timeout = '60s';",
        "do $$ begin",
        "  if current_user is distinct from 'ingest' then",
        "    raise exception 'weekly search requires the ingest role';",
        "  end if;",
        "end $$;",
    ]
    for update in plan.updates:
        lines.extend(_update_sql(update))
    for insert in plan.inserts:
        lines.extend(_insert_sql(insert))
    for update in plan.language_updates:
        lines.extend(_language_update_sql(update))
    for insert in plan.language_inserts:
        lines.extend(_language_insert_sql(insert))
    lines.extend(
        [
            "insert into ingest_runs (",
            "  id, query_name, started_at, finished_at, after_date, exit_code,",
            "  warnings, result_count, inserted_count, deduped_count, held_count,",
            "  dropped_count, outcome, error",
            ") values (",
            f"  {_sql_uuid(run_id)},",
            f"  {_sql_text(plan.query_name)},",
            f"  {_sql_stamp(started_at)},",
            f"  {_sql_stamp(finished_at)},",
            f"  {_sql_date(after_date.isoformat())},",
            f"  {_sql_int(exit_code)},",
            f"  {_sql_json(plan.warnings)},",
            f"  {_sql_int(plan.result_count)},",
            f"  {counts['inserted']},",
            f"  {counts['deduped']},",
            f"  {counts['held']},",
            f"  {counts['dropped']},",
            f"  {_sql_text(plan.outcome)},",
            f"  {_sql_text(plan.error)}",
            ");",
        ]
    )
    if plan.hits:
        lines.append(
            "insert into draft_hits ("
            "ingest_run_id, query_name, title, url, publish_date, disposition, source_id"
            ") values"
        )
        values = []
        for hit in plan.hits:
            if hit.disposition not in ("inserted", "deduped", "held", "dropped"):
                raise ValueError("disposition")
            values.append(
                "  ("
                f"{_sql_uuid(run_id)}, "
                f"{_sql_text(plan.query_name)}, "
                f"{_sql_text(hit.title)}, "
                f"{_sql_text(hit.url)}, "
                f"{_sql_date(hit.publish_date) if hit.publish_date else 'null'}, "
                f"{_sql_text(hit.disposition)}, "
                f"{_sql_uuid(hit.source_id) if hit.source_id else 'null'}"
                ")"
            )
        lines.append(",\n".join(values) + ";")
    lines.append("commit;")
    script = "\n".join(lines) + "\n"
    # Titles and URLs are untrusted. Look for these words only outside literals.
    bare = re.sub(r"'(?:''|[^'])*'", "''", script).lower()
    for token in (
        "last_verified_at",
        "promote_",
        "insert into claims",
        "insert into events",
        "insert into entities",
        "approved",
    ):
        if token in bare:
            raise ValueError(f"sql refused {token}")
    return script


def _counts(plan: QueryPlan) -> dict[str, int]:
    counts = {"inserted": 0, "deduped": 0, "held": 0, "dropped": 0}
    for hit in plan.hits:
        if hit.disposition not in counts:
            raise ValueError("disposition")
        counts[hit.disposition] += 1
    return counts


def _update_sql(update: SourceUpdate) -> list[str]:
    _require_uuid(update.id)
    _require_hash(update.content_hash)
    _require_stamp(update.retrieved_at)
    return [
        "update sources",
        f"set content_hash = {_sql_text(update.content_hash)},",
        f"    retrieved_at = {_sql_stamp(update.retrieved_at)}",
        f"where id = {_sql_uuid(update.id)}",
        "  and review_status = 'draft';",
        "do $$ begin",
        "  if not exists (",
        "    select 1 from sources",
        f"    where id = {_sql_uuid(update.id)}",
        "      and review_status = 'draft'",
        f"      and content_hash = {_sql_text(update.content_hash)}",
        "  ) then",
        "    raise exception 'weekly search did not update the draft hash';",
        "  end if;",
        "end $$;",
    ]


def _insert_sql(insert: SourceInsert) -> list[str]:
    _require_uuid(insert.id)
    _require_hash(insert.content_hash)
    _require_stamp(insert.retrieved_at)
    if insert.celex is not None and not CELEX_VALUE_RE.fullmatch(insert.celex):
        raise ValueError("celex")
    if insert.supersedes_source_id is not None:
        _require_uuid(insert.supersedes_source_id)
    if insert.url.strip() == "" or insert.url_normalized.strip() == "":
        raise ValueError("url")
    if insert.publication_date is not None and _calendar_day(insert.publication_date) is None:
        raise ValueError("publication_date")
    _require_topic(insert)
    publisher_sql = (
        _sql_text(insert.publisher) if insert.publisher is not None else "null"
    )
    return [
        "insert into sources (",
        "  id, url, url_normalized, title, celex, content_hash, retrieved_at, topic,",
        "  supersedes_source_id, publication_date, publisher",
        ") values (",
        f"  {_sql_uuid(insert.id)},",
        f"  {_sql_text(insert.url)},",
        f"  {_sql_text(insert.url_normalized)},",
        f"  {_sql_text(insert.title)},",
        f"  {_sql_text(insert.celex)},",
        f"  {_sql_text(insert.content_hash)},",
        f"  {_sql_stamp(insert.retrieved_at)},",
        f"  {_sql_text(insert.topic)},",
        f"  {_sql_uuid(insert.supersedes_source_id) if insert.supersedes_source_id else 'null'},",
        f"  {_sql_text(insert.publication_date)},",
        f"  {publisher_sql}",
        ");",
        "do $$ begin",
        "  if not exists (",
        "    select 1 from sources",
        f"    where id = {_sql_uuid(insert.id)}",
        "      and review_status = 'draft'",
        "      and rights_class is null",
        f"      and content_hash = {_sql_text(insert.content_hash)}",
        "  ) then",
        "    raise exception 'weekly search insert was not a draft';",
        "  end if;",
        "end $$;",
    ]


def _language_update_sql(update: LanguageUpdate) -> list[str]:
    _require_uuid(update.id)
    _require_hash(update.content_hash)
    _require_stamp(update.retrieved_at)
    assignments = [
        f"content_hash = {_sql_text(update.content_hash)}",
        f"retrieved_at = {_sql_stamp(update.retrieved_at)}",
    ]
    if update.title is not None:
        assignments.insert(0, f"title = {_sql_text(update.title)}")
    set_clause = ",\n    ".join(assignments)
    return [
        "update source_language_pages",
        f"set {set_clause}",
        f"where id = {_sql_uuid(update.id)}",
        "  and exists (",
        "    select 1 from sources",
        "    where sources.id = source_language_pages.source_id",
        "      and sources.review_status = 'draft'",
        "  );",
        "do $$ begin",
        "  if not exists (",
        "    select 1 from source_language_pages",
        f"    where id = {_sql_uuid(update.id)}",
        f"      and content_hash = {_sql_text(update.content_hash)}",
        "  ) then",
        "    raise exception 'weekly search did not update the language page';",
        "  end if;",
        "end $$;",
    ]


def _language_insert_sql(insert: LanguageInsert) -> list[str]:
    _require_uuid(insert.id)
    _require_uuid(insert.source_id)
    _require_hash(insert.content_hash)
    _require_stamp(insert.retrieved_at)
    if insert.language_code not in NON_ENGLISH_LANGUAGE_CODES:
        raise ValueError("language")
    if insert.url.strip() == "" or insert.url_normalized.strip() == "":
        raise ValueError("url")
    return [
        "insert into source_language_pages (",
        "  id, source_id, language_code, url, url_normalized, title, content_hash, retrieved_at",
        ") values (",
        f"  {_sql_uuid(insert.id)},",
        f"  {_sql_uuid(insert.source_id)},",
        f"  {_sql_text(insert.language_code)},",
        f"  {_sql_text(insert.url)},",
        f"  {_sql_text(insert.url_normalized)},",
        f"  {_sql_text(insert.title)},",
        f"  {_sql_text(insert.content_hash)},",
        f"  {_sql_stamp(insert.retrieved_at)}",
        ");",
        "do $$ begin",
        "  if not exists (",
        "    select 1",
        "    from source_language_pages p",
        "    join sources s on s.id = p.source_id",
        f"    where p.id = {_sql_uuid(insert.id)}",
        f"      and p.source_id = {_sql_uuid(insert.source_id)}",
        f"      and p.language_code = {_sql_text(insert.language_code)}",
        f"      and p.content_hash = {_sql_text(insert.content_hash)}",
        "      and s.review_status <> 'rejected'",
        "  ) then",
        "    raise exception 'weekly search did not attach the language page';",
        "  end if;",
        "end $$;",
    ]


def _require_topic(insert: SourceInsert) -> None:
    """A first insert may carry a mapped label. A superseding draft may not."""
    if insert.supersedes_source_id is not None:
        if insert.topic is not None:
            raise ValueError("topic")
        return
    if insert.topic is None:
        return
    if insert.topic not in load_theme_config().topic_labels():
        raise ValueError("topic")


def _require_uuid(value: str) -> None:
    if not UUID_RE.fullmatch(value):
        raise ValueError("uuid")


def _require_hash(value: str) -> None:
    if not HASH_RE.fullmatch(value):
        raise ValueError("hash")


def _require_stamp(value: str) -> None:
    if not STAMP_RE.fullmatch(value):
        raise ValueError("stamp")


def _sql_text(value: str | None) -> str:
    if value is None:
        return "null"
    if "\x00" in value:
        raise ValueError("nul")
    return "'" + value.replace("'", "''") + "'"


def _sql_uuid(value: str) -> str:
    _require_uuid(value)
    return _sql_text(value) + "::uuid"


def _sql_date(value: str) -> str:
    if not DATE_RE.fullmatch(value):
        raise ValueError("date")
    return _sql_text(value) + "::date"


def _sql_stamp(value: str) -> str:
    _require_stamp(value)
    return _sql_text(value) + "::timestamptz"


def _sql_int(value: int | None) -> str:
    if value is None:
        return "null"
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        raise ValueError("int")
    return str(value)


def _sql_json(value: tuple[dict, ...] | None) -> str:
    if not value:
        return "null"
    encoded = json.dumps(list(value), ensure_ascii=True, separators=(",", ":"))
    return _sql_text(encoded) + "::jsonb"
