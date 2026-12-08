"""Tests for story rate-limit detection and progressive backoff."""

from types import SimpleNamespace

import pytest
from selenium.common.exceptions import (
    NoSuchElementException,
    WebDriverException,
)

import instapy.instapy as core
import instapy.story_util as story_util


class _Logger:
    def __init__(self):
        self.infos = []
        self.warnings = []

    def info(self, message):
        self.infos.append(message)

    def warning(self, message):
        self.warnings.append(message)


class _Response:
    def __init__(self, status_code=200, payload=None, headers=None):
        self.status_code = status_code
        self._payload = payload
        self.headers = headers or {}

    def json(self):
        if self._payload is None:
            raise ValueError("not JSON")
        return self._payload


class _Session:
    def __init__(self, responses):
        self._responses = list(responses)
        self.calls = []
        self.cookies = _CookieJar()

    def get(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return self._responses.pop(0)


class _CookieJar:
    def set(self, **_kwargs):
        pass


class _Browser:
    def get_cookies(self):
        return []

    def execute_script(self, script):
        # Modern Instagram no longer exposes either legacy global.
        raise WebDriverException("not available")


def test_fetch_user_id_raises_on_429_with_retry_after():
    session = _Session(
        [_Response(status_code=429, headers={"Retry-After": "42"})]
    )

    with pytest.raises(story_util.StoryRateLimitError) as excinfo:
        story_util._fetch_user_id(
            session, {}, "alice", _Logger()
        )

    assert excinfo.value.retry_after == 42


def test_fetch_story_media_raises_on_429_with_retry_after():
    session = _Session(
        [
            _Response(payload={"data": {"user": {"id": "123"}}}),
            _Response(status_code=429, headers={"Retry-After": "30"}),
        ]
    )

    with pytest.raises(story_util.StoryRateLimitError) as excinfo:
        story_util._fetch_story_media_from_api(
            session, {}, "alice", _Logger()
        )

    assert excinfo.value.retry_after == 30


def test_get_story_data_reports_rate_limit(monkeypatch):
    session = _Session(
        [_Response(status_code=429, headers={"Retry-After": "15"})]
    )
    monkeypatch.setattr(story_util.requests, "Session", lambda: session)

    result = story_util.get_story_data(
        _Browser(), "alice", "user", _Logger()
    )

    assert result["status"] == "rate_limited"
    assert result["retry_after"] == 15
    assert result["reels_cnt"] == 0


def test_watch_story_propagates_rate_limit(monkeypatch):
    monkeypatch.setattr(
        story_util, "web_address_navigator", lambda *args, **kwargs: None
    )
    monkeypatch.setattr(story_util.time, "sleep", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        story_util,
        "get_story_data",
        lambda *args, **kwargs: {
            "status": "rate_limited",
            "reels_cnt": 0,
            "liked_cnt": 0,
            "retry_after": 12,
        },
    )

    result = story_util.watch_story(
        object(), "alice", _Logger(), "tag"
    )

    assert result == {
        "reels": 0,
        "liked": 0,
        "status": "rate_limited",
        "retry_after": 12,
    }


def test_watch_story_raises_for_failed_lookup(monkeypatch):
    monkeypatch.setattr(
        story_util, "web_address_navigator", lambda *args, **kwargs: None
    )
    monkeypatch.setattr(story_util.time, "sleep", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        story_util,
        "get_story_data",
        lambda *args, **kwargs: {
            "status": "not_ok",
            "reels_cnt": 0,
            "liked_cnt": 0,
        },
    )

    with pytest.raises(NoSuchElementException):
        story_util.watch_story(object(), "alice", _Logger(), "tag")


def _fake_instapy():
    return SimpleNamespace(
        story_rate_limit_streak=0,
        story_phase_exhausted=False,
        logger=_Logger(),
    )


def test_rate_limit_backoff_grows_then_stops(monkeypatch):
    sleeps = []
    monkeypatch.setattr(
        core.time, "sleep", lambda seconds: sleeps.append(seconds)
    )
    fake = _fake_instapy()
    handle = core.InstaPy._handle_story_rate_limit

    assert handle(fake, {"status": "rate_limited"}) is False
    assert handle(fake, {"status": "rate_limited"}) is False
    assert fake.story_phase_exhausted is False
    assert handle(fake, {"status": "rate_limited"}) is True

    assert fake.story_phase_exhausted is True
    assert sleeps == [30, 60]
    assert "Stopping story phase" in fake.logger.warnings[-1]


def test_rate_limit_honours_retry_after(monkeypatch):
    sleeps = []
    monkeypatch.setattr(
        core.time, "sleep", lambda seconds: sleeps.append(seconds)
    )
    fake = _fake_instapy()

    core.InstaPy._handle_story_rate_limit(
        fake, {"status": "rate_limited", "retry_after": 90}
    )

    assert sleeps == [90]


def test_retry_after_is_capped(monkeypatch):
    sleeps = []
    monkeypatch.setattr(
        core.time, "sleep", lambda seconds: sleeps.append(seconds)
    )
    fake = _fake_instapy()

    core.InstaPy._handle_story_rate_limit(
        fake, {"status": "rate_limited", "retry_after": 9999}
    )

    assert sleeps == [core.STORY_RATE_LIMIT_BACKOFF_MAX]


def test_story_by_users_stops_after_consecutive_rate_limits(monkeypatch):
    sleeps = []
    calls = []
    monkeypatch.setattr(
        core.time, "sleep", lambda seconds: sleeps.append(seconds)
    )

    def fake_watch_story(*args, **kwargs):
        calls.append(args[1])
        return {
            "reels": 0,
            "liked": 0,
            "status": "rate_limited",
            "retry_after": None,
        }

    monkeypatch.setattr(core, "watch_story", fake_watch_story)
    fake = SimpleNamespace(
        aborting=False,
        story_phase_exhausted=False,
        story_rate_limit_streak=0,
        do_story_like=False,
        story_simulate=False,
        story_like_percentage=100,
        logger=_Logger(),
        browser=object(),
        logfolder="",
        stories_liked=0,
        stories_watched=0,
        reels_watched=0,
        quotient_breach=False,
    )
    fake._handle_story_rate_limit = (
        lambda result: core.InstaPy._handle_story_rate_limit(fake, result)
    )

    core.InstaPy.story_by_users(fake, ["a", "b", "c", "d", "e"])

    assert fake.story_phase_exhausted is True
    assert calls == ["a", "b", "c"]
    assert sleeps == [30, 60]


def test_success_resets_the_streak(monkeypatch):
    sleeps = []
    monkeypatch.setattr(
        core.time, "sleep", lambda seconds: sleeps.append(seconds)
    )
    fake = _fake_instapy()
    handle = core.InstaPy._handle_story_rate_limit

    handle(fake, {"status": "rate_limited"})
    assert fake.story_rate_limit_streak == 1

    handle(fake, {"status": "ok"})
    assert fake.story_rate_limit_streak == 0

    handle(fake, {"status": "rate_limited"})
    assert fake.story_rate_limit_streak == 1
    assert sleeps == [30, 30]
