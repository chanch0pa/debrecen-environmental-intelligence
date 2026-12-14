"""Anomaly queries."""
from __future__ import annotations

from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.pollutants import POLLUTANTS
from app.ml.classify import CATEGORIES, METHOD_LABELS
from app.ml.detectors import ML_MIN_Z, ROBUST_Z_THRESHOLD, THRESHOLD_QUANTILE, TRAIN_YEARS
from app.models.entities import AnalysisRun, AnomalyEvent, Station
from app.services.analysis import load_series
from app.services.common import iso, num, valid_series


def _event(e: AnomalyEvent, station_name: str | None = None, full: bool = False) -> dict:
    d = {
        "id": e.id, "station_id": e.station_id, "station_name": station_name, "pollutant": e.pollutant,
        "display": POLLUTANTS[e.pollutant].display, "unit": e.unit, "ts_start": iso(e.ts_start),
        "ts_end": iso(e.ts_end + timedelta(hours=1)), "ts_peak": iso(e.ts_peak), "n_hours": e.n_hours,
        "peak_value": num(e.peak_value), "baseline": num(e.baseline),
        "deviation": num(e.peak_value - e.baseline) if e.baseline is not None else None,
        "robust_z": num(e.robust_z, 2), "ml_percentile": num(e.ml_score, 4), "anomaly_score": num(e.anomaly_score, 3),
        "methods": e.methods, "method_labels": [METHOD_LABELS.get(m, m) for m in e.methods],
        "category": e.category, "category_label": CATEGORIES[e.category], "confidence": e.confidence,
        "confidence_points": e.confidence_points, "explanation": e.explanation,
    }
    if full:
        d.update(confidence_criteria=e.confidence_criteria, quality_context=e.quality_context, weather_context=e.weather_context)
    return d


def list_events(session: Session, station_id: str | None, pollutant: str | None, category: str | None, confidence: str | None,
                start: datetime | None, end: datetime | None, sort: str, limit: int, offset: int) -> dict:
    conds = []
    if station_id:
        conds.append(AnomalyEvent.station_id == station_id)
    if pollutant:
        conds.append(AnomalyEvent.pollutant == pollutant)
    if category:
        conds.append(AnomalyEvent.category.in_([c for c in category.split(",") if c in CATEGORIES]))
    if confidence:
        conds.append(AnomalyEvent.confidence == confidence)
    if start:
        conds.append(AnomalyEvent.ts_end >= start)
    if end:
        conds.append(AnomalyEvent.ts_start < end)
    order = {"recent": AnomalyEvent.ts_peak.desc(), "score": AnomalyEvent.anomaly_score.desc(),
             "oldest": AnomalyEvent.ts_peak.asc()}.get(sort, AnomalyEvent.ts_peak.desc())
    total = session.scalar(select(func.count(AnomalyEvent.id)).where(*conds))
    names = dict(session.execute(select(Station.id, Station.name)).all())
    rows = session.scalars(select(AnomalyEvent).where(*conds).order_by(order).limit(limit).offset(offset)).all()
    return {"total": int(total or 0), "limit": limit, "offset": offset, "items": [_event(e, names.get(e.station_id)) for e in rows]}


def detail(session: Session, event_id: int) -> dict:
    e = session.get(AnomalyEvent, event_id)
    if e is None:
        raise HTTPException(status_code=404, detail="Anomaly not found")
    st = session.get(Station, e.station_id)
    d = _event(e, st.name if st else None, full=True)
    s = valid_series(load_series(session, e.station_id, e.pollutant, "hour", e.ts_start - timedelta(hours=72), e.ts_end + timedelta(hours=49)))
    d["context_series"] = [[iso(t), num(v)] for t, v in s.items()]
    return d


def summary(session: Session, station_id: str | None) -> dict:
    conds = [AnomalyEvent.station_id == station_id] if station_id else []
    by_cat = session.execute(select(AnomalyEvent.pollutant, AnomalyEvent.category, func.count(AnomalyEvent.id))
                             .where(*conds).group_by(AnomalyEvent.pollutant, AnomalyEvent.category)).all()
    counter: dict[tuple[str, str], int] = {}
    for ts, cat in session.execute(select(AnomalyEvent.ts_peak, AnomalyEvent.category).where(*conds)):
        counter[(str(ts.year), cat)] = counter.get((str(ts.year), cat), 0) + 1
    yearly = [(y, c, n) for (y, c), n in sorted(counter.items())]
    run = session.scalars(select(AnalysisRun).where(AnalysisRun.status != "running").order_by(AnalysisRun.id.desc()).limit(1)).first()
    models = []
    if run:
        for s in run.details.get("series", []):
            if "folds" in s:
                models.append({k: s.get(k) for k in ("station_id", "pollutant", "events", "events_by_category",
                                                     "hours_by_category", "weather_coverage", "folds")})
    return {
        "categories": CATEGORIES,
        "by_pollutant": [{"pollutant": p, "display": POLLUTANTS[p].display, "category": c, "count": int(n)} for p, c, n in by_cat],
        "by_year": [{"year": y, "category": c, "count": int(n)} for y, c, n in yearly],
        "last_run": {"id": run.id, "finished_at": iso(run.finished_at), "status": run.status} if run else None,
        "models": models,
        "method": {
            "statistical": f"Robust z-score of log-concentration against the rolling 7-day median and MAD of preceding hours; flagged when z ≥ {ROBUST_Z_THRESHOLD}.",
            "machine_learning": (f"Isolation Forest and Local Outlier Factor trained walk-forward: each calendar year is scored by models fitted on "
                                 f"the {TRAIN_YEARS} preceding years of quality-checked hours only. Threshold = {THRESHOLD_QUANTILE * 100:.1f}th "
                                 f"percentile of training scores. ML-only detections must also have z ≥ {ML_MIN_Z}."),
            "fallback": "Years without enough prior clean data (< 2000 hours) use the statistical baseline only.",
            "confidence": "Count of 7 measurable criteria met (high ≥ 6, medium 4–5, low ≤ 3). Not a probability.",
            "disclaimer": "Detections are unverified statistical findings. None is a confirmed pollution event or regulatory violation.",
        },
    }
