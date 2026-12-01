"""Build and execute InstaPy runs for claimed jobs."""

from __future__ import annotations

import csv
import json
import logging
import math
import os
import random
import re
import sqlite3
import sys
import threading
import time
from html import unescape
from typing import Any
from urllib.parse import quote, unquote, urlparse

from .api import WorkerApi
from .config import Config
from .crypto import decrypt_secret
from .events import EventSink, InstaPyLogHandler

logger = logging.getLogger("growly.worker.runner")


class JobDeferred(Exception):
    """Raised when the worker already recorded a job's next state itself.

    Used for security checks the worker cannot solve: the job is parked in
    ``security_check`` through the API, so the poll loop must not overwrite it
    with a generic ``failed`` result.
    """


class JobCanceled(Exception):
    """Raised when the user canceled the job while it was running.

    The job is already marked ``canceled`` on the server, so the poll loop
    must not report success or failure for it.
    """


def _as_int(value: Any) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _clamp(value: int, low: int, high: int) -> int:
    return max(low, min(high, value))


def _clean_text(value: Any, limit: int) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = "\n".join(" ".join(line.split()) for line in value.splitlines())
    cleaned = cleaned.strip()
    if not cleaned:
        return None
    return cleaned[:limit]


def _per_run_limit(daily_cap: int, runs_per_day: int, fallback: int) -> int:
    if daily_cap <= 0:
        return 0
    runs = max(1, runs_per_day)
    budget = math.ceil(daily_cap / runs)
    return max(1, min(fallback, budget))


def _setting_int(settings: Any, key: str, default: int) -> int:
    value = _as_int(settings.get(key))
    return default if value is None else value


def _dedupe(values: list[str]) -> list[str]:
    seen: set[str] = set()
    unique: list[str] = []
    for value in values:
        cleaned = value.strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            unique.append(cleaned)
    return unique


def _collect_hashtags(values: list[str]) -> list[str]:
    """Split, clean and de-duplicate hashtags while preserving order."""
    hashtags: list[str] = []
    for value in values:
        for part in re.split(r"[\s,،;؛]+", value):
            tag = part.strip().lstrip("#").strip()
            if tag and tag not in hashtags:
                hashtags.append(tag)
    return hashtags


def _collect_lines(values: list[str]) -> list[str]:
    comments: list[str] = []
    for value in values:
        for line in value.splitlines():
            comment = line.strip()
            if comment and comment not in comments:
                comments.append(comment)
    return comments


def _engagement_defaults() -> tuple[list[str], list[str], list[str]]:
    """Reuse the hashtag_engagement script's built-in target lists."""
    try:
        import hashtag_engagement as script  # type: ignore import-not-found

        return (
            list(script.DEFAULT_HASHTAGS),
            list(script.DEFAULT_COMMENTS),
            list(script.DEFAULT_REPLIES),
        )
    except Exception as exc:  # noqa: BLE001 - defaults are a convenience
        logger.info("Could not import hashtag_engagement defaults: %s", exc)
        return (
            ["followforfollow", "likeforlike", "explorepage", "fyp", "viral", "reels"],
            ["عالی بود 👌", "چقدر قشنگ ❤️", "بینظیر 🔥", "دمت گرم 👏"],
            ["ممنون از حمایتت ❤️", "لطف داری 🙏", "خیلی هم عالی 👌"],
        )


def _followed_pool_usernames(logfolder: str, username: str) -> set[str]:
    """Return the usernames currently stored in InstaPy's followed pool."""
    path = os.path.join(logfolder, f"{username}_followedPool.csv")
    usernames: set[str] = set()

    try:
        with open(path, "r", encoding="utf-8") as file_handle:
            for row in csv.reader(file_handle):
                if not row:
                    continue
                entries = row[0].split(" ~ ")
                if len(entries) >= 2:
                    usernames.add(entries[1])
                elif entries[0]:
                    usernames.add(entries[0])
    except OSError:
        pass

    return usernames


def _today_usage(settings_cls: Any, username: str) -> dict[str, int]:
    """Read the account's action counts for the current local day."""
    usage = {"likes": 0, "comments": 0, "follows": 0, "unfollows": 0}
    database = settings_cls.database_location

    if not database or not os.path.isfile(database):
        return usage

    try:
        connection = sqlite3.connect(database)
        try:
            with connection:
                row = connection.execute(
                    "SELECT COALESCE(SUM(r.likes), 0), "
                    "COALESCE(SUM(r.comments), 0), "
                    "COALESCE(SUM(r.follows), 0), "
                    "COALESCE(SUM(r.unfollows), 0) "
                    "FROM recordActivity r "
                    "JOIN profiles p ON p.id = r.profile_id "
                    "WHERE p.name = ? AND "
                    "STRFTIME('%Y-%m-%d', r.created) = "
                    "STRFTIME('%Y-%m-%d', 'now', 'localtime')",
                    (username,),
                ).fetchone()
        finally:
            connection.close()
    except sqlite3.Error as error:
        logger.warning("Could not read today's usage: %s", error)
        return usage

    return {
        "likes": int(row[0] or 0),
        "comments": int(row[1] or 0),
        "follows": int(row[2] or 0),
        "unfollows": int(row[3] or 0),
    }


def _sleep_with_stop(seconds: float, should_stop: Any) -> None:
    """Sleep in short slices so a canceled job stops waiting promptly."""
    deadline = time.monotonic() + max(0.0, seconds)
    while time.monotonic() < deadline:
        if should_stop is not None and should_stop():
            return
        time.sleep(min(2.0, max(0.0, deadline - time.monotonic())))


def _parse_proxy(proxy_url: str | None) -> dict[str, Any]:
    if not proxy_url:
        return {}
    parsed = urlparse(proxy_url if "://" in proxy_url else f"http://{proxy_url}")
    if not parsed.hostname or not parsed.port:
        logger.warning("Ignoring unparseable proxy URL: %s", proxy_url)
        return {}
    if parsed.scheme not in {"http", "https"}:
        logger.warning(
            "InstaPy only supports HTTP(S) proxies; '%s' may not work",
            parsed.scheme,
        )
    return {
        "proxy_address": parsed.hostname,
        "proxy_port": parsed.port,
        "proxy_username": unquote(parsed.username) if parsed.username else None,
        "proxy_password": unquote(parsed.password) if parsed.password else None,
    }


