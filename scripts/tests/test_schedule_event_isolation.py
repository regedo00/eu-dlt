#!/usr/bin/env python3
"""main() callers must pass when the process looks like a scheduled run with no cron."""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

TESTS = Path(__file__).resolve().parent

# These call weekly_search.main() and do not set GITHUB_EVENT_NAME themselves.
MAIN_CALLERS = (
    "test_theme_queries.ThemeQueryConfigTest.test_main_deadline_skips_remaining_themes_and_still_categorizes",
    "test_theme_queries.ThemeQueryConfigTest.test_main_spend_guard_skips_categorization",
    "test_theme_queries.ThemeQueryConfigTest.test_main_writes_one_row_per_enabled_theme",
    "test_weekly_run_control.WeeklyRunControlTest.test_dry_run_writes_nothing_and_calls_no_task",
    "test_weekly_run_control.WeeklyRunControlTest.test_unknown_theme_slug_stops_before_search",
    "test_weekly_run_resilience.JobExitCodeTest.test_main_emits_warnings_for_missing_body",
    "test_weekly_run_resilience.RunSearchOutputPathTest.test_three_search_failures_record_theme_error_and_continue",
)


class ScheduleEventIsolationTest(unittest.TestCase):
    def test_main_callers_ignore_ambient_schedule_with_empty_cron(self) -> None:
        env = os.environ.copy()
        env["GITHUB_EVENT_NAME"] = "schedule"
        env["GITHUB_EVENT_SCHEDULE"] = ""
        completed = subprocess.run(
            [sys.executable, "-m", "unittest", *MAIN_CALLERS],
            cwd=TESTS,
            env=env,
            capture_output=True,
            text=True,
            check=False,
            timeout=180,
        )
        self.assertEqual(
            completed.returncode,
            0,
            completed.stdout + "\n" + completed.stderr,
        )
        self.assertIn("OK", completed.stderr)


if __name__ == "__main__":
    unittest.main()
