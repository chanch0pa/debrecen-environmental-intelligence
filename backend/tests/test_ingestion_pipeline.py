"""Integration test of the ingestion pipeline with a fake HTTP layer (no network access)."""
import io
import json
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd
import pytest
from sqlalchemy import func, select

from app.core.config import Settings
from app.core.timeutil import utcnow
from app.database.session import session_scope
from app.ingestion import pipeline
from app.ingestion.http import SourceUnavailable
from app.models.entities import ModelEstimate, Observation, SourceStatus, Station, SyncRun, WeatherObservation
from app.services.analysis import run_analysis

OLM_HTML = """<script>window.Met.markers.stationNetwork = [
{"station": "Debrecen Kalotaszeg t\\u00e9r", "city": "Debrecen", "latitude": "47.513384", "longitude": "21.624621", "staid": 25,
 "staloc": "Kalotaszeg t\\u00e9r", "intserv": 1, "elnac_html": "NO\\u2082,NO\\u2093,O\\u2083", "tpname": "v\\u00e1rosi h\\u00e1tt\\u00e9r"},
{"station": "Budapest Teleki t\\u00e9r", "city": "Budapest", "latitude": "47.49", "longitude": "19.08", "staid": 88, "elnac_html": "NO\\u2082"}
];
window.Met.markers.manualStationNetwork = [];</script>"""


class FakeResponse:
    def __init__(self, status=200, text="", content=None, payload=None):
        self.status_code = status
        self.text = text
        self.content = content if content is not None else text.encode()
        self._payload = payload

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


def _parquet(pollutant_code: int, start: datetime, hours: int, unit="ug.m-3", dup=False) -> bytes:
    rng = np.random.default_rng(pollutant_code)
    starts = pd.date_range(start, periods=hours, freq="h")
    vals = 20 + rng.normal(0, 3, hours)
    df = pd.DataFrame({
        "Samplingpoint": f"HU/SPO-HU0023A_{pollutant_code:05d}_100", "Pollutant": pollutant_code, "Start": starts,
        "End": starts + pd.Timedelta(hours=1), "Value": [f"{v:.4f}" for v in vals], "Unit": unit, "AggType": "hour",
        "Validity": 1, "Verification": 3, "ResultTime": starts, "DataCapture": None, "FkObservationLog": "x",
    })
    if dup:
        df = pd.concat([df, df.iloc[:5]], ignore_index=True)
    buf = io.BytesIO()
    df.to_parquet(buf)
    return buf.getvalue()


