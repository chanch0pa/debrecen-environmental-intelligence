"""Ingestion orchestration: initial historical import and incremental updates.

Each source is synchronised independently. A failing source is recorded (``sync_runs`` and
``source_status``) and never blocks the others or the API.
"""
from __future__ import annotations

import logging
import threading
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Callable

import pandas as pd
from sqlalchemy import func, select

from app.core.config import Settings
from app.core.timeutil import utcnow
from app.database.session import session_scope
from app.ingestion import eea, openmeteo, stations
from app.ingestion.http import HttpClient
from app.ingestion.store import UpsertResult, upsert_model_estimates, upsert_observations, upsert_weather
from app.models.entities import ModelEstimate, Observation, SourceStatus, Station, SyncRun, WeatherObservation

log = logging.getLogger(__name__)

SOURCES = {
    "olm_stations": "HungaroMet OLM - monitoring station metadata",
    "eea_e1a": "EEA Air Quality Download Service - verified data (E1a)",
    "eea_e2a": "EEA Air Quality Download Service - up-to-date data (E2a)",
    "openmeteo_weather": "Open-Meteo - ERA5 archive and recent weather analysis",
    "cams": "Copernicus CAMS European air-quality model (via Open-Meteo)",
}
CITY = "Debrecen"
# Verified data are republished yearly; re-check at most once a day.
E1A_REFRESH = timedelta(hours=24)


@dataclass
class SyncState:
    running: bool = False
    phase: str = "idle"
    initial_import_done: bool = False
    started_at: datetime | None = None
    finished_at: datetime | None = None
    last_error: str | None = None
    log: list[str] = field(default_factory=list)
    lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def step(self, message: str) -> None:
        log.info(message)
        self.phase = message
        self.log = (self.log + [f"{utcnow().isoformat()}Z {message}"])[-50:]


STATE = SyncState()


class _Run:
    """Context manager recording a SyncRun row and the source status."""

    def __init__(self, source: str):
        self.source = source
        self.result = UpsertResult()
        self.fetched = self.duplicates = self.conflicting = self.invalid = 0
        self.notes: list[str] = []

    def __enter__(self) -> "_Run":
        with session_scope() as s:
            run = SyncRun(source=self.source, started_at=utcnow(), status="running")
            s.add(run)
            s.flush()
            self.run_id = run.id
        return self

    def __exit__(self, exc_type, exc, _tb) -> bool:
        now = utcnow()
        status = "failed" if exc else ("partial" if any(n.startswith("ERROR") for n in self.notes) else "success")
        message = str(exc) if exc else "; ".join(self.notes)[:2000] or None
        with session_scope() as s:
            run = s.get(SyncRun, self.run_id)
            run.finished_at, run.status, run.message = now, status, message
            run.fetched, run.inserted, run.updated = self.fetched, self.result.inserted, self.result.updated
            run.duplicates, run.conflicting_duplicates, run.invalid = self.duplicates, self.conflicting, self.invalid
            st = s.get(SourceStatus, self.source) or SourceStatus(source=self.source, name=SOURCES.get(self.source, self.source))
            st.last_attempt = now
            st.status = "available" if status == "success" else ("degraded" if status == "partial" else "unavailable")
            st.message = message
            if status != "failed":
                st.last_success = now
            s.add(st)
        if exc:
            log.error("Source %s failed: %s", self.source, exc)
        return True  # swallow: a failing source must not stop the pipeline


def _last_success(source: str) -> datetime | None:
    with session_scope() as s:
        st = s.get(SourceStatus, source)
        return st.last_success if st else None


def _data_stations() -> list[tuple[str, float, float, str]]:
    with session_scope() as s:
        rows = s.execute(select(Station.id, Station.latitude, Station.longitude, Station.eea_station_code).where(Station.data_access == "eea")).all()
        return [tuple(r) for r in rows]


def sync_stations(client: HttpClient, settings: Settings) -> None:
    with _Run("olm_stations") as run:
        records, origin = stations.fetch_station_records(client, settings.reference_dir)
        run.fetched = len(records)
        with session_scope() as s:
            stations.upsert_stations(s, records, origin)
        run.notes.append(f"{len(records)} Debrecen station records ({origin})")
        if origin.startswith("snapshot"):
            run.notes.append("ERROR live page unavailable - bundled snapshot used")


def _ingest_eea_dataset(client: HttpClient, dataset: int, start: datetime, end: datetime, since: date | None) -> None:
    source = eea.DATASET_SOURCE[dataset]
    with _Run(source) as run:
        code_to_station = {code: sid for sid, _, _, code in _data_stations() if code}
        urls = eea.list_parquet_urls(client, dataset, CITY, start, end)
        run.notes.append(f"{len(urls)} files listed")
        for url in urls:
            parsed = eea.parse_url(url)
            if not parsed:
                continue
            station_code, pollutant = parsed
            station_id = code_to_station.get(station_code)
            if station_id is None:
                run.notes.append(f"skipped unmapped station {station_code}")
                continue
            try:
                raw = eea.download_parquet(client, url)
            except Exception as exc:  # noqa: BLE001
                run.notes.append(f"ERROR {pollutant}: {exc}")
                continue
            if raw is None:
                run.notes.append(f"{pollutant}: file not available")
                continue
            for sf in eea.normalize_frame(raw, station_code, pollutant, source, since=since):
                run.fetched += sf.raw_rows
                run.duplicates += sf.duplicates
                run.conflicting += sf.conflicting
                run.invalid += sf.invalid_flags
                with session_scope() as s:
                    run.result += upsert_observations(s, station_id, pollutant, sf.interval, sf.frame)
                run.notes.extend(f"{pollutant}: {n}" for n in sf.notes)
        run.notes.append(f"inserted {run.result.inserted}, updated {run.result.updated}, unchanged {run.result.unchanged}")


