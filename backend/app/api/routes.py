"""HTTP API. Route handlers validate input and delegate to the service layer."""
from __future__ import annotations

from datetime import date, datetime
from enum import Enum
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.pollutants import POLLUTANTS, references_payload
from app.core.timeutil import ensure_naive_utc, to_iso_z, utcnow
from app.database.session import get_db
from app.ingestion.pipeline import SOURCES, STATE
from app.models.entities import AnalysisRun, Observation, SourceStatus, SyncRun
from app.services import anomalies as anomaly_svc
from app.services import catalog, compare as compare_svc, history, overview as overview_svc
from app.services import quality as quality_svc, reports, weather as weather_svc
from app.services.common import require_station

router = APIRouter(prefix="/api")
DB = Annotated[Session, Depends(get_db)]


class Interval(str, Enum):
    hour = "hour"
    day = "day"


class Resolution(str, Enum):
    hour = "hour"
    day = "day"
    week = "week"
    month = "month"


class Season(str, Enum):
    winter = "winter"
    spring = "spring"
    summer = "summer"
    autumn = "autumn"


class Precip(str, Enum):
    dry = "dry"
    wet = "wet"


class CsvKind(str, Enum):
    summary = "summary"
    observations = "observations"
    anomalies = "anomalies"
    quality = "quality"


PollutantQ = Annotated[str, Query(pattern="^(pm25|pm10|no2|o3|so2|co|nox)$")]
StationQ = Annotated[str, Query(min_length=2, max_length=32, pattern=r"^[A-Za-z0-9\-]+$")]


def _dt(v: datetime | None) -> datetime | None:
    return ensure_naive_utc(v) if v else None


def _ids(raw: str, max_n: int = 6) -> list[str]:
    ids = [s.strip() for s in raw.split(",") if s.strip()]
    if not ids or len(ids) > max_n:
        raise HTTPException(status_code=422, detail=f"Provide 1-{max_n} comma-separated station ids")
    return ids


# --------------------------------------------------------------------------- system
@router.get("/health")
def health() -> dict:
    return {"status": "ok", "time": to_iso_z(utcnow())}


@router.get("/system/status")
def system_status(db: DB) -> dict:
    settings = get_settings()
    n_obs = db.scalar(select(func.count(Observation.id))) or 0
    n_demo = db.scalar(select(func.count(Observation.id)).where(Observation.source == "synthetic-demo")) or 0
    last_run = db.scalars(select(AnalysisRun).order_by(AnalysisRun.id.desc()).limit(1)).first()
    return {
        "demo_mode": settings.demo_mode,
        "observations": int(n_obs),
        "synthetic_observations": int(n_demo),
        "sync": {"running": STATE.running, "phase": STATE.phase, "started_at": to_iso_z(STATE.started_at),
                 "finished_at": to_iso_z(STATE.finished_at), "last_error": STATE.last_error,
                 "initial_import_done": STATE.initial_import_done or n_obs > 0, "log": STATE.log[-12:]},
        "auto_sync": settings.auto_sync and not settings.demo_mode,
        "sync_interval_minutes": settings.sync_interval_minutes,
        "history_start": settings.history_start.isoformat(),
        "last_analysis": {"id": last_run.id, "status": last_run.status, "finished_at": to_iso_z(last_run.finished_at)} if last_run else None,
    }


@router.post("/system/sync", status_code=202)
def trigger_sync(request: Request) -> dict:
    settings = get_settings()
    if settings.demo_mode:
        raise HTTPException(status_code=409, detail="Synchronisation is disabled in demo mode")
    scheduler = getattr(request.app.state, "scheduler", None)
    if scheduler is None:
        raise HTTPException(status_code=409, detail="Automatic synchronisation is disabled (DEI_AUTO_SYNC=false)")
    if not scheduler.trigger():
        raise HTTPException(status_code=409, detail="A synchronisation is already running")
    return {"status": "accepted"}


@router.get("/sources")
def sources(db: DB, limit: Annotated[int, Query(ge=1, le=200)] = 30) -> dict:
    statuses = {s.source: s for s in db.scalars(select(SourceStatus)).all()}
    runs = db.scalars(select(SyncRun).order_by(SyncRun.id.desc()).limit(limit)).all()
    return {
        "sources": [{"source": k, "name": statuses[k].name if k in statuses else v,
                     "status": statuses[k].status if k in statuses else "not yet synchronised",
                     "last_attempt": to_iso_z(statuses[k].last_attempt) if k in statuses else None,
                     "last_success": to_iso_z(statuses[k].last_success) if k in statuses else None,
                     "message": statuses[k].message if k in statuses else None} for k, v in SOURCES.items()],
        "runs": [{"id": r.id, "source": r.source, "status": r.status, "started_at": to_iso_z(r.started_at),
                  "finished_at": to_iso_z(r.finished_at), "fetched": r.fetched, "inserted": r.inserted, "updated": r.updated,
                  "duplicates": r.duplicates, "conflicting_duplicates": r.conflicting_duplicates, "invalid": r.invalid,
                  "message": r.message} for r in runs],
    }