class FakeClient:
    fail_eea = False
    fail_olm = False

    def __init__(self, *a, **kw):
        now = utcnow()
        self.e2a_start = datetime(now.year, 1, 1)
        self.hours = int((now - self.e2a_start).total_seconds() // 3600) - 2

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def close(self):
        pass

    def post(self, url, json=None, **kw):
        if self.fail_eea:
            raise SourceUnavailable("EEA down")
        if json["aggregationType"] != "hour":
            return FakeResponse(text="ParquetFileUrl\n")
        base = "https://blob/airquality-p/HU/" if json["dataset"] == 1 else "https://blob/airquality-p-e1a/HU/"
        return FakeResponse(text="﻿ParquetFileUrl\n" + "\n".join(base + f"SPO-HU0023A_{c:05d}_100.parquet" for c in (8, 9, 20)) + "\n")

    def get(self, url, params=None, **kw):
        if "legszennyezettseg" in url:
            if self.fail_olm:
                raise SourceUnavailable("OLM down")
            return FakeResponse(text=OLM_HTML)
        if url.endswith(".parquet"):
            code = int(url.rsplit("_", 2)[1])
            if "e1a" in url:
                return FakeResponse(content=_parquet(code, self.e2a_start - timedelta(days=60), 24 * 60))
            return FakeResponse(content=_parquet(code, self.e2a_start + timedelta(hours=1), self.hours, dup=True))
        if "open-meteo" in url:
            if "start_date" in params:
                times = pd.date_range(params["start_date"], pd.Timestamp(params["end_date"]) + pd.Timedelta(hours=23), freq="h")
            else:
                times = pd.date_range(pd.Timestamp(utcnow()).floor("h") - pd.Timedelta(days=params.get("past_days", 7)), periods=48, freq="h")
            names = params["hourly"].split(",")
            hourly = {"time": [t.strftime("%Y-%m-%dT%H:%M") for t in times]}
            for n in names:
                hourly[n] = [1.0] * len(times)
            return FakeResponse(payload={"hourly": hourly})
        return FakeResponse(status=404)


@pytest.fixture()
def settings(tmp_path):
    return Settings(data_dir=tmp_path, history_start=date(utcnow().year - 1, 10, 1), http_retries=0)


@pytest.fixture(autouse=True)
def fake_http(monkeypatch):
    FakeClient.fail_eea = False
    FakeClient.fail_olm = False
    monkeypatch.setattr(pipeline, "HttpClient", FakeClient)


def _counts():
    with session_scope() as s:
        return {
            "obs": s.scalar(select(func.count(Observation.id))),
            "weather": s.scalar(select(func.count(WeatherObservation.id))),
            "model": s.scalar(select(func.count(ModelEstimate.id))),
        }


def test_initial_import_and_idempotent_incremental_update(engine, settings):
    assert pipeline.run_sync(settings, initial=None, after=run_analysis)
    with session_scope() as s:
        stations = {st.id: st for st in s.scalars(select(Station))}
        assert set(stations) == {"HU0023A"}  # Budapest filtered out; Kalotaszeg mapped to EEA code
        assert stations["HU0023A"].data_access == "eea"
        pols = {p for (p,) in s.execute(select(Observation.pollutant).distinct())}
        assert pols == {"no2", "nox"}  # benzene (code 20) not ingested
        e2a = s.scalars(select(SyncRun).where(SyncRun.source == "eea_e2a")).one()
        assert e2a.status == "success" and e2a.duplicates == 10  # 5 duplicated rows in each of 2 files
        ts_min = s.scalar(select(func.min(Observation.ts_utc)).where(Observation.source == "eea_e2a"))
        assert ts_min == FakeClient().e2a_start  # source UTC+1 -> stored UTC
    first = _counts()
    assert first["obs"] > 0 and first["weather"] > 0 and first["model"] > 0

    # Second run: nothing new must be inserted (no duplicates in storage)
    assert pipeline.run_sync(settings, initial=False, after=None)
    assert _counts() == first
    with session_scope() as s:
        last_e2a = s.scalars(select(SyncRun).where(SyncRun.source == "eea_e2a").order_by(SyncRun.id.desc())).first()
        assert last_e2a.inserted == 0 and last_e2a.updated == 0


def test_source_failure_is_recorded_and_others_continue(engine, settings):
    FakeClient.fail_eea = True
    FakeClient.fail_olm = True
    pipeline.run_sync(settings, initial=None, after=None)
    with session_scope() as s:
        status = {st.source: st for st in s.scalars(select(SourceStatus))}
        assert status["eea_e2a"].status == "unavailable" and "EEA down" in status["eea_e2a"].message
        assert status["olm_stations"].status == "degraded"  # bundled snapshot used
        assert status["openmeteo_weather"].status == "available"
        assert s.scalar(select(func.count(Station.id))) >= 1  # stations from snapshot
        assert s.scalar(select(func.count(Observation.id))) == 0  # nothing invented


def test_concurrent_sync_is_rejected(engine, settings):
    assert pipeline.STATE.lock.acquire(blocking=False)
    try:
        assert pipeline.run_sync(settings) is False
    finally:
        pipeline.STATE.lock.release()


def test_unverified_values_never_overwrite_verified_values(engine):
    from app.database.session import session_scope
    from app.ingestion.store import upsert_observations
    from app.models.entities import Observation, Station

    def frame(source, values):
        idx = pd.date_range("2025-06-01", periods=len(values), freq="h")
        return pd.DataFrame({"ts_utc": idx, "value": values, "unit": "µg/m³", "raw_value": values, "raw_unit": "µg/m3",
                             "validity": 1, "verification": 1 if source == "eea_e1a" else 3, "is_valid": True,
                             "source": source})

    with session_scope() as s:
        s.add(Station(id="T1", name="Test", network="test", station_type="test", latitude=47.5, longitude=21.6,
                      coordinate_source="test", data_access="eea"))
    with session_scope() as s:
        upsert_observations(s, "T1", "no2", "hour", frame("eea_e1a", [10.0, 11.0]))
    with session_scope() as s:  # E2a for the same two hours plus one new hour
        res = upsert_observations(s, "T1", "no2", "hour", frame("eea_e2a", [99.0, 99.0, 12.0]))
    assert (res.inserted, res.updated) == (1, 0)
    with session_scope() as s:  # verified data may still replace up-to-date data
        res = upsert_observations(s, "T1", "no2", "hour", frame("eea_e1a", [10.0, 11.0, 12.5]))
    assert res.updated == 1
    with session_scope() as s:
        rows = s.execute(select(Observation.value, Observation.source).order_by(Observation.ts_utc)).all()
    assert [tuple(r) for r in rows] == [(10.0, "eea_e1a"), (11.0, "eea_e1a"), (12.5, "eea_e1a")]
