"""Background synchronisation scheduler (single in-process thread)."""
from __future__ import annotations

import logging
import threading

from app.core.config import Settings
from app.ingestion.pipeline import STATE, has_observations, run_sync
from app.services.analysis import run_analysis

log = logging.getLogger(__name__)


class Scheduler:
    def __init__(self, settings: Settings):
        self.settings = settings
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._loop, name="dei-sync", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()

    def trigger(self) -> bool:
        """Request an immediate synchronisation. Returns False if one is already running."""
        if STATE.running:
            return False
        self._wake.set()
        return True

    def _loop(self) -> None:
        interval = self.settings.sync_interval_minutes * 60
        first = True
        while not self._stop.is_set():
            try:
                run_sync(self.settings, initial=None if not first else (not has_observations()), after=run_analysis)
            except Exception:  # noqa: BLE001 - never let the scheduler thread die
                log.exception("Scheduled synchronisation crashed")
            first = False
            self._wake.clear()
            self._wake.wait(timeout=interval)
