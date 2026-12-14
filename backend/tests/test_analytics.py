import numpy as np
import pandas as pd
import pytest

from app.analytics import weather_relations as wr
from app.analytics.aggregation import aggregate, exceedance_episodes, profile, rolling_mean_latest
from app.analytics.stats import expected_count, summary_stats


def test_summary_stats_values():
    s = pd.Series([1.0, 2.0, 3.0, 4.0, np.nan])
    st = summary_stats(s, n_expected=10)
    assert st["n_valid"] == 4 and st["mean"] == 2.5 and st["median"] == 2.5
    assert st["min"] == 1 and st["max"] == 4
    assert st["std"] == pytest.approx(np.std([1, 2, 3, 4], ddof=1), abs=1e-3)
    assert st["missing_pct"] == 60.0
    assert st["p95"] == pytest.approx(np.quantile([1, 2, 3, 4], 0.95), abs=1e-3)


def test_summary_stats_empty():
    st = summary_stats(pd.Series(dtype=float), 24)
    assert st["n_valid"] == 0 and st["mean"] is None and st["missing_pct"] == 100.0


def test_expected_count():
    assert expected_count(pd.Timestamp("2024-01-01"), pd.Timestamp("2024-01-02"), "hour") == 24
    assert expected_count(pd.Timestamp("2024-01-01"), pd.Timestamp("2024-01-11"), "day") == 10


def test_daily_aggregation_uses_local_days_and_coverage_rule():
    # Winter: Budapest = UTC+1, so the local day 2024-01-02 starts at 2024-01-01 23:00 UTC.
    idx = pd.date_range("2024-01-01 23:00", periods=48, freq="h")
    s = pd.Series(np.r_[np.full(24, 10.0), np.full(24, 20.0)], index=idx)
    s.iloc[30:40] = np.nan  # day 2 has only 14/24 valid hours -> below 75 %
    out = aggregate(s, "hour", "day", pd.Timestamp("2024-01-01 23:00"), pd.Timestamp("2024-01-03 23:00"))
    assert out["ts_utc"].iloc[0] == pd.Timestamp("2024-01-01 23:00")
    assert out["value"].iloc[0] == pytest.approx(10.0)
    assert np.isnan(out["value"].iloc[1])
    assert out["coverage"].iloc[1] == pytest.approx(14 / 24)


def test_monthly_aggregation_of_daily_series():
    idx = pd.date_range("2024-01-01", "2024-02-29", freq="D")
    s = pd.Series(np.arange(len(idx), dtype=float), index=idx)
    out = aggregate(s, "day", "month", pd.Timestamp("2024-01-01"), pd.Timestamp("2024-03-01"))
    assert len(out) == 2
    assert out["value"].iloc[0] == pytest.approx(np.arange(31).mean())


def test_hourly_resolution_rejected_for_daily_series():
    with pytest.raises(ValueError):
        aggregate(pd.Series(dtype=float), "day", "hour", pd.Timestamp("2024-01-01"), pd.Timestamp("2024-01-05"))


def test_diurnal_profile_local_time():
    idx = pd.date_range("2024-07-01", periods=24 * 10, freq="h")  # summer: UTC+2
    s = pd.Series((idx.hour == 10).astype(float), index=idx)  # 10 UTC = 12 local
    p = profile(s, "diurnal").set_index("key")
    assert p.loc[12, "mean"] == 1.0 and p.loc[10, "mean"] == 0.0


def test_rolling_mean_latest_requires_coverage():
    idx = pd.date_range("2024-01-01", periods=24, freq="h")
    s = pd.Series(np.full(24, 5.0), index=idx)
    assert rolling_mean_latest(s, 24, idx[-1]) == 5.0
    assert rolling_mean_latest(s.iloc[:10], 24, idx[-1]) is None


def test_exceedance_episodes():
    days = pd.date_range("2024-01-01", periods=10, freq="D")
    daily = pd.DataFrame({"ts_utc": days, "value": [10, 60, 70, 20, 55, np.nan, 80, 90, 10, 10]})
    eps = exceedance_episodes(daily, 50)
    assert [(e["days"], e["peak"]) for e in eps] == [(2, 70.0), (1, 55.0), (2, 90.0)]


def test_weather_join_alignment_end_of_interval():
    obs = pd.Series([1.0, 2.0], index=pd.to_datetime(["2024-01-01 00:00", "2024-01-01 01:00"]))
    w = pd.DataFrame({"temperature_c": [0.0, 10.0, 20.0]}, index=pd.to_datetime(["2024-01-01 00:00", "2024-01-01 01:00", "2024-01-01 02:00"]))
    j = wr.join_weather(obs, w)
    assert j["temperature_c"].tolist() == [10.0, 20.0]  # observation [t, t+1h) -> weather valid at t+1h


def test_correlation_and_strength_labels(rng):
    x = pd.Series(rng.normal(size=500))
    y = -2 * x + rng.normal(scale=0.5, size=500)
    c = wr.correlation(x, y)
    assert c["n"] == 500 and c["spearman_rho"] < -0.8 and "strong negative" in c["strength"]
    small = wr.correlation(x[:10], y[:10])
    assert small["pearson_r"] is None


def test_sector_and_wind_rose():
    deg = pd.Series([0.0, 10.0, 12.0, 90.0, 359.0])
    assert sector_list(wr.sector_of(deg)) == ["N", "N", "NNE", "E", "N"]
    df = pd.DataFrame({"value": [1, 2, 3, 4], "wind_direction_deg": [0, 90, 180, 270], "wind_speed_ms": [2, 2, 0.1, 2]})
    rose = {r["sector"]: r for r in wr.wind_rose(df)}
    assert rose["S"]["n"] == 0  # calm hour excluded
    assert rose["E"]["mean"] == 2


def sector_list(s):
    return s.tolist()


def test_filters_season_and_precip():
    idx = pd.to_datetime(["2024-01-10", "2024-07-10", "2024-07-11"])
    df = pd.DataFrame({"value": [1, 2, 3], "wind_speed_ms": [1, 5, 2], "precipitation_mm": [0, 0, 1.2], "wind_direction_deg": [0, 0, 0]}, index=idx)
    assert len(wr.apply_filters(df, season="summer")) == 2
    assert len(wr.apply_filters(df, precipitation="wet")) == 1
    assert len(wr.apply_filters(df, wind_min=1.5, wind_max=4)) == 1


def test_partial_edge_period_is_not_inflated_by_window_cut():
    """A period cut by the query window is judged against its full calendar length (DST-aware)."""
    idx = pd.date_range("2026-03-01", "2026-04-02", freq="h", inclusive="left")
    s = pd.Series(1.0, index=idx)
    m = aggregate(s, "hour", "month", pd.Timestamp("2026-03-01"), pd.Timestamp("2026-04-02"))
    assert m["n_expected"].tolist() == [743, 720]  # March local has 743 h (DST), April 720 h
    assert m["value"].iloc[0] == 1.0
    assert np.isnan(m["value"].iloc[1])  # only 26 of 720 April hours inside the window
