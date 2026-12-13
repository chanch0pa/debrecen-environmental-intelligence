"""Feature construction for anomaly detection.

All rolling statistics use *past values only* (the window ends one step before the scored
hour), so no feature contains information from the future.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from numpy.lib.stride_tricks import sliding_window_view

BASELINE_WINDOW_H = 168  # 7 days
BASELINE_MIN_PERIODS = 72  # at least 3 days of valid hours

MODEL_FEATURES = [
    "log_value", "robust_z", "delta_1h", "delta_3h", "ratio_24h",
    "hour_sin", "hour_cos", "month_sin", "month_cos", "weekend",
    "temperature_c", "relative_humidity", "wind_speed_ms", "wind_u", "wind_v",
    "precipitation_mm", "log_blh",
]
WEATHER_FEATURES = ["temperature_c", "relative_humidity", "wind_speed_ms", "wind_u", "wind_v", "precipitation_mm", "log_blh"]


def rolling_past_median_mad(values: pd.Series, window: int = BASELINE_WINDOW_H, min_periods: int = BASELINE_MIN_PERIODS,
                            chunk: int = 20000) -> tuple[pd.Series, pd.Series]:
    """Exact rolling median and MAD over the previous ``window`` steps (excluding the current one)."""
    x = values.to_numpy(dtype=float)
    n = len(x)
    med = np.full(n, np.nan)
    mad = np.full(n, np.nan)
    if n <= 1:
        return pd.Series(med, index=values.index), pd.Series(mad, index=values.index)
    padded = np.concatenate([np.full(window, np.nan), x])
    # window for position i covers padded[i : i+window] == x[i-window : i]  (past only)
    for s in range(0, n, chunk):
        e = min(n, s + chunk)
        win = sliding_window_view(padded[s : e + window - 1], window)[: e - s]
        counts = np.sum(~np.isnan(win), axis=1)
        ok = counts >= min_periods
        if not ok.any():
            continue
        w = win[ok]
        with np.errstate(all="ignore"):
            m = np.nanmedian(w, axis=1)
            d = np.nanmedian(np.abs(w - m[:, None]), axis=1)
        idx = np.arange(s, e)[ok]
        med[idx], mad[idx] = m, d
    return pd.Series(med, index=values.index), pd.Series(mad, index=values.index)


MIN_LOG_SCALE = 0.1  # floor for the robust scale in log1p units (~10 % relative change)


def build_features(values: pd.Series, weather: pd.DataFrame | None, min_scale: float = MIN_LOG_SCALE,
                   min_abs_step: float = 0.0) -> pd.DataFrame:
    """``values``: hourly series on a complete UTC grid (NaN = missing/invalid).

    The robust z-score is computed on log1p-transformed concentrations, because ambient
    concentrations are right-skewed; in linear units ordinary peaks would look extreme.
    The reported baseline is the 7-day median in concentration units (the median is preserved
    by the monotonic transform).

    ``weather``: frame indexed by valid time (UTC) with weather columns. Observations covering
    [t, t+1h) are matched to weather valid at t+1h.
    """
    idx = values.index
    f = pd.DataFrame(index=idx)
    f["value"] = values
    logv = np.log1p(values.clip(lower=0))
    med, mad = rolling_past_median_mad(logv)
    # Scale floor: at least ``min_scale`` in log units AND at least ``min_abs_step`` in
    # concentration units, so that tiny absolute changes at low concentrations (e.g. SO2 at
    # a few µg/m³ reported in 0.1 steps) cannot produce large z-scores.
    base = np.expm1(med)
    abs_floor = np.log1p(base.clip(lower=0) + min_abs_step) - np.log1p(base.clip(lower=0))
    scale = np.maximum(np.maximum(1.4826 * mad, min_scale), abs_floor)
    f["baseline"] = np.expm1(med)
    f["baseline_scale"] = scale
    f["robust_z"] = (logv - med) / scale
    f["log_value"] = logv
    prev = values.shift(1)
    f["delta_1h"] = values - prev
    f["delta_3h"] = values - values.shift(3)
    past24 = values.shift(1).rolling(24, min_periods=12).mean()
    f["ratio_24h"] = values / past24.where(past24 > 0)
    hours = idx.hour.to_numpy()
    months = idx.month.to_numpy()
    f["hour_sin"], f["hour_cos"] = np.sin(2 * np.pi * hours / 24), np.cos(2 * np.pi * hours / 24)
    f["month_sin"], f["month_cos"] = np.sin(2 * np.pi * (months - 1) / 12), np.cos(2 * np.pi * (months - 1) / 12)
    f["weekend"] = (idx.dayofweek >= 5).astype(float)
    if weather is not None and not weather.empty:
        w = weather.reindex(idx + pd.Timedelta(hours=1))
        w.index = idx
        for col in ["temperature_c", "relative_humidity", "wind_speed_ms", "precipitation_mm", "wind_direction_deg", "boundary_layer_m"]:
            f[col] = w[col] if col in w else np.nan
        rad = np.deg2rad(f["wind_direction_deg"])
        # Meteorological convention: direction the wind blows FROM.
        f["wind_u"] = -f["wind_speed_ms"] * np.sin(rad)
        f["wind_v"] = -f["wind_speed_ms"] * np.cos(rad)
        f["log_blh"] = np.log1p(f["boundary_layer_m"].clip(lower=0))
    else:
        for col in ["temperature_c", "relative_humidity", "wind_speed_ms", "precipitation_mm", "wind_direction_deg",
                    "boundary_layer_m", "wind_u", "wind_v", "log_blh"]:
            f[col] = np.nan
    return f
