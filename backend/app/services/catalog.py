"""Stations, available series and latest observations."""
from __future__ import annotations

from datetime import timedelta

import pandas as pd
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.analytics.aggregation import rolling_mean_latest
from app.core.pollutants import POLLUTANTS, PRIMARY_POLLUTANTS, eaqi_band
from app.models.entities import Observation, QualitySnapshot, Station
from app.services.analysis import load_series
from app.services.common import freshness, iso, num, valid_series


def available_series(session: Session) -> list[dict]:
    rows = session.execute(
        select(Observation.station_id, Observation.pollutant, Observation.interval,
               func.min(Observation.ts_utc), func.max(Observation.ts_utc), func.count(Observation.id),
               func.sum(case((Observation.is_valid.is_(True), 1), else_=0)))
        .group_by(Observation.station_id, Observation.pollutant, Observation.interval)
    ).all()
    out = []
    for sid, pol, interval, tmin, tmax, n, nvalid in rows:
        info = POLLUTANTS[pol]
        out.append({
            "station_id": sid, "pollutant": pol, "display": info.display, "unit": info.unit, "interval": interval,
            "primary": info.primary, "start": iso(tmin), "end": iso(tmax), "records": int(n), "valid_records": int(nvalid or 0),
            "method_note": "Daily reference-method values (verified)" if interval == "day" else "Hourly automatic measurements",
        })
    return sorted(out, key=lambda r: (r["station_id"], r["pollutant"], r["interval"]))


def latest_valid(session: Session, station_id: str, pollutant: str, interval: str = "hour"):
    return session.execute(
        select(Observation).where(Observation.station_id == station_id, Observation.pollutant == pollutant,
                                  Observation.interval == interval, Observation.is_valid.is_(True))
        .order_by(Observation.ts_utc.desc()).limit(1)
    ).scalar_one_or_none()


def latest_reading(session: Session, station: Station, pollutant: str) -> dict:
    """Latest valid observation for a pollutant plus status vs. reference/EAQI bands."""
    info = POLLUTANTS[pollutant]
    obs = latest_valid(session, station.id, pollutant, "hour")
    interval = "hour"
    if obs is None:
        obs = latest_valid(session, station.id, pollutant, "day")
        interval = "day"
    if obs is None:
        return {"pollutant": pollutant, "display": info.display, "unit": info.unit, "available": False,
                "station_id": station.id, "station_name": station.name,
                "freshness": freshness(None), "message": "No valid measurement available for this pollutant."}
    fr = freshness(obs.ts_utc, interval)
    status_value, status_basis = obs.value, "hourly value" if interval == "hour" else "daily mean (reference method)"
    if interval == "hour" and info.status_averaging == "24h":
        df = load_series(session, station.id, pollutant, "hour", obs.ts_utc - timedelta(hours=24), obs.ts_utc + timedelta(hours=1))
        rm = rolling_mean_latest(valid_series(df), 24, pd.Timestamp(obs.ts_utc))
        status_value, status_basis = (rm, "24-hour running mean") if rm is not None else (None, "insufficient data for 24-hour mean")
    refs = []
    for r in info.references:
        comparable = (r.averaging == "1h" and interval == "hour") or (r.averaging == "24h" and status_basis.startswith(("24-hour", "daily")))
        refs.append({**r.__dict__, "comparable": comparable,
                     "ratio": num(status_value / r.value, 3) if comparable and status_value is not None else None})
    return {
        "pollutant": pollutant, "display": info.display, "unit": info.unit, "available": True,
        "station_id": station.id, "station_name": station.name,
        "value": num(obs.value), "interval": interval, "ts_utc": iso(obs.ts_utc),
        "ts_end_utc": iso(obs.ts_utc + (timedelta(hours=1) if interval == "hour" else timedelta(days=1))),
        "source": obs.source, "verified": obs.verification == 1, "freshness": fr,
        "status_value": num(status_value), "status_basis": status_basis,
        "eaqi": eaqi_band(pollutant, status_value) if fr["status"] != "historical" else None,
        "references": refs,
    }


def quality_overall(session: Session, station_id: str, pollutant: str, interval: str = "hour", scope: str | None = None) -> QualitySnapshot | None:
    scope = scope or f"overall:{interval}"
    return session.execute(select(QualitySnapshot).where(
        QualitySnapshot.station_id == station_id, QualitySnapshot.pollutant == pollutant, QualitySnapshot.scope == scope)
        .order_by(QualitySnapshot.id.desc()).limit(1)).scalar_one_or_none()


def station_payload(session: Session, st: Station, include_latest: bool = True) -> dict:
    d = {
        "id": st.id, "name": st.name, "network": st.network, "station_type": st.station_type,
        "latitude": st.latitude, "longitude": st.longitude, "coordinate_source": st.coordinate_source,
        "eea_station_code": st.eea_station_code, "olm_station_id": st.olm_station_id, "data_access": st.data_access,
        "pollutants_listed": st.pollutants_listed, "notes": st.notes, "is_demo": st.is_demo,
    }
    if not include_latest or st.data_access == "none":
        d.update(latest=[], pollutants_available=[], completeness_30d=None, quality_score_30d=None, last_observation=None)
        return d
    pols = sorted({p for (p,) in session.execute(select(Observation.pollutant).where(Observation.station_id == st.id).distinct())})
    latest = [latest_reading(session, st, p) for p in PRIMARY_POLLUTANTS if p in pols]
    scores = [quality_overall(session, st.id, p, scope="last30d") for p in pols]
    scores = [s for s in scores if s is not None]
    last_ts = session.scalar(select(func.max(Observation.ts_utc)).where(Observation.station_id == st.id, Observation.interval == "hour"))
    d.update(
        pollutants_available=[p for p in pols if POLLUTANTS[p].primary],
        latest=latest,
        completeness_30d=num(sum(s.metrics.get("completeness_pct") or 0 for s in scores) / len(scores), 1) if scores else None,
        quality_score_30d=num(sum(s.score or 0 for s in scores) / len(scores), 1) if scores else None,
        last_observation=iso(last_ts),
        last_observation_freshness=freshness(last_ts),
    )
    return d


def list_stations(session: Session) -> list[dict]:
    stations = session.scalars(select(Station).order_by(Station.data_access.desc(), Station.name)).all()
    return [station_payload(session, s) for s in stations]

