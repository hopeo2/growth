"""Tests for the worker's runtime security-check handling."""

import base64
import logging
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

import instapy.challenge_util as challenge_util

# The worker package lives at the repository root, not inside instapy-00.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

# The worker needs `cryptography`; skip these checks in the InstaPy-only venv.
pytest.importorskip("cryptography")

import worker.runner as runner_module  # noqa: E402
from worker.runner import (  # noqa: E402
    JobDeferred,
    JobRunner,
    _challenge_pending,
    _clear_challenge,
    _consume_challenge,
)


class _Browser:
    def __init__(self, url):
        self.current_url = url


class _Api:
    def __init__(self):
        self.calls = []
        self.verification_calls = []

    def security_check(
        self, job_id, reason, message, screenshot=None, page_url=None
    ):
        self.calls.append((job_id, reason, message, screenshot, page_url))

    def verification_pending(self, job_id, reason, message):
        self.verification_calls.append(("pending", job_id, reason, message))
        return True

    def verification_cleared(self, job_id):
        self.verification_calls.append(("cleared", job_id))


class _Sink:
    def __init__(self):
        self.events = []

    def add(self, level, message=None, **kwargs):
        self.events.append((level, message))

    def flush(self):
        pass


def test_runner_helpers_round_trip_a_challenge():
    _clear_challenge()
    challenge_util.note_challenge(
        _Browser("https://www.instagram.com/accounts/suspended/")
    )

    assert _challenge_pending() == "suspended"
    assert _consume_challenge() == "suspended"
    assert _challenge_pending() is None


def test_suspended_security_check_message_is_specific():
    runner = JobRunner.__new__(JobRunner)
    runner._api = _Api()
    sink = _Sink()

    runner._defer_security_check("job-1", "chekke_00", "suspended", sink)

    job_id, reason, message, _screenshot, _page_url = runner._api.calls[0]
    assert job_id == "job-1"
    assert reason == "suspended"
    assert "Confirm you're human" in message
    assert sink.events


_PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"
    "+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


class _ScreenshotBrowser:
    current_url = "https://www.instagram.com/accounts/suspended/?next=%2F"

    def get_screenshot_as_png(self):
        return _PNG_1X1


def test_security_check_includes_a_screenshot_and_page_url():
    runner = JobRunner.__new__(JobRunner)
    runner._api = _Api()

    runner._defer_security_check(
        "job-1",
        "chekke_00",
        "suspended",
        _Sink(),
        browser=_ScreenshotBrowser(),
    )

    _job_id, _reason, _message, screenshot, page_url = runner._api.calls[0]
    assert screenshot is not None
    assert screenshot.startswith("data:image/")
    assert page_url.startswith("https://www.instagram.com/accounts/suspended/")


class _FakeBrowser:
    def set_window_size(self, *args):
        pass

    def set_page_load_timeout(self, *args):
        pass

    def implicitly_wait(self, *args):
        pass


class _FakeInstaPy:
    def __init__(self, **kwargs):
        self.browser = _FakeBrowser()
        self.logger = logging.getLogger("test-challenge")
        self.logfolder = "/tmp"
        self.aborting = False
        self.username = kwargs.get("username")

    def login(self):
        # What InstaPy does when login_util records a challenge.
        self.aborting = True

    def end(self):
        pass


class _FakeLoginUtil:
    class LoginAborted(Exception):
        pass

    @staticmethod
    def set_security_code_provider(provider):
        pass

    @staticmethod
    def set_abort_provider(provider):
        pass

    @staticmethod
    def consume_login_challenge():
        return "suspended"


class _FakeChallengeUtil:
    @staticmethod
    def clear_challenge():
        pass


class _FakeSettings:
    loggers = {}


class _RunApi:
    def __init__(self):
        self.progress_values = []
        self.security_calls = []
        self.completed = []

    def progress(self, job_id, percent):
        self.progress_values.append(percent)

    def send_events(self, job_id, batch):
        return len(batch)

    def security_check(
        self, job_id, reason, message, screenshot=None, page_url=None
    ):
        self.security_calls.append(
            (job_id, reason, message, screenshot, page_url)
        )

    def complete(self, job_id, report):
        self.completed.append((job_id, report))


