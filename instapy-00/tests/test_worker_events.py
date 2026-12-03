"""Tests for the worker's InstaPy log classification."""

import sys
from pathlib import Path

# The worker package lives at the repository root, not inside instapy-00.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from worker.events import classify  # noqa: E402


def test_classify_dm_records_recipient():
    action, target = classify(
        "DM sent to 'mahka_fan' from '@mahka.history'! "
        "https://www.instagram.com/p/ABC/"
    )
    assert action == "dm"
    assert target == "mahka_fan"


def test_classify_keeps_other_actions():
    assert classify("Followed 'bob'!") == ("follow", "bob")
    assert classify("Unfollowed 'bob'!") == ("unfollow", "bob")
    assert classify("Commented: nice") == ("comment", None)
