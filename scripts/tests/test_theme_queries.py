#!/usr/bin/env python3
"""Theme query config, path rules, caps, and the spend guard. No network."""

from __future__ import annotations

import copy
import hashlib
import inspect
import json
import os
import sys
import unittest
from contextlib import redirect_stdout
from datetime import date
from io import StringIO
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from categorize import render_match_sql  # noqa: E402
from search_mapper import (  # noqa: E402
    ExistingSource,
    FetchResult,
    OutputRead,
    QueryPlan,
    QuerySpec,
    build_search_argv,
    hostname,
    map_query,
    merge_outputs,
    normalize_url,
    query_by_name,
    relevance_drop_reason,
    render_sql,
    run_after_date,
    search_spec,
    _path_allowed,
)
from theme_config import (  # noqa: E402
    CONFIG_PATH,
    FALLBACK_MAX_NEW_SOURCES,
    KNOWN_THEMES,
    PathRule,
    SEARCHES_PER_THEME_RUN,
    ThemeConfigError,
    domain_allowed,
    estimate_spend_usd,
    host_key,
    load_theme_config,
    month_search_calls,
    parse_theme_config,
    spend_guard_exceeds,
    spend_printout,
    themes_blocked_by_spend,
)
import weekly_search  # noqa: E402
from weekly_search import (  # noqa: E402
    JOB_DEADLINE_SECONDS,
    month_activity_sql,
    spend_guard_plan,
    task_calls_from_categorization,
    watermark_sql,
)
from tests.github_event_isolation import (  # noqa: E402
    pop_github_event_env,
    restore_github_event_env,
)

_SAVED_GITHUB_EVENT: dict[str, str] = {}


def setUpModule() -> None:
    global _SAVED_GITHUB_EVENT
    _SAVED_GITHUB_EVENT = pop_github_event_env()


def tearDownModule() -> None:
    restore_github_event_env(_SAVED_GITHUB_EVENT)


RUN_ID = "33333333-3333-4333-8333-333333333333"
STARTED = "2026-11-17T06:00:00+00:00"
FINISHED = "2026-11-17T06:00:02+00:00"
STAMP = "2026-11-17T12:00:00+00:00"
FIXTURES = Path(__file__).resolve().parent / "fixtures"

SEARCH_REFUSAL = (
    "last_verified_at",
    "promote_",
    "insert into claims",
    "insert into events",
    "insert into entities",
    "approved",
)
MATCH_REFUSAL = (
    "insert into entities",
    "insert into claims",
    "update entities",
    "update claims",
    "update sources",
    "rights_class",
    "approved",
    "set review_status",
    "last_verified_at =",
)


def _ids():
    count = 0

    def new_id() -> str:
        nonlocal count
        count += 1
        return f"22222222-2222-4222-8222-{count:012d}"

    return new_id


def _payload() -> dict:
    return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))


def _map(query_name: str, urls: list[str], **kwargs):
    calls: list[str] = []

    def fetch_page(url: str):
        from search_mapper import FetchResult

        calls.append(url)
        return FetchResult(
            ok=True,
            content_hash=hashlib.sha256(url.encode("utf-8")).hexdigest(),
            retrieved_at=STAMP,
        )

    output = OutputRead(
        outcome="ok",
        error=None,
        results=tuple({"url": url, "title": "Official page", "publish_date": "2026-11-09"} for url in urls),
        warnings=None,
    )
    plan = map_query(
        query_name=query_name,
        output=output,
        existing=[],
        fetch_page=fetch_page,
        exit_code=0,
        new_id=_ids(),
        **kwargs,
    )
    return plan, calls


