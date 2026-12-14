import numpy as np
import pandas as pd

from app.ml.classify import CATEGORIES, build_events, group_events, hour_category_counts
from app.ml.detectors import MIN_TRAIN_ROWS, run_detectors
from app.ml.features import build_features, rolling_past_median_mad
from app.quality.engine import FLAG_COLUMNS, assess_series


def _series(years=3, seed=3):
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2021-01-01", periods=24 * 365 * years, freq="h")
    h = idx.hour.to_numpy()
    v = 20 + 10 * np.exp(-((h - 8) ** 2) / 6) + rng.lognormal(0, 0.2, len(idx)) * 5
    return pd.Series(v, index=idx)


def _weather(idx, seed=4):
    rng = np.random.default_rng(seed)
    w = pd.DataFrame({
        "temperature_c": rng.normal(10, 8, len(idx)), "relative_humidity": rng.uniform(40, 95, len(idx)),
        "wind_speed_ms": rng.gamma(2, 1.5, len(idx)), "wind_direction_deg": rng.uniform(0, 360, len(idx)),
        "precipitation_mm": np.zeros(len(idx)), "boundary_layer_m": rng.uniform(100, 1500, len(idx)),
    }, index=idx + pd.Timedelta(hours=1))
    return w


def test_rolling_baseline_uses_only_past_values():
    idx = pd.date_range("2024-01-01", periods=300, freq="h")
    s = pd.Series(np.ones(300), index=idx)
    s.iloc[200] = 1000.0
    med, mad = rolling_past_median_mad(s, window=168, min_periods=72)
    assert np.isnan(med.iloc[50])  # not enough history yet
    assert med.iloc[200] == 1.0  # the current value never enters its own baseline
    # Changing a future value must not change earlier baselines (no leakage)
    s2 = s.copy()
    s2.iloc[250:] = 500.0
    med2, _ = rolling_past_median_mad(s2, window=168, min_periods=72)
    pd.testing.assert_series_equal(med.iloc[:251], med2.iloc[:251])


def test_injected_episode_detected_as_environmental_anomaly():
    s = _series()
    ep = slice(24 * 500, 24 * 500 + 10)
    s.iloc[ep] = s.iloc[ep] * 6  # sustained multi-hour elevation
    feats = build_features(s, _weather(s.index), min_abs_step=5)
    q = assess_series(pd.DataFrame({"ts_utc": s.index, "value": s.values, "is_valid": True, "validity": 1}), "no2",
                      s.index[0].to_pydatetime(), (s.index[-1] + pd.Timedelta(hours=1)).to_pydatetime())
    clean = s.notna() & ~q.flags[[c for c in FLAG_COLUMNS if c != "missing"]].any(axis=1)
    det = run_detectors(feats, clean)
    events = build_events(feats, det.scores, q.flags, "no2", verification=pd.Series(1, index=s.index))
    hit = [e for e in events if e.ts_start <= s.index[ep.start + 3] <= e.ts_end]
    assert hit, "injected episode not detected"
    assert hit[0].category == "A"
    assert "cause cannot be established" in hit[0].explanation
    assert set(hit[0].methods) >= {"statistical"}
    assert 0 <= hit[0].anomaly_score <= 1


def test_walk_forward_training_never_uses_scored_year():
    s = _series(years=3)
    feats = build_features(s, None, min_abs_step=5)
    det = run_detectors(feats, s.notna())
    folds = {f.year: f for f in det.folds}
    assert folds[2021].method == "statistical" and folds[2021].reason  # first year: no prior data -> fallback
    for year in (2022, 2023):
        f = folds[year]
        assert f.method.startswith("statistical+isolation_forest")
        assert pd.Timestamp(f.train_end) < pd.Timestamp(year=year, month=1, day=1)
        assert f.n_train >= MIN_TRAIN_ROWS


def test_flatline_candidate_classified_as_sensor_issue():
    s = _series(years=1)
    s.iloc[3000:3012] = 150.0  # elevated AND identical -> sensor-like
    df = pd.DataFrame({"ts_utc": s.index, "value": s.values, "is_valid": True, "validity": 1})
    q = assess_series(df, "no2", s.index[0].to_pydatetime(), (s.index[-1] + pd.Timedelta(hours=1)).to_pydatetime())
    feats = build_features(s, None, min_abs_step=5)
    det = run_detectors(feats, s.notna())
    events = build_events(feats, det.scores, q.flags, "no2")
    ev = [e for e in events if e.ts_start <= s.index[3005] <= e.ts_end]
    assert ev and ev[0].category == "B"
    assert "identical value" in ev[0].explanation
    assert any(c["criterion"].startswith("No data-quality flags") and not c["met"] for c in ev[0].confidence_criteria)


def test_group_events_merges_close_hours():
    idx = pd.date_range("2024-01-01", periods=10, freq="h")
    flags = pd.Series([0, 1, 1, 0, 1, 0, 0, 0, 1, 0], index=idx).astype(bool)
    groups = group_events(flags, max_gap_hours=1)
    assert groups == [(idx[1], idx[4]), (idx[8], idx[8])]


def test_hour_category_counts_separate_missing_from_anomalies():
    idx = pd.date_range("2024-01-01", periods=10, freq="h")
    flags = pd.DataFrame(False, index=idx, columns=FLAG_COLUMNS)
    flags.loc[idx[:3], "missing"] = True
    counts = hour_category_counts(flags, [])
    assert counts["C"] == 3 and counts["E"] == 7 and counts["A"] == 0
    assert set(counts) == set(CATEGORIES)
