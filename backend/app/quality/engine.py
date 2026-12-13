"""Transparent, rule-based data-quality assessment for one measurement series.

Every check is deterministic and documented in docs/DATA_METHODOLOGY.md. The checks never
modify measurements; they produce (a) issue records, (b) per-timestamp flags used by the
anomaly classifier and (c) a quality score computed from measurable ratios.

Checks
  missing_data            expected timestamps with no record (gaps)
  invalid_flag            records flagged not valid by the data provider (validity -1)
  maintenance             records flagged as calibration / maintenance (validity -99)
  invalid_value           negative or non-numeric values carrying a valid flag
  out_of_range            values above a physically plausible ambient maximum
  spike                   isolated jump that reverts within one step (classic sensor glitch)
  discontinuity           abrupt level change that does not revert
  flatline                identical value repeated for an implausibly long run
  low_variability         a day with almost no variance (stuck / drifting sensor)
  irregular_interval      timestamps not aligned to the reporting interval
  duplicate               duplicate records removed during ingestion (from sync runs)
  cross_pollutant_inconsistency  NO2 > NOx (as NO2) or PM2.5 > PM10 at the same time
  station_inconsistency   strong disagreement with another station measuring the same pollutant
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

import numpy as np
import pandas as pd

from app.core.pollutants import POLLUTANTS

FLAG_COLUMNS = [
    "missing", "invalid", "out_of_range", "spike", "discontinuity", "flatline",
    "low_variability", "inconsistent",
]

SCORE_WEIGHTS = {
    "completeness": 40,
    "validity": 25,
    "flatline_free": 15,
    "spike_free": 10,
    "consistency": 10,
}


@dataclass
class Issue:
    issue_type: str
    severity: str
    ts_start: datetime
    ts_end: datetime
    n_points: int
    detail: str
    value: float | None = None


@dataclass
class QualityResult:
    metrics: dict
    score: float | None
    components: dict
    issues: list[Issue] = field(default_factory=list)
    flags: pd.DataFrame = field(default_factory=pd.DataFrame)


def _runs(mask: pd.Series) -> list[tuple[int, int]]:
    """Return (start_idx, end_idx) inclusive positional runs where mask is True."""
    arr = mask.to_numpy(dtype=bool)
    if not arr.any():
        return []
    padded = np.concatenate([[False], arr, [False]])
    diff = np.diff(padded.astype(int))
    starts = np.flatnonzero(diff == 1)
    ends = np.flatnonzero(diff == -1) - 1
    return list(zip(starts.tolist(), ends.tolist()))


def robust_scale(x: pd.Series | np.ndarray) -> float:
    x = pd.Series(x).dropna()
    if len(x) < 5:
        return float("nan")
    mad = float(np.median(np.abs(x - np.median(x))))
    return 1.4826 * mad


def grade(score: float | None) -> str:
    if score is None:
        return "n/a"
    if score >= 90:
        return "good"
    if score >= 75:
        return "fair"
    if score >= 50:
        return "poor"
    return "critical"


def compute_score(metrics: dict) -> tuple[float | None, dict]:
    expected = metrics["expected"]
    if expected == 0:
        return None, {}
    present = max(metrics["present"], 1)
    valid = max(metrics["valid"], 1)
    # Completeness = valid data capture (valid records / expected), as in EU data-capture rules.
    completeness = metrics["valid"] / expected
    validity = metrics["valid"] / present if metrics["present"] else 0.0
    flat_share = metrics["flatline_points"] / valid
    spike_share = (metrics["spike_points"] + metrics["discontinuity_points"]) / valid
    incons_share = (metrics["inconsistent_points"] + metrics["out_of_range"]) / valid
    comps = {
        "completeness": completeness,
        "validity": validity,
        # Penalties saturate: 10 % flatlined, 1 % spiky or 5 % inconsistent values => 0 points
        "flatline_free": max(0.0, 1 - flat_share * 10),
        "spike_free": max(0.0, 1 - spike_share * 100),
        "consistency": max(0.0, 1 - incons_share * 20),
    }
    if metrics["present"] == 0:
        comps = {k: 0.0 for k in comps}
    score = sum(SCORE_WEIGHTS[k] * v for k, v in comps.items())
    return round(score, 1), {k: round(v, 4) for k, v in comps.items()}


def assess_series(
    df: pd.DataFrame,
    pollutant: str,
    start: datetime,
    end: datetime,
    interval: str = "hour",
    companions: dict[str, pd.DataFrame] | None = None,
    duplicates_removed: int = 0,
) -> QualityResult:
    """Assess ``df`` (columns ts_utc, value, is_valid, validity) over [start, end).

    ``companions``: optional related series keyed by role: "nox" (for NO2), "pm10" (for PM2.5),
    and "station:<id>" (same pollutant at another station). Each has columns ts_utc, value, is_valid.
    """
    info = POLLUTANTS[pollutant]
    freq = "h" if interval == "hour" else "D"
    step = pd.Timedelta(hours=1) if interval == "hour" else pd.Timedelta(days=1)
    grid = pd.date_range(pd.Timestamp(start).floor(freq), pd.Timestamp(end) - step, freq=freq)
    issues: list[Issue] = []

    df = df.copy()
    if not df.empty:
        df["ts_utc"] = pd.to_datetime(df["ts_utc"])
        df = df[(df["ts_utc"] >= grid[0]) & (df["ts_utc"] <= grid[-1])] if len(grid) else df.iloc[0:0]
    irregular = df[df["ts_utc"] != df["ts_utc"].dt.floor(freq)] if not df.empty else df
    if len(irregular):
        issues.append(Issue("irregular_interval", "medium", irregular["ts_utc"].min().to_pydatetime(),
                            irregular["ts_utc"].max().to_pydatetime(), len(irregular),
                            f"{len(irregular)} timestamps not aligned to the {interval} grid"))
        df = df.drop(irregular.index)
    df = df.drop_duplicates("ts_utc", keep="last").set_index("ts_utc").reindex(grid)
    df.index.name = "ts_utc"

    present = df["value"].notna() | df["validity"].notna() if "validity" in df else df["value"].notna()
    valid = df["is_valid"].fillna(False).astype(bool) & df["value"].notna()
    values = df["value"].where(valid)
    flags = pd.DataFrame(False, index=grid, columns=FLAG_COLUMNS)
    flags["missing"] = ~present

    # --- Missing observations (gaps)
    for a, b in _runs(~present):
        n = b - a + 1
        hours = n if interval == "hour" else n * 24
        if interval == "hour" and n < 3:
            continue
        sev = "high" if hours >= 24 else ("medium" if hours >= 6 else "low")
        issues.append(Issue("missing_data", sev, grid[a].to_pydatetime(), grid[b].to_pydatetime(), n,
                            f"No record for {n} consecutive {interval}(s)"))

    # --- Provider validity flags
    validity = pd.to_numeric(df.get("validity"), errors="coerce") if "validity" in df else pd.Series(np.nan, index=grid)
    maint = present & (validity == -99)
    invalid_flag = present & ~valid & ~maint & validity.notna() & ~validity.isin([1, 2, 3, 4])
    for mask, itype, label in ((maint, "maintenance", "flagged as maintenance/calibration (validity -99)"),
                               (invalid_flag, "invalid_flag", "flagged not valid by the data provider (validity -1)")):
        for a, b in _runs(mask):
            n = b - a + 1
            issues.append(Issue(itype, "low" if n < 6 else "medium", grid[a].to_pydatetime(), grid[b].to_pydatetime(), n,
                                f"{n} record(s) {label}"))
    flags["invalid"] = present & ~valid

    # --- Invalid values carrying a valid flag
    bad_val = present & validity.isin([1, 2, 3, 4]) & (df["value"].isna() | (df["value"] < 0))
    for a, b in _runs(bad_val):
        issues.append(Issue("invalid_value", "medium", grid[a].to_pydatetime(), grid[b].to_pydatetime(), b - a + 1,
                            "Negative or non-numeric value despite a valid flag"))

    # --- Physically implausible values
    oor = valid & (df["value"] > info.plausible_max)
    flags["out_of_range"] = oor
    for a, b in _runs(oor):
        issues.append(Issue("out_of_range", "high", grid[a].to_pydatetime(), grid[b].to_pydatetime(), b - a + 1,
                            f"Value above plausible ambient maximum ({info.plausible_max:g} {info.unit})",
                            float(df["value"].iloc[a:b + 1].max())))

    spike_pts = disc_pts = flat_pts = lowvar_pts = 0
    if interval == "hour" and valid.sum() >= 24:
        v = values
        d_prev = v - v.shift(1)
        d_next = v.shift(-1) - v
        scale = robust_scale(d_prev)
        if not np.isfinite(scale) or scale == 0:
            scale = info.min_spike_delta / 6
        thr = max(info.min_spike_delta, 6 * scale)
        spike = ((d_prev > thr) & (d_next < -thr)) | ((d_prev < -thr) & (d_next > thr))
        # A single-hour reversal is only a glitch if the jump is large relative to both neighbours.
        neighbour_mean = (v.shift(1) + v.shift(-1)) / 2
        spike &= (v - neighbour_mean).abs() > thr
        disc_thr = max(2 * info.min_spike_delta, 10 * scale)
        discontinuity = (d_prev.abs() > disc_thr) & ~spike & ~spike.shift(-1, fill_value=False)
        flags["spike"] = spike.fillna(False)
        flags["discontinuity"] = discontinuity.fillna(False)
        spike_pts, disc_pts = int(flags["spike"].sum()), int(flags["discontinuity"].sum())
        for ts in flags.index[flags["spike"]]:
            issues.append(Issue("spike", "medium", ts.to_pydatetime(), ts.to_pydatetime(), 1,
                                f"Isolated jump of {d_prev.loc[ts]:+.1f} {info.unit} reverting within one hour "
                                f"(threshold {thr:.1f})", float(v.loc[ts])))
        for ts in flags.index[flags["discontinuity"]]:
            issues.append(Issue("discontinuity", "low", ts.to_pydatetime(), ts.to_pydatetime(), 1,
                                f"Abrupt change of {d_prev.loc[ts]:+.1f} {info.unit} within one hour "
                                f"(threshold {disc_thr:.1f})", float(v.loc[ts])))

        # --- Flatline: identical consecutive values
        rounded = v.round(3)
        same = (rounded == rounded.shift(1)) & rounded.notna()
        run_id = (~same).cumsum()
        run_len = same.groupby(run_id).transform("sum") + 1
        flat = rounded.notna() & (run_len >= info.flatline_hours)
        flags["flatline"] = flat
        flat_pts = int(flat.sum())
        for a, b in _runs(flat):
            n = b - a + 1
            val = float(v.iloc[a])
            issues.append(Issue("flatline", "high" if n >= 24 else "medium", grid[a].to_pydatetime(), grid[b].to_pydatetime(), n,
                                f"Identical value {val:g} {info.unit} repeated for {n} consecutive hours", val))

        # --- Low variability: a full day reporting at most two distinct values (stuck sensor
        # signature that is independent of concentration level and reporting resolution).
        daily = rounded.groupby(v.index.floor("D"))
        stats = pd.DataFrame({"n": daily.count(), "distinct": daily.nunique(), "std": daily.std()})
        lowvar_days = stats[(stats["n"] >= 18) & (stats["distinct"] <= 2)]
        for day in lowvar_days.index:
            day_mask = (v.index.floor("D") == day) & ~flat.to_numpy()
            if day_mask.sum() < 12:
                continue
            flags.loc[day_mask, "low_variability"] = True
            lowvar_pts += int(day_mask.sum())
            issues.append(Issue("low_variability", "low", day.to_pydatetime(), (day + pd.Timedelta(hours=23)).to_pydatetime(),
                                int(day_mask.sum()), f"Only {int(stats.loc[day, 'distinct'])} distinct value(s) reported during the day"))

    # --- Cross-pollutant / cross-station consistency
    incons_pts = 0
    for role, comp in (companions or {}).items():
        if comp is None or comp.empty:
            continue
        c = comp.copy()
        c["ts_utc"] = pd.to_datetime(c["ts_utc"])
        c = c[c["is_valid"].astype(bool)].drop_duplicates("ts_utc").set_index("ts_utc")["value"].reindex(grid)
        if role in ("nox", "pm10"):
            # NO2 cannot exceed NOx expressed as NO2; PM2.5 cannot exceed PM10 (5 % + small tolerance).
            bad = valid & c.notna() & (values > c * 1.05 + 2.0)
            label = "NO₂ exceeds NOₓ (as NO₂)" if role == "nox" else "PM2.5 exceeds PM10"
            itype = "cross_pollutant_inconsistency"
        elif role.startswith("station:"):
            diff = values - c
            sc = robust_scale(diff)
            if not np.isfinite(sc) or sc == 0:
                continue
            bad = valid & c.notna() & (diff.abs() > np.maximum(8 * sc, 3 * info.min_spike_delta))
            label = f"Strong disagreement with station {role.split(':', 1)[1]}"
            itype = "station_inconsistency"
        else:
            continue
        flags["inconsistent"] |= bad.fillna(False)
        incons_pts += int(bad.sum())
        for a, b in _runs(bad.fillna(False)):
            issues.append(Issue(itype, "medium", grid[a].to_pydatetime(), grid[b].to_pydatetime(), b - a + 1, label,
                                float(values.iloc[a:b + 1].max())))

    if duplicates_removed:
        issues.append(Issue("duplicate", "low", grid[0].to_pydatetime(), grid[-1].to_pydatetime(), duplicates_removed,
                            f"{duplicates_removed} duplicate record(s) removed during ingestion"))

    n_expected = len(grid)
    metrics = {
        "interval": interval,
        "expected": n_expected,
        "present": int(present.sum()),
        "valid": int(valid.sum()),
        "missing": int((~present).sum()),
        "invalid": int((present & ~valid).sum()),
        "maintenance": int(maint.sum()),
        "duplicates": int(duplicates_removed),
        "out_of_range": int(oor.sum()),
        "spike_points": spike_pts,
        "discontinuity_points": disc_pts,
        "flatline_points": flat_pts,
        "low_variability_points": lowvar_pts,
        "inconsistent_points": incons_pts,
        "irregular_points": int(len(irregular)),
    }
    metrics["completeness_pct"] = round(100 * metrics["present"] / n_expected, 2) if n_expected else None
    metrics["valid_pct"] = round(100 * metrics["valid"] / n_expected, 2) if n_expected else None
    metrics["missing_pct"] = round(100 * metrics["missing"] / n_expected, 2) if n_expected else None
    metrics["suspected_sensor_problems"] = spike_pts + flat_pts + lowvar_pts + metrics["out_of_range"]
    score, components = compute_score(metrics)
    metrics["grade"] = grade(score)
    return QualityResult(metrics=metrics, score=score, components=components, issues=issues, flags=flags)
