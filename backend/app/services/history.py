"""Historical analysis: aggregated time series, statistics, profiles, episodes, period comparison."""
from __future__ import annotations

from datetime import datetime

import pandas as pd
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.analytics.aggregation import aggregate, exceedance_episodes, profile
from app.analytics.stats import expected_count, summary_stats
from app.core.pollutants import POLLUTANTS
from app.services.analysis import load_series
from app.services.common import iso, num, require_pollutant, require_station, resolve_range, valid_series


def _load(session: Session, station_id: str, pollutant: str, interval: str, start, end, resolution: str, default_days=30):
    require_station(session, station_id)
    require_pollutant(pollutant)
    start, end = resolve_range(session, station_id, pollutant, interval, start, end, default_days, resolution)
    df = load_series(session, station_id, pollutant, interval, start.to_pydatetime(), end.to_pydatetime())
    return start, end, df


def timeseries(session: Session, station_id: str, pollutant: str, interval: str, resolution: str,
               start: datetime | None, end: datetime | None) -> dict:
    default_days = 30 if resolution == "hour" else 365
    start, end, df = _load(session, station_id, pollutant, interval, start, end, resolution, default_days)
    try:
        agg = aggregate(valid_series(df), interval, resolution, start, end)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    info = POLLUTANTS[pollutant]
    invalid = df[~df["is_valid"].astype(bool)] if not df.empty else df
    return {
        "station_id": station_id, "pollutant": pollutant, "display": info.display, "unit": info.unit,
        "interval": interval, "resolution": resolution, "start": iso(start), "end": iso(end),
        "coverage_rule": "Period values require ≥ 75 % valid records; otherwise null." if resolution != "hour" else None,
        "points": [{"t": iso(r.ts_utc), "v": num(r.value), "coverage": num(r.coverage, 3), "n": int(r.n_valid)}
                   for r in agg.itertuples()],
        "invalid_points": len(invalid),
        "sources": sorted(df["source"].unique().tolist()) if not df.empty else [],
    }


def summary(session: Session, station_id: str, pollutant: str, interval: str, start, end) -> dict:
    start, end, df = _load(session, station_id, pollutant, interval, start, end, "day", 365)
    s = valid_series(df)
    stats = summary_stats(s, expected_count(start, end, interval))
    info = POLLUTANTS[pollutant]
    exceed = []
    for r in info.references:
        if r.averaging == "1h" and interval == "hour":
            exceed.append({**r.__dict__, "count": int((s > r.value).sum()), "basis": "hourly values"})
        elif r.averaging == "24h":
            daily = aggregate(s, interval, "day", start, end) if interval == "hour" else aggregate(s, "day", "day", start, end)
            exceed.append({**r.__dict__, "count": int((daily["value"] > r.value).sum()), "basis": "valid daily means"})
    return {"station_id": station_id, "pollutant": pollutant, "display": info.display, "unit": info.unit, "interval": interval,
            "start": iso(start), "end": iso(end), "stats": stats, "reference_exceedances": exceed,
            "note": "Exceedance counts compare measured values with reference values for context; "
                    "they are not regulatory compliance assessments."}


def profiles(session: Session, station_id: str, pollutant: str, start, end) -> dict:
    start, end, df = _load(session, station_id, pollutant, "hour", start, end, "day", 365)
    s = valid_series(df)
    out = {}
    for kind in ("diurnal", "weekday", "monthly"):
        p = profile(s, kind)
        out[kind] = [{"key": int(r.key), "mean": num(r.mean), "median": num(r.median), "p25": num(r.p25), "p75": num(r.p75), "n": int(r.n)}
                     for r in p.itertuples()]
    return {"station_id": station_id, "pollutant": pollutant, "unit": POLLUTANTS[pollutant].unit, "timezone": "Europe/Budapest",
            "start": iso(start), "end": iso(end), **out}


def episodes(session: Session, station_id: str, pollutant: str, interval: str, start, end, threshold: float | None) -> dict:
    start, end, df = _load(session, station_id, pollutant, interval, start, end, "day", 365 * 3)
    info = POLLUTANTS[pollutant]
    if threshold is None:
        daily_refs = [r for r in info.references if r.averaging == "24h"]
        if not daily_refs:
            hourly = [r for r in info.references if r.averaging in ("1h", "8h")]
            threshold = hourly[-1].value if hourly else None
            ref_label = f"{hourly[-1].label} ({hourly[-1].averaging})" if hourly else None
        else:
            threshold, ref_label = daily_refs[0].value, f"{daily_refs[0].label} (24h)"
    else:
        ref_label = "user-defined threshold"
    if threshold is None:
        return {"episodes": [], "threshold": None, "note": "No reference value defined for this pollutant."}
    daily = aggregate(valid_series(df), interval, "day", start, end)
    eps = exceedance_episodes(daily, threshold)
    return {
        "station_id": station_id, "pollutant": pollutant, "unit": info.unit, "threshold": threshold, "reference": ref_label,
        "basis": "valid daily means (≥ 75 % coverage)", "start": iso(start), "end": iso(end),
        "episodes": [{"start": iso(e["start"]), "end": iso(e["end"]), "days": e["days"], "peak": num(e["peak"], 2),
                      "peak_date": iso(e["peak_date"]), "mean": num(e["mean"], 2)} for e in eps],
        "note": "Episodes are periods of consecutive days whose daily mean exceeded the threshold. They are descriptive "
                "and are not regulatory determinations.",
    }


def compare_periods(session: Session, station_id: str, pollutant: str, interval: str,
                    a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> dict:
    require_station(session, station_id)
    require_pollutant(pollutant)
    out = []
    for label, s0, s1 in (("A", a_start, a_end), ("B", b_start, b_end)):
        if s0 >= s1:
            raise HTTPException(status_code=422, detail=f"Period {label}: start must be before end")
        if (s1 - s0).days > 366 * 3:
            raise HTTPException(status_code=422, detail=f"Period {label} longer than 3 years")
        df = load_series(session, station_id, pollutant, interval, s0, s1)
        s = valid_series(df)
        st = summary_stats(s, expected_count(pd.Timestamp(s0), pd.Timestamp(s1), interval))
        daily = aggregate(s, interval, "day", pd.Timestamp(s0), pd.Timestamp(s1))
        prof = profile(s, "diurnal") if interval == "hour" else pd.DataFrame()
        out.append({"label": label, "start": iso(s0), "end": iso(s1), "stats": st,
                    "daily": [{"day": i, "t": iso(r.ts_utc), "v": num(r.value)} for i, r in enumerate(daily.itertuples())],
                    "diurnal": [{"key": int(r.key), "mean": num(r.mean)} for r in prof.itertuples()]})
    a, b = out[0]["stats"], out[1]["stats"]
    diff = None
    if a["mean"] is not None and b["mean"] is not None and a["mean"] != 0:
        diff = num((b["mean"] - a["mean"]) / a["mean"] * 100, 1)
    return {"station_id": station_id, "pollutant": pollutant, "unit": POLLUTANTS[pollutant].unit, "periods": out,
            "mean_change_pct_b_vs_a": diff}
