"""Environmental overview (dashboard) and map payloads."""
from __future__ import annotations

from datetime import date, datetime, timedelta

import pandas as pd
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.pollutants import EAQI_LABELS, POLLUTANTS, PRIMARY_POLLUTANTS, eaqi_band
from app.core.timeutil import LOCAL_TZ, utcnow
from app.models.entities import AnomalyEvent, Observation, SourceStatus, Station, SyncRun
from app.services.analysis import load_series
from app.services.catalog import latest_reading, list_stations, quality_overall
from app.services.common import iso, num, valid_series


def _recent_changes(session: Session, station_id: str, pollutants: list[str]) -> list[dict]:
    out = []
    for p in pollutants:
        last = session.scalar(select(func.max(Observation.ts_utc)).where(
            Observation.station_id == station_id, Observation.pollutant == p, Observation.interval == "hour"))
        if last is None:
            continue
        df = load_series(session, station_id, p, "hour", last - timedelta(days=8), last + timedelta(hours=1))
        s = valid_series(df)
        recent = s[s.index > last - timedelta(hours=24)]
        prior = s[(s.index <= last - timedelta(hours=24)) & (s.index > last - timedelta(days=8))]
        if len(recent) < 18 or len(prior) < 120:
            out.append({"pollutant": p, "display": POLLUTANTS[p].display, "unit": POLLUTANTS[p].unit, "available": False,
                        "note": "insufficient valid data for comparison"})
            continue
        change = (recent.mean() - prior.mean()) / prior.mean() * 100 if prior.mean() > 0 else None
        out.append({"pollutant": p, "display": POLLUTANTS[p].display, "unit": POLLUTANTS[p].unit, "available": True,
                    "mean_24h": num(recent.mean(), 2), "mean_prev_7d": num(prior.mean(), 2), "change_pct": num(change, 1),
                    "period_end": iso(last + timedelta(hours=1)),
                    "spark": [[iso(t), num(v, 2)] for t, v in s[s.index > last - timedelta(days=7)].resample("3h").mean().items()]})
    return out


def overview(session: Session) -> dict:
    stations = list_stations(session)
    data_stations = [s for s in stations if s["data_access"] in ("eea", "demo")]
    cards = []
    primary_station = None
    for p in PRIMARY_POLLUTANTS:
        best = None
        for st in data_stations:
            r = next((x for x in st["latest"] if x["pollutant"] == p), None)
            if r and r["available"] and (best is None or (r["ts_utc"] or "") > (best["ts_utc"] or "")):
                best = r
        if best is None:
            info = POLLUTANTS[p]
            best = {"pollutant": p, "display": info.display, "unit": info.unit, "available": False, "station_name": None,
                    "freshness": {"status": "none", "age_hours": None, "label": "No valid measurement available"},
                    "message": "No valid measurement for this pollutant is available from the integrated sources."}
        cards.append(best)
    if data_stations:
        primary_station = data_stations[0]
    current = [c for c in cards if c.get("available") and c["freshness"]["status"] == "current" and c.get("eaqi")]
    worst = max(current, key=lambda c: c["eaqi"]["index"]) if current else None
    since = utcnow() - timedelta(days=30)
    anomaly_counts = dict(session.execute(select(AnomalyEvent.category, func.count(AnomalyEvent.id))
                                          .where(AnomalyEvent.ts_start >= since).group_by(AnomalyEvent.category)).all())
    recent_anomalies = session.scalars(select(AnomalyEvent).where(AnomalyEvent.category.in_(["A", "B"]))
                                       .order_by(AnomalyEvent.ts_peak.desc()).limit(6)).all()
    sources = session.scalars(select(SourceStatus)).all()
    last_success = max((s.last_success for s in sources if s.last_success), default=None)
    completeness = []
    if primary_station:
        for p in primary_station["pollutants_available"]:
            snap = quality_overall(session, primary_station["id"], p, scope="last30d")
            if snap:
                completeness.append({"pollutant": p, "display": POLLUTANTS[p].display,
                                     "completeness_pct": snap.metrics.get("completeness_pct"),
                                     "valid_pct": snap.metrics.get("valid_pct"), "score": snap.score,
                                     "grade": snap.metrics.get("grade")})
    return {
        "generated_at": iso(utcnow()),
        "air_quality": {
            "basis": "Worst EAQI band among pollutants with a current (≤ 3 h old) valid measurement",
            "band": worst["eaqi"] if worst else None,
            "driver": worst["display"] if worst else None,
            "pollutants_considered": [c["display"] for c in current],
            "note": None if worst else "No current measurement is available to derive an index.",
        },
        "cards": cards,
        "stations": {
            "total": len(stations),
            "with_data": len(data_stations),
            "without_access": len([s for s in stations if s["data_access"] == "none"]),
        },
        "recent_changes": _recent_changes(session, primary_station["id"], primary_station["pollutants_available"]) if primary_station else [],
        "anomalies_30d": {k: int(anomaly_counts.get(k, 0)) for k in "ABCD"},
        "recent_anomalies": [{"id": a.id, "pollutant": a.pollutant, "display": POLLUTANTS[a.pollutant].display,
                              "category": a.category, "ts_peak": iso(a.ts_peak), "peak_value": num(a.peak_value), "unit": a.unit,
                              "confidence": a.confidence, "station_id": a.station_id} for a in recent_anomalies],
        "completeness_30d": completeness,
        "last_successful_sync": iso(last_success),
        "sources": [{"source": s.source, "name": s.name, "status": s.status, "last_success": iso(s.last_success),
                     "last_attempt": iso(s.last_attempt), "message": s.message} for s in sources],
        "eaqi_labels": EAQI_LABELS,
    }


