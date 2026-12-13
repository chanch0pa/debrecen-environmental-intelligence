"""Temporal aggregation with explicit data-coverage rules.

* Aggregation is always done per station, per pollutant and per averaging interval; series
  with different units, methods or stations are never averaged together.
* Calendar periods (day, week, month) use local time (Europe/Budapest) for hourly data.
* A period value is reported only when at least 75 % of the expected records are valid
  (EU data-capture convention); otherwise the value is null and the coverage is reported.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from app.core.timeutil import LOCAL_TZ

MIN_COVERAGE = 0.75
RESOLUTIONS = ("hour", "day", "week", "month")
PROFILES = ("diurnal", "weekday", "monthly")


def _local_index(idx: pd.DatetimeIndex) -> pd.DatetimeIndex:
    return idx.tz_localize("UTC").tz_convert(LOCAL_TZ)


def aggregate(series: pd.Series, interval: str, resolution: str, start: pd.Timestamp, end: pd.Timestamp,
              min_coverage: float = MIN_COVERAGE) -> pd.DataFrame:
    """``series``: valid values indexed by naive-UTC interval start (NaN or absent = not valid).

    Returns columns: ts_utc (period start, naive UTC), value, n_valid, n_expected, coverage.
    """
    if resolution not in RESOLUTIONS:
        raise ValueError(f"unsupported resolution {resolution}")
    if interval == "day" and resolution == "hour":
        raise ValueError("hourly resolution is not available for a daily series")
    freq_native = "h" if interval == "hour" else "D"
    grid = pd.date_range(start.floor(freq_native), end, freq=freq_native, inclusive="left")
    s = series.reindex(grid)
    if resolution == "hour" or (resolution == "day" and interval == "day"):
        return pd.DataFrame({"ts_utc": grid, "value": s.to_numpy(), "n_valid": s.notna().astype(int).to_numpy(),
                             "n_expected": 1, "coverage": s.notna().astype(float).to_numpy()})
    if interval == "hour":
        local = _local_index(grid)
        rule = {"day": "D", "week": "W-MON", "month": "MS"}[resolution]
        frame = pd.DataFrame({"v": s.to_numpy()}, index=local)
        if resolution == "week":
            keys = local.normalize() - pd.to_timedelta(local.dayofweek, unit="D")
            grouped = frame.groupby(keys)
        else:
            grouped = frame.resample(rule)
    else:  # daily series -> week / month
        frame = pd.DataFrame({"v": s.to_numpy()}, index=grid)
        if resolution == "week":
            keys = grid.normalize() - pd.to_timedelta(grid.dayofweek, unit="D")
            grouped = frame.groupby(keys)
        else:
            grouped = frame.resample("MS")
    agg = grouped["v"].agg(["mean", "count", "size"])
    # Coverage is relative to the FULL calendar period, not only the part inside [start, end):
    # a period cut by the window edge must not reach 75 % from a handful of values.
    offset = {"day": pd.DateOffset(days=1), "week": pd.DateOffset(weeks=1), "month": pd.DateOffset(months=1)}[resolution]
    unit = 3600.0 if interval == "hour" else 86400.0
    full = np.array([((p + offset) - p).total_seconds() / unit for p in agg.index])
    agg["size"] = np.round(full).astype(int)
    agg["coverage"] = agg["count"] / agg["size"].replace(0, np.nan)
    agg.loc[agg["coverage"] < min_coverage, "mean"] = np.nan
    idx = agg.index
    if getattr(idx, "tz", None) is not None:
        idx = idx.tz_convert("UTC").tz_localize(None)
    return pd.DataFrame({"ts_utc": idx, "value": agg["mean"].to_numpy(), "n_valid": agg["count"].to_numpy(),
                         "n_expected": agg["size"].to_numpy(), "coverage": agg["coverage"].to_numpy()})


def profile(series: pd.Series, kind: str) -> pd.DataFrame:
    """Typical cycle of valid hourly values in local time: diurnal (hour), weekday or monthly."""
    s = series.dropna()
    if s.empty:
        return pd.DataFrame(columns=["key", "mean", "median", "p25", "p75", "n"])
    local = _local_index(s.index)
    keys = {"diurnal": local.hour, "weekday": local.dayofweek, "monthly": local.month}[kind]
    g = pd.Series(s.to_numpy(), index=keys).groupby(level=0)
    out = pd.DataFrame({"mean": g.mean(), "median": g.median(), "p25": g.quantile(0.25), "p75": g.quantile(0.75), "n": g.size()})
    out.index.name = "key"
    return out.reset_index()


def rolling_mean_latest(series: pd.Series, hours: int, end: pd.Timestamp, min_fraction: float = MIN_COVERAGE) -> float | None:
    """Mean of valid values in the ``hours`` window ending at ``end`` (inclusive), if coverage suffices."""
    window = series[(series.index > end - pd.Timedelta(hours=hours)) & (series.index <= end)].dropna()
    if len(window) < hours * min_fraction:
        return None
    return float(window.mean())


def exceedance_episodes(daily: pd.DataFrame, threshold: float, min_days: int = 1) -> list[dict]:
    """Runs of consecutive days whose valid daily mean exceeds ``threshold``."""
    d = daily.dropna(subset=["value"]).set_index("ts_utc")["value"]
    if d.empty:
        return []
    above = d > threshold
    episodes, run = [], []
    prev = None
    for ts, flag in above.items():
        contiguous = prev is not None and (ts - prev) <= pd.Timedelta(days=1)
        if flag and (not run or contiguous):
            run.append(ts)
        elif flag:
            episodes.append(run)
            run = [ts]
        else:
            if run:
                episodes.append(run)
            run = []
        prev = ts
    if run:
        episodes.append(run)
    out = []
    for r in episodes:
        if len(r) < min_days:
            continue
        vals = d.loc[r]
        out.append({"start": r[0], "end": r[-1], "days": len(r), "peak": float(vals.max()), "peak_date": vals.idxmax(), "mean": float(vals.mean())})
    return out