@router.get("/references")
def references() -> dict:
    return {"pollutants": references_payload(),
            "eaqi_note": "EEA European Air Quality Index bands (2017-2023 definition): NO2, O3, SO2 on hourly values; PM on 24-hour running means.",
            "units": {k: v.unit for k, v in POLLUTANTS.items()}}


# --------------------------------------------------------------------------- stations & overview
@router.get("/stations")
def stations(db: DB) -> list[dict]:
    return catalog.list_stations(db)


@router.get("/stations/{station_id}")
def station(db: DB, station_id: str) -> dict:
    return catalog.station_payload(db, require_station(db, station_id))


@router.get("/series")
def series(db: DB) -> list[dict]:
    return catalog.available_series(db)


@router.get("/overview")
def overview(db: DB) -> dict:
    return overview_svc.overview(db)


@router.get("/map")
def map_view(db: DB, pollutant: PollutantQ = "no2", day: date | None = None) -> dict:
    return overview_svc.map_payload(db, pollutant, day)


# --------------------------------------------------------------------------- history
@router.get("/history/timeseries")
def timeseries(db: DB, station: StationQ, pollutant: PollutantQ, interval: Interval = Interval.hour,
               resolution: Resolution = Resolution.hour, start: datetime | None = None, end: datetime | None = None) -> dict:
    return history.timeseries(db, station, pollutant, interval.value, resolution.value, _dt(start), _dt(end))


@router.get("/history/summary")
def history_summary(db: DB, station: StationQ, pollutant: PollutantQ, interval: Interval = Interval.hour,
                    start: datetime | None = None, end: datetime | None = None) -> dict:
    return history.summary(db, station, pollutant, interval.value, _dt(start), _dt(end))


@router.get("/history/profiles")
def history_profiles(db: DB, station: StationQ, pollutant: PollutantQ, start: datetime | None = None, end: datetime | None = None) -> dict:
    return history.profiles(db, station, pollutant, _dt(start), _dt(end))


@router.get("/history/episodes")
def history_episodes(db: DB, station: StationQ, pollutant: PollutantQ, interval: Interval = Interval.hour,
                     start: datetime | None = None, end: datetime | None = None,
                     threshold: Annotated[float | None, Query(gt=0, le=5000)] = None) -> dict:
    return history.episodes(db, station, pollutant, interval.value, _dt(start), _dt(end), threshold)


@router.get("/history/compare-periods")
def history_compare_periods(db: DB, station: StationQ, pollutant: PollutantQ, a_start: datetime, a_end: datetime,
                            b_start: datetime, b_end: datetime, interval: Interval = Interval.hour) -> dict:
    return history.compare_periods(db, station, pollutant, interval.value, _dt(a_start), _dt(a_end), _dt(b_start), _dt(b_end))


# --------------------------------------------------------------------------- weather
@router.get("/weather/relationships")
def weather_relationships(db: DB, station: StationQ, pollutant: PollutantQ, start: datetime | None = None, end: datetime | None = None,
                          season: Season | None = None, wind_min: Annotated[float | None, Query(ge=0, le=60)] = None,
                          wind_max: Annotated[float | None, Query(ge=0, le=60)] = None, precipitation: Precip | None = None,
                          sector: Annotated[str | None, Query(pattern="^(N|NNE|NE|ENE|E|ESE|SE|SSE|S|SSW|SW|WSW|W|WNW|NW|NNW)$")] = None) -> dict:
    return weather_svc.relationships(db, station, pollutant, _dt(start), _dt(end), season.value if season else None,
                                     wind_min, wind_max, precipitation.value if precipitation else None, sector)


@router.get("/weather/matrix")
def weather_matrix(db: DB, station: StationQ, start: datetime | None = None, end: datetime | None = None, season: Season | None = None) -> dict:
    return weather_svc.matrix(db, station, _dt(start), _dt(end), season.value if season else None)


# --------------------------------------------------------------------------- quality
@router.get("/quality/summary")
def quality_summary(db: DB, station: StationQ | None = None) -> dict:
    return quality_svc.summary(db, station)


