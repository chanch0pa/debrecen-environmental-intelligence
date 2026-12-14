"""Runs the data-quality engine and the anomaly-detection pipeline for all stored series."""
from __future__ import annotations

import logging
from dataclasses import asdict
from datetime import datetime

import numpy as np
import pandas as pd
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.pollutants import POLLUTANTS
from app.core.timeutil import utcnow
from app.database.session import session_scope
from app.ml.classify import build_events, hour_category_counts
from app.ml.detectors import run_detectors
from app.ml.features import build_features
from app.models.entities import (
    AnalysisRun, AnomalyEvent, Observation, QualityIssue, QualitySnapshot, Station, WeatherObservation,
)
from app.quality.engine import FLAG_COLUMNS, assess_series

log = logging.getLogger(__name__)

COMPANION = {"no2": "nox", "pm25": "pm10"}


def load_series(session: Session, station_id: str, pollutant: str, interval: str = "hour",
                start: datetime | None = None, end: datetime | None = None) -> pd.DataFrame:
    q = select(Observation.ts_utc, Observation.value, Observation.is_valid, Observation.validity,
               Observation.verification, Observation.source).where(
        Observation.station_id == station_id, Observation.pollutant == pollutant, Observation.interval == interval)
    if start is not None:
        q = q.where(Observation.ts_utc >= start)
    if end is not None:
        q = q.where(Observation.ts_utc < end)
    rows = session.execute(q.order_by(Observation.ts_utc)).all()
    df = pd.DataFrame(rows, columns=["ts_utc", "value", "is_valid", "validity", "verification", "source"])
    if not df.empty:
        df["ts_utc"] = pd.to_datetime(df["ts_utc"])
        df["value"] = df["value"].astype(float)
    return df


def load_weather(session: Session, location_id: str, start: datetime | None = None, end: datetime | None = None) -> pd.DataFrame:
    q = select(WeatherObservation).where(WeatherObservation.location_id == location_id)
    if start is not None:
        q = q.where(WeatherObservation.ts_utc >= start)
    if end is not None:
        q = q.where(WeatherObservation.ts_utc <= end)
    rows = session.scalars(q.order_by(WeatherObservation.ts_utc)).all()
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame([{
        "ts_utc": r.ts_utc, "temperature_c": r.temperature_c, "relative_humidity": r.relative_humidity,
        "wind_speed_ms": r.wind_speed_ms, "wind_direction_deg": r.wind_direction_deg, "pressure_hpa": r.pressure_hpa,
        "precipitation_mm": r.precipitation_mm, "boundary_layer_m": r.boundary_layer_m, "source": r.source,
    } for r in rows])
    df["ts_utc"] = pd.to_datetime(df["ts_utc"])
    return df.set_index("ts_utc")


def series_catalog(session: Session) -> list[tuple[str, str, str]]:
    rows = session.execute(select(Observation.station_id, Observation.pollutant, Observation.interval).distinct()).all()
    return [tuple(r) for r in rows]


def _month_starts(start: pd.Timestamp, end: pd.Timestamp) -> list[pd.Timestamp]:
    return list(pd.date_range(start.to_period("M").to_timestamp(), end, freq="MS"))


