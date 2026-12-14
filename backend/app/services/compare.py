"""Station comparison, including comparison with the CAMS model at a station location.

Series are aligned on identical UTC timestamps only (inner join) for paired statistics, so
values measured at different times are never treated as equivalent.
"""
from __future__ import annotations

from datetime import datetime

import numpy as np
import pandas as pd
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.analytics.aggregation import aggregate
from app.analytics.stats import expected_count, summary_stats
from app.core.pollutants import POLLUTANTS
from app.models.entities import AnomalyEvent, ModelEstimate, Station
from app.services.analysis import load_series, load_weather
from app.services.catalog import quality_overall
from app.services.common import iso, num, require_pollutant, require_station, resolve_range, valid_series


def model_series(session: Session, location_id: str, pollutant: str, start, end, include_forecast: bool = False) -> pd.Series:
    q = select(ModelEstimate.ts_utc, ModelEstimate.value).where(
        ModelEstimate.location_id == location_id, ModelEstimate.pollutant == pollutant,
        ModelEstimate.ts_utc >= start, ModelEstimate.ts_utc < end)
    if not include_forecast:
        q = q.where(ModelEstimate.is_forecast.is_(False))
    rows = session.execute(q.order_by(ModelEstimate.ts_utc)).all()
    if not rows:
        return pd.Series(dtype=float)
    s = pd.Series([r[1] for r in rows], index=pd.to_datetime([r[0] for r in rows]), dtype=float)
    return s


def compare(session: Session, station_ids: list[str], pollutant: str, start: datetime | None, end: datetime | None,
            resolution: str, include_model: bool) -> dict:
    require_pollutant(pollutant)
    if not station_ids:
        raise HTTPException(status_code=422, detail="Select at least one station")
    if len(station_ids) > 6:
        raise HTTPException(status_code=422, detail="At most 6 stations can be compared")
    stations = [require_station(session, s) for s in station_ids]
    data_st = [s for s in stations if s.data_access != "none"]
    if not data_st:
        raise HTTPException(status_code=422, detail="None of the selected stations has accessible measurements")
    start, end = resolve_range(session, data_st[0].id, pollutant, "hour", start, end, 90, resolution)
    info = POLLUTANTS[pollutant]
    series_out, raw = [], {}
    for st in stations:
        entry = {"id": st.id, "name": st.name, "kind": "observation", "station_type": st.station_type,
                 "latitude": st.latitude, "longitude": st.longitude, "data_access": st.data_access}
        if st.data_access == "none":
            entry.update(available=False, note="No accessible measurements for this station.")
            series_out.append(entry)
            continue
        s = valid_series(load_series(session, st.id, pollutant, "hour", start.to_pydatetime(), end.to_pydatetime()))
        raw[st.id] = s
        agg = aggregate(s, "hour", resolution, start, end)
        n_anom = session.scalar(select(func.count(AnomalyEvent.id)).where(
            AnomalyEvent.station_id == st.id, AnomalyEvent.pollutant == pollutant,
            AnomalyEvent.ts_start >= start.to_pydatetime(), AnomalyEvent.ts_start < end.to_pydatetime()))
        by_cat = dict(session.execute(select(AnomalyEvent.category, func.count(AnomalyEvent.id)).where(
            AnomalyEvent.station_id == st.id, AnomalyEvent.pollutant == pollutant,
            AnomalyEvent.ts_start >= start.to_pydatetime(), AnomalyEvent.ts_start < end.to_pydatetime())
            .group_by(AnomalyEvent.category)).all())
        q = quality_overall(session, st.id, pollutant, "hour")
        weather = load_weather(session, st.id, start.to_pydatetime(), end.to_pydatetime())
        entry.update(
            available=not s.empty,
            stats=summary_stats(s, expected_count(start, end, "hour")),
            points=[{"t": iso(r.ts_utc), "v": num(r.value)} for r in agg.itertuples()],
            anomalies={"total": int(n_anom or 0), **{k: int(by_cat.get(k, 0)) for k in "ABCD"}},
            quality_score=q.score if q else None,
            weather=None if weather.empty else {
                "mean_temperature_c": num(weather["temperature_c"].mean(), 2), "mean_wind_speed_ms": num(weather["wind_speed_ms"].mean(), 2),
                "total_precipitation_mm": num(weather["precipitation_mm"].sum(), 1), "mean_relative_humidity": num(weather["relative_humidity"].mean(), 1)},
        )
        series_out.append(entry)
        if include_model:
            m = model_series(session, st.id, pollutant, start.to_pydatetime(), end.to_pydatetime())
            if not m.empty:
                raw[f"model:{st.id}"] = m
                magg = aggregate(m, "hour", resolution, start, end)
                series_out.append({"id": f"model:{st.id}", "name": f"CAMS model at {st.name}", "kind": "model", "available": True,
                                   "stats": summary_stats(m, expected_count(start, end, "hour")),
                                   "points": [{"t": iso(r.ts_utc), "v": num(r.value)} for r in magg.itertuples()],
                                   "note": "Copernicus CAMS European ensemble model estimate (~10 km grid). Not a measurement."})
    # Shared bin edges so that distributions of different series are directly comparable.
    upper = max((float(np.quantile(v.dropna(), 0.99)) for v in raw.values() if v.notna().sum() >= 10), default=0.0)
    for entry in series_out:
        if entry["id"] in raw:
            entry["histogram"] = _histogram(raw[entry["id"]], upper)
    pairs = []
    keys = list(raw)
    for i in range(len(keys)):
        for j in range(i + 1, len(keys)):
            a, b = raw[keys[i]], raw[keys[j]]
            joined = pd.concat([a.rename("a"), b.rename("b")], axis=1, join="inner").dropna()
            if len(joined) < 30:
                pairs.append({"a": keys[i], "b": keys[j], "n_paired": int(len(joined)), "note": "fewer than 30 simultaneous valid hours"})
                continue
            diff = joined["b"] - joined["a"]
            pairs.append({"a": keys[i], "b": keys[j], "n_paired": int(len(joined)),
                          "pearson_r": num(joined["a"].corr(joined["b"]), 3),
                          "mean_difference_b_minus_a": num(diff.mean(), 3), "mae": num(diff.abs().mean(), 3),
                          "ratio_of_means_b_over_a": num(joined["b"].mean() / joined["a"].mean(), 3) if joined["a"].mean() else None})
    return {"pollutant": pollutant, "display": info.display, "unit": info.unit, "resolution": resolution,
            "start": iso(start), "end": iso(end), "series": series_out, "pairs": pairs,
            "alignment": "Paired statistics use only hours where both series have a valid value at the same UTC timestamp.",
            "spatial_note": ("Only one station in Debrecen publishes measurements through an accessible interface; comparison with the "
                             "CAMS model shows how the regional model reproduces local observations.") if len(data_st) < 2 else None}


def _histogram(s: pd.Series, upper: float, bins: int = 20) -> list[dict]:
    """Share of values per bin on [0, upper]; values beyond the edges fall into the first/last bin."""
    v = s.dropna()
    if len(v) < 10:
        return []
    hi = max(upper, 1e-6)
    edges = np.linspace(0, hi, bins + 1)
    counts, _ = np.histogram(v.clip(lower=0, upper=hi), edges)
    return [{"low": num(edges[i], 3), "high": num(edges[i + 1], 3), "share": num(c / len(v), 4)} for i, c in enumerate(counts)]