def _reset_logger(username: str, settings: Any) -> None:
    """Detach every handler from the per-username logger InstaPy reuses.

    ``logging.getLogger`` returns the same object for a given name for the whole
    process, so unless handlers are cleared, each run would add another file
    handler and another event handler, duplicating activity.
    """
    settings.loggers.pop(username, None)
    if not username:
        return
    logger = logging.getLogger(username)
    for handler in list(logger.handlers):
        logger.removeHandler(handler)
        try:
            handler.close()
        except Exception:  # noqa: BLE001 - closing is best-effort
            pass


def _load_instapy(config: Config):
    path = str(config.instapy_path)
    if path not in sys.path:
        sys.path.insert(0, path)
    try:
        from instapy import InstaPy  # type: ignore import-not-found
        from instapy import browser as instapy_browser  # type: ignore import-not-found
        from instapy import login_util  # type: ignore import-not-found
        from instapy.settings import Settings  # type: ignore import-not-found
    except ModuleNotFoundError as exc:
        raise RuntimeError(
            f"InstaPy could not be imported from {path}. "
            "Install its requirements first (see worker/README.md)."
        ) from exc

    _tune_instapy_browser(instapy_browser, config)
    return InstaPy, Settings, login_util


def _tune_instapy_browser(browser_module: Any, config: Config) -> None:
    """Make Selenium return control as soon as the DOM is usable.

    Instagram keeps loading images, analytics and long-poll requests long
    after the page is interactive. With the default `normal` strategy every
    navigation blocks until that finishes (or the page-load timeout expires),
    which is what made the verification prompt and the final success take
    ~1-2 minutes to show up. `eager` stops at DOMContentLoaded.

    InstaPy also hard-codes a 5s implicit wait inside `login()`. We cap it so
    probing for an element that is not there yet costs at most one second;
    InstaPy's explicit waits still handle genuinely slow renders.
    """
    try:
        from selenium.webdriver.remote.webdriver import WebDriver
    except ModuleNotFoundError:
        return

    if getattr(WebDriver, "_growly_implicit_wait", None) is None:
        original = WebDriver.implicitly_wait
        cap = max(0.0, config.implicit_wait)

        def _implicitly_wait(self, time_to_wait):
            try:
                wait = float(time_to_wait)
            except (TypeError, ValueError):
                wait = cap
            return original(self, min(wait, cap))

        WebDriver.implicitly_wait = _implicitly_wait
        WebDriver._growly_implicit_wait = cap

    base_options = getattr(browser_module, "Firefox_Options", None)
    if base_options is None or getattr(
        base_options, "_growly_page_load_strategy", None
    ):
        return

    strategy = config.page_load_strategy

    class GrowlyFirefoxOptions(base_options):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.page_load_strategy = strategy

    GrowlyFirefoxOptions._growly_page_load_strategy = strategy
    browser_module.Firefox_Options = GrowlyFirefoxOptions


# Login log lines that are useful as coarse progress milestones. The worker
# also sends explicit progress calls at the same points, but matching the log
# keeps the bar moving even when a step takes longer than expected.
LOG_PROGRESS = (
    ("Session started!", 8),
    ("Waiting for Instagram to process the login", 25),
    ("Instagram requires a verification code", 40),
    ("Verification code submitted", 60),
    ("Logged in successfully", 85),
)


