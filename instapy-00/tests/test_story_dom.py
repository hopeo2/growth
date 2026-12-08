"""Story viewing through the direct story viewer.

Instagram's web clients no longer serve the ``feed/reels_media`` API (it
answers with a logged-out 404 page), so stories are watched by opening
``/stories/<username>/`` and stepping through the viewer.
"""

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

import instapy.story_util as story_util


class _Logger:
    def __init__(self):
        self.infos = []

    def info(self, message):
        self.infos.append(message)

    def warning(self, message):
        pass

    def error(self, message):
        pass


class _Button:
    def __init__(self, browser, label):
        self.browser = browser
        self.label = label

    def click(self):
        self.browser.clicks.append(self.label)
        if self.label == "view":
            self.browser.viewer_open = True


class _Body:
    def __init__(self, browser):
        self.browser = browser

    def send_keys(self, key):
        assert key == Keys.ARROW_RIGHT
        self.browser.steps += 1
        if self.browser.steps >= self.browser.items:
            # Finishing the last segment closes the viewer.
            self.browser.current_url = "https://www.instagram.com/"


class _StoryBrowser:
    def __init__(self, has_stories=True, items=2):
        self.has_stories = has_stories
        self.items = items
        self.steps = 0
        self.clicks = []
        self.current_url = ""
        self.viewer_open = False

    def get(self, url):
        self.current_url = (
            url if self.has_stories else "https://www.instagram.com/alice/"
        )

    def find_elements(self, _by, xpath):
        if "View story" in xpath and not self.viewer_open:
            return [_Button(self, "view")]
        return []

    def find_element(self, _by, value):
        assert _by == By.TAG_NAME and value == "body"
        return _Body(self)


def _prepare(monkeypatch):
    monkeypatch.setattr(
        story_util, "web_address_navigator", lambda browser, url: browser.get(url)
    )
    monkeypatch.setattr(story_util.time, "sleep", lambda *args, **kwargs: None)
    monkeypatch.setattr(story_util, "get_action_delay", lambda *args, **kwargs: 0)
    monkeypatch.setattr(
        story_util, "update_activity", lambda *args, **kwargs: None
    )


def test_user_stories_are_counted_from_the_viewer(monkeypatch):
    _prepare(monkeypatch)
    browser = _StoryBrowser(items=3)

    result = story_util.watch_story(
        browser, "alice", _Logger(), "user"
    )

    assert result == {"reels": 3, "liked": 0, "status": "ok"}
    assert browser.clicks == ["view"]


def test_user_without_active_stories_returns_zero(monkeypatch):
    _prepare(monkeypatch)
    browser = _StoryBrowser(has_stories=False)

    result = story_util.watch_story(
        browser, "alice", _Logger(), "user"
    )

    assert result == {"reels": 0, "liked": 0, "status": "ok"}
    assert browser.clicks == []
