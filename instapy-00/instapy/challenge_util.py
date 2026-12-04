"""Detect Instagram security checks and account suspensions at runtime.

Login has its own challenge handling in :mod:`instapy.login_util`. Once a
session is logged in, Instagram can still interrupt it with a "Confirm you're
human" page, a reCAPTCHA, or an ``/accounts/suspended`` redirect. Those pages
have no posts and no follow buttons, so the old code treated them as empty
hashtags or private profiles and kept going for the whole run.

This module gives the rest of InstaPy one place to recognise those pages. It
also remembers the last challenge it saw so the worker can stop the run and
park the job for human action instead of reporting a successful run that did
nothing.
"""

from selenium.common.exceptions import WebDriverException
from selenium.webdriver.common.by import By

# URLs Instagram uses for pages a headless browser cannot get past.
CHALLENGE_URL_MARKERS = (
    "/accounts/suspended",
    "/accounts/suspension",
    "/auth_platform/recaptcha",
    "/challenge/",
)

# Phrases that only appear on a check/suspension page. Keep these specific:
# a post caption may contain the word "suspended", but it will not contain
# "confirm you're human" or "we suspended your account".
SUSPENDED_TEXT_MARKERS = (
    "confirm you're human",
    "confirm you’re human",
    "confirm you are human",
    "we suspended your account",
    "your account has been suspended",
    "your account has been disabled",
)

CHALLENGE_TEXT_MARKERS = (
    "confirm your identity",
    "unusual activity",
    "suspicious activity",
    "we detected automated",
    "i'm not a robot",
    "i’m not a robot",
)

_pending_challenge = None


def _current_url(browser):
    try:
        return (browser.current_url or "").lower()
    except (WebDriverException, AttributeError):
        return ""


def _page_text(browser):
    try:
        return (browser.find_element(By.TAG_NAME, "body").text or "").lower()
    except (WebDriverException, AttributeError):
        return ""


def detect_security_challenge(browser, check_text=True):
    """Return ``"suspended"``, ``"recaptcha"``, ``"challenge"`` or ``None``.

    ``check_text=False`` only inspects the URL. ``web_address_navigator`` uses
    that fast path on every page load; callers that already read the page can
    use the full check to also catch an overlay on a normal URL.
    """
    url = _current_url(browser)
    if "recaptcha" in url:
        return "recaptcha"
    if any(marker in url for marker in CHALLENGE_URL_MARKERS):
        # A suspended redirect may also render a reCAPTCHA. Treat the
        # suspension as the primary reason because it needs a different fix.
        if "/accounts/suspended" in url or "/accounts/suspension" in url:
            return "suspended"
        return "challenge"

    if not check_text:
        return None

    text = _page_text(browser)
    if any(marker in text for marker in SUSPENDED_TEXT_MARKERS):
        return "suspended"
    # Do not match the word "reCAPTCHA" alone: normal Instagram pages can
    # carry a reCAPTCHA footer notice. The real challenge is identified by
    # its URL or by the "I'm not a robot" prompt.
    if "not a robot" in text:
        return "recaptcha"
    if any(marker in text for marker in CHALLENGE_TEXT_MARKERS):
        return "challenge"

    return None


def note_challenge(browser, check_text=True):
    """Record the challenge on ``browser`` (if any) and return it.

    The first reason wins: once Instagram has interrupted the session, later
    pages can be unrelated and should not overwrite the useful diagnosis.
    """
    global _pending_challenge

    reason = detect_security_challenge(browser, check_text=check_text)
    if reason and _pending_challenge is None:
        _pending_challenge = reason
    return _pending_challenge


def pending_challenge():
    """Return the recorded challenge reason, if the session was interrupted."""
    return _pending_challenge


def consume_challenge():
    """Return and clear the recorded challenge reason."""
    global _pending_challenge

    value = _pending_challenge
    _pending_challenge = None
    return value


def clear_challenge():
    """Forget a challenge recorded during an earlier step (e.g. login)."""
    global _pending_challenge

    _pending_challenge = None