class JobRunner:
    def __init__(self, config: Config, api: WorkerApi) -> None:
        self._config = config
        self._api = api

    def run(
        self,
        job: dict[str, Any],
        account: dict[str, Any],
        on_success: Any = None,
    ) -> dict[str, Any]:
        job_type = job.get("type", "growth_run")
        payload = job.get("payload") or {}
        username = account.get("username") or payload.get("account", {}).get(
            "username", ""
        )

        password = decrypt_secret(
            account["credentials"], self._config.encryption_key
        )

        InstaPy, Settings, login_util = _load_instapy(self._config)

        # InstaPy's browser check probes several external IP services with the
        # full page-load timeout before the login even starts. That alone can
        # add minutes to a login, and the information is not needed by the
        # worker. Shortening the page-load timeout also keeps a slow Instagram
        # response from stalling the whole run.
        Settings.page_load_timeout = self._config.page_load_timeout

        # Login runs are short and the dashboard needs every line immediately;
        # growth runs are chatty, so batch their events to avoid slowing down
        # the automation with one HTTP request per log line.
        #
        # Growth progress is driven by real actions instead of waiting for a
        # whole phase to finish: previously a long follow phase left the bar
        # sitting at 92% until the phase ended.
        growth_state = {
            "active": False,
            "budget": 1,
            "done": 0,
            "phase_index": 0,
            "total_phases": 1,
        }
        action_events = {"like", "follow", "unfollow", "comment", "story"}
        item_progress = re.compile(r"#\s*\[(\d+)/(\d+)\]")

        def on_event(action: str, message: str, target: str) -> None:
            if not growth_state["active"] or action not in action_events:
                return
            growth_state["done"] += 1
            budget = max(1, growth_state["budget"])
            ratio = min(1.0, growth_state["done"] / budget)
            # Growth owns 85-98%; 100% is reported once the run is finalized.
            progress(85 + int(13 * ratio))

        sink = EventSink(
            self._api,
            job["id"],
            flush_threshold=1 if job_type != "growth_run" else 25,
            on_event=on_event,
        )

        last_progress = 0

        def progress(percent: int) -> None:
            nonlocal last_progress
            value = _clamp(percent, 0, 100)
            # Never let a retried step (e.g. a rejected verification code)
            # move the dashboard backwards.
            if value <= last_progress:
                return
            last_progress = value
            sink.flush()
            try:
                self._api.progress(job["id"], value)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Progress update failed: %s", exc)

        def on_log(message: str) -> None:
            lowered = message.lower()
            for marker, percent in LOG_PROGRESS:
                if marker.lower() in lowered:
                    progress(percent)
                    return

            # InstaPy logs per-target counters such as "Follow# [3/10]" even
            # when a target is skipped by a filter. Use them so a long phase
            # still moves the growth bar instead of freezing between actions.
            if growth_state["active"]:
                match = item_progress.search(message)
                if match:
                    index = int(match.group(1))
                    total = max(1, int(match.group(2)))
                    fraction = min(1.0, index / total)
                    phases = max(1, growth_state["total_phases"])
                    value = 85 + int(
                        13
                        * (growth_state["phase_index"] + fraction)
                        / phases
                    )
                    progress(value)

        handler = InstaPyLogHandler(sink, on_log=on_log)

        # The InstaPy constructor launches Firefox and can take a while; show
        # that the worker has already started instead of sitting at 5%.
        progress(8)

        # InstaPy caches loggers per username in `Settings.loggers`, but the
        # underlying `logging` logger is global and would keep accumulating
        # handlers across runs. Reset both so our handler is attached once.
        _reset_logger(username, Settings)

        proxy = _parse_proxy(
            account.get("proxyUrl")
            or payload.get("account", {}).get("proxyUrl")
            or self._config.default_proxy
        )
        if proxy:
            logger.info(
                "Routing @%s through proxy %s:%s",
                username,
                proxy.get("proxy_address"),
                proxy.get("proxy_port"),
            )
        else:
            logger.info("Running @%s without a proxy", username)

        instapy = None
        cancel_event = threading.Event()
        cancel_watcher = None
        try:
            instapy = InstaPy(
                username=username,
                password=password,
                headless_browser=self._config.headless,
                show_logs=False,
                log_handler=handler,
                # Skip the external IP probe and image downloads: both make
                # logins dramatically slower without helping the worker.
                want_check_browser=False,
                disable_image_load=True,
                page_delay=self._config.page_delay,
                **proxy,
            )
            progress(12)

            # Apply the fast navigation settings to the actual driver too, so
            # they hold even if InstaPy changes its own defaults later.
            try:
                # InstaPy defaults to a 414x896 mobile viewport, where
                # Instagram hides the comment box behind an icon whose
                # selector changes often. A desktop viewport renders the post
                # sidebar (and its comment input) directly, which fixes the
                # "comment Element was not found" failures.
                instapy.browser.set_window_size(
                    self._config.window_width, self._config.window_height
                )
                instapy.browser.set_page_load_timeout(
                    self._config.page_load_timeout
                )
                instapy.browser.implicitly_wait(self._config.implicit_wait)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Could not tune browser timeouts: %s", exc)

            # Poll the server for a "canceled" job while the run is in flight.
            # InstaPy checks `aborting` between actions, so setting it is the
            # cooperative way to stop without killing Firefox mid-write.
            def watch_cancel() -> None:
                while not cancel_event.wait(3):
                    try:
                        status = self._api.job_status(job["id"])
                    except Exception:  # noqa: BLE001 - keep trying
                        continue
                    if status == "canceled":
                        logger.info(
                            "Job %s canceled; asking InstaPy to stop", job["id"]
                        )
                        cancel_event.set()
                        try:
                            instapy.aborting = True
                        except Exception:  # noqa: BLE001
                            pass
                        return

            cancel_watcher = threading.Thread(
                target=watch_cancel, name="growly-cancel", daemon=True
            )
            cancel_watcher.start()

            # Instagram may ask for an email/SMS code mid-login. The provider
            # forwards that request to the dashboard and blocks until the user
            # types the code there.
            login_util.set_security_code_provider(
                lambda: self._verification_code(
                    job["id"],
                    username,
                    sink,
                    progress,
                    should_stop=cancel_event.is_set,
                )
            )
            login_util.set_abort_provider(cancel_event.is_set)
            progress(20)
            try:
                instapy.login()
            except login_util.LoginAborted as exc:
                raise JobCanceled("Login canceled by the user") from exc
            finally:
                login_util.set_security_code_provider(None)
                login_util.set_abort_provider(None)

            if cancel_event.is_set():
                raise JobCanceled("Job canceled by the user")

            challenge = login_util.consume_login_challenge()
            if challenge:
                self._defer_security_check(job["id"], username, challenge, sink)
                raise JobDeferred(
                    f"Instagram showed a {challenge} check for @{username}"
                )

            if getattr(instapy, "aborting", False):
                raise RuntimeError(
                    "Instagram login failed. Check the credentials or proxy."
                )

            # Capture the public profile details (name, bio, avatar) while the
            # session is fresh. This feeds the dashboard's page-information
            # section and never fails the job.
            profile_info = self._fetch_profile_info(instapy, username)
            progress(85)

            if job_type == "growth_run":
                mode = (payload.get("settings") or {}).get("mode")
                if mode == "classic":
                    report = self._run_growth(
                        instapy,
                        payload,
                        sink,
                        progress,
                        growth_state,
                        cancel_event.is_set,
                    )
                else:
                    report = self._run_hashtag_engagement(
                        instapy,
                        payload,
                        sink,
                        progress,
                        growth_state,
                        cancel_event.is_set,
                    )
            else:
                # `login_check` and `account_sync` only verify the session and
                # refresh the follower counts.
                sink.add("login", message=f"Logged in as @{username}")
                report = self._build_report(instapy, sink, {})

            # A canceled run may have stopped part-way through; never report
            # it as a success.
            if cancel_event.is_set():
                raise JobCanceled("Job canceled by the user")

            report.update(profile_info)
            report["result"] = {
                "jobType": job_type,
                "events": sink.stats,
            }
            progress(100)

            # Mark the job successful *before* shutting Firefox down. Browser
            # teardown can take a while and the user should see the login
            # reflected immediately, not after the driver exits.
            if on_success is not None:
                on_success(report)
            return report
        finally:
            cancel_event.set()
            if cancel_watcher is not None:
                cancel_watcher.join(timeout=1)
            login_util.set_abort_provider(None)
            sink.flush()
            if instapy is not None:
                try:
                    instapy.end()
                except Exception as exc:  # noqa: BLE001
                    logger.warning("InstaPy shutdown failed: %s", exc)
            _reset_logger(username, Settings)

    # -- growth ------------------------------------------------------------

    def _defer_security_check(
        self, job_id: str, username: str, reason: str, sink: EventSink
    ) -> None:
        """Park the job and tell the dashboard Instagram needs human action."""
        if reason == "recaptcha":
            message = (
                f"Instagram is asking for a reCAPTCHA for @{username}, which a "
                "headless worker cannot solve. Add a residential proxy on the "
                "account and run the check again."
            )
        else:
            message = (
                f"Instagram is showing a security check for @{username} that "
                "the worker cannot complete automatically. Review the account "
                "and run the check again."
            )

        sink.add("warning", message=message)
        sink.flush()
        self._api.security_check(job_id, reason, message)
        logger.warning("Deferring job %s: %s", job_id, message)

    def _verification_code(
        self,
        job_id: str,
        username: str,
        sink: EventSink,
        progress=None,
        should_stop=None,
    ) -> str:
        """Ask the dashboard for the code Instagram just sent."""
        sink.add(
            "warning",
            message=(
                f"Instagram requires a verification code for @{username}. "
                "Enter it on the account page to continue."
            ),
        )
        sink.flush()
        if progress is not None:
            progress(40)
        logger.info(
            "Waiting up to %ss for a verification code for @%s",
            self._config.code_timeout_seconds,
            username,
        )
        self._api.request_code(job_id)
        code = self._api.wait_for_code(
            job_id,
            timeout=self._config.code_timeout_seconds,
            heartbeat=lambda: self._api.heartbeat(
                status="busy", current_job_id=job_id
            ),
            should_stop=should_stop,
        )
        if not code:
            if should_stop is not None and should_stop():
                raise JobCanceled("Job canceled while waiting for a code")
            raise RuntimeError(
                "Timed out waiting for the Instagram verification code"
            )

        sink.add("info", message="Verification code received; submitting it")
        sink.flush()
        if progress is not None:
            progress(60)
        return code

    def _run_growth(
        self,
        instapy: Any,
        payload: dict[str, Any],
        sink: EventSink,
        progress: Any,
        growth_state: dict[str, Any] | None = None,
        should_stop: Any = None,
    ) -> dict[str, Any]:
        settings = payload.get("settings") or {}
        targets = payload.get("targets") or {}

        hashtags = list(targets.get("hashtags") or [])
        users = list(targets.get("users") or [])
        locations = list(targets.get("locations") or [])

        runs_per_day = int(settings.get("runsPerDay") or 4)
        interactions = int(settings.get("interactionsPerRun") or 30)
        likes_amount = _per_run_limit(
            int(settings.get("likesPerDay") or 0), runs_per_day, interactions
        )
        follows_amount = _per_run_limit(
            int(settings.get("followsPerDay") or 0), runs_per_day, interactions
        )
        comments_amount = _per_run_limit(
            int(settings.get("commentsPerDay") or 0), runs_per_day, interactions
        )
        stories_amount = _per_run_limit(
            int(settings.get("storiesPerDay") or 0), runs_per_day, interactions
        )
        unfollows_amount = _per_run_limit(
            int(settings.get("unfollowsPerDay") or 0), runs_per_day, 200
        )

        self._configure(instapy, settings, hashtags, locations)

        actions = 0
        total_phases = 1
        phase = 0

        def step() -> None:
            nonlocal phase
            phase += 1
            # Login owns 0-85% of a job; growth fills 85-98%. The last 2% is
            # reported once the run is finalized.
            progress(85 + int(13 * phase / total_phases))

        phases: list[tuple[str, Any]] = []

        if hashtags and settings.get("likeByTags", True) and likes_amount > 0:
            phases.append(
                (
                    "like_by_tags",
                    lambda: instapy.like_by_tags(
                        hashtags,
                        amount=likes_amount,
                        skip_top_posts=True,
                        randomize=True,
                    ),
                )
            )

        if hashtags and settings.get("followByTags"):
            phases.append(
                (
                    "follow_by_tags",
                    lambda: instapy.follow_by_tags(
                        hashtags, amount=follows_amount, randomize=True
                    ),
                )
            )

        if users and settings.get("interactByUsers"):
            phases.append(
                (
                    "interact_by_users",
                    lambda: instapy.interact_by_users(
                        users, amount=follows_amount or interactions, randomize=True
                    ),
                )
            )

        if locations:
            phases.append(
                (
                    "like_by_locations",
                    lambda: instapy.like_by_locations(
                        locations, amount=likes_amount, randomize=True
                    ),
                )
            )

        if hashtags and settings.get("watchStories") and stories_amount > 0:
            phases.append(
                ("story_by_tags", lambda: instapy.story_by_tags(hashtags))
            )

        if settings.get("unfollowEnabled") and unfollows_amount > 0:
            phases.append(
                (
                    "unfollow_users",
                    lambda: instapy.unfollow_users(
                        amount=unfollows_amount,
                        nonFollowers=True,
                        sleep_delay=60,
                    ),
                )
            )

        total_phases = max(1, len(phases))
        if growth_state is not None:
            growth_state["budget"] = max(
                1,
                likes_amount
                + follows_amount
                + comments_amount
                + stories_amount
                + unfollows_amount,
            )
            growth_state["done"] = 0
            growth_state["phase_index"] = 0
            growth_state["total_phases"] = total_phases
            growth_state["active"] = True

        try:
            for index, (name, action) in enumerate(phases):
                if (should_stop is not None and should_stop()) or getattr(
                    instapy, "aborting", False
                ):
                    sink.add(
                        "warning",
                        message="Stopping the run as requested…",
                    )
                    break

                if growth_state is not None:
                    growth_state["phase_index"] = index
                sink.add("info", message=f"Starting {name}")
                try:
                    action()
                except Exception as exc:  # noqa: BLE001
                    sink.add(
                        "error",
                        message=f"{name} failed: {exc}",
                        detail={"phase": name},
                    )
                    logger.exception("Phase %s failed", name)
                step()
                actions += 1
        finally:
            if growth_state is not None:
                growth_state["active"] = False

        if not phases:
            sink.add(
                "warning",
                message=(
                    "Nothing to run: enable an activity and add at least one "
                    "hashtag or target."
                ),
            )

        # `commentsPerDay` is enforced by InstaPy's comment percentage; use it
        # only to annotate the report so the UI can show the budget.
        return self._build_report(
            instapy,
            sink,
            {
                "phases": [name for name, _ in phases],
                "budget": {
                    "likes": likes_amount,
                    "follows": follows_amount,
                    "comments": comments_amount,
                    "stories": stories_amount,
                    "unfollows": unfollows_amount,
                },
            },
        )

    def _run_hashtag_engagement(
        self,
        instapy: Any,
        payload: dict[str, Any],
        sink: EventSink,
        progress: Any,
        growth_state: dict[str, Any] | None = None,
        should_stop: Any = None,
    ) -> dict[str, Any]:
        """Run the hashtag_engagement workflow on an already logged-in session.

        This mirrors ``instapy-00/hashtag_engagement.py``: rotate through
        hashtags, optionally unfollow non-followers, watch stories of followed
        accounts and like/reply to their comments. The session is created by
        the worker so login, verification codes and cancellation keep working
        exactly like the classic mode.
        """
        from instapy.settings import Settings  # type: ignore import-not-found

        settings = payload.get("settings") or {}
        targets = payload.get("targets") or {}
        username = (payload.get("account") or {}).get("username", "")

        run_hashtags = bool(settings.get("hashtagTaskEnabled", True))
        run_unfollow = bool(settings.get("hashtagUnfollowTaskEnabled", True))
        run_comments = bool(settings.get("hashtagCommentsTaskEnabled", True))
        run_stories = bool(settings.get("hashtagStoriesTaskEnabled", True))

        posts_per_hashtag = max(
            1, min(10, _setting_int(settings, "postsPerHashtag", 1))
        )
        candidates_per_hashtag = max(
            1, min(50, _setting_int(settings, "candidatesPerHashtag", 5))
        )
        follow_percentage = _clamp(
            _setting_int(settings, "followPercentage", 80), 0, 100
        )
        comment_percentage = _clamp(
            _setting_int(settings, "commentPercentage", 50), 0, 100
        )
        reply_percentage = _clamp(
            _setting_int(settings, "replyPercentage", 30), 0, 100
        )
        unfollow_after_days = max(
            0, _setting_int(settings, "unfollowAfterDays", 3)
        )
        like_comments_accounts = max(
            0, min(10, _setting_int(settings, "likeCommentsAccounts", 3))
        )
        like_comments_posts = max(
            0, min(3, _setting_int(settings, "likeCommentsPosts", 1))
        )
        like_comments_per_post = max(
            0, min(5, _setting_int(settings, "likeCommentsPerPost", 2))
        )
        story_accounts = max(0, min(20, _setting_int(settings, "storyAccounts", 5)))
        max_run_minutes = max(1, _setting_int(settings, "maxRunMinutes", 45))
        chunk_size = max(1, _setting_int(settings, "chunkSize", 4))
        chunk_pause_min = max(0, _setting_int(settings, "chunkPauseMin", 2))
        chunk_pause_max = max(
            chunk_pause_min, _setting_int(settings, "chunkPauseMax", 4)
        )
        max_post_age_days = _setting_int(settings, "maxPostAgeDays", 7)

        daily_caps = {
            "likes": _setting_int(settings, "likesPerDay", 80),
            "comments": _setting_int(settings, "commentsPerDay", 15),
            "follows": _setting_int(settings, "followsPerDay", 30),
            "unfollows": _setting_int(settings, "unfollowsPerDay", 30),
        }

        default_hashtags, default_comments, default_replies = _engagement_defaults()
        user_hashtags = _collect_hashtags(list(targets.get("hashtags") or []))
        hashtags = user_hashtags
        if settings.get("useBuiltInHashtags", True):
            hashtags = _dedupe(user_hashtags + default_hashtags)
        comments = (
            _collect_lines([str(item) for item in (settings.get("comments") or [])])
            or default_comments
        )
        replies = (
            _collect_lines([str(item) for item in (settings.get("replies") or [])])
            or default_replies
        )

        if run_hashtags and not hashtags:
            run_hashtags = False
            sink.add(
                "warning",
                message=(
                    "Hashtag task skipped: no hashtags configured and the "
                    "built-in list is disabled."
                ),
            )
        if run_hashtags and not comments:
            run_hashtags = False
            sink.add(
                "warning",
                message="Hashtag task skipped: no comments available to post.",
            )
        if run_hashtags:
            # Vary the order between runs like the script's persisted cycle,
            # so a run that hits the time limit does not always start with the
            # same tags.
            random.shuffle(hashtags)

        tasks: list[str] = []
        if run_unfollow:
            tasks.append("unfollow")
        if run_hashtags:
            tasks.append("hashtags")
        if run_stories and story_accounts > 0:
            tasks.append("stories")
        if run_comments and like_comments_accounts > 0:
            tasks.append("comments")

        if not tasks:
            sink.add(
                "warning",
                message=(
                    "Nothing to run: enable at least one hashtag engagement "
                    "task in the growth settings."
                ),
            )
            return self._build_report(instapy, sink, {"mode": "hashtag_engagement"})

        # Match the script's desktop viewport so Instagram renders the normal
        # comment form and profile buttons.
        try:
            instapy.browser.set_window_size(1280, 900)
        except Exception:
            pass

        # Posts discovered through hashtags are public; skipping the private
        # account lookup saves a profile visit per post.
        instapy.set_skip_users(skip_private=False)

        max_follow_difference = settings.get("maxFollowDifference")
        try:
            difference = (
                None
                if max_follow_difference is None
                else int(max_follow_difference)
            )
        except (TypeError, ValueError):
            difference = None
        if difference is None or difference <= 0:
            instapy.set_follow_difference_limit(enabled=False)
        else:
            instapy.set_follow_difference_limit(
                enabled=True, max_difference=difference
            )

        instapy.set_do_follow(
            enabled=True, percentage=follow_percentage, times=1
        )
        instapy.set_do_comment(
            enabled=bool(comments) and run_hashtags,
            percentage=comment_percentage,
        )
        if comments:
            instapy.set_comments(comments)
        instapy.set_do_like(enabled=True, percentage=100)
        instapy.set_do_reply_to_comments(
            enabled=reply_percentage > 0 and run_comments,
            percentage=reply_percentage,
        )
        instapy.set_comment_replies(replies)
        instapy.set_do_story(
            enabled=run_stories and story_accounts > 0,
            percentage=100,
            simulate=True,
        )

        if max_post_age_days > 0:
            instapy.set_max_post_age_days(max_post_age_days)

        # Long, randomized pauses after every action, exactly like the script.
        instapy.set_action_delays(
            enabled=True,
            like=8,
            comment=30,
            follow=45,
            randomize=True,
            random_range_from=70,
            random_range_to=150,
        )

        instapy.set_quota_supervisor(
            enabled=True,
            sleepyhead=False,
            stochastic_flow=False,
            notify_me=False,
            peak_likes_hourly=_setting_int(settings, "maxLikesHourly", 25),
            peak_likes_daily=daily_caps["likes"],
            peak_comments_hourly=_setting_int(settings, "maxCommentsHourly", 5),
            peak_comments_daily=daily_caps["comments"],
            peak_follows_hourly=_setting_int(settings, "maxFollowsHourly", 10),
            peak_follows_daily=daily_caps["follows"],
            peak_unfollows_hourly=_setting_int(settings, "maxUnfollowsHourly", 10),
            peak_unfollows_daily=daily_caps["unfollows"],
        )

        started_at = time.monotonic()
        total_steps = (
            (len(hashtags) if run_hashtags else 0)
            + (1 if run_unfollow and unfollow_after_days > 0 else 0)
            + (1 if run_stories and story_accounts > 0 else 0)
            + (1 if run_comments and like_comments_accounts > 0 else 0)
        )
        done_steps = 0

        if growth_state is not None:
            growth_state["active"] = True
            growth_state["budget"] = max(1, total_steps)
            growth_state["done"] = 0
            growth_state["phase_index"] = 0
            growth_state["total_phases"] = max(1, total_steps)

        def stopped() -> bool:
            if should_stop is not None and should_stop():
                return True
            return bool(getattr(instapy, "aborting", False))

        def advance() -> None:
            nonlocal done_steps
            done_steps += 1
            if growth_state is not None:
                growth_state["phase_index"] = done_steps
            progress(85 + int(13 * done_steps / max(1, total_steps)))

        def time_is_up() -> bool:
            return (time.monotonic() - started_at) / 60 >= max_run_minutes

        def remaining_allowance() -> dict[str, int]:
            usage = _today_usage(Settings, username)
            return {
                key: max(0, daily_caps[key] - usage[key])
                for key in ("likes", "comments", "follows")
            }

        def followed_candidates(purpose: str) -> list[str] | None:
            pool = _followed_pool_usernames(instapy.logfolder, username)
            pool.discard(username)
            if not pool:
                sink.add(
                    "info",
                    message=f"No followed accounts yet; skipping {purpose}.",
                )
                return None
            if time_is_up():
                sink.add(
                    "info",
                    message=f"Run time limit reached; skipping {purpose}.",
                )
                return None
            candidates = sorted(pool)
            random.shuffle(candidates)
            return candidates

        try:
            # 1) Unfollow accounts that had enough time to follow back.
            if run_unfollow and unfollow_after_days > 0:
                if stopped() or time_is_up():
                    sink.add("info", message="Stopping the run before unfollows.")
                else:
                    usage = _today_usage(Settings, username)
                    allowed_unfollows = max(
                        0, daily_caps["unfollows"] - usage["unfollows"]
                    )
                    if allowed_unfollows <= 0:
                        sink.add(
                            "info",
                            message="Daily unfollow cap reached; skipping unfollows.",
                        )
                    else:
                        before_pool = _followed_pool_usernames(
                            instapy.logfolder, username
                        )
                        sink.add(
                            "info",
                            message=(
                                "Unfollowing up to "
                                f"{allowed_unfollows} account(s) that did not "
                                f"follow back within {unfollow_after_days} day(s)."
                            ),
                        )
                        # InstaPy's unfollow helper expects the followed-pool
                        # CSV to already exist. On a fresh account no follow
                        # has been logged yet, so create the empty file first
                        # instead of letting the first run report an error.
                        try:
                            pool_path = os.path.join(
                                instapy.logfolder,
                                f"{username}_followedPool.csv",
                            )
                            if not os.path.exists(pool_path):
                                os.makedirs(instapy.logfolder, exist_ok=True)
                                open(pool_path, "a", encoding="utf-8").close()
                        except OSError as exc:  # noqa: BLE001
                            logger.debug(
                                "Could not create the followed pool file: %s", exc
                            )
                        try:
                            instapy.unfollow_users(
                                amount=allowed_unfollows,
                                nonFollowers=True,
                                style="FIFO",
                                unfollow_after=unfollow_after_days * 24 * 60 * 60,
                                sleep_delay=600,
                            )
                            after_pool = _followed_pool_usernames(
                                instapy.logfolder, username
                            )
                            unfollowed = before_pool - after_pool
                            if unfollowed:
                                from instapy.unfollow_util import (  # type: ignore import-not-found
                                    follow_restriction,
                                )

                                for person in sorted(unfollowed):
                                    follow_restriction(
                                        "write", person, None, instapy.logger
                                    )
                                sink.add(
                                    "info",
                                    message=(
                                        f"Unfollowed {len(unfollowed)} account(s); "
                                        "they will not be followed again."
                                    ),
                                )
                        except Exception as exc:  # noqa: BLE001
                            sink.add(
                                "error",
                                message=f"Unfollow task failed: {exc}",
                            )
                            logger.exception("Hashtag engagement unfollow failed")
                advance()

            # 2) Rotate through hashtags.
            if run_hashtags:
                for index, tag in enumerate(hashtags, 1):
                    if stopped():
                        break
                    if time_is_up():
                        sink.add(
                            "info",
                            message=(
                                f"Run time limit of {max_run_minutes} minutes "
                                "reached. Stopping hashtags."
                            ),
                        )
                        break
                    allowance = remaining_allowance()
                    if min(allowance.values()) <= 0:
                        sink.add(
                            "info",
                            message=(
                                "Daily safety cap reached "
                                f"(likes {allowance['likes']}, comments "
                                f"{allowance['comments']}, follows "
                                f"{allowance['follows']}). Stopping hashtags."
                            ),
                        )
                        break

                    sink.add(
                        "info",
                        message=f"Hashtag [{index}/{len(hashtags)}]: #{tag}",
                    )
                    try:
                        instapy.like_by_tags(
                            [quote(tag, safe="")],
                            amount=max(posts_per_hashtag, candidates_per_hashtag),
                            max_posts_per_tag=posts_per_hashtag,
                            skip_top_posts=not bool(settings.get("includeTopPosts")),
                            randomize=True,
                        )
                    except Exception as exc:  # noqa: BLE001
                        sink.add(
                            "error",
                            message=f"Hashtag #{tag} failed: {exc}",
                            detail={"hashtag": tag},
                        )
                        logger.exception("Hashtag engagement failed for #%s", tag)
                    advance()

                    is_last = index == len(hashtags)
                    group_finished = chunk_size > 0 and index % chunk_size == 0
                    if not is_last and group_finished and not stopped():
                        pause = random.uniform(
                            chunk_pause_min * 60, chunk_pause_max * 60
                        )
                        sink.add(
                            "info",
                            message=f"Pausing {pause:.0f} seconds before the next group.",
                        )
                        _sleep_with_stop(pause, stopped)

            # 3) Watch stories of followed accounts.
            if run_stories and story_accounts > 0:
                if stopped() or time_is_up():
                    sink.add("info", message="Skipping stories.")
                else:
                    candidates = followed_candidates("story watching")
                    if candidates:
                        sample = candidates[:story_accounts]
                        sink.add(
                            "info",
                            message=(
                                f"Watching stories of up to {len(sample)} "
                                "followed account(s)."
                            ),
                        )
                        try:
                            instapy.story_by_users(sample)
                        except Exception as exc:  # noqa: BLE001
                            sink.add(
                                "error",
                                message=f"Story task failed: {exc}",
                            )
                            logger.exception("Hashtag engagement stories failed")
                advance()

            # 4) Like comments on followed accounts and reply to some.
            if run_comments and like_comments_accounts > 0:
                allowance = remaining_allowance()
                if stopped() or time_is_up():
                    sink.add("info", message="Skipping comment engagement.")
                elif allowance["likes"] <= 0:
                    sink.add(
                        "info",
                        message="Daily like cap reached; skipping comment engagement.",
                    )
                else:
                    candidates = followed_candidates("comment engagement")
                    if candidates:
                        sample = candidates[:like_comments_accounts]
                        sink.add(
                            "info",
                            message=(
                                f"Comment engagement: liking up to "
                                f"{like_comments_per_post} comment(s) per post "
                                f"on {like_comments_posts} recent post(s) of "
                                f"{len(sample)} followed account(s)."
                            ),
                        )
                        try:
                            instapy.interact_by_comments(
                                usernames=sample,
                                posts_amount=like_comments_posts,
                                comments_per_post=like_comments_per_post,
                                reply=reply_percentage > 0,
                                interact=False,
                                randomize=True,
                            )
                        except Exception as exc:  # noqa: BLE001
                            sink.add(
                                "error",
                                message=f"Comment engagement failed: {exc}",
                            )
                            logger.exception(
                                "Hashtag engagement comment task failed"
                            )
                advance()
        finally:
            if growth_state is not None:
                growth_state["active"] = False

        return self._build_report(
            instapy,
            sink,
            {
                "mode": "hashtag_engagement",
                "tasks": tasks,
                "hashtags": len(hashtags),
            },
        )

    def _configure(
        self,
        instapy: Any,
        settings: dict[str, Any],
        hashtags: list[str],
        locations: list[str],
    ) -> None:
        comments = [c for c in (settings.get("comments") or []) if c.strip()]
        blacklist = list(settings.get("blacklistTags") or [])
        ignore_users = list(settings.get("ignoreUsers") or [])
        dont_include = list(settings.get("dontIncludeUsers") or [])

        delay_min = int(settings.get("actionDelayMinSec") or 2)
        delay_max = int(settings.get("actionDelayMaxSec") or delay_min)
        if delay_max < delay_min:
            delay_max = delay_min

        instapy.set_action_delays(
            enabled=True,
            like=delay_min,
            comment=delay_min,
            follow=delay_min,
            unfollow=delay_min,
            story=delay_min,
            randomize=True,
            random_range_from=delay_min,
            random_range_to=delay_max,
            safety_match=False,
        )

        instapy.set_do_like(
            enabled=bool(settings.get("likeByTags", True)), percentage=100
        )
        instapy.set_do_follow(
            enabled=bool(settings.get("followByTags")),
            percentage=int(settings.get("followPercentage") or 0),
        )
        instapy.set_do_comment(
            enabled=bool(comments),
            percentage=int(settings.get("commentPercentage") or 0),
        )
        instapy.set_do_story(
            enabled=bool(settings.get("watchStories")), percentage=100
        )

        if comments:
            instapy.set_comments(comments)
        if blacklist:
            instapy.set_dont_like(blacklist)
        if ignore_users:
            instapy.set_ignore_users(ignore_users)
        if dont_include:
            instapy.set_dont_include(dont_include)

        instapy.set_user_interact(
            amount=int(settings.get("interactionsPerRun") or 30),
            percentage=100,
            randomize=True,
        )

        if settings.get("skipPrivateAccounts", True):
            instapy.set_skip_users(skip_private=True)

        max_post_age = settings.get("maxPostAgeDays")
        if max_post_age:
            instapy.set_max_post_age_days(int(max_post_age))

        bounds = {
            "min_followers": settings.get("minFollowers"),
            "max_followers": settings.get("maxFollowers"),
            "min_following": settings.get("minFollowing"),
            "max_following": settings.get("maxFollowing"),
        }
        if any(value is not None for value in bounds.values()):
            instapy.set_relationship_bounds(
                enabled=True,
                delimit_by_numbers=True,
                min_followers=bounds["min_followers"],
                max_followers=bounds["max_followers"],
                min_following=bounds["min_following"],
                max_following=bounds["max_following"],
            )

        # Follow-only quality filter: keep follows focused on accounts whose
        # follower and following counts are close (|followers - following| <=
        # limit). Likes, comments and stories are unaffected. `None` disables
        # the filter. This must run after `set_relationship_bounds`, which
        # resets the limit when called without `max_follow_difference`.
        max_follow_difference = settings.get("maxFollowDifference")
        if max_follow_difference is None:
            instapy.set_follow_difference_limit(enabled=False)
        else:
            instapy.set_follow_difference_limit(
                enabled=True, max_difference=int(max_follow_difference)
            )

    # -- reporting ---------------------------------------------------------

    def _build_report(
        self, instapy: Any, sink: EventSink, extra: dict[str, Any]
    ) -> dict[str, Any]:
        stats = {
            "likes": _as_int(getattr(instapy, "liked_img", 0)) or 0,
            "follows": _as_int(getattr(instapy, "followed", 0)) or 0,
            "unfollows": _as_int(getattr(instapy, "unfollowed", 0)) or 0,
            "comments": _as_int(getattr(instapy, "commented", 0)) or 0,
            "stories": _as_int(getattr(instapy, "stories_watched", 0)) or 0,
            "errors": sink.counts.get("error", 0),
        }
        return {
            "stats": stats,
            "followers": _as_int(getattr(instapy, "followed_by", 0)),
            "following": _as_int(getattr(instapy, "following_num", 0)),
            "posts": None,
            **extra,
        }

    def _fetch_profile_info(self, instapy: Any, username: str) -> dict[str, Any]:
        """Read the public profile fields (name, bio, avatar) from Instagram.

        The profile page embeds a schema.org JSON-LD block and Open Graph meta
        tags. Parsing the page source (instead of running JavaScript) is more
        reliable across Firefox versions. Any failure returns ``{}`` so reading
        the profile can never fail a job.
        """
        browser = getattr(instapy, "browser", None)
        if browser is None:
            return {}

        try:
            browser.get(f"https://www.instagram.com/{username}/")
        except Exception as exc:  # noqa: BLE001
            logger.info("Could not open the profile page for @%s: %s", username, exc)
            return {}

        try:
            source = browser.page_source or ""
        except Exception as exc:  # noqa: BLE001
            logger.info("Could not read the profile page for @%s: %s", username, exc)
            return {}

        full_name: str | None = None
        bio: str | None = None
        profile_pic: str | None = None

        for raw in re.findall(
            r"<script\b[^>]*type=[\"']application/ld\+json[\"'][^>]*>(.*?)</script>",
            source,
            re.I | re.S,
        ):
            try:
                parsed = json.loads(unescape(raw).strip())
            except (TypeError, ValueError):
                continue
            items = parsed if isinstance(parsed, list) else [parsed]
            for item in items:
                if not isinstance(item, dict):
                    continue
                entity = item.get("mainEntity")
                if not isinstance(entity, dict):
                    entity = item
                if not full_name and isinstance(entity.get("name"), str):
                    full_name = entity["name"]
                if not bio and isinstance(entity.get("description"), str):
                    bio = entity["description"]
                image = entity.get("image")
                if not profile_pic:
                    if isinstance(image, str):
                        profile_pic = image
                    elif isinstance(image, dict) and isinstance(
                        image.get("url"), str
                    ):
                        profile_pic = image["url"]

        metas: dict[str, str] = {}
        for tag in re.findall(r"<meta\b[^>]*>", source, re.I):
            key = re.search(
                r"(?:property|name)\s*=\s*[\"']([^\"']+)[\"']", tag, re.I
            )
            value = re.search(r"content\s*=\s*[\"']([^\"']*)[\"']", tag, re.I)
            if key and value:
                metas.setdefault(key.group(1).lower(), unescape(value.group(1)))

        if not profile_pic:
            profile_pic = metas.get("og:image")
        if not full_name:
            title = metas.get("og:title") or metas.get("twitter:title") or ""
            full_name = re.sub(r"\s*\(@[^)]+\).*$", "", title, flags=re.S)
            full_name = re.sub(r"\s*[•·].*$", "", full_name, flags=re.S).strip()

        counts: dict[str, int] = {}
        description = metas.get("og:description") or metas.get("description") or ""
        if description:
            try:
                from instapy.util import format_number  # type: ignore import-not-found

                for label, key in (
                    ("Followers", "followers"),
                    ("Following", "following"),
                    ("Posts", "posts"),
                ):
                    match = re.search(
                        r"([\d.,]+[kmb]?)\s+" + label, description, re.I
                    )
                    if match is None:
                        continue
                    try:
                        counts[key] = int(format_number(match.group(1).lower()))
                    except (TypeError, ValueError):
                        continue
            except Exception:  # noqa: BLE001
                pass

        info: dict[str, Any] = {
            "profileFetched": True,
            "fullName": _clean_text(full_name, 200),
            "bio": _clean_text(bio, 2000),
            "profilePicUrl": _clean_text(profile_pic, 2000),
        }
        info.update(counts)
        logger.debug(
            "Profile info for @%s: name=%r bio=%r pic=%s counts=%s",
            username,
            info["fullName"],
            (info["bio"] or "")[:40],
            bool(info["profilePicUrl"]),
            counts,
        )
        return info