"""Worker configuration, loaded from the environment."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv() -> None:
    """Best-effort load of the repo-root `.env` (if python-dotenv is present)."""
    env_file = REPO_ROOT / ".env"
    if not env_file.exists():
        return
    try:
        from dotenv import load_dotenv
    except ModuleNotFoundError:
        return
    load_dotenv(env_file)


def _require(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise SystemExit(
            f"Missing required environment variable {name}. "
            "Copy .env.example to .env and fill it in."
        )
    return value


def _page_load_strategy() -> str:
    value = os.getenv("WORKER_PAGE_LOAD_STRATEGY", "eager").strip().lower()
    if value not in {"normal", "eager", "none"}:
        return "eager"
    return value


@dataclass(frozen=True)
class Config:
    api_url: str
    api_token: str
    encryption_key: str
    worker_name: str
    poll_seconds: float
    concurrency: int
    instapy_path: Path
    headless: bool
    verify_visible: bool
    verify_timeout_seconds: float
    verify_poll_seconds: float
    remote_view: bool
    remote_frame_seconds: float
    version: str
    default_proxy: str | None
    code_timeout_seconds: float
    page_delay: int
    page_load_timeout: int
    page_load_strategy: str
    implicit_wait: float
    window_width: int
    window_height: int


def load_config() -> Config:
    _load_dotenv()

    base_url = (
        os.getenv("WORKER_API_URL")
        or os.getenv("APP_ORIGIN")
        or "http://localhost:3000"
    ).rstrip("/")

    instapy_path = Path(os.getenv("INSTAPY_PATH", "./instapy-00"))
    if not instapy_path.is_absolute():
        instapy_path = (REPO_ROOT / instapy_path).resolve()

    return Config(
        api_url=base_url,
        api_token=_require("WORKER_API_TOKEN"),
        encryption_key=_require("CREDENTIALS_ENCRYPTION_KEY"),
        worker_name=os.getenv("WORKER_NAME", "worker-1"),
        poll_seconds=float(os.getenv("WORKER_POLL_SECONDS", "3")),
        concurrency=int(os.getenv("WORKER_CONCURRENCY", "1")),
        instapy_path=instapy_path,
        headless=os.getenv("WORKER_HEADLESS", "true").lower()
        in {"1", "true", "yes", "on"},
        # When Instagram shows a human check, a headless browser cannot solve
        # it. On a machine with a display, open the worker's real Firefox
        # session visibly and wait for the user to finish the check there.
        verify_visible=os.getenv("WORKER_VERIFY_VISIBLE", "false").lower()
        in {"1", "true", "yes", "on"},
        verify_timeout_seconds=float(
            os.getenv("WORKER_VERIFY_TIMEOUT_SECONDS", "600")
        ),
        verify_poll_seconds=float(os.getenv("WORKER_VERIFY_POLL_SECONDS", "3")),
        # Stream the visible Firefox viewport to the account page so a remote
        # user can complete the check without Selenium or VNC. Input is
        # applied with xdotool when available, otherwise through Selenium.
        remote_view=os.getenv("WORKER_REMOTE_VIEW", "true").lower()
        in {"1", "true", "yes", "on"},
        remote_frame_seconds=float(
            os.getenv("WORKER_REMOTE_FRAME_SECONDS", "0.7")
        ),
        version="0.1.0",
        default_proxy=(os.getenv("WORKER_DEFAULT_PROXY") or "").strip() or None,
        code_timeout_seconds=float(
            os.getenv("WORKER_CODE_TIMEOUT_SECONDS", "900")
        ),
        page_delay=int(os.getenv("WORKER_PAGE_DELAY", "5")),
        page_load_timeout=int(os.getenv("WORKER_PAGE_LOAD_TIMEOUT", "20")),
        # `eager` returns control at DOMContentLoaded instead of waiting for
        # every image/analytics request. Instagram is a SPA, so waiting for
        # the full load event can add tens of seconds to every navigation.
        page_load_strategy=_page_load_strategy(),
        # InstaPy hard-codes a 5s implicit wait during login. Capping it keeps
        # missing-element checks fast; the explicit waits still cover slow
        # renders.
        implicit_wait=float(os.getenv("WORKER_IMPLICIT_WAIT", "1")),
        # InstaPy's mobile viewport (414x896) makes Instagram hide the comment
        # box behind a toggle whose selector is unreliable. A desktop viewport
        # keeps the comment input visible and avoids those failures.
        window_width=int(os.getenv("WORKER_WINDOW_WIDTH", "1366")),
        window_height=int(os.getenv("WORKER_WINDOW_HEIGHT", "900")),
    )
