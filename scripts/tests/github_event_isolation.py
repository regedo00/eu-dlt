"""Drop the ambient GitHub event around mapper tests.

A scheduled workflow sets GITHUB_EVENT_NAME=schedule on every job, including
mapper-tests. weekly_search.main() then reads GITHUB_EVENT_SCHEDULE, which is
only set on the search job. Tests that call main() without choosing an event
must not inherit that pair.
"""

from __future__ import annotations

import os

GITHUB_EVENT_ENV_KEYS = ("GITHUB_EVENT_NAME", "GITHUB_EVENT_SCHEDULE")


def pop_github_event_env() -> dict[str, str]:
    """Remove the GitHub event variables and return the previous values."""
    saved: dict[str, str] = {}
    for key in GITHUB_EVENT_ENV_KEYS:
        if key in os.environ:
            saved[key] = os.environ.pop(key)
    return saved


def restore_github_event_env(saved: dict[str, str]) -> None:
    """Put back the values from pop_github_event_env and drop any leaked keys."""
    for key in GITHUB_EVENT_ENV_KEYS:
        os.environ.pop(key, None)
    os.environ.update(saved)