class ThemeQueryConfigTest(unittest.TestCase):
    def test_config_loads_the_twenty_four_catalog_themes(self) -> None:
        config = load_theme_config()
        self.assertEqual([(theme.slug, theme.topic_label) for theme in config.themes], list(KNOWN_THEMES))
        self.assertEqual(
            [theme.slug for theme in config.enabled_themes()],
            [slug for slug, _label in KNOWN_THEMES],
        )
        self.assertEqual(config.defaults.max_new_sources_per_query, 10)
        self.assertEqual(config.defaults.weekly_new_sources_cap, 80)
        self.assertEqual(config.defaults.monthly_spend_cap_usd, 40)
        self.assertEqual(config.theme_for("pilot-regime").legacy_query_names, ("dltpr",))
        self.assertEqual(config.theme_for("interoperability").legacy_query_names, ("pontes-appia",))
        self.assertEqual(config.label_for("dltpr"), "DLT Pilot Regime")
        self.assertEqual(config.label_for("pontes-appia"), "Interoperability & bridges to TARGET")
        self.assertIn("interoperabilità", config.theme_for("interoperability").queries[2].keywords[1])

    def test_cdp_and_borsa_italiana_load_on_three_themes(self) -> None:
        config = load_theme_config()
        added = ("tokenised-bonds", "primary-issuance", "wholesale-cb-money")
        expected_rules = {
            "cdp.it": ("digital", "blockchain", "tokeniz", "pontes"),
            "borsaitaliana.it": ("/digital-securities/",),
        }
        for slug in added:
            theme = config.theme_for(slug)
            self.assertIsNotNone(theme)
            assert theme is not None
            self.assertIn("cdp.it", theme.include_domains)
            self.assertIn("borsaitaliana.it", theme.include_domains)
            rules = {rule.host: rule.any_of_substrings for rule in theme.path_rules}
            self.assertEqual(rules["cdp.it"], expected_rules["cdp.it"])
            self.assertEqual(rules["borsaitaliana.it"], expected_rules["borsaitaliana.it"])
            self.assertEqual(len(theme.queries), 3)
            for query in theme.queries:
                self.assertLessEqual(len(query.keywords), 3)
        bonds = config.theme_for("tokenised-bonds")
        assert bonds is not None
        self.assertEqual(
            bonds.queries[1].keywords[2],
            "emissione digital bond Decreto FinTech registro DLT",
        )
        self.assertEqual(len(bonds.queries[1].keywords), 3)
        for theme in config.themes:
            if theme.slug in added:
                continue
            self.assertNotIn("cdp.it", theme.include_domains)
            self.assertNotIn("borsaitaliana.it", theme.include_domains)

    def test_tokenised_bonds_keeps_cdp_and_borsa_pages(self) -> None:
        spec = query_by_name("tokenised-bonds")
        self.assertIsNotNone(spec.relevance)
        assert spec.relevance is not None
        kept = (
            "https://www.cdp.it/pages/it/investitori/obbligazioni/digital-bond/digital-green-bond-2026/",
            "https://www.cdp.it/internet26/public/cms/documents/Comunicato-Stampa-n.78-del-10-12-2026-Digital-Green-Bond.pdf",
            "https://www.cdp.it/internet26/public/cms/documents/Comunicato_stampa_n.63_del_29_10_2026_minibond_Site_su_Blockchain.pdf",
            "https://www.borsaitaliana.it/borsa/speciali/digital-securities/dcm/IT0005788291.html",
        )
        for url in kept:
            with self.subTest(url=url):
                self.assertTrue(_path_allowed(spec, url))
                self.assertIsNone(relevance_drop_reason(spec.relevance, url, "Digital bond"))
        self.assertFalse(_path_allowed(spec, "https://www.cdp.it/pages/it/chi-siamo/"))

    def test_invalid_config_fails_loudly(self) -> None:
        base = _payload()

        def rejected(mutate, fragment: str) -> None:
            payload = copy.deepcopy(base)
            mutate(payload)
            with self.assertRaises(ThemeConfigError) as caught:
                parse_theme_config(payload)
            self.assertIn(fragment, str(caught.exception))

        rejected(lambda payload: payload["themes"][0].__setitem__("theme_slug", "not-a-theme"), "public.themes")
        rejected(lambda payload: payload["themes"].pop(), "24")
        rejected(
            lambda payload: payload["themes"][0].__setitem__("include_domains", ["https://esma.europa.eu"]),
            "hostname",
        )
        rejected(
            lambda payload: payload["themes"][0]["include_domains"].append("esma.europa.eu/dlt"),
            "hostname",
        )
        rejected(lambda payload: payload["themes"][9].__setitem__("queries", []), "1 to 3")
        rejected(
            lambda payload: payload["themes"][9]["queries"].append(copy.deepcopy(payload["themes"][9]["queries"][0])),
            "1 to 3",
        )
        rejected(lambda payload: payload["themes"][9]["queries"][1].__setitem__("keywords", []), "1 to 3")
        rejected(
            lambda payload: payload["themes"][9]["queries"][0]["keywords"].extend(["third", "fourth"]),
            "1 to 3",
        )
        rejected(lambda payload: payload["themes"][1].__setitem__("topic_label", "Not MiCA"), "public.themes")
        rejected(
            lambda payload: payload["themes"][0]["path_rules"].__setitem__("example.com", {"exact": ["/keep"]}),
            "include_domains",
        )
        rejected(lambda payload: payload["defaults"].pop("weekly_new_sources_cap"), "weekly_new_sources_cap")
        rejected(lambda payload: payload["themes"][0].__setitem__("enabled", "yes"), "true or false")

    def test_a_missing_per_query_cap_falls_back_to_ten(self) -> None:
        payload = _payload()
        payload["defaults"].pop("max_new_sources_per_query")
        del payload["themes"][1]["max_new_sources_per_query"]
        config = parse_theme_config(payload)
        self.assertEqual(config.defaults.max_new_sources_per_query, FALLBACK_MAX_NEW_SOURCES)
        self.assertEqual(config.theme_for("mica").max_new_sources_per_query, 10)

    def test_relevance_filter_config(self) -> None:
        config = load_theme_config()
        self.assertTrue(config.relevance.enabled)
        self.assertIn("euroclear.com", config.relevance.home_keep_hosts)
        self.assertIn("governance-structure", config.relevance.hub_segments)

        payload = _payload()
        config_with_block = parse_theme_config(payload)
        self.assertTrue(config_with_block.relevance.enabled)

        without = copy.deepcopy(_payload())
        without.pop("relevance_filter")
        disabled = parse_theme_config(without)
        self.assertFalse(disabled.relevance.enabled)

        def rejected(mutate, fragment: str) -> None:
            data = copy.deepcopy(_payload())
            mutate(data)
            with self.assertRaises(ThemeConfigError) as caught:
                parse_theme_config(data)
            self.assertIn(fragment, str(caught.exception))

        rejected(
            lambda data: data["relevance_filter"].__setitem__("agenda_stem_regex", "["),
            "valid regex",
        )
        rejected(
            lambda data: data["relevance_filter"].__setitem__("extra_key", True),
            "unknown keys",
        )
        rejected(
            lambda data: data["relevance_filter"]["hub_segments"].append("Press-Releases"),
            "lowercase",
        )
        rejected(
            lambda data: data["relevance_filter"]["home_keep_hosts"].append("www.esma.europa.eu"),
            "www",
        )

    def test_domain_allowlist_permits_safe_subdomains_only(self) -> None:
        domains = query_by_name("pilot-regime").include_domains
        self.assertIn("consilium.europa.eu", domains)
        self.assertTrue(domain_allowed("data.consilium.europa.eu", domains))
        self.assertTrue(domain_allowed("internet.cnmv.es", domains))
        self.assertFalse(domain_allowed("evil-consilium.europa.eu", domains))
        self.assertFalse(domain_allowed("consilium.europa.eu.evil.test", domains))
        self.assertFalse(domain_allowed("evil-europa.eu", ("europa.eu",)))

    def test_hostname_keeps_www_and_path_rules_treat_it_as_the_same_host(self) -> None:
        self.assertEqual(hostname("https://www.example.com/keep"), "www.example.com")
        self.assertEqual(hostname("https://example.com/keep"), "example.com")
        bare = QuerySpec(
            name="example",
            objective="Find the kept page.",
            keywords=("keyword",),
            include_domains=("example.com",),
            path_rules=(PathRule("example.com", ("/keep",), ()),),
        )
        www = QuerySpec(
            name="example",
            objective="Find the kept page.",
            keywords=("keyword",),
            include_domains=("www.example.com",),
            path_rules=(PathRule("www.example.com", ("/keep",), ()),),
        )
        for spec in (bare, www):
            self.assertTrue(_path_allowed(spec, "https://example.com/keep"))
            self.assertTrue(_path_allowed(spec, "https://www.example.com/keep/extra"))
            self.assertFalse(_path_allowed(spec, "https://example.com/other"))
            self.assertFalse(_path_allowed(spec, "https://www.example.com/other"))
            self.assertTrue(_path_allowed(spec, "https://sub.example.com/keep"))
            self.assertFalse(_path_allowed(spec, "https://evil-example.com/keep"))
            self.assertFalse(_path_allowed(spec, "https://example.com.evil.test/keep"))

    def test_pilot_regime_reproduces_dltpr_on_the_fixtures(self) -> None:
        for name in ("duplicate_s1.json", "new_allowlisted.json"):
            fixture = json.loads((FIXTURES / name).read_text(encoding="utf-8"))
            legacy, legacy_calls = _map_fixture(fixture, "dltpr")
            pilot, pilot_calls = _map_fixture(fixture, "pilot-regime")
            self.assertEqual(
                [hit.disposition for hit in legacy.hits],
                [hit.disposition for hit in pilot.hits],
                name,
            )
            self.assertEqual(len(legacy.inserts), len(pilot.inserts), name)
            self.assertEqual(len(legacy.updates), len(pilot.updates), name)
            self.assertEqual(legacy_calls, pilot_calls, name)
        duplicate, _calls = _map_fixture(
            json.loads((FIXTURES / "duplicate_s1.json").read_text(encoding="utf-8")),
            "pilot-regime",
        )
        fresh, calls = _map_fixture(
            json.loads((FIXTURES / "new_allowlisted.json").read_text(encoding="utf-8")),
            "pilot-regime",
        )
        self.assertEqual(duplicate.hits[0].disposition, "deduped")
        self.assertEqual(fresh.hits[0].disposition, "inserted")
        self.assertEqual(fresh.inserts[0].topic, load_theme_config().label_for("pilot-regime"))
        self.assertEqual(
            calls,
            ["https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/dlt-pilot-regime"],
        )
        dropped, drop_calls = _map(
            "pilot-regime",
            ["https://www.esma.europa.eu/about-esma"],
        )
        self.assertEqual(dropped.hits[0].disposition, "dropped")
        self.assertEqual(dropped.hits[0].drop_reason, "path-rule")
        self.assertEqual(drop_calls, [])
        other_celex, _ignored = _map(
            "pilot-regime",
            ["https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32023R1114"],
        )
        self.assertEqual(other_celex.hits[0].disposition, "dropped")
        bare_esma, bare_calls = _map(
            "pilot-regime",
            ["https://esma.europa.eu/esmas-activities/digital-finance-and-innovation/dlt-pilot-regime"],
        )
        self.assertEqual(bare_esma.hits[0].disposition, "inserted")
        self.assertEqual(len(bare_calls), 1)

    def test_path_rules_for_interoperability(self) -> None:
        allowed, calls = _map(
            "interoperability",
            [
                "https://www.ecb.europa.eu/paym/target/pontes/html/index.en.html",
                "https://ecb.europa.eu/paym/dlt/appia/html/index.en.html",
                "https://www.ecb.europa.eu/home/html/index.en.html",
                "https://eur-lex.europa.eu/legal-content/EN/TXT/",
            ],
        )
        self.assertEqual(
            [hit.disposition for hit in allowed.hits],
            ["inserted", "inserted", "dropped", "inserted"],
        )
        self.assertEqual(len(calls), 3)
        self.assertEqual(len(allowed.inserts), 3)
        legacy, _legacy_calls = _map(
            "pontes-appia",
            ["https://www.ecb.europa.eu/paym/target/pontes/html/index.en.html"],
        )
        self.assertEqual(legacy.hits[0].disposition, "inserted")
        self.assertEqual(legacy.inserts[0].topic, load_theme_config().label_for("pontes-appia"))

    def test_per_query_and_weekly_caps_hold_new_hits(self) -> None:
        urls = [f"https://www.esma.europa.eu/mica-note-{index}" for index in range(11)]
        capped, _calls = _map("mica", urls[:3], max_new_sources=2)
        self.assertEqual([hit.disposition for hit in capped.hits], ["inserted", "inserted", "held"])
        self.assertEqual(len(capped.inserts), 2)
        weekly, _calls = _map("mica", urls[:3], max_new_sources=10, weekly_remaining=1)
        self.assertEqual([hit.disposition for hit in weekly.hits], ["inserted", "held", "held"])
        self.assertEqual(len(weekly.inserts), 1)
        default, _calls = _map("mica", urls)
        self.assertEqual(len(default.inserts), 10)
        self.assertEqual(default.hits[-1].disposition, "held")
        exhausted, _calls = _map("mica", urls[:2], weekly_remaining=0)
        self.assertEqual([hit.disposition for hit in exhausted.hits], ["held", "held"])
        self.assertEqual(exhausted.inserts, ())

    def test_one_ingest_run_row_counts_as_three_search_calls(self) -> None:
        self.assertEqual(SEARCHES_PER_THEME_RUN, 3)
        self.assertEqual(month_search_calls(1), 3)
        self.assertEqual(month_search_calls(0), 0)
        self.assertAlmostEqual(estimate_spend_usd(1), 0.005)
        self.assertAlmostEqual(estimate_spend_usd(month_search_calls(1)), 0.015)
        self.assertAlmostEqual(estimate_spend_usd(0, task_base_calls=1000), 10)
        self.assertAlmostEqual(estimate_spend_usd(0, task_core_calls=1000), 25)
        sql = month_activity_sql(load_theme_config().monitored_query_names())
        self.assertIn("count(*)", sql)
        self.assertIn("'dltpr'", sql)
        self.assertIn("'pilot-regime'", sql)
        self.assertIn("'spend-guard'", sql)
        self.assertNotIn("service_role", sql)

    def test_spend_guard_skips_remaining_themes_without_using_the_free_credit(self) -> None:
        themes = load_theme_config().enabled_themes()
        running, blocked = themes_blocked_by_spend(themes, month_search_calls=0, cap_usd=0.015)
        expected = [slug for slug, _label in KNOWN_THEMES]
        self.assertEqual([theme.slug for theme in running], ["pilot-regime"])
        self.assertEqual([theme.slug for theme in blocked], expected[1:])
        running, blocked = themes_blocked_by_spend(themes, month_search_calls=8000, cap_usd=40)
        self.assertEqual(running, ())
        self.assertEqual([theme.slug for theme in blocked], expected)
        self.assertFalse(
            spend_guard_exceeds(month_search_calls=8000, planned_search_calls=0, cap_usd=40)
        )
        self.assertTrue(
            spend_guard_exceeds(month_search_calls=8000, planned_search_calls=1, cap_usd=40)
        )
        self.assertFalse(
            spend_guard_exceeds(month_task_base_calls=4000, cap_usd=40)
        )
        self.assertTrue(
            spend_guard_exceeds(month_task_base_calls=4001, cap_usd=40)
        )
        self.assertTrue(
            spend_guard_exceeds(month_task_core_calls=1601, cap_usd=40)
        )
        # $45 of searches is $40 after the free credit. The guard still trips.
        self.assertTrue(spend_guard_exceeds(month_search_calls=9000, cap_usd=40))
        shown = spend_printout(estimate_spend_usd(9000))
        self.assertEqual(shown["proxy"], "approximate")
        self.assertEqual(shown["estimated_usd"], 45)
        self.assertEqual(shown["estimated_usd_after_free_credit"], 40)
        self.assertIs(shown["free_credit_applied_to_guard"], False)
        plan = spend_guard_plan("mica")
        self.assertEqual(plan.outcome, "error")
        self.assertEqual(plan.error, "spend-guard")
        self.assertEqual(plan.inserts, ())
        sql = _sql(plan)
        self.assertIn("'spend-guard'", sql)
        self.assertIn("'mica'", sql)
        self.assertNotIn("last_verified_at", sql)

    def test_one_keyword_queries_build_a_search_command(self) -> None:
        config = load_theme_config()
        secret = "super-secret-key"
        for slug in ("siu", "eu-blockchain-infrastructure"):
            theme = config.theme_for(slug)
            singles = [query for query in theme.queries if len(query.keywords) == 1]
            self.assertGreaterEqual(len(singles), 1, slug)
            for query in singles:
                argv = build_search_argv(search_spec(theme, query), date(2026, 11, 9), f"/tmp/{slug}.json")
                quoted = [argv[index + 1] for index, flag in enumerate(argv) if flag == "-q"]
                self.assertEqual(argv[0:3], ["parallel-cli", "search", query.objective])
                self.assertEqual(quoted, list(query.keywords))
                self.assertEqual(quoted[0], query.keywords[0])
                self.assertNotIn("--mode", argv)
                self.assertNotIn("--location", argv)
                self.assertNotIn("--session-id", argv)
                self.assertNotIn("monitor", argv)
                self.assertNotIn(secret, argv)
                self.assertIn("--json", argv)
                self.assertIn("--after-date", argv)
                self.assertEqual(argv[argv.index("--max-results") + 1], "10")

    def test_watermark_uses_the_latest_after_date_across_legacy_names(self) -> None:
        pilot = load_theme_config().theme_for("pilot-regime")
        sql = watermark_sql(pilot.watermark_names())
        self.assertIn("'pilot-regime'", sql)
        self.assertIn("'dltpr'", sql)
        self.assertIn("outcome in ('ok', 'empty')", sql)
        self.assertIn("order by after_date desc nulls last, started_at desc", sql)
        self.assertIn("set local role ingest;", sql)
        misp = watermark_sql(load_theme_config().theme_for("misp").watermark_names())
        self.assertEqual(misp.count("'misp'"), 1)
        bridges = watermark_sql(load_theme_config().theme_for("interoperability").watermark_names())
        self.assertIn("'pontes-appia'", bridges)
        self.assertIn("'interoperability'", bridges)

    def test_render_sql_accepts_a_theme_slug(self) -> None:
        plan = QueryPlan(
            query_name="pilot-regime",
            outcome="empty",
            error=None,
            warnings=None,
            result_count=0,
            exit_code=0,
            hits=(),
            inserts=(),
            updates=(),
        )
        sql = _sql(plan)
        self.assertIn("'pilot-regime'", sql)
        self.assertIn("'empty'", sql)
        refused = QueryPlan(
            query_name="not-a-theme",
            outcome="empty",
            error=None,
            warnings=None,
            result_count=0,
            exit_code=0,
            hits=(),
            inserts=(),
            updates=(),
        )
        with self.assertRaises(ValueError):
            _sql(refused)

    def test_merged_theme_results_are_one_map(self) -> None:
        first = OutputRead(
            "ok",
            None,
            ({"url": "https://www.esma.europa.eu/mica-a", "title": "A", "publish_date": "2026-11-09"},),
            None,
        )
        second = OutputRead(
            "empty",
            None,
            (),
            ({"message": "kept"},),
        )
        third = OutputRead(
            "ok",
            None,
            ({"url": "https://www.esma.europa.eu/mica-b", "title": "B", "publish_date": "2026-11-09"},),
            None,
        )
        merged = merge_outputs((first, second, third))
        self.assertEqual(merged.outcome, "ok")
        self.assertEqual(len(merged.results), 2)
        self.assertEqual(merged.warnings, ({"message": "kept"},))
        from search_mapper import FetchResult

        def fetch_page(url: str) -> FetchResult:
            return FetchResult(
                ok=True,
                content_hash=hashlib.sha256(url.encode("utf-8")).hexdigest(),
                retrieved_at=STAMP,
            )

        mapped = map_query(
            query_name="mica",
            output=merged,
            existing=[],
            fetch_page=fetch_page,
            exit_code=0,
            new_id=_ids(),
        )
        self.assertEqual(mapped.query_name, "mica")
        self.assertEqual(len(mapped.inserts), 2)
        self.assertEqual(mapped.inserts[0].topic, "MiCA")

    def test_refusal_lists_stay_in_both_renderers(self) -> None:
        search_source = inspect.getsource(render_sql)
        match_source = inspect.getsource(render_match_sql)
        for token in SEARCH_REFUSAL:
            self.assertIn(f'"{token}"', search_source)
        for token in MATCH_REFUSAL:
            self.assertIn(f'"{token}"', match_source)
        counts = task_calls_from_categorization(
            {
                "sources": [
                    {"processors": ["base"]},
                    {"processors": ["base", "core"]},
                    {"processor": "base"},
                ]
            }
        )
        self.assertEqual(counts, (3, 1))

    def test_weekly_cron_stays_monday_0600_utc(self) -> None:
        text = (ROOT / ".github/workflows/weekly-search.yml").read_text(encoding="utf-8")
        weekly = (ROOT / "scripts/weekly_search.py").read_text(encoding="utf-8")
        main = weekly[weekly.index("def main"):]
        self.assertIn('- cron: "0 6 * * 1"', text)
        self.assertLess(main.index("for theme in selected_themes:"), main.index("_categorize_pending"))
        self.assertIn("languages=languages", weekly)
        self.assertIn("themes_blocked_by_spend", main)
        self.assertIn('"scope": "per job"', weekly)
        self.assertIn("WEEKLY_THEMES", weekly)
        self.assertIn("WEEKLY_DRY_RUN", weekly)
        self.assertIn("timeout-minutes: 90", text)
        self.assertEqual(JOB_DEADLINE_SECONDS, 50 * 60)

    def test_www_and_bare_host_match_without_rewriting_the_stored_url(self) -> None:
        bare = "https://esma.europa.eu/mica-www-dup"
        www = "https://www.esma.europa.eu/mica-www-dup"
        self.assertNotEqual(normalize_url(bare), normalize_url(www))
        self.assertEqual(hostname(www), "www.esma.europa.eu")
        same = "c" * 64
        other = "d" * 64
        approved = ExistingSource(
            id="5f3c20d6-10f3-4b5d-87d7-c865f4bcd513",
            url=www,
            url_normalized=normalize_url(www),
            celex=None,
            content_hash=same,
            review_status="approved",
        )
        deduped = map_query(
            query_name="mica",
            output=_one_hit(bare),
            existing=[approved],
            fetch_page=_fetch(same),
            exit_code=0,
        )
        self.assertEqual(deduped.hits[0].disposition, "deduped")
        self.assertEqual(deduped.inserts, ())
        self.assertEqual(approved.url_normalized, normalize_url(www))

        held = map_query(
            query_name="mica",
            output=_one_hit(bare),
            existing=[approved],
            fetch_page=_fetch(other),
            exit_code=0,
        )
        self.assertEqual(held.hits[0].disposition, "held")
        self.assertIsNone(held.hits[0].hold_reason)
        self.assertEqual(held.inserts, ())
        self.assertEqual(held.hits[0].source_id, approved.id)

        draft = ExistingSource(
            id="11111111-1111-4111-8111-111111111111",
            url=www,
            url_normalized=normalize_url(www),
            celex=None,
            content_hash=same,
            review_status="draft",
        )
        updated = map_query(
            query_name="mica",
            output=_one_hit(bare),
            existing=[draft],
            fetch_page=_fetch(other),
            exit_code=0,
        )
        self.assertEqual(updated.hits[0].disposition, "deduped")
        self.assertEqual(updated.inserts, ())
        self.assertEqual(updated.updates[0].id, draft.id)
        self.assertEqual(draft.url_normalized, normalize_url(www))

        pair = OutputRead(
            "ok",
            None,
            (
                {"url": bare, "title": "Bare", "publish_date": "2026-11-09"},
                {"url": www, "title": "WWW", "publish_date": "2026-11-09"},
            ),
            None,
        )
        once = map_query(
            query_name="mica",
            output=pair,
            existing=[],
            fetch_page=_fetch(same),
            exit_code=0,
            new_id=_ids(),
        )
        self.assertEqual([hit.disposition for hit in once.hits], ["inserted", "deduped"])
        self.assertEqual(len(once.inserts), 1)
        self.assertEqual(once.inserts[0].url, bare)
        self.assertNotIn("www.", once.inserts[0].url_normalized)

    def test_cap_held_hit_keeps_the_previous_watermark(self) -> None:
        previous = date(2026, 11, 10)
        today = date(2026, 11, 17)
        weekly, _calls = _map("mica", ["https://www.esma.europa.eu/mica-cap-hold"], weekly_remaining=0)
        self.assertEqual(weekly.hits[0].disposition, "held")
        self.assertEqual(weekly.hits[0].hold_reason, "cap")
        self.assertEqual(run_after_date(weekly, previous, today), previous)
        per_theme, _calls = _map(
            "mica",
            [
                "https://www.esma.europa.eu/mica-cap-a",
                "https://www.esma.europa.eu/mica-cap-b",
            ],
            max_new_sources=1,
        )
        self.assertEqual(per_theme.hits[1].hold_reason, "cap")
        self.assertEqual(run_after_date(per_theme, previous, today), previous)
        fixture = json.loads((FIXTURES / "approved_esma_new_hash.json").read_text(encoding="utf-8"))
        pr1, _calls = _map_fixture(fixture, "dltpr")
        self.assertEqual(pr1.hits[0].disposition, "held")
        self.assertIsNone(pr1.hits[0].hold_reason)
        self.assertEqual(run_after_date(pr1, previous, today), today)
        self.assertIn("_watermark_for_plan", inspect.getsource(weekly_search._persist_plan))

    def test_planned_task_calls_trip_the_spend_guard(self) -> None:
        themes = load_theme_config().enabled_themes()
        running, blocked = themes_blocked_by_spend(
            themes,
            month_search_calls=0,
            month_task_base_calls=3990,
            weekly_remaining=0,
            cap_usd=40,
        )
        expected = [slug for slug, _label in KNOWN_THEMES]
        self.assertEqual(len(running) + len(blocked), len(expected))
        self.assertEqual(running[0].slug, "pilot-regime")
        self.assertGreater(len(blocked), 0)
        running, blocked = themes_blocked_by_spend(
            themes,
            month_search_calls=0,
            month_task_base_calls=3990,
            weekly_remaining=80,
            cap_usd=40,
        )
        self.assertEqual(running, ())
        self.assertEqual(len(blocked), len(expected))

    def test_more_than_three_keywords_are_refused(self) -> None:
        spec = QuerySpec(
            name="mica",
            objective="Find a page",
            keywords=("one", "two", "three", "four"),
            include_domains=("esma.europa.eu",),
        )
        with self.assertRaises(ValueError):
            build_search_argv(spec, date(2026, 11, 9), "/tmp/too-many.json")

    def test_main_writes_one_row_per_enabled_theme(self) -> None:
        code, captured, categorize_calls, printed = _drive_main(month_inserted=0, past_deadline=False)
        self.assertEqual(code, 0)
        self.assertEqual(len(categorize_calls), 1)
        inserts = [sql for sql in captured if "insert into ingest_runs" in sql]
        self.assertEqual(len(inserts), len(KNOWN_THEMES))
        for slug, _label in KNOWN_THEMES:
            self.assertTrue(any(f"'{slug}'" in sql for sql in inserts), slug)
        self.assertIn("per job", printed)

    def test_main_spend_guard_skips_categorization(self) -> None:
        code, captured, categorize_calls, _printed = _drive_main(month_inserted=3990, past_deadline=False)
        self.assertEqual(code, 1)
        self.assertEqual(categorize_calls, [])
        inserts = [sql for sql in captured if "insert into ingest_runs" in sql]
        self.assertEqual(len(inserts), 1)
        self.assertIn("'spend-guard'", inserts[0])
        self.assertIn("'pilot-regime'", inserts[0])

    def test_main_deadline_skips_remaining_themes_and_still_categorizes(self) -> None:
        code, captured, categorize_calls, printed = _drive_main(month_inserted=0, past_deadline=True)
        self.assertEqual(code, 0)
        self.assertEqual(len(categorize_calls), 1)
        self.assertFalse(any("insert into ingest_runs" in sql for sql in captured))
        for slug in ("pilot-regime", "mica", "misp"):
            self.assertIn(slug, printed)
        self.assertIn("skipped themes:", printed)


