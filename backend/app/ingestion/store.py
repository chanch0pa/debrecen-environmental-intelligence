"""Idempotent persistence of normalized records.

Rows are compared with what is already stored: new keys are inserted, changed rows updated,
unchanged rows skipped. This works identically on SQLite and PostgreSQL.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import pandas as pd
from sqlalchemy import and_, insert, select, update
from sqlalchemy.orm import Session

from app.core.timeutil import utcnow
from app.models.entities import ModelEstimate, Observation, WeatherObservation

CHUNK = 5000
VERIFIED_SOURCE = "eea_e1a"
UNVERIFIED_SOURCE = "eea_e2a"  # never replaces a verified value for the same hour


@dataclass
class UpsertResult:
    inserted: int = 0
    updated: int = 0
    unchanged: int = 0

    def __iadd__(self, other: "UpsertResult") -> "UpsertResult":
        self.inserted += other.inserted
        self.updated += other.updated
        self.unchanged += other.unchanged
        return self


def _clean(v):
    if v is None:
        return None
    if isinstance(v, float) and math.isnan(v):
        return None
    if isinstance(v, pd.Timestamp):
        return v.to_pydatetime()
    if hasattr(v, "item"):
        return v.item()
    return v


def _same(a, b) -> bool:
    a, b = _clean(a), _clean(b)
    if a is None or b is None:
        return a is None and b is None
    if isinstance(a, float) or isinstance(b, float):
        try:
            return abs(float(a) - float(b)) <= 1e-9 * max(1.0, abs(float(a)))
        except (TypeError, ValueError):
            return False
    return a == b


def _upsert(session: Session, model, df: pd.DataFrame, key_filter: dict, key_col: str, compare_cols: list[str]) -> UpsertResult:
    res = UpsertResult()
    if df.empty:
        return res
    tmin, tmax = df[key_col].min().to_pydatetime(), df[key_col].max().to_pydatetime()
    conds = [getattr(model, k) == v for k, v in key_filter.items()]
    conds += [getattr(model, key_col) >= tmin, getattr(model, key_col) <= tmax]
    cols = [model.id, getattr(model, key_col)] + [getattr(model, c) for c in compare_cols]
    existing = {row[1]: row for row in session.execute(select(*cols).where(and_(*conds)))}
    to_insert, to_update = [], []
    records = df.to_dict("records")
    for rec in records:
        rec = {k: _clean(v) for k, v in rec.items()}
        row = existing.get(rec[key_col])
        if row is None:
            to_insert.append({**key_filter, **rec})
            continue
        changed = any(not _same(row[2 + i], rec.get(c)) for i, c in enumerate(compare_cols))
        if changed:
            to_update.append({"id": row[0], **{c: rec.get(c) for c in rec if c != key_col}})
        else:
            res.unchanged += 1
    for i in range(0, len(to_insert), CHUNK):
        session.execute(insert(model), to_insert[i : i + CHUNK])
    for i in range(0, len(to_update), CHUNK):
        session.execute(update(model), to_update[i : i + CHUNK])
    res.inserted, res.updated = len(to_insert), len(to_update)
    return res


def upsert_observations(session: Session, station_id: str, pollutant: str, interval: str, df: pd.DataFrame) -> UpsertResult:
    """``df`` columns: ts_utc, value, unit, raw_value, raw_unit, validity, verification, is_valid, source.

    Verified (E1a) values are never replaced by up-to-date (E2a) values for the same hour; E1a may
    replace E2a once the provider publishes the validated year.
    """
    df = df.copy()
    if not df.empty and set(df["source"].unique()) <= {UNVERIFIED_SOURCE}:
        tmin, tmax = df["ts_utc"].min().to_pydatetime(), df["ts_utc"].max().to_pydatetime()
        protected = {
            r[0]
            for r in session.execute(
                select(Observation.ts_utc).where(
                    Observation.station_id == station_id, Observation.pollutant == pollutant,
                    Observation.interval == interval, Observation.ts_utc >= tmin, Observation.ts_utc <= tmax,
                    Observation.source == VERIFIED_SOURCE,
                )
            )
        }
        if protected:
            df = df[~df["ts_utc"].isin(protected)]
    df["ingested_at"] = utcnow()
    return _upsert(
        session,
        Observation,
        df,
        {"station_id": station_id, "pollutant": pollutant, "interval": interval},
        "ts_utc",
        ["value", "validity", "verification", "is_valid", "source"],
    )


WEATHER_COLS = [
    "temperature_c", "relative_humidity", "wind_speed_ms", "wind_direction_deg",
    "pressure_hpa", "precipitation_mm", "boundary_layer_m",
]


def upsert_weather(session: Session, location_id: str, df: pd.DataFrame, overwrite_sources: set[str] | None = None) -> UpsertResult:
    """Upsert weather rows. ``overwrite_sources``: stored sources that this batch may replace.

    Reanalysis (archive) data may replace short-range analysis data, never the reverse.
    """
    if df.empty:
        return UpsertResult()
    if overwrite_sources is not None:
        tmin, tmax = df["ts_utc"].min().to_pydatetime(), df["ts_utc"].max().to_pydatetime()
        protected = {
            r[0]
            for r in session.execute(
                select(WeatherObservation.ts_utc).where(
                    WeatherObservation.location_id == location_id,
                    WeatherObservation.ts_utc >= tmin,
                    WeatherObservation.ts_utc <= tmax,
                    WeatherObservation.source.not_in(overwrite_sources | set(df["source"].unique())),
                )
            )
        }
        if protected:
            df = df[~df["ts_utc"].isin(protected)]
    return _upsert(session, WeatherObservation, df, {"location_id": location_id}, "ts_utc", WEATHER_COLS + ["source"])


def upsert_model_estimates(session: Session, location_id: str, pollutant: str, df: pd.DataFrame) -> UpsertResult:
    df = df.copy()
    df["retrieved_at"] = utcnow()
    return _upsert(
        session,
        ModelEstimate,
        df,
        {"location_id": location_id, "pollutant": pollutant},
        "ts_utc",
        ["value", "is_forecast"],
    )
