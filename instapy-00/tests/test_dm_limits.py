"""Tests for the DM per-run cap, daily cap and recipient dedupe."""

import json
from datetime import datetime
from types import MethodType

import instapy.instapy as core


class _Logger:
    def info(self, *args):
        pass

    def warning(self, *args):
        pass


class _FakeInstapy:
    """A minimal InstaPy stub that records DMs instead of sending them."""

    def __init__(self, logfolder):
        self.aborting = False
        self.username = "chekke_00"
        self.browser = object()
        self.logfolder = str(logfolder)
        self.dmed = 0
        self.logger = _Logger()
        self.sent = []

        for name in (
            "_dm_history_path",
            "_load_dm_history",
            "_save_dm_history",
            "dm_sent_today",
        ):
            setattr(self, name, MethodType(getattr(core.InstaPy, name), self))
        # Already bound: assigning the bound method keeps `self` implicit.
        self.send_direct_message = self._record_send

    def _record_send(self, username, message):
        self.sent.append((username, message))
        return True


def _patch(monkeypatch, commenters, post_links=None):
    post_links = post_links or ["https://www.instagram.com/p/ABC/"]

    monkeypatch.setattr(core, "highlight_print", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        core,
        "extract_commenters_and_posts",
        lambda *args, **kwargs: (list(commenters), list(post_links)),
    )
    monkeypatch.setattr(
        core,
        "render_dm_message",
        lambda template, target, post_url, user: "{}|{}|{}".format(
            user, target, post_url
        ),
    )
    monkeypatch.setattr(core, "sleep", lambda *args, **kwargs: None)


def _run(fake, targets, amount=4, max_per_day=20):
    return core.InstaPy.dm_commenters(
        fake,
        targets,
        amount=amount,
        message_template="{post_url}",
        sleep_delay=0,
        max_per_day=max_per_day,
    )


def test_per_run_cap_limits_sends(monkeypatch, tmp_path):
    _patch(monkeypatch, ["u{}".format(i) for i in range(10)])
    fake = _FakeInstapy(tmp_path)

    _run(fake, ["target"], amount=4)

    assert len(fake.sent) == 4
    assert fake.dmed == 4


def test_daily_cap_stops_after_remaining_slot(monkeypatch, tmp_path):
    _patch(monkeypatch, ["new{}".format(i) for i in range(5)])
    fake = _FakeInstapy(tmp_path)
    today = datetime.now().isoformat(timespec="seconds")
    fake._save_dm_history(
        [
            {"username": "old{}".format(i), "at": today}
            for i in range(19)
        ]
    )

    _run(fake, ["target"], amount=4, max_per_day=20)

    assert len(fake.sent) == 1
    assert len(fake._load_dm_history()) == 20


def test_daily_cap_skips_when_already_full(monkeypatch, tmp_path):
    _patch(monkeypatch, ["new"])
    fake = _FakeInstapy(tmp_path)
    today = datetime.now().isoformat(timespec="seconds")
    fake._save_dm_history(
        [{"username": "old{}".format(i), "at": today} for i in range(20)]
    )

    _run(fake, ["target"], amount=4, max_per_day=20)

    assert fake.sent == []
    assert len(fake._load_dm_history()) == 20


def test_already_messaged_users_are_skipped_across_runs(monkeypatch, tmp_path):
    commenters = ["a", "b", "c", "d", "e", "f"]
    _patch(monkeypatch, commenters)
    fake = _FakeInstapy(tmp_path)

    _run(fake, ["target"], amount=4)
    first_batch = [username for username, _ in fake.sent]
    assert len(first_batch) == 4

    _run(fake, ["target"], amount=4)
    second_batch = [username for username, _ in fake.sent[4:]]

    assert sorted(first_batch + second_batch) == sorted(commenters)
    assert len(set(first_batch + second_batch)) == 6

    _run(fake, ["target"], amount=4)
    assert len(fake.sent) == 6


def test_duplicate_commenters_in_one_run_get_one_dm(monkeypatch, tmp_path):
    _patch(monkeypatch, ["same", "same", "same"])
    fake = _FakeInstapy(tmp_path)

    _run(fake, ["target"], amount=4)

    assert [username for username, _ in fake.sent] == ["same"]


def test_message_uses_a_post_link_from_the_target(monkeypatch, tmp_path):
    links = [
        "https://www.instagram.com/p/ONE/",
        "https://www.instagram.com/p/TWO/",
    ]
    _patch(monkeypatch, ["bob"], post_links=links)
    fake = _FakeInstapy(tmp_path)

    _run(fake, ["mahka.history"], amount=1)

    username, message = fake.sent[0]
    assert username == "bob"
    target, url = message.split("|")[1:]
    assert target == "mahka.history"
    assert url in links


def test_history_is_persisted_as_valid_json(monkeypatch, tmp_path):
    _patch(monkeypatch, ["bob"])
    fake = _FakeInstapy(tmp_path)

    _run(fake, ["target"], amount=1)

    path = tmp_path / "dm_history.json"
    entries = json.loads(path.read_text(encoding="utf-8"))
    assert entries[0]["username"] == "bob"
    assert entries[0]["target"] == "target"
    assert entries[0]["post_url"].startswith("https://www.instagram.com/p/")
    assert entries[0]["at"]
