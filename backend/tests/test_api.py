"""API integration tests on an isolated synthetic database (demo mode)."""
import pytest
from fastapi.testclient import TestClient

from app.core import config
from app.database.session import create_all, init_engine


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    db = tmp_path_factory.mktemp("api") / "demo.sqlite"
    url = f"sqlite:///{db.as_posix()}"
    mp = pytest.MonkeyPatch()
    mp.setenv("DEI_DATABASE_URL", url)
    mp.setenv("DEI_DEMO_MODE", "true")
    mp.setenv("DEI_AUTO_SYNC", "false")
    mp.setenv("DEI_RATE_LIMIT_PER_MINUTE", "10000")
    config.get_settings.cache_clear()
    init_engine(url)
    create_all()
    from app.ingestion.demo import build_demo_dataset
    from app.services.analysis import run_analysis

    build_demo_dataset(days=420)
    run_analysis()
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c
    mp.undo()
    config.get_settings.cache_clear()


def test_health_and_status_flags_demo(client):
    assert client.get("/api/health").json()["status"] == "ok"
    st = client.get("/api/system/status").json()
    assert st["demo_mode"] is True
    assert st["synthetic_observations"] == st["observations"] > 0


def test_stations_are_marked_synthetic(client):
    stations = client.get("/api/stations").json()
    assert len(stations) == 3
    assert all(s["is_demo"] and s["data_access"] == "demo" for s in stations)


def test_overview_cards(client):
    ov = client.get("/api/overview").json()
    cards = {c["pollutant"]: c for c in ov["cards"]}
    assert set(cards) == {"pm25", "pm10", "no2", "o3", "so2", "co"}
    assert cards["pm25"]["available"] is False  # not generated -> clearly unavailable, never invented
    assert cards["no2"]["available"] is True and cards["no2"]["unit"] == "µg/m³"
    assert cards["no2"]["freshness"]["status"] in ("current", "recent", "historical")


def test_map_and_interpolation_guard(client):
    m = client.get("/api/map", params={"pollutant": "pm10"}).json()
    assert len(m["stations"]) == 3
    assert m["interpolation"]["available"] is False  # 3 stations < 4


def test_history_endpoints(client):
    ts = client.get("/api/history/timeseries", params={"station": "DEMO-1", "pollutant": "no2", "resolution": "day"}).json()
    assert ts["points"] and all(set(p) == {"t", "v", "coverage", "n"} for p in ts["points"])
    assert all(p["v"] is None or p["coverage"] >= 0.75 for p in ts["points"])
    s = client.get("/api/history/summary", params={"station": "DEMO-1", "pollutant": "pm10"}).json()
    assert s["stats"]["n_valid"] > 0 and s["stats"]["mean"] > 0
    p = client.get("/api/history/profiles", params={"station": "DEMO-1", "pollutant": "o3"}).json()
    assert len(p["diurnal"]) == 24 and len(p["weekday"]) == 7
    e = client.get("/api/history/episodes", params={"station": "DEMO-1", "pollutant": "pm10"}).json()
    assert e["threshold"] == 50
    cp = client.get("/api/history/compare-periods", params={"station": "DEMO-1", "pollutant": "no2",
                    "a_start": "2026-01-01T00:00:00", "a_end": "2026-02-01T00:00:00",
                    "b_start": "2026-06-01T00:00:00", "b_end": "2026-07-01T00:00:00"}).json()
    assert len(cp["periods"]) == 2


def test_weather_endpoints(client):
    r = client.get("/api/weather/relationships", params={"station": "DEMO-1", "pollutant": "pm10", "season": "winter"}).json()
    ws = next(v for v in r["variables"] if v["variable"] == "wind_speed_ms")
    assert ws["n"] > 30 and ws["spearman_rho"] is not None
    assert "association" in r["causation_note"]
    m = client.get("/api/weather/matrix", params={"station": "DEMO-1"}).json()
    assert len(m["matrix"]) == len(m["variables"]) >= 3


def test_quality_endpoints_find_injected_faults(client):
    s = client.get("/api/quality/summary").json()
    types = {c["issue_type"] for c in s["issue_counts"]}
    assert {"missing_data", "flatline", "spike", "cross_pollutant_inconsistency"} <= types
    issues = client.get("/api/quality/issues", params={"issue_type": "flatline"}).json()
    assert issues["total"] >= 1 and issues["items"][0]["label"]
    h = client.get("/api/quality/history", params={"station": "DEMO-1", "pollutant": "no2"}).json()
    assert len(h["months"]) >= 12


def test_anomaly_endpoints(client):
    lst = client.get("/api/anomalies", params={"limit": 5, "sort": "score"}).json()
    assert lst["total"] > 0
    detail = client.get(f"/api/anomalies/{lst['items'][0]['id']}").json()
    assert detail["explanation"] and len(detail["confidence_criteria"]) == 7
    assert detail["context_series"]
    summ = client.get("/api/anomalies/summary").json()
    assert "disclaimer" in summ["method"]
    sensor = client.get("/api/anomalies", params={"category": "B"}).json()
    assert sensor["total"] >= 1  # injected spikes / flatlines surface as sensor anomalies


def test_compare(client):
    r = client.get("/api/compare", params={"stations": "DEMO-1,DEMO-2", "pollutant": "no2"}).json()
    assert [s["id"] for s in r["series"] if s["kind"] == "observation"] == ["DEMO-1", "DEMO-2"]
    assert r["pairs"] and r["pairs"][0]["n_paired"] > 30


def test_reports(client):
    params = {"stations": "DEMO-1", "start": "2026-06-01T00:00:00", "end": "2026-09-01T00:00:00"}
    csv = client.get("/api/reports/csv", params={**params, "kind": "summary"})
    assert csv.status_code == 200 and "text/csv" in csv.headers["content-type"]
    assert "Generated" in csv.text and "quality_score" in csv.text
    obs = client.get("/api/reports/csv", params={**params, "kind": "observations"})
    assert "synthetic-demo" in obs.text
    pdf = client.get("/api/reports/pdf", params=params)
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")


def test_validation_errors(client):
    assert client.get("/api/history/timeseries", params={"station": "DEMO-1", "pollutant": "xyz"}).status_code == 422
    assert client.get("/api/history/timeseries", params={"station": "NOPE", "pollutant": "no2"}).status_code == 404
    assert client.get("/api/anomalies/99999999").status_code == 404
    assert client.get("/api/reports/pdf", params={"stations": "DEMO-1", "start": "2020-01-01T00:00:00", "end": "2026-01-01T00:00:00"}).status_code == 422
    assert client.post("/api/system/sync").status_code == 409  # disabled in demo mode


def test_compare_histograms_share_bins(client):
    r = client.get("/api/compare", params={"stations": "DEMO-1,DEMO-2", "pollutant": "no2"}).json()
    hists = [s["histogram"] for s in r["series"] if s.get("histogram")]
    assert len(hists) >= 2
    edges = [[(b["low"], b["high"]) for b in h] for h in hists]
    assert all(e == edges[0] for e in edges)  # identical bins -> distributions comparable
    for h in hists:
        assert abs(sum(b["share"] for b in h) - 1) < 0.01  # every valid value counted once
