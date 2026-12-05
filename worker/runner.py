"""Build and execute InstaPy runs for claimed jobs."""

from __future__ import annotations

import base64
import csv
import io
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


def _challenge_pending() -> str | None:
    """Return the runtime security check recorded by InstaPy, if any."""
    try:
        from instapy.challenge_util import pending_challenge  # type: ignore

        return pending_challenge()
    except Exception:  # noqa: BLE001 - challenge tracking is best-effort
        return None


def _consume_challenge() -> str | None:
    """Return and clear the runtime security check recorded by InstaPy."""
    try:
        from instapy.challenge_util import consume_challenge  # type: ignore

        return consume_challenge()
    except Exception:  # noqa: BLE001
        return None


def _clear_challenge() -> None:
    """Forget a challenge recorded during login before growth starts."""
    try:
        from instapy.challenge_util import clear_challenge  # type: ignore

        clear_challenge()
    except Exception:  # noqa: BLE001
        pass


def _note_challenge(browser: Any) -> None:
    """Record a challenge on a page the runner opened directly."""
    try:
        from instapy.challenge_util import note_challenge  # type: ignore

        note_challenge(browser)
    except Exception:  # noqa: BLE001
        pass


def _has_display() -> bool:
    """Return True when this machine can show a Firefox window."""
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def _should_use_visible_verification(config: Config, job_type: str) -> bool:
    """Decide whether this job should run Firefox visibly.

    Only login checks get the visible handoff: a growth run stays headless so
    it does not take over the desktop, and the dashboard's retry starts a
    visible login check when the user needs to complete a check.
    """
    if not config.headless:
        return True
    return config.verify_visible and job_type == "login_check" and _has_display()


# Keep the screenshot small: it is stored in Postgres and sent through the
# worker API, and the dashboard only needs enough detail to recognise the
# prompt.
MAX_CHALLENGE_SCREENSHOT = 2_000_000


def _challenge_page_url(browser: Any) -> str | None:
    """Return the current Instagram URL for the challenge, if available."""
    try:
        url = browser.current_url
    except Exception:  # noqa: BLE001 - diagnostics are best-effort
        return None
    if not isinstance(url, str):
        return None
    url = url.strip()
    return url[:1000] or None


def _should_disable_images(job_type: str, use_visible_verification: bool) -> bool:
    """Return True when image loading can be skipped for this job.

    Login checks and other non-growth jobs keep images enabled because
    Instagram's "Confirm you're human" page draws its captcha as an image;
    disabling images leaves the page blank and impossible to solve. Growth
    runs stay image-free unless they run visibly.
    """
    return job_type == "growth_run" and not use_visible_verification


def _wait_for_challenge_images(browser: Any, timeout: float = 6.0) -> None:
    """Wait briefly for the challenge page to finish loading its images.

    Instagram renders the "Confirm you're human" captcha after its scripts
    run, so a screenshot taken the moment the URL changes can be blank even
    though the page itself is fine. Waiting for the images keeps the stored
    screenshot useful for the dashboard.
    """
    deadline = time.monotonic() + max(0.0, timeout)
    while time.monotonic() < deadline:
        try:
            ready = browser.execute_script(
                "return Array.from(document.images).every(function (img) {"
                " return img.complete && img.naturalWidth > 0; });"
            )
        except Exception:  # noqa: BLE001 - the driver may be mid-navigation
            return
        if ready:
            return
        time.sleep(0.25)


def _challenge_screenshot(
    browser: Any, wait_for_images: bool = True
) -> str | None:
    """Capture a downscaled JPEG data URL of the page Instagram is showing."""
    if wait_for_images:
        _wait_for_challenge_images(browser)
    try:
        raw = browser.get_screenshot_as_png()
    except Exception:  # noqa: BLE001 - screenshots are best-effort
        return None
    if not raw:
        return None

    # Pillow makes the payload small enough to store and poll safely. If it is
    # not available, fall back to the raw PNG only when it is already small.
    try:
        from PIL import Image  # type: ignore import-not-found

        image = Image.open(io.BytesIO(raw))
        image.thumbnail((960, 960))
        image = image.convert("RGB")
        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=80, optimize=True)
        data = base64.b64encode(buffer.getvalue()).decode("ascii")
        encoded = f"data:image/jpeg;base64,{data}"
        if len(encoded) <= MAX_CHALLENGE_SCREENSHOT:
            return encoded
    except Exception:  # noqa: BLE001 - fall through to the raw screenshot
        pass

    try:
        data = base64.b64encode(raw).decode("ascii")
    except Exception:  # noqa: BLE001
        return None
    encoded = f"data:image/png;base64,{data}"
    return encoded if len(encoded) <= MAX_CHALLENGE_SCREENSHOT else None


def _per_run_limit(daily_cap: int, runs_per_day: int, fallback: int) -> int:
    if daily_cap <= 0:
        return 0
    runs = max(1, runs_per_day)
    budget = math.ceil(daily_cap / runs)
    return max(1, min(fallback, budget))


def _setting_int(settings: Any, key: str, default: int) -> int:
    value = _as_int(settings.get(key))
    return default if value is None else value


