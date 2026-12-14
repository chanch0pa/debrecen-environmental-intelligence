"""Weather-pollution relationship queries."""
from __future__ import annotations

from datetime import datetime

import pandas as pd
from sqlalchemy.orm import Session

from app.analytics import weather_relations as wr
from app.core.pollutants import POLLUTANTS, PRIMARY_POLLUTANTS
from app.services.analysis import load_series, load_weather
from app.services.common import iso, num, require_pollutant, require_station, resolve_range, valid_series

ALIGNMENT_NOTE = (
    "Hourly observations covering [t, t+1h) are paired with Open-Meteo weather valid at t+1h for the grid cell "
    "containing the station (ERA5 reanalysis; most recent hours from the operational model analysis). Weather values "
    "are modelled estimates, not on-site measurements."
)
CAUSATION_NOTE = (
    "Correlation measures association only. Weather and pollution share daily and seasonal cycles, so an association "
    "does not show that one causes the other."
)


def relationships(session: Session, station_id: str, pollutant: str, start: datetime | None, end: datetime | None,
                  season: str | None, wind_min: float | None, wind_max: float | None, precipitation: str | None,
                  sector: str | None) -> dict:
    require_station(session, station_id)
    require_pollutant(pollutant)
    start, end = resolve_range(session, station_id, pollutant, "hour", start, end, 365, "day")
    obs = valid_series(load_series(session, station_id, pollutant, "hour", start.to_pydatetime(), end.to_pydatetime()))
    weather = load_weather(session, station_id, start.to_pydatetime(), (end + pd.Timedelta(hours=1)).to_pydatetime())
    joined = wr.join_weather(obs, weather)
    filtered = wr.apply_filters(joined, season, wind_min, wind_max, precipitation, sector)
    variables = []
    for var, (label, unit) in wr.WEATHER_VARS.items():
        variables.append({"variable": var, "label": label, "unit": unit, **wr.correlation(filtered[var], filtered["value"]),
                          "binned": wr.binned_means(filtered, var), "scatter": wr.sample_points(filtered, var)})
    # Daily series for comparative charts (local days are not needed here; UTC daily means suffice for display)
    daily = filtered.resample("D").mean(numeric_only=True)
    return {
        "station_id": station_id, "pollutant": pollutant, "display": POLLUTANTS[pollutant].display, "unit": POLLUTANTS[pollutant].unit,
        "start": iso(start), "end": iso(end),
        "filters": {"season": season, "wind_min": wind_min, "wind_max": wind_max, "precipitation": precipitation, "sector": sector},
        "n_pairs_total": int(joined["temperature_c"].notna().sum()), "n_after_filters": int(len(filtered)),
        "variables": variables,
        "wind_rose": wr.wind_rose(filtered),
        "daily": [{"t": iso(t), "value": num(r.value, 2), "temperature_c": num(r.temperature_c, 2), "wind_speed_ms": num(r.wind_speed_ms, 2),
                   "precipitation_mm": num(r.precipitation_mm * 24, 2) if pd.notna(r.precipitation_mm) else None,
                   "relative_humidity": num(r.relative_humidity, 1)}
                  for t, r in daily.iterrows()],
        "alignment": ALIGNMENT_NOTE, "causation_note": CAUSATION_NOTE,
    }


def matrix(session: Session, station_id: str, start: datetime | None, end: datetime | None, season: str | None) -> dict:
    require_station(session, station_id)
    start, end = resolve_range(session, station_id, "no2", "hour", start, end, 365, "day")
    weather = load_weather(session, station_id, start.to_pydatetime(), (end + pd.Timedelta(hours=1)).to_pydatetime())
    frame = pd.DataFrame(index=pd.date_range(start, end, freq="h", inclusive="left"))
    labels = {}
    for p in PRIMARY_POLLUTANTS:
        s = valid_series(load_series(session, station_id, p, "hour", start.to_pydatetime(), end.to_pydatetime()))
        if s.notna().sum() >= 30:
            frame[p] = s.reindex(frame.index)
            labels[p] = POLLUTANTS[p].display
    if not weather.empty:
        w = weather.reindex(frame.index + pd.Timedelta(hours=1))
        w.index = frame.index
        for var, (label, _) in wr.WEATHER_VARS.items():
            frame[var] = w[var]
            labels[var] = label
    if season and season in wr.SEASONS:
        frame = frame[frame.index.month.isin(wr.SEASONS[season])]
    m = wr.correlation_matrix(frame)
    return {"station_id": station_id, "start": iso(start), "end": iso(end), "season": season, "method": "Spearman rank correlation",
            "variables": m["variables"], "labels": [labels.get(v, v) for v in m["variables"]], "matrix": m["matrix"],
            "alignment": ALIGNMENT_NOTE, "causation_note": CAUSATION_NOTE}