@router.get("/quality/issues")
def quality_issues(db: DB, station: StationQ | None = None, pollutant: PollutantQ | None = None,
                   issue_type: Annotated[str | None, Query(pattern="^[a-z_]+$")] = None,
                   severity: Annotated[str | None, Query(pattern="^(low|medium|high)$")] = None,
                   start: datetime | None = None, end: datetime | None = None,
                   limit: Annotated[int, Query(ge=1, le=500)] = 50, offset: Annotated[int, Query(ge=0)] = 0) -> dict:
    return quality_svc.issues(db, station, pollutant, issue_type, severity, _dt(start), _dt(end), limit, offset)


@router.get("/quality/history")
def quality_history(db: DB, station: StationQ, pollutant: PollutantQ, interval: Interval = Interval.hour) -> dict:
    return quality_svc.history(db, station, pollutant, interval.value)


# --------------------------------------------------------------------------- anomalies
@router.get("/anomalies")
def anomalies(db: DB, station: StationQ | None = None, pollutant: PollutantQ | None = None,
              category: Annotated[str | None, Query(pattern="^[A-E](,[A-E])*$")] = None,
              confidence: Annotated[str | None, Query(pattern="^(low|medium|high)$")] = None,
              start: datetime | None = None, end: datetime | None = None,
              sort: Annotated[str, Query(pattern="^(recent|score|oldest)$")] = "recent",
              limit: Annotated[int, Query(ge=1, le=500)] = 50, offset: Annotated[int, Query(ge=0)] = 0) -> dict:
    return anomaly_svc.list_events(db, station, pollutant, category, confidence, _dt(start), _dt(end), sort, limit, offset)


@router.get("/anomalies/summary")
def anomalies_summary(db: DB, station: StationQ | None = None) -> dict:
    return anomaly_svc.summary(db, station)


@router.get("/anomalies/{event_id}")
def anomaly_detail(db: DB, event_id: int) -> dict:
    return anomaly_svc.detail(db, event_id)


# --------------------------------------------------------------------------- comparison
@router.get("/compare")
def compare(db: DB, stations: Annotated[str, Query(max_length=200)], pollutant: PollutantQ,
            start: datetime | None = None, end: datetime | None = None, resolution: Resolution = Resolution.day,
            include_model: bool = True) -> dict:
    return compare_svc.compare(db, _ids(stations), pollutant, _dt(start), _dt(end), resolution.value, include_model)


# --------------------------------------------------------------------------- reports
def _report_args(stations: str, pollutants: str | None, start: datetime, end: datetime):
    pols = [p for p in (pollutants or "").split(",") if p]
    bad = [p for p in pols if p not in POLLUTANTS]
    if bad:
        raise HTTPException(status_code=422, detail=f"Unknown pollutant(s): {', '.join(bad)}")
    return _ids(stations), pols, _dt(start), _dt(end)


@router.get("/reports/data")
def report_data(db: DB, stations: Annotated[str, Query(max_length=200)], start: datetime, end: datetime, pollutants: str | None = None) -> dict:
    ids, pols, s, e = _report_args(stations, pollutants, start, end)
    data = reports.build_report_data(db, ids, pols, s, e)
    data["monthly"] = {k: {"label": v["label"], "points": [[to_iso_z(t.to_pydatetime()), None if v_ != v_ else round(v_, 3)]
                                                           for t, v_ in v["points"]]} for k, v in data["monthly"].items()}
    return data


@router.get("/reports/csv")
def report_csv(db: DB, stations: Annotated[str, Query(max_length=200)], start: datetime, end: datetime,
               kind: CsvKind = CsvKind.summary, pollutants: str | None = None) -> Response:
    ids, pols, s, e = _report_args(stations, pollutants, start, end)
    body = reports.csv_export(db, kind.value, ids, pols, s, e)
    fname = f"debrecen-{kind.value}-{s:%Y%m%d}-{e:%Y%m%d}.csv"
    return Response(content=body.encode("utf-8-sig"), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{fname}"'})


@router.get("/reports/pdf")
def report_pdf(db: DB, stations: Annotated[str, Query(max_length=200)], start: datetime, end: datetime, pollutants: str | None = None) -> Response:
    ids, pols, s, e = _report_args(stations, pollutants, start, end)
    pdf = reports.pdf_report(db, ids, pols, s, e)
    fname = f"debrecen-air-quality-report-{s:%Y%m%d}-{e:%Y%m%d}.pdf"
    return Response(content=pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{fname}"'})
