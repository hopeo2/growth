"""Tests for the worker's unfollow rules (3-day rule and inactive accounts)."""

import logging
import os
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

pytest.importorskip("cryptography")

import instapy.relationship_tools as relationship_tools  # noqa: E402
import instapy.unfollow_util as unfollow_util  # noqa: E402
import worker.runner as runner_module  # noqa: E402
from worker.runner import JobRunner, _clear_challenge  # noqa: E402


class _Sink:
    def __init__(self):
        self.events = []
        self.counts = {}

    def add(self, level, message=None, **kwargs):
        self.events.append((level, message))
        self.counts[level] = self.counts.get(level, 0) + 1


class _FakeInstaPy:
    """Only the attributes used by the unfollow phases."""

    def __init__(self, logfolder):
        self.logfolder = logfolder
        self.logger = logging.getLogger("test-unfollow")
        self.browser = object()
        self.aborting = False
        self.unfollowed = 0
        self.calls = []

    def __getattr__(self, name):
        # All InstaPy configuration setters are irrelevant here.
        if name.startswith("set_"):
            return lambda *args, **kwargs: None
        raise AttributeError(name)

    def unfollow_users(self, **kwargs):
        self.calls.append(kwargs)
        self.unfollowed += int(kwargs.get("amount") or 0)

        names = set(kwargs.get("custom_list") or [])
        if not names:
            return

        path = os.path.join(self.logfolder, "tester_followedPool.csv")
        with open(path, encoding="utf-8") as handle:
            rows = handle.readlines()
        with open(path, "w", encoding="utf-8") as handle:
            for row in rows:
                username = row.split(" ~ ")[1].strip().rstrip(",")
                if username not in names:
                    handle.write(row)


def _write_pool(logfolder, rows):
    path = os.path.join(logfolder, "tester_followedPool.csv")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("".join(row + "\n" for row in rows))


def test_classic_unfollow_honours_configured_days(tmp_path, monkeypatch):
    _clear_challenge()
    monkeypatch.setattr(
        runner_module, "_today_usage", lambda *args, **kwargs: {"unfollows": 0}
    )

    instapy = _FakeInstaPy(str(tmp_path))
    runner = JobRunner(config=object(), api=object())
    sink = _Sink()

    runner._run_growth(
        instapy,
        {
            "account": {"username": "tester"},
            "targets": {},
            "settings": {
                "unfollowEnabled": True,
                "unfollowAfterDays": 3,
                "unfollowsPerDay": 40,
                "runsPerDay": 6,
                "interactionsPerRun": 30,
                "maxUnfollowsHourly": 12,
            },
        },
        sink,
        progress=lambda percent: None,
    )

    assert instapy.calls
    call = instapy.calls[0]
    assert call["nonFollowers"] is True
    assert call["unfollow_after"] == 3 * 24 * 60 * 60
    assert call["amount"] == 7


def test_inactive_unfollow_selects_old_and_empty_accounts(tmp_path, monkeypatch):
    now = int(time.time())
    _write_pool(
        str(tmp_path),
        [
            "2026-01-01 10:00 ~ oldposter ~ 1",
            "2026-01-01 10:00 ~ activeposter ~ 2",
            "2026-01-01 10:00 ~ noposts ~ 3",
            "2026-01-01 10:00 ~ unknown ~ 4",
        ],
    )

    activity = {
        "oldposter": {
            "posts": 5,
            "last_post_at": now - 200 * 24 * 60 * 60,
            "is_private": False,
        },
        "activeposter": {
            "posts": 5,
            "last_post_at": now - 2 * 24 * 60 * 60,
            "is_private": False,
        },
        "noposts": {"posts": 0, "last_post_at": None, "is_private": False},
        "unknown": None,
    }
    monkeypatch.setattr(
        relationship_tools,
        "get_profile_activity",
        lambda browser, usernames, logger, should_stop=None: {
            name: activity[name] for name in usernames if name in activity
        },
    )
    monkeypatch.setattr(
        unfollow_util,
        "follow_restriction",
        lambda *args, **kwargs: None,
    )

    instapy = _FakeInstaPy(str(tmp_path))
    runner = JobRunner(config=object(), api=object())
    sink = _Sink()

    removed = runner._unfollow_inactive(
        instapy,
        "tester",
        {
            "inactiveDays": 90,
            "inactiveScanLimit": 40,
            "ignoreUsers": [],
            "interactUsers": [],
        },
        sink,
        allowed=10,
    )

    assert removed == {"oldposter", "noposts"}
    assert instapy.calls[0]["custom_list_enabled"] is True
    assert instapy.calls[0]["custom_list_param"] == "all"
    assert set(instapy.calls[0]["custom_list"]) == {"oldposter", "noposts"}


def test_inactive_unfollow_skips_when_no_budget(tmp_path):
    _write_pool(str(tmp_path), ["2026-01-01 10:00 ~ oldposter ~ 1"])

    instapy = _FakeInstaPy(str(tmp_path))
    runner = JobRunner(config=object(), api=object())
    sink = _Sink()

    removed = runner._unfollow_inactive(
        instapy,
        "tester",
        {"inactiveDays": 90},
        sink,
        allowed=0,
    )

    assert removed == set()
    assert instapy.calls == []
