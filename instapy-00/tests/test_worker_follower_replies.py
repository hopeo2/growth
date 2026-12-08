"""Tests for the worker's reply-to-followers phase."""

import logging
import sys
from pathlib import Path

import pytest

# The worker package lives at the repository root, not inside instapy-00.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

pytest.importorskip("cryptography")

from instapy.settings import Settings  # noqa: E402
from worker.runner import JobRunner, _clear_challenge  # noqa: E402


class _Browser:
    def set_window_size(self, *_args):
        pass


class _Sink:
    def __init__(self):
        self.events = []
        self.counts = {}

    def add(self, level, message=None, **kwargs):
        self.events.append((level, message))
        self.counts[level] = self.counts.get(level, 0) + 1


class _FakeInstaPy:
    def __init__(self):
        self.browser = _Browser()
        self.logger = logging.getLogger("test-follower-replies")
        self.logfolder = "/tmp"
        self.aborting = False
        self.username = "chekke_00"
        self.comments = []
        self.photo_comments = []
        self.video_comments = []
        self.do_comment = False
        self.do_follow = False
        self.comment_percentage = 0
        self.liked_img = 0
        self.liked_comments = 0
        self.followed = 0
        self.unfollowed = 0
        self.commented = 0
        self.stories_liked = 0
        self.stories_watched = 0
        self.dmed = 0
        self.followed_by = 0
        self.following_num = 0
        self.calls = []

    def set_skip_users(self, **_kwargs):
        pass

    def set_relationship_bounds(self, **_kwargs):
        pass

    def set_follow_difference_limit(self, **_kwargs):
        pass

    def set_do_follow(self, **_kwargs):
        pass

    def set_do_comment(self, **_kwargs):
        pass

    def set_do_like(self, **_kwargs):
        pass

    def set_do_reply_to_comments(self, **_kwargs):
        pass

    def set_comment_replies(self, _replies):
        pass

    def set_do_story(self, **_kwargs):
        pass

    def set_max_post_age_days(self, _days):
        pass

    def set_action_delays(self, **_kwargs):
        pass

    def set_quota_supervisor(self, **_kwargs):
        pass

    def set_comments(self, comments, media=None):
        self.comments = list(comments)

    def grab_followers(self, username=None, amount=None, **_kwargs):
        self.calls.append(("grab_followers", username, amount))
        return ["follower_one", "follower_two"]

    def comment_by_users(self, usernames, amount=5, randomize=False, media=None):
        self.calls.append(
            ("comment_by_users", list(usernames), amount, list(self.comments))
        )
        self.commented += 1


def test_follower_reply_phase_comments_on_recent_followers(monkeypatch):
    _clear_challenge()
    # Make sure the daily-usage lookup does not read a real InstaPy database.
    monkeypatch.setattr(Settings, "database_location", "/nonexistent")

    instapy = _FakeInstaPy()
    sink = _Sink()
    runner = JobRunner.__new__(JobRunner)

    payload = {
        "account": {"username": "chekke_00"},
        "targets": {},
        "settings": {
            "hashtagTaskEnabled": False,
            "hashtagUnfollowTaskEnabled": False,
            "hashtagCommentsTaskEnabled": False,
            "hashtagStoriesTaskEnabled": False,
            "hashtagRecentPostsTaskEnabled": False,
            "hashtagFollowFollowersTaskEnabled": False,
            "hashtagFollowCommentersTaskEnabled": False,
            "hashtagDmCommentersTaskEnabled": False,
            "hashtagFollowBackTaskEnabled": False,
            "hashtagEngageUsersTaskEnabled": False,
            "hashtagFollowByTagsTaskEnabled": False,
            "hashtagDirectCommentsTaskEnabled": False,
            "hashtagReplyFollowersTaskEnabled": True,
            "replyFollowersAccounts": 2,
            "replyFollowersPostsPerAccount": 1,
            "replyFollowersPerRun": 2,
            "followerReplyTemplate": "@{username} nice post",
            "comments": [],
            "replies": [],
            "useBuiltInHashtags": False,
        },
    }

    report = runner._run_hashtag_engagement(
        instapy,
        payload,
        sink,
        progress=lambda _value: None,
    )

    comment_calls = [
        call for call in instapy.calls if call[0] == "comment_by_users"
    ]
    assert sorted(call[1][0] for call in comment_calls) == [
        "follower_one",
        "follower_two",
    ]
    assert all(call[3] == ["@{username} nice post"] for call in comment_calls)
    assert instapy.commented == 2
    assert report["stats"]["comments"] == 2
    assert "reply_followers" in report["tasks"]


class _RetryInstaPy(_FakeInstaPy):
    """Followers list where the first and third accounts cannot be replied to."""

    def grab_followers(self, username=None, amount=None, **_kwargs):
        self.calls.append(("grab_followers", username, amount))
        return ["private_one", "public_one", "private_two", "public_two"]

    def comment_by_users(self, usernames, amount=5, randomize=False, media=None):
        self.calls.append(
            ("comment_by_users", list(usernames), amount, list(self.comments))
        )
        if usernames[0] != "public_one":
            # Mimics a private profile / empty grid: no reply is recorded.
            return
        self.commented += 1


def test_follower_reply_phase_retries_past_skipped_accounts(monkeypatch):
    _clear_challenge()
    monkeypatch.setattr(Settings, "database_location", "/nonexistent")
    # Keep the deterministic order used by this test.
    monkeypatch.setattr("worker.runner.random.shuffle", lambda _items: None)

    instapy = _RetryInstaPy()
    sink = _Sink()
    runner = JobRunner.__new__(JobRunner)

    payload = {
        "account": {"username": "chekke_00"},
        "targets": {},
        "settings": {
            "hashtagTaskEnabled": False,
            "hashtagUnfollowTaskEnabled": False,
            "hashtagCommentsTaskEnabled": False,
            "hashtagStoriesTaskEnabled": False,
            "hashtagRecentPostsTaskEnabled": False,
            "hashtagFollowFollowersTaskEnabled": False,
            "hashtagFollowCommentersTaskEnabled": False,
            "hashtagDmCommentersTaskEnabled": False,
            "hashtagFollowBackTaskEnabled": False,
            "hashtagEngageUsersTaskEnabled": False,
            "hashtagFollowByTagsTaskEnabled": False,
            "hashtagDirectCommentsTaskEnabled": False,
            "hashtagReplyFollowersTaskEnabled": True,
            "replyFollowersAccounts": 1,
            "replyFollowersPostsPerAccount": 1,
            "replyFollowersPerRun": 1,
            "followerReplyTemplate": "@{username} nice post",
            "comments": [],
            "replies": [],
            "useBuiltInHashtags": False,
        },
    }

    report = runner._run_hashtag_engagement(
        instapy,
        payload,
        sink,
        progress=lambda _value: None,
    )

    attempted = [
        call[1][0] for call in instapy.calls if call[0] == "comment_by_users"
    ]
    assert attempted[:2] == ["private_one", "public_one"]
    assert instapy.commented == 1
    assert report["stats"]["comments"] == 1
    assert any(
        "trying another follower" in (message or "")
        for _level, message in sink.events
    )
