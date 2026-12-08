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
import shutil
import sqlite3
import subprocess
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


# Instagram renders counts with Latin or Persian digits/abbreviations
# ("1.2K followers", "۳۶ دنبال‌کننده", "۱٫۲ میلیون"). Normalising before
# parsing lets one code path read the meta description, the header DOM and
# the embedded JSON alike.
_DIGIT_TRANSLATION = str.maketrans(
    "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789"
)
_COUNT_MULTIPLIERS = {
    "": 1,
    "k": 1_000,
    "m": 1_000_000,
    "b": 1_000_000_000,
    "هزار": 1_000,
    "میلیون": 1_000_000,
    "میلیارد": 1_000_000_000,
}

# Labels Instagram uses in the profile header and in the meta description.
_PROFILE_COUNT_LABELS = {
    "followers": (
        "followers",
        "follower",
        "denbal konande",
        "دنبال‌کنندگان",
        "دنبال‌کننده",
        "فالوورها",
        "فالوور",
    ),
    "following": (
        "following",
        "دنبال‌شده‌ها",
        "دنبال‌شده",
        "فالووینگ",
    ),
    "posts": ("posts", "post", "پست‌ها", "پست"),
}


def _count_value(raw: str) -> int | None:
    """Parse ``1,234`` / ``1.2K`` / ``۳۶`` / ``۱٫۲ میلیون`` into an int."""
    text = raw.translate(_DIGIT_TRANSLATION).strip().lower()
    text = text.replace(",", "").replace("٬", "").replace("\u200c", "")
    text = " ".join(text.split())
    match = re.fullmatch(r"([\d۰-۹٠-٩]+(?:[.٫]\d+)?)\s*(k|m|b|هزار|میلیون|میلیارد)?", text)
    if match is None:
        return None
    try:
        number = float(match.group(1).replace("٫", "."))
    except ValueError:
        return None
    return int(number * _COUNT_MULTIPLIERS.get(match.group(2) or "", 1))


def _extract_profile_counts(text: str) -> dict[str, int]:
    """Read follower/following/post counts from a free-form profile text."""
    if not text:
        return {}

    normalized = text.translate(_DIGIT_TRANSLATION)
    counts: dict[str, int] = {}
    for key, labels in _PROFILE_COUNT_LABELS.items():
        for label in labels:
            match = re.search(
                r"([\d۰-۹٠-٩][\d۰-۹٠-٩.,٬٫]*(?:\s*(?:k|m|b|هزار|میلیون|میلیارد))?)"
                r"\s+" + re.escape(label) + r"(?:\b|$)",
                normalized,
                re.I,
            )
            if match is None:
                continue
            value = _count_value(match.group(1))
            if value is not None:
                counts[key] = value
                break
    return counts


def _json_field(source: str, name: str) -> str | None:
    """Return a JSON string field from a page's embedded state blob."""
    match = re.search(
        r'"' + re.escape(name) + r'"\s*:\s*"((?:\\.|[^"\\])*)"', source
    )
    if match is None:
        return None
    try:
        value = json.loads('"' + match.group(1) + '"')
    except ValueError:
        value = match.group(1)
    return value if isinstance(value, str) else None


def _json_int(source: str, name: str) -> int | None:
    match = re.search(r'"' + re.escape(name) + r'"\s*:\s*(\d+)', source)
    if match is None:
        return None
    try:
        return int(match.group(1))
    except ValueError:
        return None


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


# -- live browser view ----------------------------------------------------
#
# A remote user cannot see the worker's Firefox window, and solving the check
# in their own browser does not create a session in the worker. So the worker
# streams its viewport to the account page and applies the clicks/keystrokes
# the user sends back. xdotool gives us real OS input (so reCAPTCHA iframes and
# canvas challenges behave normally); Selenium is a best-effort fallback.

MAX_REMOTE_FRAME = 1_500_000
REMOTE_FRAME_WIDTH = 1100


def _viewport_frame(
    browser: Any,
    max_width: int = REMOTE_FRAME_WIDTH,
    quality: int = 60,
) -> tuple[str | None, int, int]:
    """Capture the current viewport as a small JPEG data URL.

    Returns ``(image, width, height)`` where the size is the rendered image
    size, so the dashboard keeps the correct aspect ratio.
    """
    try:
        raw = browser.get_screenshot_as_png()
    except Exception:  # noqa: BLE001 - the driver may be mid-navigation
        return None, 0, 0
    if not raw:
        return None, 0, 0

    try:
        from PIL import Image  # type: ignore import-not-found

        image = Image.open(io.BytesIO(raw))
        width, height = image.size
        image.thumbnail((max_width, max_width))
        width, height = image.size
        image = image.convert("RGB")
        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=quality, optimize=True)
        data = base64.b64encode(buffer.getvalue()).decode("ascii")
        encoded = f"data:image/jpeg;base64,{data}"
        if len(encoded) <= MAX_REMOTE_FRAME:
            return encoded, width, height
    except Exception:  # noqa: BLE001 - fall through to the raw screenshot
        pass

    try:
        width = int(browser.execute_script("return window.innerWidth") or 0)
        height = int(browser.execute_script("return window.innerHeight") or 0)
        data = base64.b64encode(raw).decode("ascii")
        encoded = f"data:image/png;base64,{data}"
        if width > 0 and height > 0 and len(encoded) <= MAX_REMOTE_FRAME:
            return encoded, width, height
    except Exception:  # noqa: BLE001
        pass
    return None, 0, 0


