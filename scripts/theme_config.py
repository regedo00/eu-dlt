#!/usr/bin/env python3
"""Load the weekly per-theme search config.

scripts/theme_queries.json lists every catalog theme. The slug list below is
copied from public.themes in supabase/migrations/20261127090000_ws3c_entity_themes.sql.
Ingest has no SELECT on themes, so this file is the source the weekly job reads.
An invalid file raises ThemeConfigError. Nothing here opens the network or
writes to Postgres.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path

# slug, label. Order is the catalog order in the themes seed.
KNOWN_THEMES: tuple[tuple[str, str], ...] = (
    ("pilot-regime", "DLT Pilot Regime"),
    ("mica", "MiCA"),
    ("misp", "Market Integration & Supervision Package"),
    ("csdr", "CSDR"),
    ("mifid", "MiFID II / MiFIR"),
    ("settlement-finality", "Settlement finality"),
    ("emir", "EMIR"),
    ("licensing", "Licensing & supervision"),
    ("sandbox", "Sandboxes & innovation hubs"),
    ("siu", "Savings & Investments Union"),
    ("trading", "Trading venues (DLT MTF / TSS)"),
    ("settlement", "Settlement & post-trade"),
    ("custody", "Custody, CSDs & registers"),
    ("interoperability", "Interoperability & bridges to TARGET"),
    ("eu-blockchain-infrastructure", "EU blockchain infrastructure"),
    ("wholesale-cb-money", "Central bank money on DLT"),
    ("tokenised-bonds", "Tokenised & DLT-native bonds"),
    ("tokenised-instruments", "Tokenised financial instruments"),
    ("stablecoins", "Stablecoins & e-money tokens"),
    ("crypto-assets", "Crypto-assets (non-securities)"),
    ("collateral", "Collateral"),
    ("primary-issuance", "Primary issuance"),
    ("standards", "Standards & industry coordination"),
    ("cross-border", "International & cross-border"),
)

KNOWN_LABEL_BY_SLUG: dict[str, str] = dict(KNOWN_THEMES)

MONDAY_BATCH_A_CRON = "0 6 * * 1"
MONDAY_BATCH_B_CRON = "0 7 * * 1"
MONDAY_BATCH_C_CRON = "0 8 * * 1"

MONDAY_THEME_BATCHES: dict[str, tuple[str, ...]] = {
    "A": (
        "pilot-regime",
        "mica",
        "misp",
        "emir",
        "licensing",
        "sandbox",
        "siu",
        "trading",
    ),
    "B": (
        "settlement",
        "custody",
        "interoperability",
        "eu-blockchain-infrastructure",
        "wholesale-cb-money",
        "tokenised-bonds",
        "tokenised-instruments",
        "stablecoins",
    ),
    "C": (
        "crypto-assets",
        "collateral",
        "primary-issuance",
        "standards",
        "cross-border",
        "csdr",
        "mifid",
        "settlement-finality",
    ),
}

MONDAY_CRON_TO_BATCH: dict[str, str] = {
    MONDAY_BATCH_A_CRON: "A",
    MONDAY_BATCH_B_CRON: "B",
    MONDAY_BATCH_C_CRON: "C",
}


def monday_batch_theme_slugs(cron: str) -> tuple[str, str]:
    """Return batch label and comma-separated theme slugs for a schedule cron."""
    batch = MONDAY_CRON_TO_BATCH.get(cron.strip())
    if batch is None:
        raise ThemeConfigError(f"unknown Monday schedule cron: {cron!r}")
    return batch, ",".join(MONDAY_THEME_BATCHES[batch])


def assert_monday_batches_cover_catalog() -> None:
    """Each catalog theme appears in exactly one Monday batch."""
    slugs = [slug for slug, _label in KNOWN_THEMES]
    seen: list[str] = []
    for batch in ("A", "B", "C"):
        themes = MONDAY_THEME_BATCHES[batch]
        if len(themes) != 8:
            raise ThemeConfigError(f"Monday batch {batch} must list 8 themes")
        for slug in themes:
            if slug in seen:
                raise ThemeConfigError(f"theme {slug} is in more than one Monday batch")
            if slug not in slugs:
                raise ThemeConfigError(f"Monday batch {batch} lists unknown slug {slug}")
            seen.append(slug)
    if set(seen) != set(slugs):
        raise ThemeConfigError("Monday batches do not cover every catalog theme")


# Used when a theme omits max_new_sources_per_query and the defaults omit it too.
FALLBACK_MAX_NEW_SOURCES = 10

# One ingest_runs row is one theme run. Each theme run performs this many
# Search calls. Counting the row as one call understates the bill. The figure
# is an approximation: a run that stops after the first search still counts
# as three. Past core Task calls are stored on ingest_runs.task_core_calls
# once that column exists; until then the reader counts them as zero.
SEARCHES_PER_THEME_RUN = 3

# Prices in thousandths of a dollar. Search advanced is $5/1,000, Task base
# $10/1,000, Task core $25/1,000. Integer mills keep the guard off binary floats.
SEARCH_MILLS_PER_CALL = 5
TASK_BASE_MILLS_PER_CALL = 10
TASK_CORE_MILLS_PER_CALL = 25

# Shown in the job printout only. The guard does not subtract it.
MONTHLY_FREE_CREDIT_USD = 5.0

SPEND_GUARD_ERROR = "spend-guard"

_HOST_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
HOSTNAME_RE = re.compile(rf"^(?:{_HOST_LABEL}\.)+[a-z]{{2,63}}$")
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

CONFIG_PATH = Path(__file__).with_name("theme_queries.json")


class ThemeConfigError(ValueError):
    """theme_queries.json failed validation."""


@dataclass(frozen=True)
class PathRule:
    host: str
    any_of_substrings: tuple[str, ...]
    exact: tuple[str, ...]


@dataclass(frozen=True)
class ThemeQuery:
    objective: str
    keywords: tuple[str, ...]


@dataclass(frozen=True)
class ThemeSpec:
    """One catalog theme.

    max_new_sources_per_query is a per theme per run cap. One map_query covers
    the theme's merged searches. The JSON key name stays max_new_sources_per_query.
    """

    slug: str
    topic_label: str
    enabled: bool
    legacy_query_names: tuple[str, ...]
    include_domains: tuple[str, ...]
    path_rules: tuple[PathRule, ...]
    max_new_sources_per_query: int
    queries: tuple[ThemeQuery, ...]

    def watermark_names(self) -> tuple[str, ...]:
        """Theme slug plus legacy ingest_runs names, without duplicates."""
        names: list[str] = [self.slug]
        for name in self.legacy_query_names:
            if name not in names:
                names.append(name)
        return tuple(names)


@dataclass(frozen=True)
class ThemeDefaults:
    max_new_sources_per_query: int
    weekly_new_sources_cap: int
    monthly_spend_cap_usd: float


@dataclass(frozen=True)
class RelevanceFilter:
    enabled: bool
    home_keep_hosts: tuple[str, ...]
    hub_segments: tuple[str, ...]
    agenda_stem_regex: str
    protected_hosts: tuple[str, ...]
    protected_path_substrings: tuple[str, ...]
    specific_title_regex: str


_DISABLED_RELEVANCE = RelevanceFilter(False, (), (), "", (), (), "")


@dataclass(frozen=True)
class ThemeConfig:
    defaults: ThemeDefaults
    themes: tuple[ThemeSpec, ...]
    relevance: RelevanceFilter = _DISABLED_RELEVANCE

    def theme_for(self, name: str) -> ThemeSpec | None:
        """The theme whose slug or legacy query name is `name`."""
        for theme in self.themes:
            if theme.slug == name or name in theme.legacy_query_names:
                return theme
        return None

    def label_for(self, name: str) -> str | None:
        theme = self.theme_for(name)
        if theme is None:
            return None
        return theme.topic_label

    def enabled_themes(self) -> tuple[ThemeSpec, ...]:
        return tuple(theme for theme in self.themes if theme.enabled)

    def themes_for_weekly_run(self, theme_slugs: str | None) -> tuple[ThemeSpec, ...]:
        """Catalog order. Empty selection means every enabled theme."""
        if theme_slugs is None or theme_slugs.strip() == "":
            return self.enabled_themes()
        requested: list[str] = []
        for part in theme_slugs.split(","):
            slug = part.strip()
            if slug:
                requested.append(slug)
        if not requested:
            return self.enabled_themes()
        known = {theme.slug for theme in self.themes}
        unknown = [slug for slug in requested if slug not in known]
        if unknown:
            raise ThemeConfigError(f"unknown theme slug(s): {', '.join(unknown)}")
        wanted = set(requested)
        return tuple(theme for theme in self.themes if theme.slug in wanted)

    def topic_labels(self) -> frozenset[str]:
        return frozenset(theme.topic_label for theme in self.themes)

    def monitored_query_names(self) -> tuple[str, ...]:
        """Every slug and legacy name, so older ingest_runs rows still count."""
        names: list[str] = []
        for theme in self.themes:
            for name in theme.watermark_names():
                if name not in names:
                    names.append(name)
        return tuple(names)


_CACHED: ThemeConfig | None = None


def host_key(host: str) -> str:
    """Compare key for a hostname. A leading www. is ignored; hostname() does not do this."""
    value = host.lower().rstrip(".")
    if value.startswith("www."):
        return value[4:]
    return value


def hosts_equivalent(left: str, right: str) -> bool:
    """True when the hosts are equal, or one is the other with a leading www."""
    key = host_key(left)
    return key != "" and key == host_key(right)


def domain_allowed(host: str, domains: tuple[str, ...]) -> bool:
    if host == "":
        return False
    key = host_key(host)
    for domain in domains:
        dom_key = host_key(domain)
        if key == dom_key:
            return True
        if "." not in dom_key:
            continue
        if key.endswith("." + dom_key):
            return True
    return False


def rule_for_host(rules: tuple[PathRule, ...], host: str) -> PathRule | None:
    key = host_key(host)
    for rule in rules:
        rule_key = host_key(rule.host)
        if key == rule_key:
            return rule
        if "." in rule_key and key.endswith("." + rule_key):
            return rule
    return None


def month_search_calls(theme_run_rows: int) -> int:
    """Search calls implied by ingest_runs rows this month.

    The proxy is approximate. Each theme run writes one row and runs
    SEARCHES_PER_THEME_RUN searches, so the row is not one Search call.
    """
    if isinstance(theme_run_rows, bool) or not isinstance(theme_run_rows, int) or theme_run_rows < 0:
        raise ThemeConfigError("theme_run_rows")
    return theme_run_rows * SEARCHES_PER_THEME_RUN


def estimate_spend_mills(
    search_calls: int,
    task_base_calls: int = 0,
    task_core_calls: int = 0,
) -> int:
    """Cost in thousandths of a dollar. Does not subtract the monthly free credit."""
    _require_count(search_calls, "search_calls")
    _require_count(task_base_calls, "task_base_calls")
    _require_count(task_core_calls, "task_core_calls")
    return (
        search_calls * SEARCH_MILLS_PER_CALL
        + task_base_calls * TASK_BASE_MILLS_PER_CALL
        + task_core_calls * TASK_CORE_MILLS_PER_CALL
    )


def estimate_spend_usd(
    search_calls: int,
    task_base_calls: int = 0,
    task_core_calls: int = 0,
) -> float:
    return estimate_spend_mills(search_calls, task_base_calls, task_core_calls) / 1000


def spend_guard_exceeds(
    *,
    month_search_calls: int = 0,
    month_task_base_calls: int = 0,
    month_task_core_calls: int = 0,
    job_search_calls: int = 0,
    job_task_base_calls: int = 0,
    job_task_core_calls: int = 0,
    planned_search_calls: int = 0,
    planned_task_base_calls: int = 0,
    planned_task_core_calls: int = 0,
    cap_usd: float,
) -> bool:
    """True when month-to-date spend plus this job's calls would go over the cap.

    Planned calls are the Search and Task calls about to be made. The $5
    monthly free credit is not subtracted; the printout may show it separately.
    Search totals that come from ingest_runs rows are an approximation.
    """
    if isinstance(cap_usd, bool) or not isinstance(cap_usd, (int, float)) or cap_usd <= 0:
        raise ThemeConfigError("monthly_spend_cap_usd")
    mills = estimate_spend_mills(
        month_search_calls + job_search_calls + planned_search_calls,
        month_task_base_calls + job_task_base_calls + planned_task_base_calls,
        month_task_core_calls + job_task_core_calls + planned_task_core_calls,
    )
    return mills > int(round(float(cap_usd) * 1000))


def spend_printout(estimated_usd: float) -> dict[str, object]:
    """Job log fields. The free credit is display-only and is not a guard input."""
    after = estimated_usd - MONTHLY_FREE_CREDIT_USD
    if after < 0:
        after = 0.0
    return {
        "proxy": "approximate",
        "estimated_usd": estimated_usd,
        "monthly_free_credit_usd": MONTHLY_FREE_CREDIT_USD,
        "estimated_usd_after_free_credit": after,
        "free_credit_applied_to_guard": False,
    }


def themes_blocked_by_spend(
    themes: tuple[ThemeSpec, ...],
    *,
    month_search_calls: int,
    month_task_base_calls: int = 0,
    month_task_core_calls: int = 0,
    job_search_calls: int = 0,
    weekly_remaining: int | None = None,
    cap_usd: float,
) -> tuple[tuple[ThemeSpec, ...], tuple[ThemeSpec, ...]]:
    """Split themes into those that may run and those the spend guard skips.

    A theme that runs is assumed to make one Search call per configured query.
    The first theme that would exceed the cap, and every theme after it, is skipped.

    weekly_remaining is the weekly insert slots still open (weekly_new_sources_cap
    minus inserted so far). When it is set, the check reserves one Task base call
    and one Task core call for each of those slots. That reservation is the same
    on every theme in this call; it is not added again per theme. None means the
    caller is not reserving Task calls.
    """
    planned_tasks = 0
    if weekly_remaining is not None:
        _require_count(weekly_remaining, "weekly_remaining")
        planned_tasks = weekly_remaining
    running: list[ThemeSpec] = []
    blocked: list[ThemeSpec] = []
    job_search = job_search_calls
    stop = False
    for theme in themes:
        planned = len(theme.queries)
        if stop or spend_guard_exceeds(
            month_search_calls=month_search_calls,
            month_task_base_calls=month_task_base_calls,
            month_task_core_calls=month_task_core_calls,
            job_search_calls=job_search,
            planned_search_calls=planned,
            planned_task_base_calls=planned_tasks,
            planned_task_core_calls=planned_tasks,
            cap_usd=cap_usd,
        ):
            stop = True
            blocked.append(theme)
            continue
        running.append(theme)
        job_search += planned
    return tuple(running), tuple(blocked)


def load_theme_config(path: Path | None = None) -> ThemeConfig:
    """Read and validate the config. The default path is cached after the first success."""
    global _CACHED
    if path is None and _CACHED is not None:
        return _CACHED
    target = CONFIG_PATH if path is None else path
    try:
        payload = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ThemeConfigError(f"theme query config is unreadable: {target}") from error
    config = parse_theme_config(payload)
    if path is None:
        _CACHED = config
    return config


def parse_theme_config(payload: object) -> ThemeConfig:
    """Validate a decoded config. Raises ThemeConfigError on the first problem."""
    if not isinstance(payload, dict):
        raise ThemeConfigError("theme query config must be an object")
    _reject_unknown(payload, {"defaults", "themes", "relevance_filter"}, "config")
    defaults = _parse_defaults(payload.get("defaults"))
    relevance = _parse_relevance_filter(payload.get("relevance_filter"))
    raw_themes = payload.get("themes")
    if not isinstance(raw_themes, list):
        raise ThemeConfigError("themes must be a list")
    if len(raw_themes) != len(KNOWN_THEMES):
        raise ThemeConfigError(f"themes must list {len(KNOWN_THEMES)} themes")
    themes: list[ThemeSpec] = []
    seen_slugs: list[str] = []
    legacy_owner: dict[str, str] = {}
    for index, raw in enumerate(raw_themes):
        theme = _parse_theme(raw, index, defaults.max_new_sources_per_query)
        expected_slug, expected_label = KNOWN_THEMES[index]
        if theme.slug != expected_slug:
            raise ThemeConfigError(
                f"themes[{index}] must be {expected_slug} in catalog order"
            )
        if theme.topic_label != expected_label:
            raise ThemeConfigError(
                f"{theme.slug} topic_label must be the public.themes label {expected_label!r}"
            )
        seen_slugs.append(theme.slug)
        for legacy in theme.legacy_query_names:
            if legacy in legacy_owner:
                raise ThemeConfigError(f"legacy query name {legacy} is repeated")
            if legacy in KNOWN_LABEL_BY_SLUG and legacy != theme.slug:
                raise ThemeConfigError(
                    f"legacy query name {legacy} belongs to another theme"
                )
            legacy_owner[legacy] = theme.slug
        themes.append(theme)
    if seen_slugs != [slug for slug, _label in KNOWN_THEMES]:
        raise ThemeConfigError("theme slugs do not match public.themes")
    return ThemeConfig(defaults=defaults, themes=tuple(themes), relevance=relevance)


def _parse_relevance_filter(raw: object) -> RelevanceFilter:
    if raw is None:
        return _DISABLED_RELEVANCE
    if not isinstance(raw, dict):
        raise ThemeConfigError("relevance_filter must be an object")
    _reject_unknown(
        raw,
        {
            "enabled",
            "home_keep_hosts",
            "hub_segments",
            "agenda_stem_regex",
            "protected_hosts",
            "protected_path_substrings",
            "specific_title_regex",
        },
        "relevance_filter",
    )
    enabled = raw.get("enabled")
    if not isinstance(enabled, bool):
        raise ThemeConfigError("relevance_filter.enabled must be true or false")
    home_keep = _relevance_host_list(raw.get("home_keep_hosts"), "relevance_filter.home_keep_hosts")
    hub_segments = _lowercase_string_list(raw.get("hub_segments"), "relevance_filter.hub_segments")
    agenda_stem_regex = _validated_regex(raw.get("agenda_stem_regex"), "relevance_filter.agenda_stem_regex")
    protected_hosts = _relevance_host_list(raw.get("protected_hosts"), "relevance_filter.protected_hosts")
    protected_path_substrings = _lowercase_string_list(
        raw.get("protected_path_substrings"),
        "relevance_filter.protected_path_substrings",
    )
    specific_title_regex = _validated_regex(
        raw.get("specific_title_regex"),
        "relevance_filter.specific_title_regex",
    )
    return RelevanceFilter(
        enabled=enabled,
        home_keep_hosts=home_keep,
        hub_segments=hub_segments,
        agenda_stem_regex=agenda_stem_regex,
        protected_hosts=protected_hosts,
        protected_path_substrings=protected_path_substrings,
        specific_title_regex=specific_title_regex,
    )


def _relevance_host_list(value: object, where: str) -> tuple[str, ...]:
    items = _as_list(value, where)
    if len(items) < 1:
        raise ThemeConfigError(f"{where} must be a non-empty list")
    parsed: list[str] = []
    seen: set[str] = set()
    for item in items:
        host = _hostname(item, where)
        if host.startswith("www."):
            raise ThemeConfigError(f"{where} must list hostnames without a leading www.")
        key = host_key(host)
        if key in seen:
            raise ThemeConfigError(f"{where} repeats hostname {host}")
        seen.add(key)
        parsed.append(key)
    return tuple(parsed)


def _lowercase_string_list(value: object, where: str) -> tuple[str, ...]:
    items = _as_list(value, where)
    if len(items) < 1:
        raise ThemeConfigError(f"{where} must be a non-empty list")
    parsed: list[str] = []
    for item in items:
        text = _non_empty_string(item, where)
        if text != text.casefold():
            raise ThemeConfigError(f"{where} entries must be lowercase")
        parsed.append(text)
    return tuple(parsed)


def _validated_regex(value: object, where: str) -> str:
    if not isinstance(value, str) or value.strip() == "":
        raise ThemeConfigError(f"{where} must be a non-empty string")
    try:
        re.compile(value)
    except re.error as error:
        raise ThemeConfigError(f"{where} is not a valid regex: {error}") from error
    return value


def _parse_defaults(raw: object) -> ThemeDefaults:
    if not isinstance(raw, dict):
        raise ThemeConfigError("defaults must be an object")
    _reject_unknown(
        raw,
        {"max_new_sources_per_query", "weekly_new_sources_cap", "monthly_spend_cap_usd"},
        "defaults",
    )
    if "weekly_new_sources_cap" not in raw:
        raise ThemeConfigError("defaults.weekly_new_sources_cap is required")
    if "monthly_spend_cap_usd" not in raw:
        raise ThemeConfigError("defaults.monthly_spend_cap_usd is required")
    per_query = raw.get("max_new_sources_per_query", FALLBACK_MAX_NEW_SOURCES)
    return ThemeDefaults(
        max_new_sources_per_query=_positive_int(per_query, "defaults.max_new_sources_per_query"),
        weekly_new_sources_cap=_positive_int(raw["weekly_new_sources_cap"], "defaults.weekly_new_sources_cap"),
        monthly_spend_cap_usd=_positive_number(raw["monthly_spend_cap_usd"], "defaults.monthly_spend_cap_usd"),
    )


def _parse_theme(raw: object, index: int, default_cap: int) -> ThemeSpec:
    where = f"themes[{index}]"
    if not isinstance(raw, dict):
        raise ThemeConfigError(f"{where} must be an object")
    _reject_unknown(
        raw,
        {
            "theme_slug",
            "topic_label",
            "enabled",
            "legacy_query_names",
            "include_domains",
            "path_rules",
            "max_new_sources_per_query",
            "queries",
        },
        where,
    )
    slug = raw.get("theme_slug")
    if not isinstance(slug, str) or slug not in KNOWN_LABEL_BY_SLUG:
        raise ThemeConfigError(f"{where}.theme_slug is not one of the 24 public.themes slugs")
    label = raw.get("topic_label")
    if not isinstance(label, str) or label.strip() == "":
        raise ThemeConfigError(f"{where}.topic_label must be a non-empty string")
    enabled = raw.get("enabled")
    if not isinstance(enabled, bool):
        raise ThemeConfigError(f"{where}.enabled must be true or false")
    legacy = _string_list(raw.get("legacy_query_names"), f"{where}.legacy_query_names", slug_like=True)
    domains = _string_list(raw.get("include_domains"), f"{where}.include_domains")
    if len(domains) < 1:
        raise ThemeConfigError(f"{where}.include_domains must list at least one hostname")
    parsed_domains: list[str] = []
    domain_keys: set[str] = set()
    for domain in domains:
        host = _hostname(domain, f"{where}.include_domains")
        key = host_key(host)
        if key in domain_keys:
            raise ThemeConfigError(f"{where} repeats hostname {host}")
        domain_keys.add(key)
        parsed_domains.append(host)
    rules = _parse_path_rules(raw.get("path_rules"), where, tuple(parsed_domains))
    cap_raw = raw.get("max_new_sources_per_query", default_cap)
    cap = _positive_int(cap_raw, f"{where}.max_new_sources_per_query")
    queries = _parse_queries(raw.get("queries"), where)
    return ThemeSpec(
        slug=slug,
        topic_label=label,
        enabled=enabled,
        legacy_query_names=tuple(legacy),
        include_domains=tuple(parsed_domains),
        path_rules=rules,
        max_new_sources_per_query=cap,
        queries=queries,
    )


def _parse_path_rules(
    raw: object,
    where: str,
    domains: tuple[str, ...],
) -> tuple[PathRule, ...]:
    if not isinstance(raw, dict):
        raise ThemeConfigError(f"{where}.path_rules must be an object")
    rules: list[PathRule] = []
    seen: set[str] = set()
    for host, body in raw.items():
        parsed_host = _hostname(host, f"{where}.path_rules")
        key = host_key(parsed_host)
        if key in seen:
            raise ThemeConfigError(f"{where}.path_rules repeats {parsed_host}")
        seen.add(key)
        if not domain_allowed(parsed_host, domains):
            raise ThemeConfigError(
                f"{where}.path_rules host {parsed_host} is not in include_domains"
            )
        if not isinstance(body, dict):
            raise ThemeConfigError(f"{where}.path_rules.{parsed_host} must be an object")
        _reject_unknown(body, {"any_of_substrings", "exact"}, f"{where}.path_rules.{parsed_host}")
        substrings = tuple(
            _non_empty_string(item, f"{where}.path_rules.{parsed_host}.any_of_substrings")
            for item in _as_list(body.get("any_of_substrings", []), f"{where}.path_rules.{parsed_host}.any_of_substrings")
        )
        exact = tuple(
            _exact_path(item, f"{where}.path_rules.{parsed_host}.exact")
            for item in _as_list(body.get("exact", []), f"{where}.path_rules.{parsed_host}.exact")
        )
        if not substrings and not exact:
            raise ThemeConfigError(f"{where}.path_rules.{parsed_host} needs a substring or an exact path")
        rules.append(PathRule(parsed_host, substrings, exact))
    return tuple(rules)


def _parse_queries(raw: object, where: str) -> tuple[ThemeQuery, ...]:
    items = _as_list(raw, f"{where}.queries")
    if not 1 <= len(items) <= 3:
        raise ThemeConfigError(f"{where}.queries must contain 1 to 3 queries")
    queries: list[ThemeQuery] = []
    for index, item in enumerate(items):
        slot = f"{where}.queries[{index}]"
        if not isinstance(item, dict):
            raise ThemeConfigError(f"{slot} must be an object")
        _reject_unknown(item, {"objective", "keywords"}, slot)
        objective = item.get("objective")
        if not isinstance(objective, str) or objective.strip() == "":
            raise ThemeConfigError(f"{slot}.objective must be a non-empty string")
        keywords_raw = _as_list(item.get("keywords"), f"{slot}.keywords")
        if not 1 <= len(keywords_raw) <= 3:
            raise ThemeConfigError(f"{slot}.keywords must contain 1 to 3 keywords")
        keywords = tuple(_non_empty_string(keyword, f"{slot}.keywords") for keyword in keywords_raw)
        queries.append(ThemeQuery(objective, keywords))
    return tuple(queries)


def _hostname(value: object, where: str) -> str:
    if not isinstance(value, str) or HOSTNAME_RE.fullmatch(value) is None:
        raise ThemeConfigError(f"{where} must be a lowercase hostname, not a URL")
    return value


def _exact_path(value: object, where: str) -> str:
    if not isinstance(value, str) or not value.startswith("/") or value.strip() != value:
        raise ThemeConfigError(f"{where} must be a path starting with /")
    return value


def _non_empty_string(value: object, where: str) -> str:
    if not isinstance(value, str) or value.strip() == "":
        raise ThemeConfigError(f"{where} must be a non-empty string")
    return value


def _string_list(value: object, where: str, slug_like: bool = False) -> list[str]:
    items = _as_list(value, where)
    parsed: list[str] = []
    for item in items:
        if not isinstance(item, str) or item.strip() == "":
            raise ThemeConfigError(f"{where} must be a list of strings")
        if slug_like and SLUG_RE.fullmatch(item) is None:
            raise ThemeConfigError(f"{where} entry {item!r} is not a query name")
        parsed.append(item)
    return parsed


def _as_list(value: object, where: str) -> list:
    if not isinstance(value, list):
        raise ThemeConfigError(f"{where} must be a list")
    return value


def _reject_unknown(raw: dict, allowed: set[str], where: str) -> None:
    extra = sorted(set(raw) - allowed)
    if extra:
        raise ThemeConfigError(f"{where} has unknown keys: {', '.join(extra)}")


def _positive_int(value: object, where: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ThemeConfigError(f"{where} must be a positive integer")
    return value


def _positive_number(value: object, where: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0:
        raise ThemeConfigError(f"{where} must be a positive number")
    return float(value)


def _require_count(value: int, where: str) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ThemeConfigError(where)