def _apply_action_delays(instapy: Any, settings: Any) -> None:
    """Pause between every action using the configured ``min``/``max`` range.

    InstaPy takes a base delay per action and multiplies it by a percentage
    range. Passing the maximum as the base and ``min/max`` as the lower bound
    makes the resulting sleep uniform between the two values the user set, so
    the settings page controls every action instead of only some of them.
    """
    delay_min = max(1, _setting_int(settings, "actionDelayMinSec", 2))
    delay_max = max(
        delay_min, _setting_int(settings, "actionDelayMaxSec", delay_min)
    )
    lower_percent = (delay_min / delay_max) * 100

    instapy.set_action_delays(
        enabled=True,
        like=delay_max,
        comment=delay_max,
        follow=delay_max,
        unfollow=delay_max,
        story=delay_max,
        randomize=True,
        random_range_from=lower_percent,
        random_range_to=100,
        safety_match=False,
    )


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
        from instapy import challenge_util  # type: ignore import-not-found
        from instapy import login_util  # type: ignore import-not-found
        from instapy.settings import Settings  # type: ignore import-not-found
    except ModuleNotFoundError as exc:
        raise RuntimeError(
            f"InstaPy could not be imported from {path}. "
            "Install its requirements first (see worker/README.md)."
        ) from exc

    _tune_instapy_browser(instapy_browser, config)
    return InstaPy, Settings, login_util, challenge_util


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
    ("Waiting for Instagram to process the login", 20),
    ("Instagram requires a verification code", 30),
    ("Verification code submitted", 50),
    ("Logged in successfully", 60),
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

        InstaPy, Settings, login_util, challenge_util = _load_instapy(self._config)

        # A worker process can run several jobs. Start each one with a clean
        # challenge flag so a check seen on a previous account cannot make the
        # next job stop or get parked.
        _clear_challenge()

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
            # Login owns 0-60%; growth fills 60-99%. 100% is reported once
            # the run is finalized. Keeping a wide band means the bar moves
            # during the long engagement phases instead of sitting near 85%.
            progress(60 + int(39 * ratio))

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

        # `web_address_navigator` records a security check without raising.
        # Make InstaPy's own loops stop as soon as the check is logged instead
        # of iterating over the rest of the target list.
        session_holder: dict[str, Any] = {"instapy": None}

        def on_log(message: str) -> None:
            if _challenge_pending():
                session = session_holder.get("instapy")
                if session is not None:
                    try:
                        session.aborting = True
                    except Exception:  # noqa: BLE001
                        pass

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
                    value = 60 + int(
                        39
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

        # A headless browser cannot solve Instagram's human checks. When the
        # worker has a display, run login checks visibly so the user can
        # complete the check in the worker's real session (the one with the
        # right Instagram account), and wait for it below. Growth runs stay
        # headless: if they hit a check they park, and the dashboard's retry
        # starts a visible login check instead.
        use_visible_verification = _should_use_visible_verification(
            self._config, job_type
        )
        # Captcha pages render their image only when images are enabled. Keep
        # the screenshot wait in sync so image-free growth runs do not sit
        # waiting for images that will never load.
        self._challenge_images_enabled = not _should_disable_images(
            job_type, use_visible_verification
        )
        if (
            self._config.verify_visible
            and self._config.headless
            and job_type == "login_check"
            and not _has_display()
        ):
            logger.warning(
                "WORKER_VERIFY_VISIBLE is enabled but no DISPLAY is set; "
                "security checks will be parked for manual handling."
            )
        try:
            instapy = InstaPy(
                username=username,
                password=password,
                headless_browser=(
                    self._config.headless and not use_visible_verification
                ),
                show_logs=False,
                log_handler=handler,
                # Skip the external IP probe. Keep images enabled for login
                # checks: Instagram's "Confirm you're human" page renders its
                # captcha as an image, and disabling images leaves the page
                # blank and unsolvable. Growth runs stay image-free for speed.
                want_check_browser=False,
                disable_image_load=_should_disable_images(
                    job_type, use_visible_verification
                ),
                page_delay=self._config.page_delay,
                **proxy,
            )
            session_holder["instapy"] = instapy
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
            # A page opened during login can also be a suspension redirect.
            # Treat that the same way instead of calling the login "failed".
            if not challenge:
                challenge = _consume_challenge()
            if challenge and use_visible_verification:
                # The browser is visible with the account's real session. Let
                # the user complete the check in that window and continue the
                # run instead of parking it for a later retry.
                challenge = self._wait_for_visible_verification(
                    instapy,
                    job["id"],
                    username,
                    challenge,
                    sink,
                    progress,
                    cancel_event,
                    login_util,
                    challenge_util,
                )
            if challenge:
                self._defer_security_check(
                    job["id"],
                    username,
                    challenge,
                    sink,
                    browser=instapy.browser,
                )
                raise JobDeferred(
                    f"Instagram showed a {challenge} check for @{username}"
                )

            # The login succeeded, so start growth with a clean runtime flag.
            _clear_challenge()

            if getattr(instapy, "aborting", False):
                raise RuntimeError(
                    "Instagram login failed. Check the credentials or proxy."
                )

            # Capture the public profile details (name, bio, avatar) while the
            # session is fresh. This feeds the dashboard's page-information
            # section and never fails the job.
            profile_info = self._fetch_profile_info(instapy, username)
            progress(60)

            challenge = _consume_challenge()
            if challenge:
                self._defer_security_check(
                    job["id"],
                    username,
                    challenge,
                    sink,
                    browser=instapy.browser,
                )
                raise JobDeferred(
                    f"Instagram showed a {challenge} check for @{username}"
                )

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

            # Instagram can interrupt the session mid-run with a security
            # check. Park the job for human action instead of reporting a
            # "successful" run that skipped every target.
            challenge = _consume_challenge()
            if challenge:
                self._defer_security_check(
                    job["id"],
                    username,
                    challenge,
                    sink,
                    browser=instapy.browser,
                )
                raise JobDeferred(
                    f"Instagram showed a {challenge} check for @{username}"
                )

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

    # -- security checks --------------------------------------------------

    def _wait_for_visible_verification(
        self,
        instapy: Any,
        job_id: str,
        username: str,
        reason: str,
        sink: EventSink,
        progress: Any,
        cancel_event: threading.Event,
        login_util: Any,
        challenge_util: Any,
    ) -> str | None:
        """Wait for the user to finish a check in the visible Firefox window.

        Returns ``None`` once the session is usable again, or the last reason
        when the wait times out so the caller can park the job.
        """
        message = (
            f"Instagram is showing a {reason} check for @{username}. A Firefox "
            "window is open on the worker machine; complete the check there. "
            "The worker will continue automatically."
        )
        logger.warning(message)
        sink.add("warning", message=message)
        sink.flush()
        progress(25)

        # Tell the dashboard a human check is in progress so it can show a
        # spinner and a clear message while the user works in the window.
        try:
            active = self._api.verification_pending(job_id, reason, message)
        except Exception as exc:  # noqa: BLE001 - keep the verification going
            logger.warning("Could not report verification progress: %s", exc)
            active = True
        if not active:
            raise JobCanceled("Job is no longer running")

        deadline = time.monotonic() + max(
            1.0, self._config.verify_timeout_seconds
        )
        poll_seconds = max(0.2, self._config.verify_poll_seconds)
        last_reason = reason

        while time.monotonic() < deadline:
            if cancel_event.is_set():
                raise JobCanceled("Job canceled by the user")

            try:
                current = challenge_util.detect_security_challenge(
                    instapy.browser
                )
            except Exception:  # noqa: BLE001 - the page may be mid-navigation
                current = None

            if current is not None:
                last_reason = current
                time.sleep(poll_seconds)
                continue

            # The challenge page is gone. The user probably clicked through;
            # retry the login so InstaPy can confirm the session and continue.
            logger.info(
                "Verification page cleared for @%s; confirming the login",
                username,
            )
            try:
                instapy.aborting = False
            except Exception:  # noqa: BLE001
                pass
            login_util.consume_login_challenge()
            challenge_util.clear_challenge()
            login_util.set_security_code_provider(
                lambda: self._verification_code(
                    job_id,
                    username,
                    sink,
                    progress,
                    should_stop=cancel_event.is_set,
                )
            )
            login_util.set_abort_provider(cancel_event.is_set)
            try:
                instapy.login()
            except login_util.LoginAborted as exc:
                raise JobCanceled("Login canceled by the user") from exc
            finally:
                login_util.set_security_code_provider(None)
                login_util.set_abort_provider(None)

            challenge_util.clear_challenge()
            still = login_util.consume_login_challenge()
            if still:
                last_reason = still
                logger.info(
                    "Instagram still shows a %s check; waiting for @%s",
                    still,
                    username,
                )
                time.sleep(poll_seconds)
                continue

            if not getattr(instapy, "aborting", False):
                try:
                    self._api.verification_cleared(job_id)
                except Exception as exc:  # noqa: BLE001 - cleanup is best effort
                    logger.warning(
                        "Could not clear verification progress: %s", exc
                    )
                progress(60)
                sink.add(
                    "login",
                    message=f"Verified @{username} and signed in",
                )
                sink.flush()
                return None

            logger.info(
                "Login still not confirmed for @%s; waiting for the check",
                username,
            )
            time.sleep(poll_seconds)

        logger.warning(
            "Visible verification for @%s timed out after %ss",
            username,
            int(self._config.verify_timeout_seconds),
        )
        return last_reason

    def _defer_security_check(
        self,
        job_id: str,
        username: str,
        reason: str,
        sink: EventSink,
        browser: Any = None,
    ) -> None:
        """Park the job and tell the dashboard Instagram needs human action."""
        if reason == "recaptcha":
            message = (
                f"Instagram is asking for a reCAPTCHA for @{username}. Complete "
                "it in the worker's browser window, then retry from the "
                "dashboard."
            )
        elif reason == "suspended":
            message = (
                f"Instagram is showing a suspension or 'Confirm you're human' "
                f"page for @{username}. Complete the check for this account, "
                "then retry from the dashboard."
            )
        else:
            message = (
                f"Instagram is showing a security check for @{username}. "
                "Complete it for this account, then retry from the dashboard."
            )

        sink.add("warning", message=message)
        sink.flush()
        screenshot = (
            _challenge_screenshot(
                browser,
                wait_for_images=getattr(
                    self, "_challenge_images_enabled", True
                ),
            )
            if browser is not None
            else None
        )
        page_url = _challenge_page_url(browser) if browser is not None else None
        self._api.security_check(
            job_id,
            reason,
            message,
            screenshot=screenshot,
            page_url=page_url,
        )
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
            progress(30)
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
            progress(50)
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

        runs_per_day = int(settings.get("runsPerDay") or 6)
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
            # Login owns 0-60% of a job; growth fills 60-99%. The last 1% is
            # reported once the run is finalized.
            progress(60 + int(39 * phase / total_phases))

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
                if _challenge_pending():
                    sink.add(
                        "warning",
                        message=(
                            "Instagram is showing a security check; stopping "
                            "the run."
                        ),
                    )
                    break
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
        like_stories = bool(settings.get("likeStories", True))
        run_recent_posts = bool(
            settings.get("hashtagRecentPostsTaskEnabled", True)
        )
        run_follow_followers = bool(
            settings.get("hashtagFollowFollowersTaskEnabled", True)
        )
        run_follow_commenters = bool(
            settings.get("hashtagFollowCommentersTaskEnabled", True)
        )
        run_dm_commenters = bool(
            settings.get("hashtagDmCommentersTaskEnabled", False)
        )
        run_follow_back = bool(
            settings.get("hashtagFollowBackTaskEnabled", True)
        )
        run_engage_users = bool(
            settings.get("hashtagEngageUsersTaskEnabled", True)
        )
        run_follow_by_tags = bool(
            settings.get("hashtagFollowByTagsTaskEnabled", True)
        )
        run_direct_comments = bool(
            settings.get("hashtagDirectCommentsTaskEnabled", True)
        )
        run_reply_followers = bool(
            settings.get("hashtagReplyFollowersTaskEnabled", True)
        )

        posts_per_hashtag = max(
            1, min(10, _setting_int(settings, "postsPerHashtag", 2))
        )
        candidates_per_hashtag = max(
            1, min(50, _setting_int(settings, "candidatesPerHashtag", 10))
        )
        follow_percentage = _clamp(
            _setting_int(settings, "followPercentage", 100), 0, 100
        )
        comment_percentage = _clamp(
            _setting_int(settings, "commentPercentage", 75), 0, 100
        )
        reply_percentage = _clamp(
            _setting_int(settings, "replyPercentage", 50), 0, 100
        )
        unfollow_after_days = max(
            0, _setting_int(settings, "unfollowAfterDays", 7)
        )
        like_comments_accounts = max(
            0, min(10, _setting_int(settings, "likeCommentsAccounts", 6))
        )
        like_comments_posts = max(
            0, min(3, _setting_int(settings, "likeCommentsPosts", 2))
        )
        like_comments_per_post = max(
            0, min(5, _setting_int(settings, "likeCommentsPerPost", 2))
        )
        story_accounts = max(0, min(20, _setting_int(settings, "storyAccounts", 10)))
        recent_post_accounts = max(
            0, min(20, _setting_int(settings, "recentPostAccounts", 10))
        )
        recent_posts_per_account = max(
            0, min(10, _setting_int(settings, "recentPostsPerAccount", 3))
        )
        follow_followers_accounts = max(
            0, min(10, _setting_int(settings, "followFollowersAccounts", 3))
        )
        follow_followers_per_account = max(
            0, min(50, _setting_int(settings, "followFollowersPerAccount", 5))
        )
        follow_commenters_accounts = max(
            0, min(10, _setting_int(settings, "followCommentersAccounts", 3))
        )
        follow_commenters_per_account = max(
            0, min(50, _setting_int(settings, "followCommentersPerAccount", 3))
        )
        follow_commenters_posts = max(
            1, min(10, _setting_int(settings, "followCommentersPosts", 3))
        )
        follow_commenters_days = max(
            1, min(3650, _setting_int(settings, "followCommentersDays", 365))
        )
        dm_commenters_accounts = max(
            0, min(10, _setting_int(settings, "dmCommentersAccounts", 3))
        )
        dm_commenters_per_run = max(
            0, min(20, _setting_int(settings, "dmCommentersPerRun", 4))
        )
        dm_commenters_posts = max(
            1, min(10, _setting_int(settings, "dmCommentersPosts", 3))
        )
        dm_commenters_days = max(
            1, min(3650, _setting_int(settings, "dmCommentersDays", 365))
        )
        dm_message_template = str(
            settings.get("dmMessageTemplate")
            or "سلام 👋 این پست @{account} رو دیدم، شاید برات جالب باشه:\n"
            "{post_url}"
        )
        dms_per_day = max(0, min(200, _setting_int(settings, "dmsPerDay", 20)))
        follow_back_amount = max(
            0, min(50, _setting_int(settings, "followBackAmount", 10))
        )
        engage_users_accounts = max(
            0, min(20, _setting_int(settings, "engageUsersAccounts", 3))
        )
        engage_users_posts = max(
            1, min(10, _setting_int(settings, "engageUsersPosts", 2))
        )
        follow_by_tags_candidates = max(
            1, min(50, _setting_int(settings, "followByTagsCandidates", 10))
        )
        direct_comment_accounts = max(
            0, min(20, _setting_int(settings, "directCommentAccounts", 3))
        )
        direct_comment_posts_per_run = max(
            0, min(50, _setting_int(settings, "directCommentPostsPerRun", 4))
        )
        reply_followers_accounts = max(
            0, min(20, _setting_int(settings, "replyFollowersAccounts", 3))
        )
        reply_followers_posts_per_account = max(
            0,
            min(
                5,
                _setting_int(settings, "replyFollowersPostsPerAccount", 1),
            ),
        )
        reply_followers_per_run = max(
            0, min(20, _setting_int(settings, "replyFollowersPerRun", 3))
        )
        follower_reply_template = str(
            settings.get("followerReplyTemplate")
            or "@{username} چه پست قشنگی ❤️"
        )
        follower_replies = _collect_lines([follower_reply_template])
        if not follower_replies:
            follower_replies = ["@{username} چه پست قشنگی ❤️"]
        max_run_minutes = max(1, _setting_int(settings, "maxRunMinutes", 60))
        chunk_size = max(1, _setting_int(settings, "chunkSize", 4))
        chunk_pause_min = max(0, _setting_int(settings, "chunkPauseMin", 2))
        chunk_pause_max = max(
            chunk_pause_min, _setting_int(settings, "chunkPauseMax", 4)
        )
        max_post_age_days = _setting_int(settings, "maxPostAgeDays", 14)
        skip_private_accounts = bool(
            settings.get("skipPrivateAccounts", True)
        )
        min_followers = _as_int(settings.get("minFollowers"))
        max_following = _as_int(settings.get("maxFollowing"))

        daily_caps = {
            "likes": _setting_int(settings, "likesPerDay", 150),
            "comments": _setting_int(settings, "commentsPerDay", 24),
            "follows": _setting_int(settings, "followsPerDay", 60),
            "unfollows": _setting_int(settings, "unfollowsPerDay", 40),
        }

        default_hashtags, default_comments, default_replies = _engagement_defaults()
        user_hashtags = _collect_hashtags(list(targets.get("hashtags") or []))
        target_users = _dedupe(
            [str(item) for item in (targets.get("users") or [])]
        )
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
        if run_follow_by_tags and not hashtags:
            run_follow_by_tags = False
            sink.add(
                "warning",
                message=(
                    "Follow-by-hashtags task skipped: no hashtags configured "
                    "and the built-in list is disabled."
                ),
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
        if (
            run_recent_posts
            and recent_post_accounts > 0
            and recent_posts_per_account > 0
        ):
            tasks.append("recent_posts")
        if run_comments and like_comments_accounts > 0:
            tasks.append("comments")
        if run_follow_followers and follow_followers_accounts > 0:
            tasks.append("follow_target_followers")
        if (
            run_follow_commenters
            and follow_commenters_accounts > 0
            and follow_commenters_per_account > 0
        ):
            tasks.append("follow_target_commenters")
        if (
            run_dm_commenters
            and dm_commenters_accounts > 0
            and dm_commenters_per_run > 0
            and dms_per_day > 0
        ):
            tasks.append("dm_target_commenters")
        if run_follow_back and follow_back_amount > 0:
            tasks.append("follow_back")
        if (
            run_reply_followers
            and reply_followers_accounts > 0
            and reply_followers_posts_per_account > 0
            and reply_followers_per_run > 0
        ):
            tasks.append("reply_followers")
        if (
            run_engage_users
            and engage_users_accounts > 0
            and engage_users_posts > 0
        ):
            tasks.append("engage_target_users")
        if run_follow_by_tags:
            tasks.append("follow_by_tags")
        if run_direct_comments and direct_comment_posts_per_run > 0:
            tasks.append("direct_comments")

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

        # Apply the configured follower/following bounds to every follow
        # decision. They were previously only wired into classic mode.
        instapy.set_relationship_bounds(
            enabled=True,
            min_followers=min_followers,
            max_following=max_following,
        )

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
            like=run_stories and story_accounts > 0 and like_stories,
            like_percentage=100,
        )

        if max_post_age_days > 0:
            instapy.set_max_post_age_days(max_post_age_days)

        # Pause between every action using the configured min/max range.
        _apply_action_delays(instapy, settings)

        instapy.set_quota_supervisor(
            enabled=True,
            sleepyhead=False,
            stochastic_flow=False,
            notify_me=False,
            peak_likes_hourly=_setting_int(settings, "maxLikesHourly", 30),
            peak_likes_daily=daily_caps["likes"],
            peak_comments_hourly=_setting_int(settings, "maxCommentsHourly", 8),
            peak_comments_daily=daily_caps["comments"],
            peak_follows_hourly=_setting_int(settings, "maxFollowsHourly", 12),
            peak_follows_daily=daily_caps["follows"],
            peak_unfollows_hourly=_setting_int(settings, "maxUnfollowsHourly", 12),
            peak_unfollows_daily=daily_caps["unfollows"],
        )

        started_at = time.monotonic()
        total_steps = (
            (len(hashtags) if run_hashtags else 0)
            + (1 if run_unfollow and unfollow_after_days > 0 else 0)
            + (1 if run_stories and story_accounts > 0 else 0)
            + (
                1
                if run_recent_posts
                and recent_post_accounts > 0
                and recent_posts_per_account > 0
                else 0
            )
            + (1 if run_comments and like_comments_accounts > 0 else 0)
            + (
                1
                if run_follow_followers and follow_followers_accounts > 0
                else 0
            )
            + (
                1
                if run_follow_commenters
                and follow_commenters_accounts > 0
                and follow_commenters_per_account > 0
                else 0
            )
            + (
                1
                if run_dm_commenters
                and dm_commenters_accounts > 0
                and dm_commenters_per_run > 0
                and dms_per_day > 0
                else 0
            )
            + (1 if run_follow_back and follow_back_amount > 0 else 0)
            + (
                1
                if run_reply_followers
                and reply_followers_accounts > 0
                and reply_followers_posts_per_account > 0
                and reply_followers_per_run > 0
                else 0
            )
            + (
                1
                if run_engage_users
                and engage_users_accounts > 0
                and engage_users_posts > 0
                else 0
            )
            + (1 if run_follow_by_tags else 0)
            + (
                1
                if run_direct_comments and direct_comment_posts_per_run > 0
                else 0
            )
        )
        done_steps = 0

        if growth_state is not None:
            growth_state["active"] = True
            growth_state["budget"] = max(1, total_steps)
            growth_state["done"] = 0
            growth_state["phase_index"] = 0
            growth_state["total_phases"] = max(1, total_steps)

        def stopped() -> bool:
            if _challenge_pending():
                return True
            if should_stop is not None and should_stop():
                return True
            return bool(getattr(instapy, "aborting", False))

        def advance() -> None:
            nonlocal done_steps
            done_steps += 1
            if growth_state is not None:
                growth_state["phase_index"] = done_steps
            progress(60 + int(39 * done_steps / max(1, total_steps)))

        def time_is_up() -> bool:
            return (time.monotonic() - started_at) / 60 >= max_run_minutes

        def phase_deadline(share: float) -> float:
            """Absolute monotonic deadline for a share of the run budget."""
            return started_at + max_run_minutes * 60 * share

        def phase_is_over(deadline: float) -> bool:
            return time.monotonic() >= deadline

        def remaining_allowance() -> dict[str, int]:
            usage = _today_usage(Settings, username)
            return {
                key: max(0, daily_caps[key] - usage[key])
                for key in ("likes", "comments", "follows")
            }

        def phase_budget(kind: str, share: float) -> int:
            """Return a safe action budget for one phase.

            The daily cap is split across the planned runs, then capped by
            the hourly supervisor. A phase only receives its share of that
            per-run budget, so one long story feed or comment sweep cannot
            consume the whole hour before the later phases run.
            """
            daily_left = remaining_allowance()[kind]
            runs = max(1, _setting_int(settings, "runsPerDay", 6))
            hourly_key = {
                "likes": ("maxLikesHourly", 30),
                "comments": ("maxCommentsHourly", 8),
                "follows": ("maxFollowsHourly", 12),
            }[kind]
            hourly_cap = max(
                1, _setting_int(settings, hourly_key[0], hourly_key[1])
            )
            per_run = max(1, math.ceil(daily_caps[kind] / runs))
            target = min(daily_left, hourly_cap, per_run)
            if target <= 0:
                return 0
            # Reserve at least one action for a phase that is explicitly
            # enabled, even when the run cadence makes the share round to 0.
            return max(1, int(target * share))

        def restore_default_actions() -> None:
            """Restore the normal like/comment/follow/story configuration."""
            instapy.set_do_follow(
                enabled=True, percentage=follow_percentage
            )
            instapy.set_do_comment(
                enabled=bool(comments) and run_hashtags,
                percentage=comment_percentage,
            )
            instapy.set_do_like(enabled=True, percentage=100)
            instapy.set_do_story(
                enabled=run_stories and story_accounts > 0,
                percentage=100,
                simulate=True,
                like=run_stories and story_accounts > 0 and like_stories,
                like_percentage=100,
            )

        def followed_candidates(
            purpose: str, deadline: float | None = None
        ) -> list[str] | None:
            pool = _followed_pool_usernames(instapy.logfolder, username)
            pool.discard(username)
            if not pool:
                sink.add(
                    "info",
                    message=f"No followed accounts yet; skipping {purpose}.",
                )
                return None
            if time_is_up() or (
                deadline is not None and phase_is_over(deadline)
            ):
                sink.add(
                    "info",
                    message=f"Run time budget reached; skipping {purpose}.",
                )
                return None
            candidates = sorted(pool)
            random.shuffle(candidates)
            return candidates

        followers_cache: list[str] | None = None

        def recent_followers(limit: int) -> list[str]:
            """Load the account's followers once per run and reuse the list."""
            nonlocal followers_cache
            if followers_cache is None:
                try:
                    followers_cache = (
                        instapy.grab_followers(
                            username=username,
                            amount=max(50, limit),
                            live_match=True,
                            store_locally=True,
                        )
                        or []
                    )
                except Exception as exc:  # noqa: BLE001
                    sink.add(
                        "error",
                        message=f"Could not load recent followers: {exc}",
                    )
                    logger.exception(
                        "Hashtag engagement could not load recent followers"
                    )
                    followers_cache = []
            return list(followers_cache)

        # Cheap, high-value phases run before the open-ended hashtag loop so
        # they always get a share of the action budget. Follower-growth
        # phases come first, then stories/recent posts/comment likes, then
        # target engagement and the dedicated comment/follow-by-tag phases.
        follow_followers_deadline = phase_deadline(0.18)
        follow_commenters_deadline = phase_deadline(0.28)
        dm_commenters_deadline = phase_deadline(0.50)
        follow_back_deadline = phase_deadline(0.55)
        reply_followers_deadline = phase_deadline(0.58)
        stories_deadline = phase_deadline(0.64)
        recent_deadline = phase_deadline(0.70)
        comments_deadline = phase_deadline(0.75)
        engage_users_deadline = phase_deadline(0.81)
        follow_by_tags_deadline = phase_deadline(0.87)
        direct_comments_deadline = phase_deadline(0.93)
        hashtag_deadline = phase_deadline(1.0)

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
                    # The hourly supervisor is the real cap. Never start more
                    # unfollows than this run can finish, otherwise the phase
                    # blocks stories/comments/hashtags for the whole run.
                    hourly_cap = max(
                        1, _setting_int(settings, "maxUnfollowsHourly", 12)
                    )
                    delay_min = _setting_int(settings, "actionDelayMinSec", 2)
                    delay_max = max(
                        delay_min,
                        _setting_int(settings, "actionDelayMaxSec", delay_min),
                    )
                    per_unfollow = max(
                        15.0, (delay_min + delay_max) / 2 + 15.0
                    )
                    remaining_seconds = max(
                        0.0, max_run_minutes * 60 - (time.monotonic() - started_at)
                    )
                    by_time = max(
                        0, int((remaining_seconds * 0.20) // per_unfollow)
                    )
                    allowed_unfollows = min(
                        allowed_unfollows, hourly_cap, by_time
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
                                sleep_delay=0,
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

            # 2) Follow the followers of target accounts.
            if run_follow_followers and follow_followers_accounts > 0:
                budget = phase_budget("follows", 0.30)
                if (
                    stopped()
                    or time_is_up()
                    or phase_is_over(follow_followers_deadline)
                ):
                    sink.add(
                        "info",
                        message="Skipping target-follower follows.",
                    )
                elif budget <= 0:
                    sink.add(
                        "info",
                        message=(
                            "Follow budget reached; skipping target-follower "
                            "follows."
                        ),
                    )
                else:
                    source_accounts = target_users
                    if not source_accounts:
                        source_accounts = (
                            followed_candidates(
                                "target-follower follows",
                                follow_followers_deadline,
                            )
                            or []
                        )
                        if source_accounts:
                            sink.add(
                                "info",
                                message=(
                                    "No username targets configured; using "
                                    "followed accounts as follow sources."
                                ),
                            )
                    sample = (
                        random.sample(
                            source_accounts,
                            min(
                                len(source_accounts),
                                follow_followers_accounts,
                            ),
                        )
                        if source_accounts
                        else []
                    )
                    if not sample:
                        sink.add(
                            "info",
                            message=(
                                "No target accounts available for "
                                "target-follower follows."
                            ),
                        )
                    else:
                        per_target = max(
                            1,
                            min(
                                follow_followers_per_account,
                                max(1, budget // max(1, len(sample))),
                            ),
                        )
                        sink.add(
                            "info",
                            message=(
                                "Following up to "
                                f"{per_target} follower(s) of {len(sample)} "
                                "target account(s)."
                            ),
                        )
                        followed_before_phase = (
                            _as_int(getattr(instapy, "followed", 0)) or 0
                        )
                        instapy.set_do_follow(enabled=True, percentage=100)
                        instapy.set_do_comment(enabled=False)
                        instapy.set_do_like(enabled=False)
                        instapy.set_do_story(enabled=False)
                        instapy.set_skip_users(
                            skip_private=skip_private_accounts
                        )
                        try:
                            for target in sample:
                                used = (
                                    (
                                        _as_int(
                                            getattr(instapy, "followed", 0)
                                        )
                                        or 0
                                    )
                                    - followed_before_phase
                                )
                                remaining_budget = budget - used
                                if (
                                    stopped()
                                    or time_is_up()
                                    or phase_is_over(
                                        follow_followers_deadline
                                    )
                                    or remaining_budget <= 0
                                ):
                                    break
                                try:
                                    instapy.follow_user_followers(
                                        [target],
                                        amount=min(
                                            per_target, remaining_budget
                                        ),
                                        randomize=True,
                                        sleep_delay=0,
                                    )
                                except Exception as exc:  # noqa: BLE001
                                    sink.add(
                                        "error",
                                        message=(
                                            "Following the followers of "
                                            f"@{target} failed: {exc}"
                                        ),
                                    )
                                    logger.exception(
                                        "Hashtag engagement "
                                        "follow-followers failed for %s",
                                        target,
                                    )
                        finally:
                            instapy.set_skip_users(skip_private=False)
                            restore_default_actions()
                advance()

            # 3) Follow people who commented on the targets' recent posts.
            # Instagram hides follower lists on many accounts, but comment
            # authors on public posts and reels stay visible.
            if (
                run_follow_commenters
                and follow_commenters_accounts > 0
                and follow_commenters_per_account > 0
            ):
                budget = phase_budget("follows", 0.25)
                if (
                    stopped()
                    or time_is_up()
                    or phase_is_over(follow_commenters_deadline)
                ):
                    sink.add(
                        "info",
                        message="Skipping target-commenter follows.",
                    )
                elif budget <= 0:
                    sink.add(
                        "info",
                        message=(
                            "Follow budget reached; skipping "
                            "target-commenter follows."
                        ),
                    )
                else:
                    source_accounts = target_users
                    if not source_accounts:
                        source_accounts = (
                            followed_candidates(
                                "target-commenter follows",
                                follow_commenters_deadline,
                            )
                            or []
                        )
                        if source_accounts:
                            sink.add(
                                "info",
                                message=(
                                    "No username targets configured; using "
                                    "followed accounts as commenter sources."
                                ),
                            )
                    sample = (
                        random.sample(
                            source_accounts,
                            min(
                                len(source_accounts),
                                follow_commenters_accounts,
                                max(1, budget),
                            ),
                        )
                        if source_accounts
                        else []
                    )
                    if not sample:
                        sink.add(
                            "info",
                            message=(
                                "No target accounts available for "
                                "target-commenter follows."
                            ),
                        )
                    else:
                        sink.add(
                            "info",
                            message=(
                                "Following up to "
                                f"{follow_commenters_per_account} commenter(s) "
                                f"from recent posts of {len(sample)} target "
                                "account(s)."
                            ),
                        )
                        followed_before_phase = (
                            _as_int(getattr(instapy, "followed", 0)) or 0
                        )
                        instapy.set_do_follow(enabled=True, percentage=100)
                        instapy.set_do_comment(enabled=False)
                        instapy.set_do_like(enabled=False)
                        instapy.set_do_story(enabled=False)
                        # Follow validation should honour the private-account
                        # filter; hashtag posts themselves still skip it.
                        instapy.set_skip_users(
                            skip_private=skip_private_accounts
                        )
                        try:
                            for target in sample:
                                used = (
                                    (
                                        _as_int(
                                            getattr(instapy, "followed", 0)
                                        )
                                        or 0
                                    )
                                    - followed_before_phase
                                )
                                remaining_budget = budget - used
                                if (
                                    stopped()
                                    or time_is_up()
                                    or phase_is_over(
                                        follow_commenters_deadline
                                    )
                                    or remaining_budget <= 0
                                ):
                                    break
                                per_target = max(
                                    1,
                                    min(
                                        follow_commenters_per_account,
                                        max(1, budget // max(1, len(sample))),
                                        remaining_budget,
                                    ),
                                )
                                try:
                                    instapy.follow_commenters(
                                        [target],
                                        amount=per_target,
                                        daysold=follow_commenters_days,
                                        max_pic=follow_commenters_posts,
                                        sleep_delay=0,
                                    )
                                except Exception as exc:  # noqa: BLE001
                                    sink.add(
                                        "error",
                                        message=(
                                            "Following the commenters of "
                                            f"@{target} failed: {exc}"
                                        ),
                                    )
                                    logger.exception(
                                        "Hashtag engagement "
                                        "follow-commenters failed for %s",
                                        target,
                                    )
                        finally:
                            instapy.set_skip_users(skip_private=False)
                            restore_default_actions()
                advance()

            # 4) DM people who commented on the targets' recent posts. Each
            # message references a randomly selected post from the same page.
            if (
                run_dm_commenters
                and dm_commenters_accounts > 0
                and dm_commenters_per_run > 0
                and dms_per_day > 0
            ):
                if (
                    stopped()
                    or time_is_up()
                    or phase_is_over(dm_commenters_deadline)
                ):
                    sink.add(
                        "info",
                        message="Skipping target-commenter DMs.",
                    )
                else:
                    try:
                        dm_sent_today = instapy.dm_sent_today()
                    except Exception:  # noqa: BLE001 - optional history file
                        dm_sent_today = 0
                    dm_today_left = max(0, dms_per_day - dm_sent_today)
                    total_budget = min(dm_commenters_per_run, dm_today_left)
                    if total_budget <= 0:
                        sink.add(
                            "info",
                            message=(
                                "Daily DM limit reached; skipping "
                                "target-commenter DMs."
                            ),
                        )
                    else:
                        source_accounts = target_users
                        if not source_accounts:
                            source_accounts = (
                                followed_candidates(
                                    "target-commenter DMs",
                                    dm_commenters_deadline,
                                )
                                or []
                            )
                            if source_accounts:
                                sink.add(
                                    "info",
                                    message=(
                                        "No username targets configured; using "
                                        "followed accounts as DM sources."
                                    ),
                                )
                        sample = (
                            random.sample(
                                source_accounts,
                                min(
                                    len(source_accounts),
                                    dm_commenters_accounts,
                                    total_budget,
                                ),
                            )
                            if source_accounts
                            else []
                        )
                        if not sample:
                            sink.add(
                                "info",
                                message=(
                                    "No target accounts available for "
                                    "target-commenter DMs."
                                ),
                            )
                        else:
                            sink.add(
                                "info",
                                message=(
                                    "Sending up to "
                                    f"{total_budget} direct message(s) to "
                                    "commenters of "
                                    f"{len(sample)} target account(s)."
                                ),
                            )
                            dmed_before = (
                                _as_int(getattr(instapy, "dmed", 0)) or 0
                            )
                            instapy.set_do_follow(enabled=False)
                            instapy.set_do_comment(enabled=False)
                            instapy.set_do_like(enabled=False)
                            instapy.set_do_story(enabled=False)
                            try:
                                per_target = max(
                                    1,
                                    math.ceil(
                                        total_budget / max(1, len(sample))
                                    ),
                                )
                                for target in sample:
                                    sent_so_far = (
                                        (
                                            _as_int(
                                                getattr(instapy, "dmed", 0)
                                            )
                                            or 0
                                        )
                                        - dmed_before
                                    )
                                    remaining = total_budget - sent_so_far
                                    if (
                                        stopped()
                                        or time_is_up()
                                        or phase_is_over(
                                            dm_commenters_deadline
                                        )
                                        or remaining <= 0
                                    ):
                                        break
                                    try:
                                        instapy.dm_commenters(
                                            [target],
                                            amount=min(per_target, remaining),
                                            daysold=dm_commenters_days,
                                            max_pic=dm_commenters_posts,
                                            message_template=dm_message_template,
                                            sleep_delay=90,
                                            max_per_day=dms_per_day,
                                        )
                                    except Exception as exc:  # noqa: BLE001
                                        sink.add(
                                            "error",
                                            message=(
                                                "DMing the commenters of "
                                                f"@{target} failed: {exc}"
                                            ),
                                        )
                                        logger.exception(
                                            "Hashtag engagement DM-commenters "
                                            "failed for %s",
                                            target,
                                        )
                            finally:
                                restore_default_actions()
                            dmed_after = (
                                _as_int(getattr(instapy, "dmed", 0)) or 0
                            )
                            sink.add(
                                "info",
                                message=(
                                    "Sent "
                                    f"{max(0, dmed_after - dmed_before)} "
                                    "direct message(s) to commenters."
                                ),
                            )
                advance()

            # 5) Follow back people who recently followed this account.
            if run_follow_back and follow_back_amount > 0:
                budget = phase_budget("follows", 0.25)
                amount = min(follow_back_amount, budget)
                if (
                    stopped()
                    or time_is_up()
                    or phase_is_over(follow_back_deadline)
                ):
                    sink.add("info", message="Skipping follow-back task.")
                elif amount <= 0:
                    sink.add(
                        "info",
                        message="Follow budget reached; skipping follow-back.",
                    )
                else:
                    sink.add(
                        "info",
                        message=(
                            "Checking recent followers and following back up "
                            f"to {amount} account(s)."
                        ),
                    )
                    instapy.set_do_follow(enabled=True, percentage=100)
                    instapy.set_do_comment(enabled=False)
                    instapy.set_do_like(enabled=False)
                    instapy.set_do_story(enabled=False)
                    try:
                        followers = recent_followers(max(50, amount * 5))
                        following = (
                            instapy.grab_following(
                                username=username,
                                amount=max(
                                    200, min(1000, amount * 20)
                                ),
                                live_match=True,
                                store_locally=True,
                            )
                            or []
                        )
                        following_set = set(following)
                        candidates = [
                            person
                            for person in followers
                            if person
                            and person != username
                            and person not in following_set
                        ]
                        random.shuffle(candidates)
                        candidates = candidates[:amount]
                        if not candidates:
                            sink.add(
                                "info",
                                message=(
                                    "No new followers to follow back right "
                                    "now."
                                ),
                            )
                        else:
                            instapy.follow_by_list(
                                candidates, times=1, sleep_delay=0
                            )
                    except Exception as exc:  # noqa: BLE001
                        sink.add(
                            "error",
                            message=f"Follow-back task failed: {exc}",
                        )
                        logger.exception(
                            "Hashtag engagement follow-back failed"
                        )
                    finally:
                        restore_default_actions()
                advance()

            # 6) Reply to recent followers' posts. This targets the audience
            # that already follows the account, so a reply is likely to be
            # seen and to start a real conversation.
            if (
                run_reply_followers
                and reply_followers_accounts > 0
                and reply_followers_posts_per_account > 0
                and reply_followers_per_run > 0
            ):
                allowance = remaining_allowance()
                amount = min(reply_followers_per_run, allowance["comments"])
                if (
                    stopped()
                    or time_is_up()
                    or phase_is_over(reply_followers_deadline)
                ):
                    sink.add("info", message="Skipping follower replies.")
                elif amount <= 0:
                    sink.add(
                        "info",
                        message=(
                            "Daily comment cap reached; skipping follower "
                            "replies."
                        ),
                    )
                else:
                    candidates = [
                        person
                        for person in recent_followers(
                            reply_followers_accounts * 10
                        )
                        if person and person != username
                    ]
                    random.shuffle(candidates)
                    sample = candidates[: min(reply_followers_accounts, amount)]
                    if not sample:
                        sink.add(
                            "info",
                            message=(
                                "No recent followers available for replies."
                            ),
                        )
                    else:
                        sink.add(
                            "info",
                            message=(
                                f"Replying to recent posts of up to "
                                f"{len(sample)} follower(s)."
                            ),
                        )
                        commented_before_phase = (
                            _as_int(getattr(instapy, "commented", 0)) or 0
                        )
                        instapy.set_do_follow(enabled=False)
                        instapy.set_do_comment(enabled=True, percentage=100)
                        instapy.set_do_like(enabled=False)
                        instapy.set_do_story(enabled=False)
                        instapy.set_comments(follower_replies)
                        try:
                            for follower in sample:
                                used = (
                                    (
                                        _as_int(
                                            getattr(instapy, "commented", 0)
                                        )
                                        or 0
                                    )
                                    - commented_before_phase
                                )
                                remaining_budget = amount - used
                                if (
                                    stopped()
                                    or time_is_up()
                                    or phase_is_over(reply_followers_deadline)
                                    or remaining_budget <= 0
                                ):
                                    break
                                try:
                                    instapy.comment_by_users(
                                        [follower],
                                        amount=min(
                                            reply_followers_posts_per_account,
                                            remaining_budget,
                                        ),
                                        randomize=True,
                                    )
                                except Exception as exc:  # noqa: BLE001
                                    sink.add(
                                        "error",
                                        message=(
                                            "Replying to the recent post of "
                                            f"@{follower} failed: {exc}"
                                        ),
                                    )
                                    logger.exception(
                                        "Hashtag engagement follower reply "
                                        "failed for %s",
                                        follower,
                                    )
                        finally:
                            restore_default_actions()
                            # Always restore the normal comment list so the
                            # follower template cannot leak into later phases.
                            instapy.set_comments(comments)
                        replied = (
                            (
                                _as_int(getattr(instapy, "commented", 0))
                                or 0
                            )
                            - commented_before_phase
                        )
                        sink.add(
                            "info",
                            message=(
                                f"Replied to {max(0, replied)} follower "
                                "post(s)."
                            ),
                        )
                advance()

            # 7) Watch stories of followed accounts.
            if run_stories and story_accounts > 0:
                if stopped() or time_is_up() or phase_is_over(stories_deadline):
                    sink.add("info", message="Skipping stories.")
                else:
                    candidates = followed_candidates(
                        "story watching", stories_deadline
                    )
                    if candidates:
                        sample = candidates[:story_accounts]
                        like_note = " and liking them" if like_stories else ""
                        # Reserve most of the like budget for recent posts,
                        # comments and hashtags; a long story feed must not
                        # consume the whole hourly quota on its own.
                        story_like_budget = (
                            phase_budget("likes", 0.20)
                            if like_stories
                            else 0
                        )
                        stories_liked_before = (
                            _as_int(getattr(instapy, "stories_liked", 0)) or 0
                        )
                        sink.add(
                            "info",
                            message=(
                                f"Watching stories of up to {len(sample)} "
                                f"followed account(s){like_note}."
                            ),
                        )
                        for account in sample:
                            story_likes_used = (
                                (
                                    _as_int(
                                        getattr(instapy, "stories_liked", 0)
                                    )
                                    or 0
                                )
                                - stories_liked_before
                            )
                            if stopped() or phase_is_over(stories_deadline):
                                sink.add(
                                    "info",
                                    message="Story time budget reached; stopping.",
                                )
                                break
                            account_like_cap = (
                                max(
                                    0,
                                    story_like_budget - story_likes_used,
                                )
                                if like_stories
                                else None
                            )
                            account_like = bool(
                                like_stories and (account_like_cap or 0) > 0
                            )
                            try:
                                instapy.story_by_users(
                                    [account],
                                    like=account_like,
                                    max_likes=(
                                        account_like_cap if account_like else None
                                    ),
                                )
                            except Exception as exc:  # noqa: BLE001
                                sink.add(
                                    "error",
                                    message=(
                                        f"Story task failed for "
                                        f"@{account}: {exc}"
                                    ),
                                )
                                logger.exception(
                                    "Hashtag engagement stories failed for %s",
                                    account,
                                )
                            if getattr(
                                instapy, "story_phase_exhausted", False
                            ):
                                sink.add(
                                    "info",
                                    message=(
                                        "Instagram rate limited story requests; "
                                        "stopping the story phase."
                                    ),
                                )
                                break
                advance()

            # 7) Like every other recent post of followed accounts.
            if (
                run_recent_posts
                and recent_post_accounts > 0
                and recent_posts_per_account > 0
            ):
                allowance = remaining_allowance()
                like_budget = phase_budget("likes", 0.30)
                if stopped() or time_is_up() or phase_is_over(recent_deadline):
                    sink.add("info", message="Skipping recent post likes.")
                elif allowance["likes"] <= 0 or like_budget <= 0:
                    sink.add(
                        "info",
                        message="Like budget reached; skipping recent post likes.",
                    )
                else:
                    candidates = followed_candidates(
                        "recent post likes", recent_deadline
                    )
                    if candidates:
                        # Never start more accounts than the phase like
                        # budget, otherwise the last accounts would get likes
                        # past the daily/hourly safety cap.
                        target_accounts = min(
                            recent_post_accounts, max(1, like_budget)
                        )
                        sample = candidates[:target_accounts]
                        per_account = max(
                            1,
                            min(
                                recent_posts_per_account,
                                like_budget // max(1, len(sample)),
                            ),
                        )
                        sink.add(
                            "info",
                            message=(
                                "Liking every other recent post of up to "
                                f"{len(sample)} followed account(s) "
                                f"({per_account} like(s) each)."
                            ),
                        )
                        # This phase only likes: never follow or comment on
                        # the posts it visits.
                        instapy.set_do_follow(enabled=False)
                        instapy.set_do_comment(enabled=False)
                        try:
                            for account in sample:
                                if stopped() or phase_is_over(recent_deadline):
                                    sink.add(
                                        "info",
                                        message=(
                                            "Recent-post time budget reached; "
                                            "stopping."
                                        ),
                                    )
                                    break
                                if remaining_allowance()["likes"] <= 0:
                                    sink.add(
                                        "info",
                                        message=(
                                            "Daily like cap reached; stopping "
                                            "recent post likes."
                                        ),
                                    )
                                    break
                                try:
                                    instapy.like_by_users(
                                        usernames=[account],
                                        amount=per_account,
                                        randomize=False,
                                        alternate=True,
                                    )
                                except Exception as exc:  # noqa: BLE001
                                    sink.add(
                                        "error",
                                        message=(
                                            f"Recent post likes failed for "
                                            f"@{account}: {exc}"
                                        ),
                                    )
                                    logger.exception(
                                        "Hashtag engagement recent post likes "
                                        "failed for %s",
                                        account,
                                    )
                        finally:
                            restore_default_actions()
                advance()

            # 8) Like comments on followed accounts and reply to some.
            if run_comments and like_comments_accounts > 0:
                allowance = remaining_allowance()
                like_budget = phase_budget("likes", 0.15)
                if stopped() or time_is_up() or phase_is_over(comments_deadline):
                    sink.add("info", message="Skipping comment engagement.")
                elif allowance["likes"] <= 0 or like_budget <= 0:
                    sink.add(
                        "info",
                        message=(
                            "Like budget reached; skipping comment engagement."
                        ),
                    )
                else:
                    candidates = followed_candidates(
                        "comment engagement", comments_deadline
                    )
                    if candidates:
                        # A post like plus at least one comment like makes a
                        # useful comment-engagement unit, so never start more
                        # accounts than the phase budget can cover.
                        sample_size = min(
                            like_comments_accounts,
                            len(candidates),
                            max(1, like_budget // 2),
                        )
                        sample = candidates[:sample_size]
                        per_account_budget = max(
                            2, like_budget // max(1, len(sample))
                        )
                        sink.add(
                            "info",
                            message=(
                                f"Comment engagement: liking up to "
                                f"{like_comments_per_post} comment(s) per post "
                                f"on {like_comments_posts} recent post(s) of "
                                f"{len(sample)} followed account(s)."
                            ),
                        )
                        for account in sample:
                            if stopped() or phase_is_over(comments_deadline):
                                sink.add(
                                    "info",
                                    message=(
                                        "Comment engagement time budget "
                                        "reached; stopping."
                                    ),
                                )
                                break
                            if remaining_allowance()["likes"] <= 0:
                                sink.add(
                                    "info",
                                    message=(
                                        "Daily like cap reached; stopping "
                                        "comment engagement."
                                    ),
                                )
                                break
                            try:
                                instapy.interact_by_comments(
                                    usernames=[account],
                                    posts_amount=like_comments_posts,
                                    comments_per_post=like_comments_per_post,
                                    reply=reply_percentage > 0,
                                    interact=False,
                                    randomize=True,
                                    max_likes=per_account_budget,
                                )
                            except Exception as exc:  # noqa: BLE001
                                sink.add(
                                    "error",
                                    message=(
                                        f"Comment engagement failed for "
                                        f"@{account}: {exc}"
                                    ),
                                )
                                logger.exception(
                                    "Hashtag engagement comment task failed "
                                    "for %s",
                                    account,
                                )
                advance()

            # 9) Engage the target accounts' recent posts.
            if (
                run_engage_users
                and engage_users_accounts > 0
                and engage_users_posts > 0
            ):
                budget = phase_budget("likes", 0.10)
                if (
                    stopped()
                    or time_is_up()
                    or phase_is_over(engage_users_deadline)
                ):
                    sink.add("info", message="Skipping target engagement.")
                elif budget <= 0:
                    sink.add(
                        "info",
                        message="Like budget reached; skipping target engagement.",
                    )
                else:
                    source_accounts = target_users
                    if not source_accounts:
                        source_accounts = (
                            followed_candidates(
                                "target engagement",
                                engage_users_deadline,
                            )
                            or []
                        )
                        if source_accounts:
                            sink.add(
                                "info",
                                message=(
                                    "No username targets configured; engaging "
                                    "with followed accounts instead."
                                ),
                            )
                    sample_size = min(
                        len(source_accounts),
                        engage_users_accounts,
                        max(1, budget),
                    )
                    sample = (
                        random.sample(source_accounts, sample_size)
                        if sample_size > 0
                        else []
                    )
                    if not sample:
                        sink.add(
                            "info",
                            message=(
                                "No target accounts available for target "
                                "engagement."
                            ),
                        )
                    else:
                        per_account = max(
                            1,
                            min(
                                engage_users_posts,
                                budget // max(1, len(sample)),
                            ),
                        )
                        sink.add(
                            "info",
                            message=(
                                f"Interacting with up to {per_account} recent "
                                f"post(s) of {len(sample)} target account(s)."
                            ),
                        )
                        # Posts are the focus here; story handling stays in
                        # the dedicated stories task.
                        instapy.set_do_story(enabled=False)
                        try:
                            for account in sample:
                                if stopped() or phase_is_over(
                                    engage_users_deadline
                                ):
                                    break
                                if remaining_allowance()["likes"] <= 0:
                                    break
                                try:
                                    instapy.interact_by_users(
                                        [account],
                                        amount=per_account,
                                        randomize=True,
                                    )
                                except Exception as exc:  # noqa: BLE001
                                    sink.add(
                                        "error",
                                        message=(
                                            f"Target engagement failed for "
                                            f"@{account}: {exc}"
                                        ),
                                    )
                                    logger.exception(
                                        "Hashtag engagement target engagement "
                                        "failed for %s",
                                        account,
                                    )
                        finally:
                            restore_default_actions()
                advance()

            # 10) Follow posters found under the hashtags, without liking.
            if run_follow_by_tags:
                budget = phase_budget("follows", 0.30)
                if (
                    stopped()
                    or time_is_up()
                    or phase_is_over(follow_by_tags_deadline)
                ):
                    sink.add("info", message="Skipping follow-by-hashtags.")
                elif budget <= 0:
                    sink.add(
                        "info",
                        message=(
                            "Follow budget reached; skipping "
                            "follow-by-hashtags."
                        ),
                    )
                else:
                    sink.add(
                        "info",
                        message=(
                            "Following posters from hashtags (up to "
                            f"{budget} follow(s))."
                        ),
                    )
                    followed_before_phase = (
                        _as_int(getattr(instapy, "followed", 0)) or 0
                    )
                    instapy.set_do_follow(enabled=True, percentage=100)
                    instapy.set_do_comment(enabled=False)
                    instapy.set_do_like(enabled=False)
                    instapy.set_do_story(enabled=False)
                    try:
                        tags = list(hashtags)
                        random.shuffle(tags)
                        for tag in tags:
                            used = (
                                (
                                    _as_int(
                                        getattr(instapy, "followed", 0)
                                    )
                                    or 0
                                )
                                - followed_before_phase
                            )
                            remaining_budget = budget - used
                            if (
                                stopped()
                                or time_is_up()
                                or phase_is_over(follow_by_tags_deadline)
                                or remaining_budget <= 0
                            ):
                                break
                            try:
                                instapy.follow_by_tags(
                                    [quote(tag, safe="")],
                                    amount=min(
                                        follow_by_tags_candidates,
                                        remaining_budget,
                                    ),
                                    skip_top_posts=not bool(
                                        settings.get("includeTopPosts")
                                    ),
                                    randomize=True,
                                )
                            except Exception as exc:  # noqa: BLE001
                                sink.add(
                                    "error",
                                    message=(
                                        f"Follow-by-hashtags failed for "
                                        f"#{tag}: {exc}"
                                    ),
                                    detail={"hashtag": tag},
                                )
                                logger.exception(
                                    "Hashtag engagement follow-by-tags "
                                    "failed for #%s",
                                    tag,
                                )
                    finally:
                        restore_default_actions()
                advance()

            # 11) Post direct comments instead of relying on random hashtag
            # comments. Target users are preferred; followed accounts are a
            # fallback when no username targets are configured.
            if run_direct_comments and direct_comment_posts_per_run > 0:
                budget = phase_budget("comments", 0.75)
                amount = min(direct_comment_posts_per_run, budget)
                if (
                    stopped()
                    or time_is_up()
                    or phase_is_over(direct_comments_deadline)
                ):
                    sink.add("info", message="Skipping direct comments.")
                elif amount <= 0:
                    sink.add(
                        "info",
                        message=(
                            "Comment budget reached; skipping direct comments."
                        ),
                    )
                else:
                    if target_users:
                        candidates = list(target_users)
                        random.shuffle(candidates)
                    else:
                        candidates = followed_candidates(
                            "direct comments", direct_comments_deadline
                        )
                    if candidates:
                        sample_size = min(
                            direct_comment_accounts,
                            len(candidates),
                            max(1, amount),
                        )
                        sample = candidates[:sample_size]
                        per_account = max(
                            1,
                            min(
                                amount,
                                math.ceil(amount / max(1, len(sample))),
                            ),
                        )
                        sink.add(
                            "info",
                            message=(
                                f"Posting up to {amount} direct comment(s) "
                                f"across {len(sample)} account(s)."
                            ),
                        )
                        commented_before_phase = (
                            _as_int(getattr(instapy, "commented", 0)) or 0
                        )
                        instapy.set_do_follow(enabled=False)
                        instapy.set_do_comment(enabled=True, percentage=100)
                        instapy.set_do_like(enabled=False)
                        instapy.set_do_story(enabled=False)
                        try:
                            for account in sample:
                                used = (
                                    (
                                        _as_int(
                                            getattr(instapy, "commented", 0)
                                        )
                                        or 0
                                    )
                                    - commented_before_phase
                                )
                                remaining_budget = amount - used
                                if (
                                    stopped()
                                    or phase_is_over(direct_comments_deadline)
                                    or remaining_budget <= 0
                                ):
                                    break
                                try:
                                    instapy.comment_by_users(
                                        [account],
                                        amount=min(
                                            per_account, remaining_budget
                                        ),
                                        randomize=True,
                                    )
                                except Exception as exc:  # noqa: BLE001
                                    sink.add(
                                        "error",
                                        message=(
                                            f"Direct comments failed for "
                                            f"@{account}: {exc}"
                                        ),
                                    )
                                    logger.exception(
                                        "Hashtag engagement direct comments "
                                        "failed for %s",
                                        account,
                                    )
                        finally:
                            restore_default_actions()
                advance()

            # 12) Rotate through hashtags with whatever time is left.
            if run_hashtags:
                for index, tag in enumerate(hashtags, 1):
                    if stopped():
                        break
                    if (
                        time_is_up()
                        or phase_is_over(hashtag_deadline)
                        or (hashtag_deadline - time.monotonic()) < 180
                    ):
                        sink.add(
                            "info",
                            message="Run time budget reached. Stopping hashtags.",
                        )
                        break
                    allowance = remaining_allowance()
                    if allowance["likes"] <= 0:
                        sink.add(
                            "info",
                            message="Daily like cap reached; stopping hashtags.",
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
                    if (
                        not is_last
                        and group_finished
                        and not stopped()
                        and not phase_is_over(hashtag_deadline)
                    ):
                        pause = random.uniform(
                            chunk_pause_min * 60, chunk_pause_max * 60
                        )
                        remaining = max(
                            0.0, hashtag_deadline - time.monotonic()
                        )
                        # Never sleep past the run budget.
                        pause = min(pause, max(0.0, remaining - 30))
                        if pause >= 5:
                            sink.add(
                                "info",
                                message=(
                                    f"Pausing {pause:.0f} seconds before the "
                                    "next group."
                                ),
                            )
                            _sleep_with_stop(pause, stopped)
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

        _apply_action_delays(instapy, settings)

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
        post_likes = _as_int(getattr(instapy, "liked_img", 0)) or 0
        story_likes = _as_int(getattr(instapy, "stories_liked", 0)) or 0
        comment_likes = _as_int(getattr(instapy, "liked_comments", 0)) or 0
        stats = {
            # Story and comment likes are real likes and count toward the
            # daily budget and dashboard.
            "likes": post_likes + story_likes + comment_likes,
            "follows": _as_int(getattr(instapy, "followed", 0)) or 0,
            "unfollows": _as_int(getattr(instapy, "unfollowed", 0)) or 0,
            "comments": _as_int(getattr(instapy, "commented", 0)) or 0,
            "stories": _as_int(getattr(instapy, "stories_watched", 0)) or 0,
            "dms": _as_int(getattr(instapy, "dmed", 0)) or 0,
            "errors": sink.counts.get("error", 0),
        }
        return {
            "stats": stats,
            "followers": _as_int(getattr(instapy, "followed_by", 0)),
            "following": _as_int(getattr(instapy, "following_num", 0)),
            "posts": None,
            "storiesLiked": story_likes,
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

        _note_challenge(browser)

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