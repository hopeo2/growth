"""Tests for the modern post/reel commenter scraper."""

from datetime import datetime

import instapy.commenters_util as commenters_util


class _Anchor:
    def __init__(self, href, text=""):
        self.href = href
        self.text = text

    def get_attribute(self, name):
        return self.href if name == "href" else None


class _Time:
    def __init__(self, value):
        self.value = value

    def get_attribute(self, name):
        return self.value if name == "datetime" else None


class _FakeBrowser:
    """A browser that returns a fixed set of anchors per URL."""

    def __init__(self, pages):
        self.pages = pages
        self.current_url = ""

    def get(self, url):
        # Normalise the optional trailing slash used by the scraper.
        self.current_url = url

    def find_elements(self, by, value):
        if by == "tag name" and value == "time":
            now = datetime.now().strftime("%Y-%m-%dT%H:%M:%S.%fZ")
            return [_Time(now)]
        return self.pages.get(self.current_url, [])


def test_extract_commenters_handles_posts_and_reels(monkeypatch):
    profile = "https://www.instagram.com/mahka.history"
    reel = "https://www.instagram.com/mahka.history/reel/AAA/"
    post = "https://www.instagram.com/mahka.history/p/BBB/"

    pages = {
        profile: [
            _Anchor(reel),
            _Anchor(post),
            _Anchor(profile, "mahka.history"),
            _Anchor("https://www.instagram.com/explore/"),
        ],
        reel: [
            _Anchor(profile, "mahka.history"),  # profile owner
            _Anchor(
                "https://www.instagram.com/movahed.7312/", "movahed.7312"
            ),
            _Anchor("https://www.instagram.com/blog/", "Blog"),
            _Anchor("https://www.instagram.com/chekke_00/", "chekke_00"),
        ],
        post + "comments/": [
            _Anchor(
                "https://www.instagram.com/seyedhosseinkazemiyazdi/",
                "seyedhosseinkazemiyazdi",
            ),
        ],
    }

    browser = _FakeBrowser(pages)
    monkeypatch.setattr(
        commenters_util,
        "web_address_navigator",
        lambda fake_browser, url: fake_browser.get(url),
    )
    monkeypatch.setattr(
        commenters_util, "get_number_of_posts", lambda _browser: 2
    )

    found = commenters_util.extract_commenters(
        browser,
        "mahka.history",
        daysold=365,
        max_pic=2,
        logger=_Logger(),
        login="chekke_00",
    )

    assert found == ["movahed.7312", "seyedhosseinkazemiyazdi"]


def test_extract_commenters_and_posts_returns_scanned_links(monkeypatch):
    profile = "https://www.instagram.com/mahka.history"
    reel = "https://www.instagram.com/mahka.history/reel/AAA/"
    post = "https://www.instagram.com/mahka.history/p/BBB/"

    pages = {
        profile: [_Anchor(reel), _Anchor(post)],
        reel: [_Anchor("https://www.instagram.com/alice/", "alice")],
        post + "comments/": [
            _Anchor("https://www.instagram.com/bob/", "bob")
        ],
    }

    browser = _FakeBrowser(pages)
    monkeypatch.setattr(
        commenters_util,
        "web_address_navigator",
        lambda fake_browser, url: fake_browser.get(url),
    )
    monkeypatch.setattr(
        commenters_util, "get_number_of_posts", lambda _browser: 2
    )

    commenters, posts = commenters_util.extract_commenters_and_posts(
        browser,
        "mahka.history",
        daysold=365,
        max_pic=2,
        logger=_Logger(),
        login="chekke_00",
    )

    assert commenters == ["alice", "bob"]
    assert posts == [reel, post]


def test_render_dm_message_fills_and_appends_post_link():
    url = "https://www.instagram.com/p/ABC/"

    filled = commenters_util.render_dm_message(
        "Hi {username}, from @{account}: {post_url}",
        "mahka.history",
        url,
        "bob",
    )
    assert filled == f"Hi bob, from @mahka.history: {url}"

    missing_link = commenters_util.render_dm_message(
        "Hello {account}", "mahka.history", url, "bob"
    )
    assert missing_link.startswith("Hello mahka.history")
    assert url in missing_link


class _Logger:
    def info(self, *args):
        pass

    def warning(self, *args):
        pass
