"""Shared helpers for query services."""
from __future__ import annotations

from datetime import datetime, timedelta

import numpy as np
import pandas as pd
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.pollutants import POLLUTANTS
from app.core.timeutil import to_iso_z, utcnow
from app.models.entities import Observation, Station

MAX_RANGE_DAYS = {"hour": 400, "day": 366 * 15, "week": 366 * 15, "month": 366 * 15}
FRESH_HOURS = 3
RECENT_HOURS = 24


def iso(dt) -> str | None:
    if dt is None or (isinstance(dt, float) and np.isnan(dt)):
        return None
    if isinstance(dt, pd.Timestamp):
        if pd.isna(dt):
            return None
        dt = dt.to_pydatetime()
    return to_iso_z(dt)


def num(x, nd: int = 3):
    if x is None:
        return None
    try:
        f = float(x)
    except (TypeError, ValueError):
        return None
    return None if not np.isfinite(f) else round(f, nd)


def require_station(session: Session, station_id: str) -> Station:
    st = session.get(Station, station_id)
    if st is None:
        raise HTTPException(status_code=404, detail=f"Unknown station '{station_id}'")
    return st


def require_pollutant(pollutant: str) -> None:
    if pollutant not in POLLUTANTS:
        raise HTTPException(status_code=422, detail=f"Unknown pollutant '{pollutant}'")


def latest_ts(session: Session, station_id: str, pollutant: str, interval: str) -> datetime | None:
    return session.scalar(select(func.max(Observation.ts_utc)).where(
        Observation.station_id == station_id, Observation.pollutant == pollutant, Observation.interval == interval))


def resolve_range(session: Session, station_id: str, pollutant: str, interval: str, start: datetime | None, end: datetime | None,
                  default_days: int = 30, resolution: str = "hour") -> tuple[pd.Timestamp, pd.Timestamp]:
    """Default range: the last ``default_days`` up to the latest stored record. End is exclusive."""
    if end is None:
        last = latest_ts(session, station_id, pollutant, interval)
        step = timedelta(hours=1) if interval == "hour" else timedelta(days=1)
        end = (last + step) if last else utcnow()
    if start is None:
        start = end - timedelta(days=default_days)
    if start >= end:
        raise HTTPException(status_code=422, detail="start must be before end")
    if (end - start).days > MAX_RANGE_DAYS.get(resolution, 400):
        raise HTTPException(status_code=422, detail=f"Range too long for {resolution} resolution "
                                                    f"(max {MAX_RANGE_DAYS.get(resolution)} days)")
    return pd.Timestamp(start), pd.Timestamp(end)


def valid_series(df: pd.DataFrame) -> pd.Series:
    if df.empty:
        return pd.Series(dtype=float)
    d = df[df["is_valid"].astype(bool)].drop_duplicates("ts_utc").set_index("ts_utc")["value"]
    return d.astype(float)


def freshness(ts: datetime | None, interval: str = "hour", now: datetime | None = None) -> dict:
    if ts is None:
        return {"status": "none", "age_hours": None, "label": "No valid measurement available"}
    now = now or utcnow()
    end = ts + (timedelta(hours=1) if interval == "hour" else timedelta(days=1))
    age = (now - end).total_seconds() / 3600
    if interval == "hour" and age <= FRESH_HOURS:
        return {"status": "current", "age_hours": round(age, 1), "label": "Current"}
    if interval == "hour" and age <= RECENT_HOURS:
        return {"status": "recent", "age_hours": round(age, 1), "label": "Recent (not current)"}
    return {"status": "historical", "age_hours": round(age, 1), "label": "Historical - no current measurement"}
