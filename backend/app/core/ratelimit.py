"""Minimal in-memory sliding-window rate limiter (per client IP) for API routes."""
from __future__ import annotations

import threading
import time
from collections import deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, per_minute: int = 300, path_prefix: str = "/api"):
        super().__init__(app)
        self.per_minute = per_minute
        self.prefix = path_prefix
        self._hits: dict[str, deque] = {}
        self._lock = threading.Lock()

    async def dispatch(self, request: Request, call_next):
        if not request.url.path.startswith(self.prefix):
            return await call_next(request)
        key = request.client.host if request.client else "unknown"
        now = time.monotonic()
        with self._lock:
            q = self._hits.setdefault(key, deque())
            while q and now - q[0] > 60:
                q.popleft()
            if len(q) >= self.per_minute:
                retry = int(60 - (now - q[0])) + 1
                return JSONResponse({"detail": "Too many requests"}, status_code=429, headers={"Retry-After": str(retry)})
            q.append(now)
            if len(self._hits) > 10000:  # bound memory
                self._hits = {k: v for k, v in self._hits.items() if v and now - v[-1] < 60}
        return await call_next(request)
