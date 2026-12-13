"""Relationships between pollutant concentrations and meteorology.

Alignment: an hourly observation covering [t, t+1h) is joined with weather valid at t+1h
(Open-Meteo instantaneous values at the end of the hour and precipitation summed over it).
Weather values are gridded model/reanalysis estimates for the station's location, not
on-site measurements. Correlation describes association only; it does not establish cause.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats as sstats

WEATHER_VARS = {
    "temperature_c": ("Temperature", "°C"),
    "relative_humidity": ("Relative humidity", "%"),
    "wind_speed_ms": ("Wind speed", "m/s"),
    "precipitation_mm": ("Precipitation", "mm/h"),
    "pressure_hpa": ("Surface pressure", "hPa"),
    "boundary_layer_m": ("Boundary-layer height", "m"),
}
SECTORS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
SEASONS = {"winter": (12, 1, 2), "spring": (3, 4, 5), "summer": (6, 7, 8), "autumn": (9, 10, 11)}


def join_weather(obs: pd.Series, weather: pd.DataFrame) -> pd.DataFrame:
    """``obs``: valid hourly values indexed by interval start. Returns joined frame indexed by obs time."""
    df = pd.DataFrame({"value": obs.dropna()})
    if weather is None or weather.empty or df.empty:
        return df.assign(**{k: np.nan for k in list(WEATHER_VARS) + ["wind_direction_deg"]})
    w = weather.reindex(df.index + pd.Timedelta(hours=1))
    w.index = df.index
    for col in list(WEATHER_VARS) + ["wind_direction_deg"]:
        df[col] = w[col] if col in w else np.nan
    return df


def apply_filters(df: pd.DataFrame, season: str | None = None, wind_min: float | None = None, wind_max: float | None = None,
                  precipitation: str | None = None, sector: str | None = None) -> pd.DataFrame:
    out = df
    if season and season in SEASONS:
        out = out[out.index.month.isin(SEASONS[season])]
    if wind_min is not None:
        out = out[out["wind_speed_ms"] >= wind_min]
    if wind_max is not None:
        out = out[out["wind_speed_ms"] <= wind_max]
    if precipitation == "dry":
        out = out[out["precipitation_mm"] <= 0.0]
    elif precipitation == "wet":
        out = out[out["precipitation_mm"] > 0.0]
    if sector and sector in SECTORS:
        out = out[sector_of(out["wind_direction_deg"]) == sector]
    return out


def sector_of(deg: pd.Series) -> pd.Series:
    idx = (((deg % 360) + 11.25) // 22.5).astype("Int64") % 16
    return idx.map(lambda i: SECTORS[int(i)] if pd.notna(i) else None)


def correlation(x: pd.Series, y: pd.Series) -> dict:
    m = x.notna() & y.notna()
    n = int(m.sum())
    if n < 30 or x[m].nunique() < 3 or y[m].nunique() < 3:
        return {"n": n, "pearson_r": None, "pearson_p": None, "spearman_rho": None, "spearman_p": None,
                "note": "insufficient paired data (n < 30 or constant)"}
    pr, pp = sstats.pearsonr(x[m], y[m])
    sr, sp = sstats.spearmanr(x[m], y[m])
    return {"n": n, "pearson_r": round(float(pr), 3), "pearson_p": float(pp), "spearman_rho": round(float(sr), 3),
            "spearman_p": float(sp), "strength": describe_strength(float(sr))}


def describe_strength(rho: float) -> str:
    a = abs(rho)
    word = "negligible" if a < 0.1 else "weak" if a < 0.3 else "moderate" if a < 0.5 else "strong"
    if word == "negligible":
        return "negligible association"
    return f"{word} {'positive' if rho > 0 else 'negative'} association"


def binned_means(df: pd.DataFrame, var: str, bins: int = 8) -> list[dict]:
    d = df[["value", var]].dropna()
    if len(d) < 30 or d[var].nunique() < 3:
        return []
    if var == "precipitation_mm":
        edges = [-0.001, 0.0, 0.2, 1.0, 3.0, np.inf]
    else:
        edges = np.unique(np.quantile(d[var], np.linspace(0, 1, bins + 1)))
    if len(edges) < 3:
        return []
    cats = pd.cut(d[var], edges, include_lowest=True, duplicates="drop")
    g = d.groupby(cats, observed=True)["value"]
    out = []
    for interval, grp in g:
        out.append({"bin_low": float(interval.left), "bin_high": float(interval.right) if np.isfinite(interval.right) else None,
                    "mean": round(float(grp.mean()), 3), "median": round(float(grp.median()), 3), "n": int(len(grp))})
    return out


def wind_rose(df: pd.DataFrame) -> list[dict]:
    d = df[["value", "wind_direction_deg", "wind_speed_ms"]].dropna()
    d = d[d["wind_speed_ms"] >= 0.5]  # direction is undefined in calm conditions
    if d.empty:
        return []
    secs = sector_of(d["wind_direction_deg"])
    g = d.groupby(secs)["value"]
    total = len(d)
    return [{"sector": s, "mean": round(float(g.get_group(s).mean()), 3) if s in g.groups else None,
             "n": int(len(g.get_group(s))) if s in g.groups else 0,
             "frequency_pct": round(100 * len(g.get_group(s)) / total, 2) if s in g.groups else 0.0} for s in SECTORS]


def correlation_matrix(frame: pd.DataFrame) -> dict:
    cols = [c for c in frame.columns if frame[c].notna().sum() >= 30]
    if len(cols) < 2:
        return {"variables": cols, "matrix": []}
    m = frame[cols].corr(method="spearman", min_periods=30)
    return {"variables": cols, "matrix": [[None if pd.isna(v) else round(float(v), 3) for v in row] for row in m.to_numpy()]}


def sample_points(df: pd.DataFrame, var: str, max_points: int = 1500, seed: int = 0) -> list[list[float]]:
    d = df[["value", var]].dropna()
    if len(d) > max_points:
        d = d.sample(max_points, random_state=seed)
    return [[round(float(a), 3), round(float(b), 3)] for b, a in zip(d["value"], d[var])]
