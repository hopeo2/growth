"""Tests for runtime security-check and suspension detection."""

import pytest

import instapy.challenge_util as challenge_util
import instapy.follow_util as follow_util
import instapy.like_util as like_util
import instapy.login_util as login_util
import instapy.util as util


class _Element:
    def __init__(self, text):
        self.text = text


class _Browser:
    def __init__(self, url="https://www.instagram.com/", body=""):
        self.current_url = url
        self.body = body

    def find_element(self, by, value):
        return _Element(self.body)

    def get(self, link):
        self.current_url = link


class _Logger:
    def __init__(self):
        self.messages = []

    def info(self, message):
        self.messages.append(message)

    def warning(self, message):
        self.messages.append(message)

    def error(self, message):
        self.messages.append(message)


@pytest.fixture(autouse=True)
def _clear_challenge():
    challenge_util.clear_challenge()
    yield
    challenge_util.clear_challenge()


def test_suspended_url_is_detected():
    browser = _Browser(
        url="https://www.instagram.com/accounts/suspended/?next=%2F"
    )

    assert challenge_util.detect_security_challenge(browser) == "suspended"


def test_confirm_human_text_is_detected():
    browser = _Browser(
        body="Confirm you're human to use your profile, chekke_00"
    )

    assert challenge_util.detect_security_challenge(browser) == "suspended"


def test_recaptcha_url_is_detected():
    browser = _Browser(
        url="https://www.instagram.com/auth_platform/recaptcha/?apc=abc"
    )

    assert challenge_util.detect_security_challenge(browser) == "recaptcha"


def test_generic_challenge_text_is_detected():
    browser = _Browser(body="Please confirm your identity to continue")

    assert challenge_util.detect_security_challenge(browser) == "challenge"


def test_normal_page_is_not_a_challenge():
    browser = _Browser(body="Explore · Home · Reels · Messages")

    assert challenge_util.detect_security_challenge(browser) is None


def test_recaptcha_footer_is_not_a_challenge():
    browser = _Browser(
        body=(
            "This site is protected by reCAPTCHA and the Google Privacy "
            "Policy"
        )
    )

    assert challenge_util.detect_security_challenge(browser) is None


def test_note_challenge_keeps_first_reason_and_consume_clears():
    challenge_util.note_challenge(
        _Browser(url="https://www.instagram.com/accounts/suspended/")
    )
    challenge_util.note_challenge(
        _Browser(url="https://www.instagram.com/auth_platform/recaptcha/")
    )

    assert challenge_util.pending_challenge() == "suspended"
    assert challenge_util.consume_challenge() == "suspended"
    assert challenge_util.pending_challenge() is None


def test_web_address_navigator_records_a_redirect(monkeypatch):
    browser = _Browser()
    monkeypatch.setattr(
        util, "get_current_url", lambda _: "https://www.instagram.com/"
    )
    monkeypatch.setattr(util, "update_activity", lambda *a, **k: None)
    monkeypatch.setattr(util, "sleep", lambda *a, **k: None)
    monkeypatch.setattr(
        browser,
        "get",
        lambda link: setattr(
            browser,
            "current_url",
            "https://www.instagram.com/accounts/suspended/?next=%2F",
        ),
    )

    util.web_address_navigator(
        browser, "https://www.instagram.com/explore/tags/iran"
    )

    assert challenge_util.pending_challenge() == "suspended"


def test_get_links_for_tag_stops_when_challenged(monkeypatch):
    challenge_util.note_challenge(
        _Browser(url="https://www.instagram.com/accounts/suspended/")
    )
    monkeypatch.setattr(
        like_util, "web_address_navigator", lambda *args, **kwargs: None
    )

    browser = _Browser()
    logger = _Logger()

    links = like_util.get_links_for_tag(
        browser, "iran", 1, True, False, None, logger
    )

    assert links == []
    assert any("security check" in message for message in logger.messages)


def test_get_following_status_stops_when_challenged(monkeypatch):
    challenge_util.note_challenge(
        _Browser(url="https://www.instagram.com/accounts/suspended/")
    )
    monkeypatch.setattr(
        follow_util, "web_address_navigator", lambda *args, **kwargs: None
    )

    status, button = follow_util.get_following_status(
        _Browser(), "profile", "me", "someone", None, _Logger(), "/tmp"
    )

    assert status == "UNAVAILABLE"
    assert button is None


def test_get_links_for_username_stops_when_challenged(monkeypatch):
    challenge_util.note_challenge(
        _Browser(url="https://www.instagram.com/accounts/suspended/")
    )
    monkeypatch.setattr(
        like_util, "web_address_navigator", lambda *args, **kwargs: None
    )
    monkeypatch.setattr(
        like_util,
        "get_following_status",
        lambda *args, **kwargs: ("UNAVAILABLE", None),
    )

    logger = _Logger()
    links = like_util.get_links_for_username(
        _Browser(), "me", "someone", 1, logger, "/tmp"
    )

    assert links is False
    assert any("security check" in message for message in logger.messages)


def test_is_page_available_rejects_a_challenge_page():
    browser = _Browser(
        body="Confirm you're human to use your profile, chekke_00"
    )

    assert util.is_page_available(browser, _Logger()) is False


def test_login_records_a_challenge_instead_of_failing():
    browser = _Browser(
        body="Confirm you're human to use your profile, chekke_00"
    )

    assert login_util._record_login_challenge(browser, _Logger()) is True
    assert login_util.pending_login_challenge() == "suspended"
    assert login_util.consume_login_challenge() == "suspended"
    assert login_util.pending_login_challenge() is None
