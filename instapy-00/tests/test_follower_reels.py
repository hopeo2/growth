"""Reels support for replies/likes on a follower's recent media.

The profile grid used to collect only ``a[href^="/p/"]`` links, so followers
who mostly post reels were silently skipped. These tests pin the link
collection and the privacy fallback that used to block every unknown profile.
"""

import instapy.like_util as like_util
import instapy.util as instapy_util
from instapy.constants import MEDIA_CLIP
from instapy.like_util import get_links, get_links_for_username
from instapy.util import is_private_profile


class _Logger:
    def info(self, message):
        pass

    def debug(self, message):
        pass

    def warning(self, message):
        pass

    def error(self, message):
        pass


class _ReelGridBrowser:
    def __init__(self):
        self.script = ""

    def execute_script(self, script, *args):
        self.script = script
        return [
            {
                "href": "https://www.instagram.com/reel/AAA111/",
                "labels": [],
                "has_video": False,
            },
            {
                "href": "https://www.instagram.com/p/BBB222/",
                "labels": [],
                "has_video": False,
            },
        ]


def test_get_links_collects_reels_from_the_profile_grid(monkeypatch):
    monkeypatch.setattr(like_util, "sleep", lambda *a, **k: None)
    browser = _ReelGridBrowser()

    links = get_links(browser, "follower", _Logger(), [MEDIA_CLIP], object())

    # The query now asks Instagram for /p/, /reel/ and /tv/ anchors.
    assert 'href^="/reel/"' in browser.script
    assert 'href^="/tv/"' in browser.script
    assert links == ["https://www.instagram.com/reel/AAA111/"]


class _ProfileBrowser:
    def __init__(self):
        self.current_url = "https://www.instagram.com/follower/"

    def execute_script(self, script, *args):
        return None

    def find_element(self, by, value):
        return object()

    def find_elements(self, by, value):
        return []


def _mock_profile_page(monkeypatch, is_private):
    monkeypatch.setattr(like_util, "sleep", lambda *a, **k: None)
    monkeypatch.setattr(like_util, "update_activity", lambda *a, **k: None)
    monkeypatch.setattr(like_util, "web_address_navigator", lambda *a, **k: None)
    monkeypatch.setattr(like_util, "pending_challenge", lambda: None)
    monkeypatch.setattr(like_util, "note_challenge", lambda _browser: False)
    monkeypatch.setattr(
        like_util, "is_page_available", lambda _browser, _logger: True
    )
    monkeypatch.setattr(
        like_util,
        "get_following_status",
        lambda *a, **k: ("Following", None),
    )
    monkeypatch.setattr(
        like_util,
        "is_private_profile",
        lambda *a, **k: is_private,
    )
    monkeypatch.setattr(like_util, "get_number_of_posts", lambda _browser: 10)
    monkeypatch.setattr(
        like_util,
        "_find_profile_article",
        lambda _browser, attempts=3: object(),
    )
    monkeypatch.setattr(
        like_util,
        "get_links",
        lambda *a, **k: ["https://www.instagram.com/reel/AAA111/"],
    )


def test_unknown_privacy_still_reads_the_profile_grid(monkeypatch):
    """Modern pages have no JSON blob, so ``is_private`` is ``None``.

    That used to be treated as a private account and the follower was skipped
    before any post or reel could be reached.
    """

    _mock_profile_page(monkeypatch, is_private=None)

    links = get_links_for_username(
        _ProfileBrowser(), "me", "follower", 1, _Logger(), "/tmp"
    )

    assert links == ["https://www.instagram.com/reel/AAA111/"]


def test_confirmed_private_account_is_still_skipped(monkeypatch):
    _mock_profile_page(monkeypatch, is_private=True)
    monkeypatch.setattr(
        like_util,
        "get_following_status",
        lambda *a, **k: ("Follow", None),
    )

    links = get_links_for_username(
        _ProfileBrowser(), "me", "follower", 1, _Logger(), "/tmp"
    )

    assert links is False


def test_missing_profile_grid_is_skipped_without_an_error(monkeypatch):
    """Private/empty profiles have no ``<article>`` grid.

    ``find_element`` raised ``NoSuchElementException`` there, and InstaPy's
    callers logged that as an ERROR for every phase retrying the same user.
    """

    _mock_profile_page(monkeypatch, is_private=None)
    monkeypatch.setattr(
        like_util,
        "_find_profile_article",
        lambda *a, **k: None,
    )

    class RecordingLogger(_Logger):
        def __init__(self):
            self.errors = []

        def error(self, message):
            self.errors.append(message)

    log = RecordingLogger()
    links = get_links_for_username(
        _ProfileBrowser(), "me", "follower", 1, log, "/tmp"
    )

    assert links is False
    assert log.errors == []


class _PageSourceBrowser:
    def __init__(self, page_source):
        self.page_source = page_source


def test_private_profile_detected_from_page_contents(monkeypatch):
    monkeypatch.setattr(instapy_util, "get_shared_data", lambda _browser: {})
    monkeypatch.setattr(instapy_util, "get_additional_data", lambda _browser: {})

    private = _PageSourceBrowser("<h2>This account is private</h2>")
    assert is_private_profile(private, _Logger()) is True


def test_unknown_profile_remains_unknown(monkeypatch):
    monkeypatch.setattr(instapy_util, "get_shared_data", lambda _browser: {})
    monkeypatch.setattr(instapy_util, "get_additional_data", lambda _browser: {})

    public = _PageSourceBrowser("<article><a href='/p/ABC/'>post</a></article>")
    assert is_private_profile(public, _Logger()) is None