def _session_is_authorized(instapy: Any, username: str) -> bool:
    """Return True when the browser already has a usable Instagram session.

    Only the logged-in navigation bar is probed. InstaPy's
    ``check_authorization`` falls back to reloading the page when the legacy
    ``window._sharedData`` is missing (as it is on modern Instagram), which can
    interrupt a post-CAPTCHA redirect. Login/challenge URLs and a visible login
    form are rejected first, so a logged-out page cannot be mistaken for a
    session.
    """
    try:
        from selenium.webdriver.common.by import By  # type: ignore

        from instapy.login_util import login_form_visible  # type: ignore
        from instapy.xpath import read_xpath  # type: ignore

        browser = instapy.browser
        url = (browser.current_url or "").lower()
        if any(
            marker in url
            for marker in (
                "/accounts/login",
                "/accounts/emailsignup",
                "/challenge",
                "/auth_platform/",
                "/accounts/suspended",
                "/accounts/suspension",
            )
        ):
            return False
        if login_form_visible(browser):
            return False
        return bool(
            browser.find_elements(
                By.XPATH, read_xpath("login_user", "nav")
            )
        )
    except Exception:  # noqa: BLE001 - an unreadable page is not a session
        return False


def _save_session_cookies(instapy: Any, username: str) -> None:
    """Persist the cookies of a session that Instagram just accepted."""
    try:
        from instapy.login_util import save_login_cookies  # type: ignore

        save_login_cookies(instapy.browser, username, instapy.logfolder)
    except Exception as exc:  # noqa: BLE001 - the run can continue without it
        logger.warning("Could not save Instagram cookies: %s", exc)