def test_login_challenge_parks_the_job_instead_of_succeeding(monkeypatch):
    config = SimpleNamespace(
        encryption_key="test",
        headless=True,
        verify_visible=False,
        verify_timeout_seconds=1,
        verify_poll_seconds=0.01,
        page_delay=5,
        page_load_timeout=20,
        implicit_wait=1,
        window_width=1366,
        window_height=900,
        code_timeout_seconds=1,
        default_proxy=None,
        instapy_path=Path("instapy-00"),
    )

    monkeypatch.setattr(runner_module, "decrypt_secret", lambda *args: "pw")
    monkeypatch.setattr(
        runner_module,
        "_load_instapy",
        lambda _config: (
            _FakeInstaPy,
            _FakeSettings,
            _FakeLoginUtil,
            _FakeChallengeUtil,
        ),
    )

    api = _RunApi()
    runner = JobRunner(config, api)
    job = {"id": "job-1", "type": "login_check", "payload": {}}
    account = {"username": "chekke_00", "credentials": "encrypted"}

    with pytest.raises(JobDeferred):
        runner.run(job, account)

    assert api.completed == []
    assert api.security_calls
    job_id, reason, message, _screenshot, _page_url = api.security_calls[0]
    assert job_id == "job-1"
    assert reason == "suspended"
    assert "Confirm you're human" in message


class _VisibleLoginUtil:
    class LoginAborted(Exception):
        pass

    def __init__(self):
        self.provider_calls = 0

    def set_security_code_provider(self, provider):
        self.provider_calls += 1

    def set_abort_provider(self, provider):
        pass

    def consume_login_challenge(self):
        return None


class _VisibleChallengeUtil:
    def __init__(self, reasons):
        self.reasons = list(reasons)
        self.cleared = 0

    def detect_security_challenge(self, browser):
        return self.reasons.pop(0) if self.reasons else None

    def clear_challenge(self):
        self.cleared += 1


class _VisibleInstaPy:
    def __init__(self):
        self.browser = _Browser("https://www.instagram.com/")
        self.aborting = True
        self.login_calls = 0

    def login(self):
        self.login_calls += 1
        self.aborting = False


def _visible_runner():
    runner = JobRunner.__new__(JobRunner)
    runner._config = SimpleNamespace(
        verify_timeout_seconds=1,
        verify_poll_seconds=0.01,
    )
    runner._api = _Api()
    return runner


def test_visible_verification_resumes_after_the_user_finishes(monkeypatch):
    monkeypatch.setattr(runner_module.time, "sleep", lambda _seconds: None)
    runner = _visible_runner()
    instapy = _VisibleInstaPy()
    sink = _Sink()
    progress = []
    login_util = _VisibleLoginUtil()
    challenge_util = _VisibleChallengeUtil(["suspended", None])

    result = runner._wait_for_visible_verification(
        instapy,
        "job-1",
        "chekke_00",
        "suspended",
        sink,
        progress.append,
        SimpleNamespace(is_set=lambda: False),
        login_util,
        challenge_util,
    )

    assert result is None
    assert instapy.login_calls == 1
    assert instapy.aborting is False
    assert 25 in progress and 60 in progress
    assert any(
        "Verified @chekke_00" in (message or "") for _, message in sink.events
    )
    assert runner._api.verification_calls[0][0] == "pending"
    assert runner._api.verification_calls[-1] == ("cleared", "job-1")


def test_visible_verification_reuses_the_session_after_the_check(monkeypatch):
    """A solved CAPTCHA leaves the browser signed in; do not log in again."""
    monkeypatch.setattr(runner_module.time, "sleep", lambda _seconds: None)
    monkeypatch.setattr(
        runner_module,
        "_session_is_authorized",
        lambda _instapy, _username: True,
    )
    monkeypatch.setattr(
        runner_module,
        "_save_session_cookies",
        lambda _instapy, _username: None,
    )
    runner = _visible_runner()

    class _NoReloginInstaPy(_VisibleInstaPy):
        def login(self):
            raise AssertionError("login() must not run when the session exists")

    instapy = _NoReloginInstaPy()
    result = runner._wait_for_visible_verification(
        instapy,
        "job-1",
        "chekke_00",
        "suspended",
        _Sink(),
        lambda _percent: None,
        SimpleNamespace(is_set=lambda: False),
        _VisibleLoginUtil(),
        _VisibleChallengeUtil([None]),
    )

    assert result is None
    assert instapy.aborting is False
    assert runner._api.verification_calls[0][0] == "pending"
    assert runner._api.verification_calls[-1] == ("cleared", "job-1")


