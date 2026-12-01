"""Entrypoint: poll the worker API, claim jobs, and run InstaPy.

Usage:

    python -m worker

Environment (see `.env.example`):

    WORKER_API_TOKEN, CREDENTIALS_ENCRYPTION_KEY, WORKER_API_URL/APP_ORIGIN,
    WORKER_NAME, WORKER_POLL_SECONDS, WORKER_CONCURRENCY, INSTAPY_PATH,
    WORKER_HEADLESS
"""

from __future__ import annotations

import logging
import signal
import sys
import time
from types import FrameType

from .api import ApiError, WorkerApi
from .config import load_config
from .runner import JobCanceled, JobDeferred, JobRunner

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-7s %(name)s :: %(message)s",
)
logger = logging.getLogger("growly.worker")

_shutdown = False


def _handle_signal(signum: int, _frame: FrameType | None) -> None:
    global _shutdown
    logger.info("Received signal %s — finishing current job then exiting", signum)
    _shutdown = True


def main() -> int:
    config = load_config()
    api = WorkerApi(
        config.api_url, config.api_token, config.worker_name, config.version
    )
    runner = JobRunner(config, api)

    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    logger.info(
        "Worker '%s' v%s starting against %s (poll=%ss, headless=%s)",
        config.worker_name,
        config.version,
        config.api_url,
        config.poll_seconds,
        config.headless,
    )

    empty_polls = 0
    while not _shutdown:
        try:
            api.heartbeat(status="idle")
            response = api.claim()
        except ApiError as exc:
            logger.warning("Claim failed: %s", exc)
            _sleep(config.poll_seconds)
            continue

        job = response.get("job")
        account = response.get("account")

        if not job or not account:
            empty_polls += 1
            # Back off a little when the queue stays empty, but keep the worker
            # responsive so a newly queued login job starts almost immediately.
            _sleep(min(config.poll_seconds * (1 + empty_polls // 10), 30))
            continue

        empty_polls = 0
        job_id = job.get("id", "?")
        logger.info(
            "Claimed job %s (type=%s, account=@%s)",
            job_id,
            job.get("type"),
            account.get("username"),
        )

        # Report success as soon as the login is confirmed, before InstaPy
        # tears Firefox down. Browser shutdown can take several seconds and
        # the dashboard should not keep showing "running" until it finishes.
        completed = False

        def on_success(report):
            nonlocal completed
            try:
                api.complete(job_id, report)
                completed = True
                logger.info(
                    "Job %s completed: %s", job_id, report.get("stats")
                )
            except ApiError as exc:
                # Fall back to the normal completion after teardown.
                logger.warning(
                    "Could not report completion for %s yet: %s", job_id, exc
                )

        try:
            report = runner.run(job, account, on_success=on_success)
            if not completed:
                api.complete(job_id, report)
                logger.info("Job %s completed: %s", job_id, report.get("stats"))
        except JobDeferred as exc:
            # The worker already recorded the job's next state (e.g. a security
            # check waiting on the user); leave it alone.
            logger.info("Job %s deferred: %s", job_id, exc)
        except JobCanceled as exc:
            # The user canceled the job; the server already has the final
            # state, so do not report success or failure.
            logger.info("Job %s canceled: %s", job_id, exc)
        except Exception as exc:  # noqa: BLE001 - report any failure and continue
            logger.exception("Job %s failed", job_id)
            try:
                api.fail(job_id, f"{type(exc).__name__}: {exc}")
            except ApiError as api_exc:
                logger.error("Could not report failure for %s: %s", job_id, api_exc)

    try:
        api.heartbeat(status="offline")
    except ApiError as exc:
        logger.warning("Could not mark worker offline: %s", exc)

    logger.info("Worker stopped")
    return 0


def _sleep(seconds: float) -> None:
    # Wake up early if a signal arrives.
    deadline = time.monotonic() + max(1.0, seconds)
    while not _shutdown and time.monotonic() < deadline:
        time.sleep(min(1.0, deadline - time.monotonic()))


if __name__ == "__main__":
    sys.exit(main())
