"""European Environment Agency - Air Quality Download Service.

API: https://eeadmz1-downloads-api-appservice.azurewebsites.net (``POST /ParquetFile/urls``)
returns one Parquet file per sampling point. Datasets:
  1 = E2a "up-to-date" (unverified, near real time, current year)
  2 = E1a "verified" (officially reported, 2013 to previous year)

Timestamps (``Start``/``End``) are naive and expressed in UTC+01:00. This was verified on
2026-12-12: the most recent hourly record ended at 11:00 while the API server clock read 10:37 UTC,
which is only possible if the timestamps are UTC+1.
"""
from __future__ import annotations

import io
import logging
import re
from dataclasses import dataclass, field
from datetime import date, datetime

import pandas as pd

from app.core.pollutants import EEA_CODE_TO_POLLUTANT, POLLUTANTS
from app.ingestion.http import HttpClient, SourceUnavailable
from app.ingestion.normalize import convert_series, deduplicate, is_valid_flag, local_fixed_offset_to_utc

log = logging.getLogger(__name__)

EEA_API = "https://eeadmz1-downloads-api-appservice.azurewebsites.net"
DATASET_E2A_UP_TO_DATE = 1
DATASET_E1A_VERIFIED = 2
DATASET_SOURCE = {DATASET_E2A_UP_TO_DATE: "eea_e2a", DATASET_E1A_VERIFIED: "eea_e1a"}
EEA_TIME_OFFSET_HOURS = 1

_SPO_RE = re.compile(r"SPO-(?P<station>[A-Z]{2}\d{4}[A-Z])_(?P<code>\d{5})_(?P<n>\d+)\.parquet$")


@dataclass
class SeriesFrame:
    station_code: str
    pollutant: str
    interval: str
    source: str
    frame: pd.DataFrame
    raw_rows: int = 0
    duplicates: int = 0
    conflicting: int = 0
    invalid_flags: int = 0
    unparseable: int = 0
    notes: list[str] = field(default_factory=list)


def list_parquet_urls(client: HttpClient, dataset: int, city: str, start: datetime, end: datetime) -> list[str]:
    """List files for both hourly and daily sampling points (the API filters by aggregation type)."""
    urls: list[str] = []
    for agg in ("hour", "day"):
        for url in _list_urls(client, dataset, city, start, end, agg):
            if url not in urls:
                urls.append(url)
    return urls


def _list_urls(client: HttpClient, dataset: int, city: str, start: datetime, end: datetime, aggregation: str) -> list[str]:
    body = {
        "countries": ["HU"],
        "cities": [city],
        "pollutants": [],
        "dataset": dataset,
        "dateTimeStart": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dateTimeEnd": end.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "aggregationType": aggregation,
        "email": "",
    }
    resp = client.post(f"{EEA_API}/ParquetFile/urls", json=body)
    if resp.status_code != 200:
        raise SourceUnavailable(f"EEA URL listing failed: HTTP {resp.status_code} {resp.text[:200]}")
    lines = [ln.strip().lstrip("﻿") for ln in resp.text.splitlines()]
    return [ln for ln in lines if ln.startswith("http")]


def parse_url(url: str) -> tuple[str, str] | None:
    """Return (station_code, pollutant) for supported pollutants, else None."""
    m = _SPO_RE.search(url)
    if not m:
        return None
    pollutant = EEA_CODE_TO_POLLUTANT.get(int(m.group("code")))
    if pollutant is None:
        return None
    return m.group("station"), pollutant


def download_parquet(client: HttpClient, url: str) -> pd.DataFrame | None:
    resp = client.get(url)
    if resp.status_code == 404 or b"BlobNotFound" in resp.content[:300]:
        log.info("EEA file not available: %s", url)
        return None
    resp.raise_for_status()
    if not resp.content.endswith(b"PAR1"):
        log.warning("EEA response is not a Parquet file: %s", url)
        return None
    return pd.read_parquet(io.BytesIO(resp.content))


def normalize_frame(raw: pd.DataFrame, station_code: str, pollutant: str, source: str, since: date | None = None) -> list[SeriesFrame]:
    """Normalize one EEA Parquet frame into canonical series (split by averaging interval)."""
    if raw is None or raw.empty:
        return []
    agg = raw["AggType"].astype(str).str.lower()
    hourly_ts = local_fixed_offset_to_utc(raw["Start"], EEA_TIME_OFFSET_HOURS)
    # Daily values are means over a local (UTC+1) calendar day: they are keyed by that date
    # (00:00) rather than shifted to 23:00 UTC of the previous day.
    daily_ts = pd.to_datetime(raw["Start"]).dt.floor("D")
    df = pd.DataFrame(
        {
            "ts_utc": hourly_ts.where(agg != "day", daily_ts),
            "raw_value": pd.to_numeric(raw["Value"].astype("string"), errors="coerce").astype(float),
            "raw_unit": raw["Unit"].astype(str),
            "validity": pd.to_numeric(raw["Validity"], errors="coerce").astype("Int64"),
            "verification": pd.to_numeric(raw["Verification"], errors="coerce").astype("Int64"),
            "interval": agg,
            "result_time": pd.to_datetime(raw.get("ResultTime"), errors="coerce"),
        }
    )
    if since is not None:
        df = df[df["ts_utc"] >= pd.Timestamp(since)]
    out: list[SeriesFrame] = []
    for interval, part in df.groupby("interval"):
        if interval not in ("hour", "day"):
            continue
        n_raw = len(part)
        # Timestamps must align to the interval grid; anything else is irregular and dropped.
        floor = "h" if interval == "hour" else "D"
        aligned = part["ts_utc"] == part["ts_utc"].dt.floor(floor)
        part = part[aligned]
        part = part.assign(value=part["raw_value"])
        part, n_dup, n_conf = deduplicate(part, ["ts_utc"], value_col="raw_value")
        try:
            part["value"] = convert_series(part["raw_value"], part["raw_unit"], pollutant).to_numpy()
        except ValueError as exc:
            log.error("Unit conversion failed for %s %s: %s", station_code, pollutant, exc)
            continue
        valid_flag = is_valid_flag(part["validity"].fillna(-1).astype(int))
        unparseable = int(part["raw_value"].isna().sum())
        part["is_valid"] = valid_flag & part["value"].notna() & (part["value"] >= 0)
        part["unit"] = POLLUTANTS[pollutant].unit
        part["source"] = source
        frame = part[["ts_utc", "value", "unit", "raw_value", "raw_unit", "validity", "verification", "is_valid", "source"]].copy()
        frame["validity"] = frame["validity"].astype(object).where(frame["validity"].notna(), None)
        frame["verification"] = frame["verification"].astype(object).where(frame["verification"].notna(), None)
        sf = SeriesFrame(
            station_code=station_code, pollutant=pollutant, interval=interval, source=source, frame=frame,
            raw_rows=n_raw, duplicates=n_dup, conflicting=n_conf,
            invalid_flags=int((~valid_flag).sum()), unparseable=unparseable,
        )
        if (~aligned).any():
            sf.notes.append(f"{int((~aligned).sum())} rows with irregular timestamps dropped")
        out.append(sf)
    return out
