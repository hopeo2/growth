"""Tests for the unfollow helpers."""

import os
from datetime import datetime, timedelta

import instapy.unfollow_util as unfollow_util


def test_confirm_unfollow_clicks_visible_role_button(monkeypatch):
    clicked = []

    class _Element:
        text = "Unfollow"

        def is_displayed(self):
            return True

        def get_attribute(self, name):
            return ""

    class _Browser:
        def find_elements(self, by, xpath):
            return [_Element()]

    monkeypatch.setattr(
        unfollow_util,
        "click_element",
        lambda browser, element: clicked.append(element),
    )
    monkeypatch.setattr(unfollow_util, "sleep", lambda *args, **kwargs: None)

    unfollow_util.confirm_unfollow(_Browser())

    assert len(clicked) == 1
    assert clicked[0].text == "Unfollow"


def test_confirm_unfollow_ignores_hidden_candidates(monkeypatch):
    clicked = []

    class _Element:
        text = "Unfollow"

        def is_displayed(self):
            return False

        def get_attribute(self, name):
            return ""

    class _Browser:
        def find_elements(self, by, xpath):
            return [_Element()]

    monkeypatch.setattr(
        unfollow_util,
        "click_element",
        lambda browser, element: clicked.append(element),
    )
    monkeypatch.setattr(unfollow_util, "sleep", lambda *args, **kwargs: None)

    unfollow_util.confirm_unfollow(_Browser())

    assert clicked == []

class _Logger:
    def error(self, message):
        pass

    def info(self, message):
        pass


def test_followed_pool_honours_unfollow_after_window(tmp_path):
    """Only accounts followed at least N days ago are eligible to unfollow."""
    logfolder = str(tmp_path) + os.sep
    now = datetime.now()
    old = (now - timedelta(days=4)).strftime("%Y-%m-%d %H:%M")
    fresh = (now - timedelta(days=1)).strftime("%Y-%m-%d %H:%M")
    (tmp_path / "tester_followedPool.csv").write_text(
        "{} ~ olduser ~ 111,\n{} ~ newuser ~ 222,\n".format(old, fresh),
        encoding="utf-8",
    )

    pool = unfollow_util.set_automated_followed_pool(
        "tester",
        3 * 24 * 60 * 60,
        _Logger(),
        logfolder,
        0,
    )

    assert set(pool["all"]) == {"olduser", "newuser"}
    assert set(pool["eligible"]) == {"olduser"}


def test_followed_pool_without_timestamps_is_eligible(tmp_path):
    """Legacy rows have no timestamp; they must not disappear silently."""
    logfolder = str(tmp_path) + os.sep
    (tmp_path / "tester_followedPool.csv").write_text(
        "legacyuser,\n", encoding="utf-8"
    )

    pool = unfollow_util.set_automated_followed_pool(
        "tester",
        3 * 24 * 60 * 60,
        _Logger(),
        logfolder,
        0,
    )

    assert set(pool["eligible"]) == {"legacyuser"}