def map_payload(session: Session, pollutant: str, day: date | None) -> dict:
    """Station markers with the daily mean (local day) of ``pollutant`` on ``day``, or latest values."""
    stations = list_stations(session)
    info = POLLUTANTS[pollutant]
    out = []
    for st in stations:
        entry = {k: st[k] for k in ("id", "name", "network", "station_type", "latitude", "longitude", "data_access",
                                    "pollutants_listed", "notes", "coordinate_source", "eea_station_code",
                                    "completeness_30d", "quality_score_30d", "last_observation", "is_demo")}
        entry["measures_pollutant"] = pollutant in (st.get("pollutants_available") or [])
        entry["value"], entry["value_kind"], entry["coverage"], entry["eaqi"] = None, None, None, None
        if st["data_access"] != "none" and entry["measures_pollutant"]:
            if day is None:
                r = next((x for x in st["latest"] if x["pollutant"] == pollutant), None)
                if r and r.get("available"):
                    entry.update(value=r["value"], value_kind=f"latest {r['interval']}ly value", ts_utc=r["ts_utc"],
                                 freshness=r["freshness"], eaqi=r.get("eaqi"))
            else:
                start = pd.Timestamp(datetime.combine(day, datetime.min.time()), tz=LOCAL_TZ).tz_convert("UTC").tz_localize(None)
                end = start + pd.Timedelta(days=1)
                df = load_series(session, st["id"], pollutant, "hour", start.to_pydatetime(), end.to_pydatetime())
                s = valid_series(df)
                kind = "daily mean of hourly values"
                if s.empty:
                    ddf = load_series(session, st["id"], pollutant, "day", datetime.combine(day, datetime.min.time()),
                                      datetime.combine(day + timedelta(days=1), datetime.min.time()))
                    s = valid_series(ddf)
                    kind = "daily mean (reference method)"
                    cov = 1.0 if len(s) else 0.0
                else:
                    cov = len(s) / 24
                if len(s) and cov >= 0.75:
                    v = float(s.mean())
                    entry.update(value=num(v, 2), value_kind=kind, coverage=num(cov, 2),
                                 eaqi=eaqi_band(pollutant, v) if info.status_averaging == "24h" else None)
                else:
                    entry.update(coverage=num(cov, 2), value_kind="insufficient data (< 75 % coverage)")
        out.append(entry)
    n_with = sum(1 for e in out if e["value"] is not None)
    return {
        "pollutant": pollutant, "display": info.display, "unit": info.unit, "date": day.isoformat() if day else None,
        "stations": out,
        "interpolation": {
            "available": n_with >= 4,
            "reason": None if n_with >= 4 else
            f"Spatial interpolation is not shown: only {n_with} station(s) with valid data for this pollutant. "
            "At least 4 stations are needed to avoid a misleading concentration surface.",
        },
    }
