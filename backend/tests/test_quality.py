import numpy as np
import pandas as pd
import pytest

from app.quality.engine import assess_series, compute_score, grade
from tests.conftest import hourly_frame


def _base(n=24 * 20, seed=1):
    rng = np.random.default_rng(seed)
    h = np.arange(n) % 24
    return 20 + 8 * np.sin(2 * np.pi * h / 24) + rng.normal(0, 2, n)


def _assess(df, pollutant="no2", **kw):
    start = df.ts_utc.min().to_pydatetime()
    end = (df.ts_utc.max() + pd.Timedelta(hours=1)).to_pydatetime()
    return assess_series(df, pollutant, start, end, "hour", **kw)


def test_clean_series_scores_high():
    r = _assess(hourly_frame(_base()))
    assert r.metrics["missing"] == 0 and r.metrics["invalid"] == 0
    assert r.metrics["flatline_points"] == 0 and r.metrics["spike_points"] == 0
    assert r.score == pytest.approx(100.0)
    assert grade(r.score) == "good"


def test_missing_gap_detected_and_missing_is_not_value():
    df = hourly_frame(_base())
    df = df.drop(df.index[100:130])  # 30-hour gap
    r = _assess(df)
    gaps = [i for i in r.issues if i.issue_type == "missing_data"]
    assert len(gaps) == 1 and gaps[0].n_points == 30 and gaps[0].severity == "high"
    assert r.metrics["missing"] == 30
    assert r.flags["missing"].sum() == 30
    assert r.metrics["completeness_pct"] == pytest.approx(100 * (480 - 30) / 480, abs=0.01)


def test_short_gaps_below_three_hours_not_reported_as_issues_but_counted():
    df = hourly_frame(_base())
    df = df.drop(df.index[[50, 51]])
    r = _assess(df)
    assert r.metrics["missing"] == 2
    assert not [i for i in r.issues if i.issue_type == "missing_data"]


def test_flatline_detected():
    v = _base()
    v[200:212] = 17.25
    r = _assess(hourly_frame(v))
    flats = [i for i in r.issues if i.issue_type == "flatline"]
    assert len(flats) == 1 and flats[0].n_points == 12
    assert r.flags["flatline"].sum() == 12
    assert r.components["flatline_free"] < 1


def test_spike_detected_and_not_counted_as_discontinuity():
    v = _base()
    v[300] += 250
    r = _assess(hourly_frame(v))
    assert r.metrics["spike_points"] == 1
    assert r.flags["spike"].iloc[300]
    assert r.metrics["discontinuity_points"] <= 1  # the recovery step is not double counted as a separate discontinuity at 300


def test_level_shift_detected_as_discontinuity():
    v = _base()
    v[300:] += 200
    r = _assess(hourly_frame(v))
    assert r.flags["discontinuity"].iloc[300]
    assert r.metrics["spike_points"] == 0


def test_out_of_range_and_provider_flags():
    v = _base()
    v[10] = 5000  # NO2 above plausible maximum
    validity = np.ones(len(v), dtype=int)
    validity[20:25] = -1
    validity[30:33] = -99
    df = hourly_frame(v, validity=validity, valid=validity == 1)
    r = _assess(df)
    types = {i.issue_type for i in r.issues}
    assert {"out_of_range", "invalid_flag", "maintenance"} <= types
    assert r.metrics["invalid"] == 8
    assert r.metrics["maintenance"] == 3


def test_negative_value_with_valid_flag_is_invalid_value():
    v = _base()
    df = hourly_frame(v)
    df.loc[40, "value"] = -5.0
    df.loc[40, "is_valid"] = False  # ingestion marks negatives invalid
    r = _assess(df)
    assert any(i.issue_type == "invalid_value" for i in r.issues)


def test_no2_above_nox_inconsistency():
    v = _base()
    nox = hourly_frame(v * 1.8)
    v[50:53] = v[50:53] * 3  # NO2 > NOx
    r = _assess(hourly_frame(v), companions={"nox": nox})
    inc = [i for i in r.issues if i.issue_type == "cross_pollutant_inconsistency"]
    assert inc and r.metrics["inconsistent_points"] == 3


def test_low_variability_day():
    v = _base(24 * 5)
    v[48:72] = np.where(np.arange(24) % 2 == 0, 3.1, 3.2)  # alternating two values all day (not a flatline)
    r = _assess(hourly_frame(v), pollutant="so2")
    assert any(i.issue_type == "low_variability" for i in r.issues)


def test_irregular_timestamps_reported():
    df = hourly_frame(_base(48))
    extra = pd.DataFrame({"ts_utc": [pd.Timestamp("2024-01-01 05:30")], "value": [10.0], "is_valid": [True], "validity": [1], "verification": [1]})
    r = _assess(pd.concat([df, extra], ignore_index=True))
    assert r.metrics["irregular_points"] == 1


def test_score_formula_is_transparent():
    m = {"expected": 100, "present": 90, "valid": 80, "flatline_points": 0, "spike_points": 0, "discontinuity_points": 0,
         "inconsistent_points": 0, "out_of_range": 0}
    score, comps = compute_score(m)
    # 40*0.8 + 25*(80/90) + 15 + 10 + 10
    assert score == pytest.approx(40 * 0.8 + 25 * 80 / 90 + 35, abs=0.1)
    assert comps["completeness"] == pytest.approx(0.8)
    assert compute_score({**m, "expected": 0})[0] is None
