"""Data-quality queries."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.pollutants import POLLUTANTS
from app.models.entities import QualityIssue, QualitySnapshot, Station, SyncRun
from app.quality.engine import SCORE_WEIGHTS, grade
from app.services.common import iso, num

ISSUE_LABELS = {
    "missing_data": "Missing observations",
    "invalid_flag": "Flagged invalid by provider",
    "maintenance": "Maintenance / calibration",
    "invalid_value": "Invalid value",
    "out_of_range": "Unexpected measurement range",
    "spike": "Isolated spike (sudden discontinuity)",
    "discontinuity": "Abrupt level change",
    "flatline": "Suspiciously constant readings",
    "low_variability": "Unusual sensor behaviour (stuck values)",
    "irregular_interval": "Irregular measurement interval",
    "duplicate": "Duplicate records",
    "cross_pollutant_inconsistency": "Inconsistent related measurements",
    "station_inconsistency": "Inconsistent station observations",
}


def _snap(s: QualitySnapshot) -> dict:
    return {"station_id": s.station_id, "pollutant": s.pollutant, "display": POLLUTANTS[s.pollutant].display,
            "scope": s.scope, "period_start": iso(s.period_start), "period_end": iso(s.period_end),
            "score": s.score, "grade": grade(s.score), "metrics": s.metrics}


def summary(session: Session, station_id: str | None) -> dict:
    q = select(QualitySnapshot).where(QualitySnapshot.scope.in_(["overall:hour", "overall:day", "last30d"]))
    if station_id:
        q = q.where(QualitySnapshot.station_id == station_id)
    snaps = session.scalars(q).all()
    issue_counts = session.execute(
        select(QualityIssue.issue_type, func.count(QualityIssue.id), func.sum(QualityIssue.n_points))
        .where(*( [QualityIssue.station_id == station_id] if station_id else [] ))
        .group_by(QualityIssue.issue_type)).all()
    dup = session.execute(select(func.coalesce(func.sum(SyncRun.duplicates), 0), func.coalesce(func.sum(SyncRun.conflicting_duplicates), 0))).one()
    return {
        "series": [_snap(s) for s in sorted(snaps, key=lambda s: (s.station_id, s.pollutant, s.scope))],
        "issue_counts": [{"issue_type": t, "label": ISSUE_LABELS.get(t, t), "issues": int(n), "points": int(p or 0)} for t, n, p in issue_counts],
        "ingestion_duplicates": {"exact": int(dup[0]), "conflicting": int(dup[1]),
                                 "note": "Duplicates detected in source files during ingestion (all sync runs). Only one record per timestamp is stored."},
        "score_method": {
            "weights": SCORE_WEIGHTS,
            "description": ("Score = 40·completeness + 25·validity + 15·flatline-free + 10·spike-free + 10·consistency. "
                            "Completeness = valid records / expected records; validity = valid / received records; "
                            "flatline-free = 1 − 10 × share of flatlined values; spike-free = 1 − 100 × share of spikes and abrupt "
                            "changes; consistency = 1 − 20 × share of out-of-range or inconsistent values (each floored at 0)."),
            "grades": {"good": "≥ 90", "fair": "75–90", "poor": "50–75", "critical": "< 50"},
        },
        "separation_note": ("Data-quality findings describe the measurement record. A missing value is not an environmental anomaly, "
                            "and a suspected sensor fault is not a pollution episode."),
    }


def issues(session: Session, station_id: str | None, pollutant: str | None, issue_type: str | None, severity: str | None,
           start: datetime | None, end: datetime | None, limit: int, offset: int) -> dict:
    conds = []
    if station_id:
        conds.append(QualityIssue.station_id == station_id)
    if pollutant:
        conds.append(QualityIssue.pollutant == pollutant)
    if issue_type:
        conds.append(QualityIssue.issue_type == issue_type)
    if severity:
        conds.append(QualityIssue.severity == severity)
    if start:
        conds.append(QualityIssue.ts_end >= start)
    if end:
        conds.append(QualityIssue.ts_start < end)
    total = session.scalar(select(func.count(QualityIssue.id)).where(*conds))
    rows = session.scalars(select(QualityIssue).where(*conds).order_by(QualityIssue.ts_start.desc()).limit(limit).offset(offset)).all()
    return {"total": int(total or 0), "limit": limit, "offset": offset, "items": [{
        "id": r.id, "station_id": r.station_id, "pollutant": r.pollutant, "display": POLLUTANTS[r.pollutant].display,
        "interval": r.interval, "issue_type": r.issue_type, "label": ISSUE_LABELS.get(r.issue_type, r.issue_type),
        "severity": r.severity, "ts_start": iso(r.ts_start), "ts_end": iso(r.ts_end), "n_points": r.n_points,
        "value": num(r.value), "unit": POLLUTANTS[r.pollutant].unit, "detail": r.detail} for r in rows]}


def history(session: Session, station_id: str, pollutant: str, interval: str = "hour") -> dict:
    snaps = session.scalars(select(QualitySnapshot).where(
        QualitySnapshot.station_id == station_id, QualitySnapshot.pollutant == pollutant,
        QualitySnapshot.scope == f"month:{interval}").order_by(QualitySnapshot.period_start)).all()
    return {"station_id": station_id, "pollutant": pollutant, "interval": interval, "months": [{
        "period_start": iso(s.period_start), "score": s.score, "grade": grade(s.score),
        "completeness_pct": s.metrics.get("completeness_pct"), "valid_pct": s.metrics.get("valid_pct"),
        "missing": s.metrics.get("missing"), "invalid": s.metrics.get("invalid"),
        "suspected_sensor_problems": s.metrics.get("suspected_sensor_problems"), "components": s.metrics.get("components"),
    } for s in snaps]}


def stations_with_quality(session: Session) -> list[str]:
    return [r for (r,) in session.execute(select(Station.id).where(Station.data_access != "none"))]
