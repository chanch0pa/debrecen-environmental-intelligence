"""HTTP client with timeouts, bounded retries and exponential backoff."""
from __future__ import annotations

import logging
import time
from typing import Any

import httpx

log = logging.getLogger(__name__)

USER_AGENT = "DebrecenEnvironmentalIntelligence/1.0 (+open-source air-quality analytics)"
RETRYABLE_STATUS = {429, 500, 502, 503, 504}


class SourceUnavailable(RuntimeError):
    """Raised when a remote source cannot be reached after all retries."""


class HttpClient:
    def __init__(self, timeout: float = 90.0, retries: int = 3, backoff: float = 2.0):
        self.retries = retries
        self.backoff = backoff
        self._client = httpx.Client(
            timeout=httpx.Timeout(timeout, connect=min(20.0, timeout)),
            headers={"User-Agent": USER_AGENT},
            follow_redirects=True,
        )

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "HttpClient":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def request(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        last_error: Exception | None = None
        for attempt in range(self.retries + 1):
            try:
                resp = self._client.request(method, url, **kwargs)
                if resp.status_code in RETRYABLE_STATUS and attempt < self.retries:
                    last_error = SourceUnavailable(f"HTTP {resp.status_code} from {url}")
                else:
                    return resp
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_error = exc
            wait = self.backoff * (2**attempt)
            log.warning("Request to %s failed (%s); retry %d/%d in %.0fs", url, last_error, attempt + 1, self.retries, wait)
            time.sleep(wait)
        raise SourceUnavailable(f"{url}: {last_error}")

    def get(self, url: str, **kwargs: Any) -> httpx.Response:
        return self.request("GET", url, **kwargs)

    def post(self, url: str, **kwargs: Any) -> httpx.Response:
        return self.request("POST", url, **kwargs)