def _sql(plan: QueryPlan) -> str:
    return render_sql(
        plan,
        run_id=RUN_ID,
        started_at=STARTED,
        finished_at=FINISHED,
        after_date=date(2026, 11, 17),
        exit_code=0 if plan.exit_code is None else plan.exit_code,
    )


def _map_fixture(fixture: dict, query_name: str):
    from search_mapper import ExistingSource, FetchResult

    calls: list[str] = []

    def fetch_page(url: str) -> FetchResult:
        calls.append(url)
        item = fixture["fetches"][url]
        if "body" in item:
            content_hash = hashlib.sha256(item["body"].encode("utf-8")).hexdigest()
        else:
            content_hash = item["content_hash"]
        return FetchResult(ok=True, content_hash=content_hash, retrieved_at=item["retrieved_at"])

    output = OutputRead(
        outcome="ok" if fixture["output"]["results"] else "empty",
        error=None,
        results=tuple(item for item in fixture["output"]["results"] if isinstance(item, dict)),
        warnings=None,
    )
    sources = [
        ExistingSource(
            id=row["id"],
            url=row["url"],
            url_normalized=row["url_normalized"],
            celex=row.get("celex"),
            content_hash=row.get("content_hash"),
            review_status=row["review_status"],
        )
        for row in fixture["existing"]
    ]
    plan = map_query(
        query_name=query_name,
        output=output,
        existing=sources,
        fetch_page=fetch_page,
        exit_code=0,
        new_id=_ids(),
    )
    return plan, calls