def test_visible_verification_reports_a_rejected_login(monkeypatch):
    """A real credential failure must not loop until the timeout."""
    monkeypatch.setattr(runner_module.time, "sleep", lambda _seconds: None)
    monkeypatch.setattr(
        runner_module, "_session_is_authorized", lambda *_args: False
    )
    runner = _visible_runner()

    class _RejectedLogin(_VisibleInstaPy):
        def login(self):
            self.login_calls += 1
            self.aborting = True

    instapy = _RejectedLogin()
    result = runner._wait_for_visible_verification(
        instapy,
        "job-1",
        "chekke_00",
        "suspended",
        _Sink(),
        lambda _percent: None,
        SimpleNamespace(is_set=lambda: False),
        _VisibleLoginUtil(),
        _VisibleChallengeUtil([None]),
    )

    assert result == "login"
    assert instapy.login_calls == 1


def test_visible_verification_times_out_and_returns_the_reason(monkeypatch):
    monkeypatch.setattr(runner_module.time, "sleep", lambda _seconds: None)
    times = iter([0.0, 0.0, 2.0, 2.0])
    monkeypatch.setattr(runner_module.time, "monotonic", lambda: next(times))
    runner = _visible_runner()
    instapy = _VisibleInstaPy()
    challenge_util = _VisibleChallengeUtil(["suspended"] * 10)

    result = runner._wait_for_visible_verification(
        instapy,
        "job-1",
        "chekke_00",
        "suspended",
        _Sink(),
        lambda _percent: None,
        SimpleNamespace(is_set=lambda: False),
        _VisibleLoginUtil(),
        challenge_util,
    )

    assert result == "suspended"
    assert instapy.login_calls == 0
    assert [call[0] for call in runner._api.verification_calls] == ["pending"]


def test_visible_verification_stops_when_the_job_is_no_longer_running(monkeypatch):
    monkeypatch.setattr(runner_module.time, "sleep", lambda _seconds: None)

    class _InactiveApi(_Api):
        def verification_pending(self, job_id, reason, message):
            super().verification_pending(job_id, reason, message)
            return False

    runner = _visible_runner()
    runner._api = _InactiveApi()

    with pytest.raises(runner_module.JobCanceled):
        runner._wait_for_visible_verification(
            _VisibleInstaPy(),
            "job-1",
            "chekke_00",
            "suspended",
            _Sink(),
            lambda _percent: None,
            SimpleNamespace(is_set=lambda: False),
            _VisibleLoginUtil(),
            _VisibleChallengeUtil(["suspended"]),
        )


def test_visible_verification_is_only_used_for_login_checks(monkeypatch):
    monkeypatch.setattr(runner_module, "_has_display", lambda: True)
    config = SimpleNamespace(headless=True, verify_visible=True)

    assert runner_module._should_use_visible_verification(config, "login_check")
    assert not runner_module._should_use_visible_verification(config, "growth_run")

    monkeypatch.setattr(runner_module, "_has_display", lambda: False)
    assert not runner_module._should_use_visible_verification(config, "login_check")

    config = SimpleNamespace(headless=False, verify_visible=False)
    assert runner_module._should_use_visible_verification(config, "growth_run")


def test_images_stay_enabled_for_login_checks():
    # The "Confirm you're human" captcha is an image; disabling images would
    # leave the visible page and the dashboard screenshot blank.
    assert not runner_module._should_disable_images("login_check", False)
    assert not runner_module._should_disable_images("login_check", True)
    assert not runner_module._should_disable_images("account_sync", False)
    assert runner_module._should_disable_images("growth_run", False)
    assert not runner_module._should_disable_images("growth_run", True)


def test_challenge_image_wait_returns_when_images_are_ready(monkeypatch):
    monkeypatch.setattr(runner_module.time, "sleep", lambda _seconds: None)

    class _Images:
        def __init__(self):
            self.calls = 0

        def execute_script(self, _script):
            self.calls += 1
            return self.calls >= 2

    browser = _Images()
    runner_module._wait_for_challenge_images(browser, timeout=1)
    assert browser.calls == 2


def test_challenge_image_wait_ignores_browsers_without_script_support():
    # Screenshot capture is best-effort; a fake or closing driver must not
    # raise or block the parked job.
    runner_module._wait_for_challenge_images(object(), timeout=1)
