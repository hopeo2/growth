"""HTTP client for the web app's worker API (`/api/worker/*`)."""

from __future__ import annotations

import logging
import time
from typing import Any

import requests

logger = logging.getLogger("growly.worker.api")

RETRIES = 3
TIMEOUT = 30


class ApiError(RuntimeError):
    pass


class WorkerApi:
    def __init__(self, base_url: str, token: str, worker_name: str, version: str):
        self._base_url = base_url.rstrip("/")
        self._worker_name = worker_name
        self._version = version
        self._session = requests.Session()
        self._session.headers.update(
            {
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            }
        )

    # -- transport ---------------------------------------------------------

    def _post(
        self,
        action: str,
        body: dict[str, Any],
        retries: int = RETRIES,
    ) -> dict[str, Any]:
        url = f"{self._base_url}/api/worker/{action}"
        payload = {"worker": self._worker_name, **body}
        last_error: Exception | None = None

        for attempt in range(1, max(1, retries) + 1):
            try:
                response = self._session.post(url, json=payload, timeout=TIMEOUT)
                if response.status_code == 401:
                    raise ApiError("Worker API rejected the token (401)")
                if response.status_code >= 500:
                    raise ApiError(
                        f"{action}: server error {response.status_code}"
                    )
                if not response.ok:
                    detail = response.text[:300]
                    raise ApiError(f"{action}: {response.status_code} {detail}")
                if not response.content:
                    return {}
                return response.json()
            except (requests.RequestException, ApiError) as exc:
                last_error = exc
                if attempt < max(1, retries):
                    time.sleep(2 * attempt)
                    continue
                break

        raise ApiError(f"{action} failed: {last_error}")

    # -- endpoints ---------------------------------------------------------

    def heartbeat(
        self, status: str = "online", current_job_id: str | None = None
    ) -> dict[str, Any]:
        return self._post(
            "heartbeat",
            {
                "version": self._version,
                "concurrency": 1,
                "status": status,
                "currentJobId": current_job_id,
            },
        )

    def claim(self) -> dict[str, Any]:
        # Claiming mutates the queue. If the response is lost after the server
        # committed the claim, an automatic retry would claim a second job and
        # leave the first one running with nobody executing it. Retry only the
        # next poll instead.
        return self._post("claim", {}, retries=1)

    def progress(self, job_id: str, percent: int) -> None:
        self._post("progress", {"jobId": job_id, "progress": int(percent)})

    def job_status(self, job_id: str) -> str | None:
        """Current server-side job status, so a run can stop when canceled."""
        result = self._post("status", {"jobId": job_id})
        status = result.get("status")
        return str(status) if status else None

    def request_code(self, job_id: str) -> None:
        """Tell the app the job is waiting for a verification code."""
        self._post("request-code", {"jobId": job_id})

    def security_check(
        self,
        job_id: str,
        reason: str,
        message: str,
        screenshot: str | None = None,
        page_url: str | None = None,
    ) -> None:
        """Tell the app Instagram is showing a check we cannot solve."""
        self._post(
            "security-check",
            {
                "jobId": job_id,
                "reason": reason,
                "message": message,
                "screenshot": screenshot,
                "pageUrl": page_url,
            },
        )

    def verification_pending(self, job_id: str, reason: str, message: str) -> bool:
        """Mark that a visible browser is waiting for the user to finish a check."""
        result = self._post(
            "verification-pending",
            {"jobId": job_id, "reason": reason, "message": message},
        )
        return bool(result.get("active"))

    def verification_cleared(self, job_id: str) -> None:
        """Clear the in-progress marker after the check is gone."""
        self._post("verification-cleared", {"jobId": job_id})

    # -- live browser view ------------------------------------------------

    def browser_frame(
        self,
        job_id: str,
        image: str,
        width: int,
        height: int,
        page_url: str | None = None,
    ) -> None:
        """Publish one viewport screenshot so the dashboard can show it."""
        self._post(
            "browser-frame",
            {
                "jobId": job_id,
                "image": image,
                "width": int(width),
                "height": int(height),
                "pageUrl": page_url,
            },
            retries=1,
        )

    def browser_input(self, job_id: str) -> list[dict[str, Any]]:
        """Take the clicks/keystrokes the user sent for the live view."""
        result = self._post("browser-input", {"jobId": job_id}, retries=1)
        events = result.get("events")
        return events if isinstance(events, list) else []

    def close_browser_view(self, job_id: str) -> None:
        """Drop the live view after the check is done or the job is parked."""
        try:
            self._post("browser-view-close", {"jobId": job_id}, retries=1)
        except ApiError:
            pass

    def wait_for_code(
        self,
        job_id: str,
        timeout: float,
        heartbeat=None,
        poll_seconds: float = 1.0,
        should_stop=None,
    ) -> str | None:
        """Poll until the user submits a code, or ``timeout`` elapses.

        ``heartbeat`` is called on every poll so the worker keeps showing as
        online while a human fetches the code (which can take minutes).
        ``should_stop`` lets a canceled job stop waiting immediately.
        """
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if should_stop is not None and should_stop():
                return None
            if heartbeat is not None:
                try:
                    heartbeat()
                except ApiError:
                    pass
            result = self._post("code", {"jobId": job_id})
            code = result.get("code")
            if code:
                return str(code)
            time.sleep(max(0.25, poll_seconds))
        return None

    def send_events(
        self, job_id: str, events: list[dict[str, Any]]
    ) -> int:
        if not events:
            return 0
        result = self._post("events", {"jobId": job_id, "events": events})
        return int(result.get("inserted", 0))

    def complete(self, job_id: str, report: dict[str, Any]) -> None:
        self._post("complete", {"jobId": job_id, "report": report})

    def fail(self, job_id: str, error: str) -> None:
        self._post("fail", {"jobId": job_id, "error": error[:2000]})