class _RemoteBrowserControl:
    """Apply dashboard clicks/keys to the visible Firefox window."""

    _KEYS = {
        "Enter": "Return",
        "Tab": "Tab",
        "Backspace": "BackSpace",
        "Escape": "Escape",
        "ArrowUp": "Up",
        "ArrowDown": "Down",
        "ArrowLeft": "Left",
        "ArrowRight": "Right",
    }

    # Selenium's Keys constants use different names from xdotool.
    _SELENIUM_KEYS = {
        "Return": "RETURN",
        "Tab": "TAB",
        "BackSpace": "BACK_SPACE",
        "Escape": "ESCAPE",
        "Up": "ARROW_UP",
        "Down": "ARROW_DOWN",
        "Left": "ARROW_LEFT",
        "Right": "ARROW_RIGHT",
    }

    def __init__(self, browser: Any):
        self.browser = browser
        self.xdotool = shutil.which("xdotool")
        self._window: int | None = None
        self._last_point: tuple[int, int] | None = None

    # -- xdotool helpers --------------------------------------------------

    def _run(self, *args: str, timeout: float = 3.0) -> bool:
        if self.xdotool is None:
            return False
        try:
            result = subprocess.run(
                [self.xdotool, *args],
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
            return result.returncode == 0
        except (OSError, subprocess.SubprocessError) as exc:
            logger.debug("xdotool %s failed: %s", " ".join(args), exc)
            return False

    def _window_id(self) -> int | None:
        if self._window is not None:
            return self._window
        for query in (
            ("search", "--onlyvisible", "--class", "firefox"),
            ("search", "--onlyvisible", "--class", "Firefox"),
            ("search", "--onlyvisible", "--class", "Navigator"),
            ("search", "--onlyvisible", "--name", "Mozilla Firefox"),
            ("search", "--class", "firefox"),
        ):
            if self.xdotool is None:
                return None
            try:
                result = subprocess.run(
                    [self.xdotool, *query],
                    capture_output=True,
                    text=True,
                    timeout=3.0,
                    check=False,
                )
            except (OSError, subprocess.SubprocessError):
                continue
            ids = [
                int(value)
                for value in result.stdout.split()
                if value.strip().isdigit()
            ]
            if ids:
                # The last window is normally the most recently opened one.
                self._window = ids[-1]
                return self._window
        return None

    def _focus(self) -> bool:
        window = self._window_id()
        if window is None:
            return False
        if self._run("windowactivate", "--sync", str(window)):
            return True
        # Xvfb often has no window manager, where `windowactivate` fails but
        # `windowfocus` still delivers input to the window.
        return self._run("windowfocus", "--sync", str(window))

    def _viewport(self) -> tuple[float, float, float, float] | None:
        try:
            values = self.browser.execute_script(
                "return [window.mozInnerScreenX, window.mozInnerScreenY,"
                " window.innerWidth, window.innerHeight];"
            )
            if values and len(values) == 4:
                return tuple(float(value) for value in values)
        except Exception:  # noqa: BLE001 - Chromium and old drivers
            pass

        try:
            rect = self.browser.get_window_rect()
            inner = self.browser.execute_script(
                "return [window.innerWidth, window.innerHeight,"
                " window.outerWidth, window.outerHeight];"
            )
            inner_width, inner_height, outer_width, outer_height = (
                float(value) for value in inner
            )
            left = float(rect["x"]) + max(0.0, (outer_width - inner_width) / 2)
            top = float(rect["y"]) + max(0.0, outer_height - inner_height)
            return left, top, inner_width, inner_height
        except Exception:  # noqa: BLE001
            return None

    def _point(self, x: float, y: float) -> tuple[int, int] | None:
        viewport = self._viewport()
        if viewport is None:
            return None
        left, top, width, height = viewport
        return (
            int(left + max(0.0, min(1.0, x)) * width),
            int(top + max(0.0, min(1.0, y)) * height),
        )

    # -- public input API -------------------------------------------------

    def click(self, x: float, y: float) -> bool:
        point = self._point(x, y)
        if point is None:
            return self._selenium_click(x, y)
        if self.xdotool is not None:
            if not self._focus():
                return self._selenium_click(x, y)
            self._run("mousemove", "--sync", str(point[0]), str(point[1]))
            self._last_point = point
            return self._run("click", "1")
        return self._selenium_click(x, y)

    def scroll(self, dy: float) -> bool:
        if self.xdotool is None:
            try:
                self.browser.execute_script(
                    "window.scrollBy(0, arguments[0])", float(dy)
                )
                return True
            except Exception:  # noqa: BLE001
                return False

        if not self._focus():
            return False
        point = self._last_point
        if point is None:
            viewport = self._viewport()
            if viewport is None:
                return False
            left, top, width, height = viewport
            point = (int(left + width / 2), int(top + height / 2))
        self._run("mousemove", "--sync", str(point[0]), str(point[1]))
        steps = max(1, min(8, int(abs(dy) / 120) + 1))
        button = "4" if dy < 0 else "5"
        for _ in range(steps):
            self._run("click", button)
        return True

    def type_text(self, text: str) -> bool:
        if self.xdotool is not None:
            if not self._focus():
                return self._selenium_type(text)
            args = [
                "type",
                "--clearmodifiers",
                "--delay",
                "25",
            ]
            # Text starting with "-" would otherwise be parsed as an option.
            if text.startswith("-"):
                args.append("--")
            args.append(text[:200])
            return self._run(*args, timeout=10.0)
        return self._selenium_type(text)

    def press(self, key: str) -> bool:
        mapped = self._KEYS.get(key)
        if mapped is None:
            return False
        if self.xdotool is not None:
            if not self._focus():
                return self._selenium_key(mapped)
            return self._run("key", "--clearmodifiers", mapped)
        return self._selenium_key(mapped)

    # -- Selenium fallback ------------------------------------------------

    def _origin(self) -> Any:
        try:
            return self.browser.execute_script(
                "var d = document.getElementById('__growly_origin');"
                "if (!d) {"
                "  d = document.createElement('div');"
                "  d.id = '__growly_origin';"
                "  d.style.cssText = 'position:fixed;left:0;top:0;width:1px;"
                "height:1px;opacity:0;pointer-events:none;z-index:2147483647';"
                "  document.documentElement.appendChild(d);"
                "}"
                "return d;"
            )
        except Exception:  # noqa: BLE001
            return None

    def _selenium_click(self, x: float, y: float) -> bool:
        try:
            from selenium.webdriver.common.action_chains import ActionChains

            origin = self._origin()
            viewport = self._viewport()
            if origin is None or viewport is None:
                return False
            _, _, width, height = viewport
            ActionChains(self.browser).move_to_element_with_offset(
                origin,
                max(0.0, min(1.0, x)) * width - 0.5,
                max(0.0, min(1.0, y)) * height - 0.5,
            ).click().perform()
            return True
        except Exception:  # noqa: BLE001
            return False

    def _selenium_type(self, text: str) -> bool:
        try:
            from selenium.webdriver.common.action_chains import ActionChains

            ActionChains(self.browser).send_keys(text[:200]).perform()
            return True
        except Exception:  # noqa: BLE001
            return False

    def _selenium_key(self, key: str) -> bool:
        try:
            from selenium.webdriver.common.action_chains import ActionChains
            from selenium.webdriver.common.keys import Keys

            name = self._SELENIUM_KEYS.get(key, key)
            value = getattr(Keys, name, None)
            if value is None:
                return False
            ActionChains(self.browser).send_keys(value).perform()
            return True
        except Exception:  # noqa: BLE001
            return False


def _apply_remote_events(control: _RemoteBrowserControl, events: Any) -> None:
    """Apply dashboard input to the worker's browser, ignoring bad events."""
    if not isinstance(events, list):
        return
    for event in events:
        if not isinstance(event, dict):
            continue
        kind = event.get("type")
        try:
            if kind == "click":
                control.click(float(event.get("x", 0)), float(event.get("y", 0)))
            elif kind == "text":
                text = event.get("text")
                if isinstance(text, str) and text:
                    control.type_text(text[:200])
            elif kind == "key":
                key = event.get("key")
                if isinstance(key, str):
                    control.press(key)
            elif kind == "scroll":
                control.scroll(float(event.get("dy", 0)))
        except (TypeError, ValueError):
            continue


def _publish_remote_frame(api: WorkerApi, job_id: str, browser: Any) -> None:
    image, width, height = _viewport_frame(browser)
    if not image:
        return
    try:
        api.browser_frame(
            job_id,
            image,
            width,
            height,
            page_url=_challenge_page_url(browser),
        )
    except Exception as exc:  # noqa: BLE001 - a dropped frame is not fatal
        logger.debug("Could not publish browser frame: %s", exc)


def _detect_challenge(
    challenge_util: Any, browser: Any, check_text: bool = True
) -> str | None:
    """Call the challenge detector, tolerating older test doubles."""
    try:
        return challenge_util.detect_security_challenge(
            browser, check_text=check_text
        )
    except TypeError:
        return challenge_util.detect_security_challenge(browser)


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
        # Never log the raw URL: proxies commonly embed user:password.
        logger.warning(
            "Ignoring unparseable proxy URL (scheme=%s, host=%s, port=%s)",
            parsed.scheme or "none",
            bool(parsed.hostname),
            bool(parsed.port),
        )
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
                # the user complete the check there (through the dashboard's
                # live view) and continue the run instead of parking it.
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
            if challenge == "login":
                raise RuntimeError(
                    "Instagram did not confirm the session after verification. "
                    "Check the credentials or proxy."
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
            # section and never fails the job. A growth run changes the
            # account's own counts (follows/unfollows), so for those the
            # snapshot is taken *after* the actions below.
            profile_info: dict[str, Any] = {}
            if job_type != "growth_run":
                profile_info = self._fetch_profile_info(instapy, username)
                progress(60)
            else:
                progress(30)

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

            # Growth actions changed the account's follower/following counts,
            # so read the profile again now that the run is finished. A
            # challenge during this (read-only) navigation must not discard a
            # completed run; the next sync retries the snapshot.
            if job_type == "growth_run":
                profile_info = self._fetch_profile_info(instapy, username)
                if _consume_challenge():
                    profile_info = {}
                progress(95)

            report.update(profile_info)
            report["result"] = {
                "jobType": job_type,
                "events": sink.stats,
                "profile": {
                    key: profile_info.get(key)
                    for key in ("followers", "following", "posts", "fullName")
                },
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
        """Wait for a human to clear a check in the worker's browser.

        The dashboard shows a live view of the worker's viewport and sends
        clicks/keystrokes back. The worker only reports success after it has
        proven the browser holds a real Instagram session; it never assumes
        that "the challenge page disappeared" means the user is signed in.

        Returns ``None`` once the session is usable again, ``"login"`` when the
        login itself failed, or the last challenge reason on timeout.
        """
        remote_enabled = bool(getattr(self._config, "remote_view", False))
        if remote_enabled:
            message = (
                f"Instagram is showing a {reason} check for @{username}. A "
                "live view of the worker's browser is available on the account "
                "page; complete the check there. The worker continues "
                "automatically."
            )
        else:
            message = (
                f"Instagram is showing a {reason} check for @{username}. "
                "Complete it in the Firefox window on the worker machine. The "
                "worker continues automatically."
            )
        logger.warning(message)
        sink.add("warning", message=message)
        sink.flush()
        progress(25)

        # Tell the dashboard a human check is in progress so it can show the
        # live view and a clear message while the user works in the window.
        try:
            active = self._api.verification_pending(job_id, reason, message)
        except Exception as exc:  # noqa: BLE001 - keep the verification going
            logger.warning("Could not report verification progress: %s", exc)
            active = True
        if not active:
            raise JobCanceled("Job is no longer running")

        remote = (
            _RemoteBrowserControl(instapy.browser) if remote_enabled else None
        )
        if remote is not None:
            if remote.xdotool is None:
                logger.warning(
                    "xdotool is not installed; live view clicks/keys will use "
                    "the slower Selenium fallback. Install xdotool for "
                    "reliable interaction with reCAPTCHA."
                )
            _publish_remote_frame(self._api, job_id, instapy.browser)

        deadline = time.monotonic() + max(
            1.0, self._config.verify_timeout_seconds
        )
        poll_seconds = max(0.2, self._config.verify_poll_seconds)
        frame_seconds = max(
            0.3, getattr(self._config, "remote_frame_seconds", 0.7)
        )
        loop_seconds = min(poll_seconds, frame_seconds)
        next_frame_at = time.monotonic() + frame_seconds
        next_full_check_at = time.monotonic() + 2.0
        last_reason = reason
        cleared_logged = False
        cleared_since: float | None = None

        def finish() -> None:
            try:
                instapy.aborting = False
            except Exception:  # noqa: BLE001
                pass
            login_util.consume_login_challenge()
            challenge_util.clear_challenge()
            try:
                self._api.verification_cleared(job_id)
            except Exception as exc:  # noqa: BLE001 - cleanup is best effort
                logger.warning("Could not clear verification progress: %s", exc)
            progress(60)
            sink.add(
                "login",
                message=f"Verified @{username} and signed in",
            )
            sink.flush()

        try:
            while time.monotonic() < deadline:
                if cancel_event.is_set():
                    raise JobCanceled("Job canceled by the user")

                # Apply anything the user clicked or typed in the live view.
                if remote is not None:
                    try:
                        _apply_remote_events(
                            remote, self._api.browser_input(job_id)
                        )
                    except Exception as exc:  # noqa: BLE001
                        logger.debug("Could not read live view input: %s", exc)

                now = time.monotonic()
                try:
                    # URL-only checks are cheap enough to run every loop. The
                    # text overlay check is slower, so run it periodically.
                    current = _detect_challenge(
                        challenge_util, instapy.browser, check_text=False
                    )
                    if current is None and now >= next_full_check_at:
                        next_full_check_at = now + 2.0
                        current = _detect_challenge(
                            challenge_util, instapy.browser
                        )
                except Exception:  # noqa: BLE001 - page may be navigating
                    current = None

                if remote is not None and now >= next_frame_at:
                    next_frame_at = time.monotonic() + frame_seconds
                    _publish_remote_frame(
                        self._api, job_id, instapy.browser
                    )

                if current is not None:
                    last_reason = current
                    cleared_logged = False
                    cleared_since = None
                    time.sleep(loop_seconds)
                    continue

                if not cleared_logged:
                    cleared_logged = True
                    cleared_since = now
                    logger.info(
                        "Verification page cleared for @%s; confirming the "
                        "session",
                        username,
                    )

                # The check is gone. First ask Instagram whether this browser
                # actually has a session. Re-running the password login here
                # was the bug: after a solved CAPTCHA the login form no longer
                # exists, so InstaPy marked the run as failed.
                if _session_is_authorized(instapy, username):
                    # Fast URL-only checks can miss an overlay on the normal
                    # feed, so confirm the page text once before declaring
                    # victory. This also avoids accepting a session while the
                    # challenge is still visible.
                    try:
                        still = _detect_challenge(
                            challenge_util, instapy.browser
                        )
                    except Exception:  # noqa: BLE001
                        still = None
                    if still is not None:
                        last_reason = still
                        cleared_logged = False
                        time.sleep(loop_seconds)
                        continue

                    _save_session_cookies(instapy, username)
                    logger.info(
                        "Session confirmed for @%s after verification",
                        username,
                    )
                    finish()
                    return None

                # Only enter credentials when Instagram is really showing the
                # login page. A form that is still not visible after a few
                # seconds means Instagram is showing its "Log in" landing page
                # or is still redirecting; InstaPy can handle both, and its
                # in-place session check keeps a slow redirect safe. Wait a
                # moment first so a post-CAPTCHA redirect is not interrupted.
                form_visible = getattr(
                    login_util, "login_form_visible", None
                )
                form_showing = (
                    form_visible is None or form_visible(instapy.browser)
                )
                grace_elapsed = (
                    cleared_since is not None
                    and now - cleared_since >= 6.0
                )
                if form_showing or grace_elapsed:
                    # Before navigating away, make sure this is not a challenge
                    # overlay that the URL-only check missed.
                    if not form_showing:
                        try:
                            still = _detect_challenge(
                                challenge_util, instapy.browser
                            )
                        except Exception:  # noqa: BLE001
                            still = None
                        if still is not None:
                            last_reason = still
                            cleared_logged = False
                            cleared_since = None
                            time.sleep(loop_seconds)
                            continue

                    logger.info(
                        "%s for @%s; submitting credentials",
                        "Login form visible"
                        if form_showing
                        else "Login page settled",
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
                        raise JobCanceled(
                            "Login canceled by the user"
                        ) from exc
                    finally:
                        login_util.set_security_code_provider(None)
                        login_util.set_abort_provider(None)

                    challenge_util.clear_challenge()
                    still = login_util.consume_login_challenge()
                    if still:
                        last_reason = still
                        logger.info(
                            "Instagram still shows a %s check for @%s",
                            still,
                            username,
                        )
                        time.sleep(loop_seconds)
                        continue

                    if not getattr(instapy, "aborting", False):
                        _save_session_cookies(instapy, username)
                        finish()
                        return None

                    logger.warning(
                        "Login was rejected for @%s after verification",
                        username,
                    )
                    return "login"

                time.sleep(loop_seconds)
        finally:
            if remote is not None:
                self._api.close_browser_view(job_id)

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
                f"Instagram is asking for a reCAPTCHA for @{username}. Press "
                "“Retry verification” on the dashboard and complete it in the "
                "live browser view, or in the worker's Firefox window if the "
                "worker has no display."
            )
        elif reason == "suspended":
            message = (
                f"Instagram is showing a suspension or 'Confirm you're human' "
                f"page for @{username}. Press “Retry verification” on the "
                "dashboard and complete the check in the live browser view, or "
                "in the worker's Firefox window if it has no display."
            )
        else:
            message = (
                f"Instagram is showing a security check for @{username}. Press "
                "“Retry verification” on the dashboard and complete it in the "
                "live browser view, or in the worker's Firefox window if it "
                "has no display."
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

    def _restrict_unfollowed(
        self,
        instapy: Any,
        username: str,
        unfollowed: set[str],
        sink: EventSink,
        message: str,
    ) -> None:
        """Record unfollowed users so the follow code will not re-follow them."""
        if not unfollowed:
            return

        try:
            from instapy.unfollow_util import (  # type: ignore import-not-found
                follow_restriction,
            )

            for person in sorted(unfollowed):
                follow_restriction("write", person, None, instapy.logger)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Could not record the unfollow restriction: %s", exc)

        sink.add(
            "info",
            message=(
                f"Unfollowed {len(unfollowed)} account(s) {message}; "
                "they will not be followed again."
            ),
        )

    def _unfollow_inactive(
        self,
        instapy: Any,
        username: str,
        settings: dict[str, Any],
        sink: EventSink,
        allowed: int,
        should_stop: Any = None,
    ) -> set[str]:
        """Unfollow followed accounts that have stopped posting.

        Only a slice of the followed pool is inspected each run. Accounts
        Instagram cannot describe are treated as unknown and left alone, so a
        temporary API failure never causes a mass unfollow.
        """
        if allowed <= 0:
            return set()

        days = max(1, _setting_int(settings, "inactiveDays", 90))
        scan_limit = max(1, _setting_int(settings, "inactiveScanLimit", 40))

        pool = _followed_pool_usernames(instapy.logfolder, username)
        pool.discard(username)

        protected: set[str] = set()
        for attribute in ("dont_include", "white_list"):
            protected.update(getattr(instapy, attribute, []) or [])
        protected.update(str(value) for value in settings.get("ignoreUsers") or [])
        protected.update(str(value) for value in settings.get("interactUsers") or [])
        pool -= protected

        if not pool:
            sink.add(
                "info",
                message="No followed accounts available to check for inactivity.",
            )
            return set()

        candidates = sorted(pool)
        random.shuffle(candidates)
        candidates = candidates[:scan_limit]
        sink.add(
            "info",
            message=(
                f"Checking {len(candidates)} followed account(s) for inactivity "
                f"(no posts in {days} day(s))."
            ),
        )

        try:
            from instapy.relationship_tools import (  # type: ignore import-not-found
                get_profile_activity,
            )

            activity = get_profile_activity(
                instapy.browser,
                candidates,
                logger,
                should_stop=should_stop,
            )
        except Exception as exc:  # noqa: BLE001
            sink.add(
                "error",
                message=f"Could not check accounts for inactivity: {exc}",
            )
            logger.exception("Inactive account check failed")
            return set()

        cutoff = time.time() - days * 24 * 60 * 60
        inactive: list[str] = []
        unknown = 0
        for name in candidates:
            data = activity.get(name)
            if not data:
                unknown += 1
                continue

            posts = data.get("posts")
            newest = data.get("last_post_at")
            if posts == 0:
                inactive.append(name)
            elif newest is not None and newest < cutoff:
                inactive.append(name)

        sink.add(
            "info",
            message=(
                f"Found {len(inactive)} inactive account(s); "
                f"{unknown} could not be checked."
            ),
        )
        if not inactive:
            return set()

        to_unfollow = inactive[:allowed]
        before_pool = _followed_pool_usernames(instapy.logfolder, username)
        try:
            instapy.unfollow_users(
                amount=len(to_unfollow),
                custom_list_enabled=True,
                custom_list=to_unfollow,
                custom_list_param="all",
                style="FIFO",
                sleep_delay=0,
            )
        except Exception as exc:  # noqa: BLE001
            sink.add(
                "error",
                message=f"Inactive unfollow task failed: {exc}",
            )
            logger.exception("Inactive unfollow failed")
            return set()

        after_pool = _followed_pool_usernames(instapy.logfolder, username)
        removed = before_pool - after_pool
        self._restrict_unfollowed(
            instapy,
            username,
            removed,
            sink,
            f"that had not posted in {days} day(s)",
        )
        return removed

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
        username = (payload.get("account") or {}).get("username", "")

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
        unfollow_after_days = max(
            0, _setting_int(settings, "unfollowAfterDays", 3)
        )
        inactive_days = max(1, _setting_int(settings, "inactiveDays", 90))
        inactive_enabled = (
            bool(settings.get("inactiveUnfollowEnabled")) and unfollows_amount > 0
        )
        nonfollow_enabled = (
            bool(settings.get("unfollowEnabled"))
            and unfollows_amount > 0
            and unfollow_after_days > 0
        )

        def current_unfollow_budget(share: float = 1.0) -> int:
            """Remaining unfollows for this run, capped by the hourly limit."""
            if unfollows_amount <= 0:
                return 0

            daily_left = unfollows_amount
            try:
                from instapy.settings import Settings  # type: ignore import-not-found

                usage = _today_usage(Settings, username)
                daily_left = max(
                    0,
                    int(settings.get("unfollowsPerDay") or 0)
                    - usage["unfollows"],
                )
            except Exception:  # noqa: BLE001 - usage is best effort
                pass

            hourly_cap = max(1, _setting_int(settings, "maxUnfollowsHourly", 12))
            budget = min(unfollows_amount, daily_left, hourly_cap)
            if budget <= 0:
                return 0
            return max(0, int(budget * share))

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

        unfollow_phases: list[tuple[str, Any]] = []

        if inactive_enabled and inactive_days > 0:
            inactive_share = 0.5 if nonfollow_enabled else 1.0
            unfollow_phases.append(
                (
                    "unfollow_inactive",
                    lambda: self._unfollow_inactive(
                        instapy,
                        username,
                        settings,
                        sink,
                        current_unfollow_budget(inactive_share),
                        should_stop=should_stop,
                    ),
                )
            )

        if nonfollow_enabled:

            def unfollow_nonfollowers() -> None:
                budget = current_unfollow_budget(
                    0.5 if inactive_enabled else 1.0
                )
                if budget <= 0:
                    sink.add(
                        "info",
                        message=(
                            "Daily unfollow cap reached; skipping "
                            "non-follower unfollows."
                        ),
                    )
                    return

                before_pool = _followed_pool_usernames(
                    instapy.logfolder, username
                )
                instapy.unfollow_users(
                    amount=budget,
                    nonFollowers=True,
                    style="FIFO",
                    unfollow_after=unfollow_after_days * 24 * 60 * 60,
                    sleep_delay=60,
                )
                after_pool = _followed_pool_usernames(
                    instapy.logfolder, username
                )
                self._restrict_unfollowed(
                    instapy,
                    username,
                    before_pool - after_pool,
                    sink,
                    (
                        "that did not follow back within "
                        f"{unfollow_after_days} day(s)"
                    ),
                )

            unfollow_phases.append(("unfollow_users", unfollow_nonfollowers))

        # Cleanups run before engagement so a long like/comment phase cannot
        # consume the whole run and leave unfollows for next time.
        phases[:0] = unfollow_phases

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
        run_unfollow_inactive = bool(
            settings.get("inactiveUnfollowEnabled", False)
        )
        inactive_days = max(1, _setting_int(settings, "inactiveDays", 90))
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
            0, _setting_int(settings, "unfollowAfterDays", 3)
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
        if run_unfollow_inactive:
            tasks.append("unfollow_inactive")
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
            + (1 if run_unfollow_inactive and inactive_days > 0 else 0)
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

        def unfollow_budget(share: float = 1.0) -> int:
            """Return this run's safe unfollow budget for one cleanup phase."""
            usage = _today_usage(Settings, username)
            daily_left = max(
                0, daily_caps["unfollows"] - usage["unfollows"]
            )
            if daily_left <= 0:
                return 0

            hourly_cap = max(
                1, _setting_int(settings, "maxUnfollowsHourly", 12)
            )
            delay_min = _setting_int(settings, "actionDelayMinSec", 2)
            delay_max = max(
                delay_min, _setting_int(settings, "actionDelayMaxSec", delay_min)
            )
            per_unfollow = max(15.0, (delay_min + delay_max) / 2 + 15.0)
            remaining_seconds = max(
                0.0, max_run_minutes * 60 - (time.monotonic() - started_at)
            )
            by_time = max(0, int((remaining_seconds * 0.20) // per_unfollow))
            budget = min(daily_left, hourly_cap, by_time)
            if budget <= 0:
                return 0
            return max(0, int(budget * share))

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
            # 0) Unfollow followed accounts that stopped posting. This runs
            # before the non-follower cleanup so both rules get a share of the
            # unfollow budget instead of the first one consuming all of it.
            if run_unfollow_inactive and inactive_days > 0:
                if stopped() or time_is_up():
                    sink.add(
                        "info",
                        message=(
                            "Stopping the run before the inactive-account "
                            "check."
                        ),
                    )
                else:
                    share = (
                        0.5
                        if (run_unfollow and unfollow_after_days > 0)
                        else 1.0
                    )
                    budget = unfollow_budget(share)
                    if budget <= 0:
                        sink.add(
                            "info",
                            message=(
                                "Daily unfollow cap reached; skipping the "
                                "inactive-account check."
                            ),
                        )
                    else:
                        self._unfollow_inactive(
                            instapy,
                            username,
                            settings,
                            sink,
                            budget,
                            should_stop=stopped,
                        )
                advance()

            # 1) Unfollow accounts that had enough time to follow back.
            if run_unfollow and unfollow_after_days > 0:
                if stopped() or time_is_up():
                    sink.add("info", message="Stopping the run before unfollows.")
                else:
                    budget = unfollow_budget(
                        0.5 if run_unfollow_inactive else 1.0
                    )
                    if budget <= 0:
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
                                f"{budget} account(s) that did not "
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
                                amount=budget,
                                nonFollowers=True,
                                style="FIFO",
                                unfollow_after=unfollow_after_days * 24 * 60 * 60,
                                sleep_delay=0,
                            )
                            after_pool = _followed_pool_usernames(
                                instapy.logfolder, username
                            )
                            self._restrict_unfollowed(
                                instapy,
                                username,
                                before_pool - after_pool,
                                sink,
                                (
                                    "that did not follow back within "
                                    f"{unfollow_after_days} day(s)"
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
                    # Private accounts, followers with no visible grid and
                    # posts that are too old all produce no comment. Try a
                    # few more followers than the requested engagement count
                    # so one unlucky sample cannot leave the phase empty.
                    attempts = min(
                        len(candidates),
                        max(reply_followers_accounts * 3, amount * 3),
                    )
                    sample = candidates[:attempts]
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
                                f"Replying to recent posts and reels of up "
                                f"to {min(len(sample), amount)} follower(s); "
                                f"checking up to {len(sample)} account(s)."
                            ),
                        )
                        commented_before_phase = (
                            _as_int(getattr(instapy, "commented", 0)) or 0
                        )
                        attempted = 0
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
                                attempted += 1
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
                                    continue
                                if (
                                    _as_int(getattr(instapy, "commented", 0))
                                    or 0
                                ) <= commented_before_phase + used:
                                    sink.add(
                                        "info",
                                        message=(
                                            "No new reply for @"
                                            f"{follower} (private, no recent "
                                            "post/reel, or already replied); "
                                            "trying another follower."
                                        ),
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
                                f"post(s)/reel(s) after checking "
                                f"{attempted} account(s)."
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
                        stories_watched_before = (
                            _as_int(getattr(instapy, "stories_watched", 0)) or 0
                        )
                        reels_watched_before = (
                            _as_int(getattr(instapy, "reels_watched", 0)) or 0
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
                        watched_accounts = (
                            (
                                _as_int(
                                    getattr(instapy, "stories_watched", 0)
                                )
                                or 0
                            )
                            - stories_watched_before
                        )
                        watched_items = (
                            (
                                _as_int(
                                    getattr(instapy, "reels_watched", 0)
                                )
                                or 0
                            )
                            - reels_watched_before
                        )
                        if watched_accounts or watched_items:
                            sink.add(
                                "info",
                                message=(
                                    f"Watched stories from "
                                    f"{watched_accounts} account(s) "
                                    f"({watched_items} item(s))."
                                ),
                            )
                        else:
                            sink.add(
                                "info",
                                message=(
                                    "No active stories found for the checked "
                                    "accounts."
                                ),
                            )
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
        """Read the public profile fields (name, bio, avatar, counts).

        Instagram no longer ships a stable JSON blob or meta description on
        every profile. The page is therefore read from three independent
        sources and the first usable value wins: schema.org JSON-LD, the
        rendered Open Graph/meta tags and the live DOM header (counts, bio).

        Any failure returns ``{}`` so reading the profile never fails a job.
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

        # Give the client-rendered header a moment to appear. A fixed sleep
        # would either slow every run down or still miss a slow page.
        dom: dict[str, Any] = {}
        for attempt in range(6):
            try:
                raw_dom = browser.execute_script(
                    """
                    const headers = Array.from(document.querySelectorAll('header'));
                    const header = headers.find(function (candidate) {
                        return candidate.querySelector(
                            'a[href*="/followers"], a[href*="/following"]'
                        );
                    }) || document.querySelector('main header') || headers[0] || null;
                    const headerText = header ? (header.innerText || '') : '';
                    const counts = {};
                    const anchors = header
                        ? header.querySelectorAll('a[href]')
                        : document.querySelectorAll('a[href]');
                    anchors.forEach(function (anchor) {
                        const href = anchor.getAttribute('href') || '';
                        const label = (anchor.getAttribute('aria-label') ||
                            anchor.textContent || '').trim();
                        if (href.includes('/followers')) counts.followers = label;
                        if (href.includes('/following')) counts.following = label;
                    });
                    let nameBlock = '';
                    let bioBlock = '';
                    if (header) {
                        // The stats list is followed by the display name and
                        // then the bio. Reading those siblings is more precise
                        // than guessing from the whole header text.
                        const ul = header.querySelector('ul');
                        if (ul) {
                            const blocks = [];
                            let node = ul.nextElementSibling;
                            while (node && blocks.length < 4) {
                                const text = (node.innerText || '').trim();
                                if (text) blocks.push(text);
                                node = node.nextElementSibling;
                            }
                            nameBlock = blocks[0] || '';
                            bioBlock = blocks.slice(1).join('\\n');
                        }
                        if (!nameBlock) {
                            // Some layouts wrap name and bio together.
                            header.querySelectorAll('div[dir="auto"], span[dir="auto"]')
                                .forEach(function (element) {
                                    const text = (element.innerText || '').trim();
                                    if (text.length > nameBlock.length) {
                                        nameBlock = text;
                                    }
                                });
                        }
                    }
                    return JSON.stringify({
                        headerText: headerText,
                        nameBlock: nameBlock,
                        bioBlock: bioBlock,
                        counts: counts,
                        title: document.title || ''
                    });
                    """
                )
                if isinstance(raw_dom, str):
                    dom = json.loads(raw_dom)
                elif isinstance(raw_dom, dict):
                    dom = raw_dom
                else:
                    dom = {}
            except Exception as exc:  # noqa: BLE001
                if os.environ.get("GROWLY_DEBUG_PROFILE"):
                    logger.info(
                        "Could not read the profile DOM for @%s: %r", username, exc
                    )
                else:
                    logger.debug(
                        "Could not read the profile DOM for @%s: %s", username, exc
                    )
                dom = {}
            # Wait for the client-rendered counts, which only appear once the
            # profile header exists (the global navigation header does not
            # carry follower links).
            if isinstance(dom, dict) and dom.get("counts"):
                break
            time.sleep(1)

        if not isinstance(dom, dict):
            dom = {}

        if os.environ.get("GROWLY_DEBUG_PROFILE"):
            logger.info(
                "Profile DOM for @%s: %r",
                username,
                {key: str(value)[:1500] for key, value in dom.items()},
            )

        try:
            source = browser.page_source or ""
        except Exception as exc:  # noqa: BLE001
            logger.info("Could not read the profile page for @%s: %s", username, exc)
            source = ""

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

        title = metas.get("og:title") or metas.get("twitter:title") or ""
        title = title or str(dom.get("title") or "")
        # Only trust the page title when it names this handle. A login wall or
        # a generic error page has a title like "Instagram" and must not be
        # stored as the account's display name.
        title_has_handle = f"(@{username})".lower() in title.lower()

        if not profile_pic:
            profile_pic = metas.get("og:image") or _json_field(
                source, "profile_pic_url"
            )
        if not full_name:
            full_name = _json_field(source, "full_name")
        if not full_name and title_has_handle:
            full_name = re.sub(r"\s*\(@[^)]+\).*$", "", title, flags=re.S)
            full_name = re.sub(r"\s*[•·].*$", "", full_name, flags=re.S).strip()

        # Counts have moved around over time. Prefer the header rendered for
        # this session (the freshest source), then the meta description, the
        # embedded JSON state and finally the anchor labels read by the DOM
        # probe. Instagram's meta description can lag behind the live page.
        counts = _extract_profile_counts(str(dom.get("headerText") or ""))
        description = metas.get("og:description") or metas.get("description") or ""
        for key, value in _extract_profile_counts(description).items():
            counts.setdefault(key, value)
        for key, field in (
            ("followers", "follower_count"),
            ("following", "following_count"),
            ("posts", "media_count"),
        ):
            if key in counts:
                continue
            value = _json_int(source, field)
            if value is not None:
                counts[key] = value

        dom_counts = dom.get("counts")
        if isinstance(dom_counts, dict):
            for key in ("followers", "following"):
                if key in counts:
                    continue
                raw_count = dom_counts.get(key)
                parsed = _extract_profile_counts(str(raw_count or ""))
                if key in parsed:
                    counts[key] = parsed[key]
        if "posts" not in counts:
            counts.update(
                {
                    key: value
                    for key, value in _extract_profile_counts(
                        str(dom.get("headerText") or "")
                    ).items()
                    if key not in counts
                }
            )

        # A profile always exposes its (possibly zero) counts. No counts and a
        # title that does not name this handle means Instagram served a login
        # wall or an error page; keep the previously stored fields.
        if not counts and not title_has_handle:
            logger.info(
                "Profile page for @%s did not render (login wall, challenge or "
                "removed account); keeping stored profile fields.",
                username,
            )
            return {}

        # JSON-LD "description" is sometimes just the count line rather than
        # the bio; ignore it before the DOM fallback so a real bio can fill in.
        if bio and len(bio) < 60 and len(_extract_profile_counts(bio)) >= 2:
            bio = None

        # Bio fallback: the profile header lists the display name and then the
        # bio. Prefer those dedicated containers; use the whole header text
        # only when the layout does not expose them separately.
        def _block_lines(value: Any) -> list[str]:
            return [
                line.strip()
                for line in str(value or "").splitlines()
                if line.strip()
            ]

        if not full_name:
            for line in _block_lines(dom.get("nameBlock")):
                candidate = line.lstrip("@").strip()
                if not candidate or candidate.lower() == username.lower():
                    continue
                if _extract_profile_counts(candidate):
                    continue
                full_name = candidate
                break

        bio_lines: list[str] = []
        if not bio:
            # The name and bio live in adjacent header containers, but their
            # exact markup changes often (and sometimes both are in one
            # wrapper). Collect every candidate and de-duplicate instead of
            # trusting a single container.
            raw_lines: list[str] = []
            for value in (
                dom.get("bioBlock"),
                dom.get("nameBlock"),
                dom.get("headerText"),
            ):
                raw_lines.extend(_block_lines(value))

            seen: set[str] = set()
            for line in raw_lines:
                text = line.strip()
                key = text.lower()
                if not text or key in seen:
                    continue
                seen.add(key)
                if text.lstrip("@").lower() == username.lower():
                    continue
                if full_name and key == full_name.lower():
                    continue
                if key in {
                    "follow",
                    "following",
                    "followers",
                    "follow back",
                    "message",
                    "edit profile",
                    "unfollow",
                    "posts",
                    "see translation",
                    "link",
                    "link icon",
                    "note...",
                    "view archive",
                    "new",
                    "add",
                    "insights",
                    "professional dashboard",
                    "share profile",
                    "settings",
                    "...",
                }:
                    continue
                if re.fullmatch(r"[\d۰-۹٠-٩.,٬٫]+", text):
                    continue
                if _extract_profile_counts(text) and len(text) < 40:
                    continue
                if key.startswith("followed by"):
                    break
                if re.match(r"^(https?://|t\.me/|www\.)", key):
                    continue
                bio_lines.append(text)
        if bio_lines:
            bio = "\n".join(bio_lines)

        # Last resort: some sessions embed the profile in a JSON blob even
        # when the rendered header is unavailable.
        if not bio:
            bio = _json_field(source, "biography")
        if not profile_pic:
            profile_pic = _json_field(source, "profile_pic_url_hd")

        info: dict[str, Any] = {
            "profileFetched": True,
            "fullName": _clean_text(full_name, 200),
            "bio": _clean_text(bio, 2000),
            "profilePicUrl": _clean_text(profile_pic, 2000),
        }
        info.update(counts)
        if not any(
            (
                info["fullName"],
                info["bio"],
                info["profilePicUrl"],
                counts,
            )
        ):
            # The page did not render a profile at all (login wall, challenge
            # or a removed account): leave the stored values untouched.
            return {}
        logger.info(
            "Read profile for @%s: name=%r bio=%s pic=%s followers=%s "
            "following=%s posts=%s",
            username,
            info["fullName"],
            bool(info["bio"]),
            bool(info["profilePicUrl"]),
            counts.get("followers"),
            counts.get("following"),
            counts.get("posts"),
        )
        return info