def _one_hit(url: str) -> OutputRead:
    return OutputRead(
        "ok",
        None,
        ({"url": url, "title": "Official page", "publish_date": "2026-11-09"},),
        None,
    )


def _fetch(content_hash: str):
    def fetch_page(url: str) -> FetchResult:
        return FetchResult(ok=True, content_hash=content_hash, retrieved_at=STAMP)

    return fetch_page


def _drive_main(*, month_inserted: int, past_deadline: bool):
    captured: list[str] = []
    categorize_calls: list[str] = []
    searches: list[str] = []
    ticks = {"n": 0}

    def fake_psql(database_url: str, sql: str) -> str:
        captured.append(sql)
        if "theme_runs" in sql:
            return json.dumps({"theme_runs": 0, "inserted": month_inserted})
        if "json_build_object" in sql:
            return json.dumps({"after_date": "2026-11-10", "sources": [], "languages": []})
        return ""

    def fake_search(spec, after_date, out_path):
        searches.append(spec.name)
        attempt = out_path.parent / f"{out_path.name}.attempt0"
        attempt.write_text('{"results": []}', encoding="utf-8")
        return 0, "", 1, attempt

    def fake_clock() -> float:
        ticks["n"] += 1
        if past_deadline and ticks["n"] > 1:
            return float(JOB_DEADLINE_SECONDS) + 1
        return 0.0

    def fake_categorize(database_url: str, **kwargs) -> dict:
        categorize_calls.append(database_url)
        return {"sources": []}

    env = {
        "PARALLEL_API_KEY": "test-key",
        "INGEST_DATABASE_URL": "postgres://ingest@localhost/db",
    }
    buf = StringIO()
    with patch.dict(os.environ, env, clear=False):
        with (
            patch.object(weekly_search, "_assert_cli_help", lambda: None),
            patch.object(weekly_search, "_assert_ingest_role", lambda url: None),
            patch.object(weekly_search, "_assert_authenticated", lambda: None),
            patch.object(weekly_search, "_run_psql", fake_psql),
            patch.object(weekly_search, "_run_search", fake_search),
            patch.object(weekly_search, "_monotonic", fake_clock),
            patch.object(weekly_search, "_categorize_pending", fake_categorize),
        ):
            with redirect_stdout(buf):
                code = weekly_search.main()
    if month_inserted == 3990 or past_deadline:
        assert searches == [], searches
    return code, captured, categorize_calls, buf.getvalue()


if __name__ == "__main__":
    unittest.main()