def sync_eea(client: HttpClient, settings: Settings, initial: bool) -> None:
    now = utcnow()
    last_e1a = _last_success("eea_e1a")
    if initial or last_e1a is None or now - last_e1a > E1A_REFRESH:
        STATE.step("Importing EEA verified historical observations (E1a)")
        start = datetime.combine(settings.history_start, datetime.min.time())
        _ingest_eea_dataset(client, eea.DATASET_E1A_VERIFIED, start, now, since=settings.history_start)
    STATE.step("Importing EEA up-to-date observations (E2a)")
    _ingest_eea_dataset(client, eea.DATASET_E2A_UP_TO_DATE, datetime(now.year, 1, 1), now, since=settings.history_start)


def sync_weather(client: HttpClient, settings: Settings) -> None:
    STATE.step("Importing meteorological observations (Open-Meteo)")
    with _Run("openmeteo_weather") as run:
        for sid, lat, lon, _ in _data_stations():
            with session_scope() as s:
                last_archive = s.scalar(
                    select(func.max(WeatherObservation.ts_utc)).where(
                        WeatherObservation.location_id == sid, WeatherObservation.source == openmeteo.SOURCE_ARCHIVE
                    )
                )
            start = settings.history_start if last_archive is None else (last_archive.date() - timedelta(days=2))
            end = date.today() - timedelta(days=1)
            if start <= end:
                df = openmeteo.fetch_weather_archive(client, lat, lon, start, end)
                run.fetched += len(df)
                with session_scope() as s:
                    run.result += upsert_weather(s, sid, df, overwrite_sources={openmeteo.SOURCE_RECENT})
            recent = openmeteo.fetch_weather_recent(client, lat, lon)
            run.fetched += len(recent)
            with session_scope() as s:
                run.result += upsert_weather(s, sid, recent, overwrite_sources=set())
        run.notes.append(f"inserted {run.result.inserted}, updated {run.result.updated}")


def sync_cams(client: HttpClient, settings: Settings, initial: bool) -> None:
    STATE.step("Importing Copernicus CAMS model estimates")
    with _Run("cams") as run:
        for sid, lat, lon, _ in _data_stations():
            with session_scope() as s:
                last = s.scalar(select(func.max(ModelEstimate.ts_utc)).where(ModelEstimate.location_id == sid, ModelEstimate.is_forecast.is_(False)))
            frames = []
            if initial or last is None:
                frames.append(openmeteo.fetch_cams(client, lat, lon, start=settings.history_start, end=date.today()))
            elif (utcnow() - last).days > 5:
                frames.append(openmeteo.fetch_cams(client, lat, lon, start=last.date(), end=date.today()))
            frames.append(openmeteo.fetch_cams(client, lat, lon, past_days=7, forecast_days=3))
            df = pd.concat(frames, ignore_index=True).drop_duplicates(["ts_utc", "pollutant"], keep="last")
            run.fetched += len(df)
            for pollutant, part in df.groupby("pollutant"):
                with session_scope() as s:
                    run.result += upsert_model_estimates(s, sid, pollutant, part.drop(columns=["pollutant"]))
        run.notes.append(f"inserted {run.result.inserted}, updated {run.result.updated}")


def has_observations() -> bool:
    with session_scope() as s:
        return bool(s.scalar(select(func.count(Observation.id)).limit(1)))


def run_sync(settings: Settings, initial: bool | None = None, after: Callable[[], None] | None = None) -> bool:
    """Run one full synchronisation. Returns False if another sync is already running."""
    if not STATE.lock.acquire(blocking=False):
        return False
    try:
        STATE.running, STATE.started_at, STATE.last_error = True, utcnow(), None
        if initial is None:
            initial = not has_observations()
        STATE.step("Initial historical import started" if initial else "Incremental update started")
        with HttpClient(timeout=settings.http_timeout_seconds, retries=settings.http_retries) as client:
            STATE.step("Synchronising station metadata")
            sync_stations(client, settings)
            sync_eea(client, settings, initial)
            sync_weather(client, settings)
            sync_cams(client, settings, initial)
        if after is not None:
            STATE.step("Running data-quality assessment and anomaly detection")
            after()
        STATE.initial_import_done = True
        STATE.step("Synchronisation finished")
        return True
    except Exception as exc:  # noqa: BLE001
        log.exception("Synchronisation failed")
        STATE.last_error = str(exc)
        STATE.step(f"Synchronisation failed: {exc}")
        return True
    finally:
        STATE.running, STATE.finished_at = False, utcnow()
        STATE.lock.release()
