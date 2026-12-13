"""Event grouping, anomaly classification, transparent confidence and explanations.

Categories
  A  Potential environmental anomaly
  B  Potential sensor or measurement anomaly
  C  Missing or insufficient data
  D  Unusual but potentially valid observation
  E  Normal observation (not stored as events; counted in summaries)

Confidence is a count of satisfied, measurable criteria. It describes how well supported the
classification is - it is NOT a probability that a pollution event occurred.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from app.core.pollutants import POLLUTANTS

CATEGORIES = {
    "A": "Potential environmental anomaly",
    "B": "Potential sensor or measurement anomaly",
    "C": "Missing or insufficient data",
    "D": "Unusual but potentially valid observation",
    "E": "Normal observation",
}
SENSOR_FLAGS = ["spike", "flatline", "out_of_range", "inconsistent", "low_variability"]
METHOD_LABELS = {
    "statistical": "Rolling median/MAD robust z-score",
    "isolation_forest": "Isolation Forest",
    "lof": "Local Outlier Factor",
}


@dataclass
class Event:
    ts_start: pd.Timestamp
    ts_end: pd.Timestamp
    ts_peak: pd.Timestamp
    n_hours: int
    peak_value: float
    baseline: float | None
    robust_z: float | None
    ml_score: float | None
    anomaly_score: float
    methods: list[str]
    category: str = "D"
    confidence: str = "low"
    confidence_points: int = 0
    confidence_criteria: list[dict] = field(default_factory=list)
    quality_context: dict = field(default_factory=dict)
    weather_context: dict | None = None
    explanation: str = ""


def group_events(candidates: pd.Series, max_gap_hours: int = 1) -> list[tuple[pd.Timestamp, pd.Timestamp]]:
    ts = candidates.index[candidates.to_numpy(dtype=bool)]
    if len(ts) == 0:
        return []
    groups, start, prev = [], ts[0], ts[0]
    for t in ts[1:]:
        if (t - prev) > pd.Timedelta(hours=max_gap_hours + 1):
            groups.append((start, prev))
            start = t
        prev = t
    groups.append((start, prev))
    return groups


def _weather_at(features: pd.DataFrame, ts: pd.Timestamp) -> dict | None:
    row = features.loc[ts]
    keys = ["temperature_c", "relative_humidity", "wind_speed_ms", "wind_direction_deg", "precipitation_mm", "boundary_layer_m"]
    vals = {k: (None if pd.isna(row.get(k)) else round(float(row[k]), 2)) for k in keys}
    if all(v is None for v in vals.values()):
        return None
    return vals


def _weather_sentence(pollutant: str, w: dict | None) -> str:
    if not w:
        return "No meteorological data were available for this time, so weather effects could not be assessed."
    parts = []
    ws, blh, pr, t = w.get("wind_speed_ms"), w.get("boundary_layer_m"), w.get("precipitation_mm"), w.get("temperature_c")
    desc = []
    if t is not None:
        desc.append(f"{t:.1f} °C")
    if ws is not None:
        desc.append(f"wind {ws:.1f} m/s")
    if blh is not None:
        desc.append(f"boundary layer ≈{blh:.0f} m")
    if pr is not None and pr > 0:
        desc.append(f"precipitation {pr:.1f} mm/h")
    if desc:
        parts.append("Modelled weather at the time: " + ", ".join(desc) + ".")
    if ws is not None and ws < 2.0 and (blh is None or blh < 400):
        parts.append("Low wind speed and a shallow mixing layer are consistent with poor dispersion, which can raise "
                     "concentrations without any change in emissions.")
    if pollutant == "o3" and t is not None and t >= 25:
        parts.append("High temperatures favour photochemical ozone formation.")
    if pr is not None and pr >= 0.5 and pollutant in ("pm10", "pm25"):
        parts.append("Rain usually lowers particle concentrations, so an increase during precipitation is atypical.")
    return " ".join(parts)


def classify_event(ev: Event, pollutant: str, flags: pd.DataFrame, features: pd.DataFrame, verification: pd.Series | None) -> Event:
    info = POLLUTANTS[pollutant]
    win = flags.loc[ev.ts_start: ev.ts_end]
    near = flags.loc[ev.ts_start - pd.Timedelta(hours=6): ev.ts_end + pd.Timedelta(hours=6)]
    sensor_in_event = {f: int(win[f].sum()) for f in SENSOR_FLAGS if win[f].any()}
    disc_in_event = int(win["discontinuity"].sum())
    near_flags = {f: int(near[f].sum()) for f in SENSOR_FLAGS + ["discontinuity", "invalid"] if near[f].any()}
    context = flags.loc[ev.ts_peak - pd.Timedelta(hours=47): ev.ts_peak, "missing"] | flags.loc[
        ev.ts_peak - pd.Timedelta(hours=47): ev.ts_peak, "invalid"]
    completeness = float(1 - context.mean()) if len(context) else 0.0
    baseline_ok = ev.baseline is not None and np.isfinite(ev.baseline)
    ev.weather_context = _weather_at(features, ev.ts_peak)
    verified = None
    if verification is not None and ev.ts_peak in verification.index and pd.notna(verification.loc[ev.ts_peak]):
        verified = int(verification.loc[ev.ts_peak]) == 1

    if sensor_in_event or (disc_in_event and ev.n_hours == 1):
        ev.category = "B"
    elif completeness < 0.5 or not baseline_ok:
        ev.category = "C"
    elif len(ev.methods) >= 2 and ev.n_hours >= 2:
        ev.category = "A"
    else:
        ev.category = "D"

    criteria = [
        ("Multiple detection methods agree", len(ev.methods) >= 2, f"{len(ev.methods)} method(s): " + ", ".join(METHOD_LABELS[m] for m in ev.methods)),
        ("Sustained for at least 3 hours", ev.n_hours >= 3, f"{ev.n_hours} hour(s)"),
        ("Surrounding data ≥ 90 % complete (48 h)", completeness >= 0.9, f"{completeness * 100:.0f} % complete"),
        ("No data-quality flags within ±6 h", not near_flags, ", ".join(f"{k}: {v}" for k, v in near_flags.items()) or "none"),
        ("Weather data available", ev.weather_context is not None, "available" if ev.weather_context else "missing"),
        ("Data verified by provider", bool(verified), "verified" if verified else ("not verified (near-real-time data)" if verified is False else "unknown")),
        ("Large deviation (robust z ≥ 6)", (ev.robust_z or 0) >= 6, f"z = {ev.robust_z:.1f}" if ev.robust_z is not None else "n/a"),
    ]
    ev.confidence_criteria = [{"criterion": c, "met": bool(m), "detail": d} for c, m, d in criteria]
    ev.confidence_points = sum(1 for _, m, _ in criteria if m)
    ev.confidence = "high" if ev.confidence_points >= 6 else ("medium" if ev.confidence_points >= 4 else "low")
    ev.quality_context = {
        "context_completeness_48h": round(completeness, 3),
        "flags_in_event": sensor_in_event | ({"discontinuity": disc_in_event} if disc_in_event else {}),
        "flags_within_6h": near_flags,
        "verified": verified,
    }
    ev.explanation = explain(ev, pollutant)
    return ev


def explain(ev: Event, pollutant: str) -> str:
    info = POLLUTANTS[pollutant]
    name, unit = info.display, info.unit
    dur = f"{ev.n_hours} hour" + ("s" if ev.n_hours != 1 else "")
    if ev.baseline is not None and np.isfinite(ev.baseline):
        dev = f"reached {ev.peak_value:.1f} {unit}, compared with a recent 7-day median of {ev.baseline:.1f} {unit}"
        if ev.robust_z is not None:
            dev += f" (robust z-score {ev.robust_z:.1f})"
    else:
        dev = f"reached {ev.peak_value:.1f} {unit}; no reliable recent baseline could be computed"
    weather = _weather_sentence(pollutant, ev.weather_context)
    qc = ev.quality_context
    if ev.category == "A":
        return (f"{name} concentration at this station {dev}, elevated over {dur}. "
                f"Detected by {len(ev.methods)} independent methods. Data-quality checks found no missing observations, "
                f"spikes, flatlines or inconsistencies during the event. It is classified as a potential environmental anomaly, "
                f"but its cause cannot be established from these measurements alone. {weather}").strip()
    if ev.category == "B":
        flags = qc.get("flags_in_event", {})
        reasons = []
        if "flatline" in flags:
            reasons.append("the sensor recorded an identical value across an extended interval")
        if "spike" in flags:
            n = flags["spike"]
            reasons.append(f"{'one hourly value' if n == 1 else f'{n} hourly values'} departed sharply from the neighbouring hours "
                           "(spike check), a pattern often caused by measurement glitches")
        if "out_of_range" in flags:
            reasons.append("the value exceeds a physically plausible ambient level")
        if "inconsistent" in flags:
            reasons.append("the value is inconsistent with a related measurement (e.g. NO₂ above NOₓ)")
        if "low_variability" in flags:
            reasons.append("the signal showed almost no variability during the day")
        if "discontinuity" in flags:
            reasons.append("the concentration changed abruptly within one hour")
        reason = "; ".join(reasons) or "data-quality checks flagged the measurements"
        caveat = ("" if ev.n_hours == 1 or "flatline" in flags or "low_variability" in flags else
                  f" Because the elevated values persisted for {dur}, a genuine short pollution episode cannot be ruled out.")
        return (f"An unusual measurement was detected: {name} {dev} over {dur}. However, {reason}. "
                f"This may indicate a measurement or sensor issue rather than a genuine environmental event.{caveat}")
    if ev.category == "C":
        return (f"{name} {dev}, but only {qc.get('context_completeness_48h', 0) * 100:.0f} % of the preceding 48 hours contain valid data. "
                f"There is insufficient data to judge whether this observation is unusual.")
    flagged_by = " and ".join(METHOD_LABELS[m] for m in ev.methods)
    return (f"{name} {dev} over {dur}. Only {flagged_by} flagged this "
            f"{'hour' if ev.n_hours == 1 else 'period'}, so the observation is unusual but potentially valid. "
            f"No data-quality problems were found. {weather}").strip()


def build_events(features: pd.DataFrame, detection: pd.DataFrame, flags: pd.DataFrame, pollutant: str,
                 verification: pd.Series | None = None) -> list[Event]:
    cand = detection["stat_flag"] | detection["if_flag"] | detection["lof_flag"]
    events = []
    for a, b in group_events(cand):
        seg = features.loc[a:b]
        det = detection.loc[a:b]
        peak_ts = seg["value"].idxmax()
        methods = [m for m, col in (("statistical", "stat_flag"), ("isolation_forest", "if_flag"), ("lof", "lof_flag")) if det[col].any()]
        z = seg.loc[peak_ts, "robust_z"]
        ml = det["if_pct"].max()
        z_component = min(abs(float(z)) / 8.0, 1.0) if pd.notna(z) else 0.0
        ml_component = float(ml) if pd.notna(ml) else 0.0
        base = seg.loc[peak_ts, "baseline"]
        ev = Event(
            ts_start=a, ts_end=b, ts_peak=peak_ts, n_hours=int(seg["value"].notna().sum()),
            peak_value=float(seg.loc[peak_ts, "value"]),
            baseline=None if pd.isna(base) else float(base),
            robust_z=None if pd.isna(z) else float(z),
            ml_score=None if pd.isna(ml) else float(ml),
            anomaly_score=round(max(z_component, ml_component), 3),
            methods=methods,
        )
        events.append(classify_event(ev, pollutant, flags, features, verification))
    return events


def hour_category_counts(flags: pd.DataFrame, events: list[Event]) -> dict:
    cat = pd.Series("E", index=flags.index)
    cat[flags["missing"] | flags["invalid"]] = "C"
    for ev in events:
        cat.loc[ev.ts_start: ev.ts_end] = ev.category
    return {k: int((cat == k).sum()) for k in CATEGORIES}
