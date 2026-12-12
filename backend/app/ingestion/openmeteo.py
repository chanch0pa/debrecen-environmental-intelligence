"""Open-Meteo: historical weather (ERA5 reanalysis archive), recent weather analysis,
and Copernicus CAMS European air-quality model data.

* Archive API:  https://archive-api.open-meteo.com/v1/archive  (ERA5 / ERA5-Land, ~5 day delay)
* Forecast API: https://api.open-meteo.com/v1/forecast with ``past_days`` (recent model analysis)
* Air-quality API: https://air-quality-api.open-meteo.com/v1/air-quality, ``domains=cams_europe``

All requests use ``timezone=UTC``. Open-Meteo hourly timestamps denote the valid time; for
precipitation the value is the sum over the preceding hour. Observations (interval start ``t``)
are therefore aligned with weather valid at ``t + 1h`` (end of the averaging interval).
"""
from __future__ import annotations

import logging
from datetime import date, timedelta

import pandas as pd

from app.core.timeutil import utcnow
from app.ingestion.http import HttpClient, SourceUnavailable

log = logging.getLogger(__name__)

ARCHIVE_API = "https://archive-api.open-meteo.com/v1/archive"
FORECAST_API = "https://api.open-meteo.com/v1/forecast"
AIR_QUALITY_API = "https://air-quality-api.open-meteo.com/v1/air-quality"

SOURCE_ARCHIVE = "open-meteo:era5-archive"
SOURCE_RECENT = "open-meteo:recent-analysis"
SOURCE_CAMS = "copernicus-cams-europe:open-meteo"

WEATHER_VARS = {
    "temperature_2m": "temperature_c",
    "relative_humidity_2m": "relative_humidity",
    "wind_speed_10m": "wind_speed_ms",
    "wind_direction_10m": "wind_direction_deg",
    "surface_pressure": "pressure_hpa",
    "precipitation": "precipitation_mm",
    "boundary_layer_height": "boundary_layer_m",
}
CAMS_VARS = {
    "pm2_5": "pm25",
    "pm10": "pm10",
    "nitrogen_dioxide": "no2",
    "ozone": "o3",
    "sulphur_dioxide": "so2",
    "carbon_monoxide": "co",
}


def _hourly_frame(payload: dict, mapping: dict[str, str]) -> pd.DataFrame:
    hourly = payload.get("hourly") or {}
    if "time" not in hourly:
        return pd.DataFrame(columns=["ts_utc", *mapping.values()])
    df = pd.DataFrame({"ts_utc": pd.to_datetime(hourly["time"])})
    for api_name, col in mapping.items():
        df[col] = pd.to_numeric(pd.Series(hourly.get(api_name, [None] * len(df))), errors="coerce").astype(float)
    return df


def _get_json(client: HttpClient, url: str, params: dict) -> dict:
    resp = client.get(url, params=params)
    if resp.status_code != 200:
        raise SourceUnavailable(f"{url} HTTP {resp.status_code}: {resp.text[:200]}")
    data = resp.json()
    if data.get("error"):
        raise SourceUnavailable(f"{url}: {data.get('reason')}")
    return data


def year_chunks(start: date, end: date) -> list[tuple[date, date]]:
    chunks, cur = [], start
    while cur <= end:
        stop = min(date(cur.year, 12, 31), end)
        chunks.append((cur, stop))
        cur = stop + timedelta(days=1)
    return chunks


def fetch_weather_archive(client: HttpClient, lat: float, lon: float, start: date, end: date) -> pd.DataFrame:
    frames = []
    for a, b in year_chunks(start, end):
        data = _get_json(
            client,
            ARCHIVE_API,
            {
                "latitude": lat, "longitude": lon, "start_date": a.isoformat(), "end_date": b.isoformat(),
                "hourly": ",".join(WEATHER_VARS), "wind_speed_unit": "ms", "timezone": "UTC",
            },
        )
        frames.append(_hourly_frame(data, WEATHER_VARS))
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if df.empty:
        return df
    # The archive returns trailing nulls for days not yet processed: drop rows with no data at all.
    df = df.dropna(subset=list(WEATHER_VARS.values()), how="all")
    df["source"] = SOURCE_ARCHIVE
    return df


def fetch_weather_recent(client: HttpClient, lat: float, lon: float, past_days: int = 10) -> pd.DataFrame:
    data = _get_json(
        client,
        FORECAST_API,
        {
            "latitude": lat, "longitude": lon, "past_days": past_days, "forecast_days": 1,
            "hourly": ",".join(WEATHER_VARS), "wind_speed_unit": "ms", "timezone": "UTC",
        },
    )
    df = _hourly_frame(data, WEATHER_VARS)
    # Keep only times that have already happened: forecasts are not stored as weather observations.
    df = df[df["ts_utc"] <= pd.Timestamp(utcnow())]
    df = df.dropna(subset=list(WEATHER_VARS.values()), how="all")
    df["source"] = SOURCE_RECENT
    return df


def fetch_cams(client: HttpClient, lat: float, lon: float, start: date | None = None, end: date | None = None,
               past_days: int | None = None, forecast_days: int = 0) -> pd.DataFrame:
    """Return long frame: ts_utc, pollutant, value, unit, is_forecast."""
    params = {
        "latitude": lat, "longitude": lon, "hourly": ",".join(CAMS_VARS),
        "domains": "cams_europe", "timezone": "UTC",
    }
    frames = []
    if start and end:
        for a, b in year_chunks(start, end):
            data = _get_json(client, AIR_QUALITY_API, {**params, "start_date": a.isoformat(), "end_date": b.isoformat()})
            frames.append(_hourly_frame(data, CAMS_VARS))
    else:
        data = _get_json(client, AIR_QUALITY_API, {**params, "past_days": past_days or 7, "forecast_days": forecast_days})
        frames.append(_hourly_frame(data, CAMS_VARS))
    wide = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if wide.empty:
        return pd.DataFrame(columns=["ts_utc", "pollutant", "value", "unit", "is_forecast"])
    long = wide.melt(id_vars="ts_utc", var_name="pollutant", value_name="value").dropna(subset=["value"])
    # CAMS CO is delivered in µg/m³; canonical CO unit is mg/m³.
    is_co = long["pollutant"] == "co"
    long.loc[is_co, "value"] = long.loc[is_co, "value"] / 1000.0
    long["unit"] = "µg/m³"
    long.loc[is_co, "unit"] = "mg/m³"
    long["is_forecast"] = long["ts_utc"] > pd.Timestamp(utcnow())
    long["source"] = SOURCE_CAMS
    return long.reset_index(drop=True)