def analyse_series(session: Session, station_id: str, pollutant: str, interval: str, run_id: int, now: datetime) -> dict:
    info = POLLUTANTS[pollutant]
    df = load_series(session, station_id, pollutant, interval)
    if df.empty:
        return {"station_id": station_id, "pollutant": pollutant, "interval": interval, "status": "no data"}
    freq = "h" if interval == "hour" else "D"
    start = df["ts_utc"].min().floor(freq)
    end = pd.Timestamp(now).floor(freq) + (pd.Timedelta(hours=1) if interval == "hour" else pd.Timedelta(days=1))
    if interval == "day":
        # Daily (reference-method) series end when the provider's reporting ends.
        end = df["ts_utc"].max() + pd.Timedelta(days=1)
    companions = {}
    if interval == "hour" and pollutant in COMPANION:
        comp = load_series(session, station_id, COMPANION[pollutant], "hour")
        if not comp.empty:
            companions[COMPANION[pollutant]] = comp

    result = assess_series(df, pollutant, start.to_pydatetime(), end.to_pydatetime(), interval, companions)

    session.execute(delete(QualityIssue).where(QualityIssue.station_id == station_id, QualityIssue.pollutant == pollutant,
                                               QualityIssue.interval == interval))
    scopes = [f"overall:{interval}", f"month:{interval}"] + (["last30d"] if interval == "hour" else [])
    session.execute(delete(QualitySnapshot).where(QualitySnapshot.station_id == station_id, QualitySnapshot.pollutant == pollutant,
                                                  QualitySnapshot.scope.in_(scopes)))
    if interval == "hour":
        session.execute(delete(AnomalyEvent).where(AnomalyEvent.station_id == station_id, AnomalyEvent.pollutant == pollutant))
    session.add_all(QualityIssue(station_id=station_id, pollutant=pollutant, interval=interval, issue_type=i.issue_type,
                                 severity=i.severity, ts_start=i.ts_start, ts_end=i.ts_end, n_points=i.n_points, value=i.value,
                                 detail=i.detail, run_id=run_id)
                    for i in result.issues)
    snapshots = [QualitySnapshot(station_id=station_id, pollutant=pollutant, scope=f"overall:{interval}", period_start=start.to_pydatetime(),
                                 period_end=end.to_pydatetime(), metrics={**result.metrics, "components": result.components},
                                 score=result.score, run_id=run_id)]
    last30_start = max(start, end - pd.Timedelta(days=30))
    if interval == "hour":
        r30 = assess_series(df, pollutant, last30_start.to_pydatetime(), end.to_pydatetime(), interval, companions)
        snapshots.append(QualitySnapshot(station_id=station_id, pollutant=pollutant, scope="last30d", period_start=last30_start.to_pydatetime(),
                                         period_end=end.to_pydatetime(), metrics={**r30.metrics, "components": r30.components},
                                         score=r30.score, run_id=run_id))
    for ms in _month_starts(start, end - pd.Timedelta(seconds=1)):
        me = min(ms + pd.offsets.MonthBegin(1), end)
        ms_eff = max(ms, start)
        if me <= ms_eff:
            continue
        rm = assess_series(df, pollutant, ms_eff.to_pydatetime(), me.to_pydatetime(), interval, companions)
        snapshots.append(QualitySnapshot(station_id=station_id, pollutant=pollutant, scope=f"month:{interval}",
                                         period_start=ms_eff.to_pydatetime(), period_end=me.to_pydatetime(),
                                         metrics={**rm.metrics, "components": rm.components}, score=rm.score, run_id=run_id))
    session.add_all(snapshots)

    summary = {"station_id": station_id, "pollutant": pollutant, "interval": interval, "quality_score": result.score,
               "quality_grade": result.metrics["grade"], "issues": len(result.issues)}
    if interval != "hour" or not info.primary:
        summary["anomaly_detection"] = "not applied (" + ("daily series" if interval != "hour" else "auxiliary pollutant") + ")"
        return summary

    grid_df = df.drop_duplicates("ts_utc").set_index("ts_utc").reindex(result.flags.index)
    values = grid_df["value"].where(grid_df["is_valid"].fillna(False).astype(bool))
    weather = load_weather(session, station_id, start.to_pydatetime(), end.to_pydatetime())
    feats = build_features(values, weather, min_abs_step=info.min_spike_delta / 8)
    sensor_cols = [c for c in FLAG_COLUMNS if c not in ("missing",)]
    clean = values.notna() & ~result.flags[sensor_cols].any(axis=1)
    detection = run_detectors(feats, clean)
    events = build_events(feats, detection.scores, result.flags, pollutant, verification=grid_df["verification"])
    session.add_all(AnomalyEvent(
        station_id=station_id, pollutant=pollutant, ts_start=e.ts_start.to_pydatetime(), ts_end=e.ts_end.to_pydatetime(),
        ts_peak=e.ts_peak.to_pydatetime(), n_hours=e.n_hours, peak_value=e.peak_value, unit=info.unit, baseline=e.baseline,
        robust_z=e.robust_z, ml_score=e.ml_score, anomaly_score=e.anomaly_score, methods=e.methods, category=e.category,
        confidence=e.confidence, confidence_points=e.confidence_points, confidence_criteria=e.confidence_criteria,
        quality_context=e.quality_context, weather_context=e.weather_context, explanation=e.explanation, run_id=run_id,
    ) for e in events)
    summary.update({
        "events": len(events),
        "events_by_category": {c: sum(1 for e in events if e.category == c) for c in "ABCD"},
        "hours_by_category": hour_category_counts(result.flags, events),
        "weather_coverage": round(float(feats["temperature_c"].notna()[values.notna()].mean()), 3) if values.notna().any() else 0.0,
        "folds": [asdict(f) for f in detection.folds],
    })
    return summary


def run_analysis() -> dict:
    with session_scope() as s:
        run = AnalysisRun(started_at=utcnow(), status="running")
        s.add(run)
        s.flush()
        run_id = run.id
    now = utcnow()
    details: dict = {"series": []}
    status, message = "success", None
    try:
        with session_scope() as s:
            data_stations = set(s.scalars(select(Station.id).where(Station.data_access.in_(["eea", "demo"]))).all())
            catalog = [c for c in series_catalog(s) if c[0] in data_stations]
        for station_id, pollutant, interval in sorted(catalog):
            try:
                with session_scope() as s:
                    details["series"].append(analyse_series(s, station_id, pollutant, interval, run_id, now))
            except Exception as exc:  # noqa: BLE001
                log.exception("Analysis failed for %s/%s/%s", station_id, pollutant, interval)
                details["series"].append({"station_id": station_id, "pollutant": pollutant, "interval": interval, "status": f"failed: {exc}"})
                status = "partial"
    except Exception as exc:  # noqa: BLE001
        log.exception("Analysis run failed")
        status, message = "failed", str(exc)
    with session_scope() as s:
        run = s.get(AnalysisRun, run_id)
        run.finished_at, run.status, run.details, run.message = utcnow(), status, _jsonable(details), message
    log.info("Analysis run %s finished: %s", run_id, status)
    return details


def _jsonable(obj):
    if isinstance(obj, dict):
        return {k: _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_jsonable(v) for v in obj]
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating,)):
        return None if np.isnan(obj) else float(obj)
    if isinstance(obj, float) and np.isnan(obj):
        return None
    return obj
