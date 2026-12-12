"""Normalization helpers: timestamps, units, validity flags and duplicates."""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from app.core.pollutants import MOLAR_MASS, MOLAR_VOLUME_20C, POLLUTANTS

# EEA validity vocabulary (http://dd.eionet.europa.eu/vocabulary/aq/observationvalidity)
#  1 valid, 2 valid (below detection limit, value = DL), 3 valid (below DL, value = DL/2),
#  4 valid (ozone, CCQM.1 corrected), -1 not valid, -99 not valid (maintenance / calibration)
VALID_FLAGS = {1, 2, 3, 4}
MAINTENANCE_FLAG = -99

# EEA verification vocabulary: 1 verified, 2 preliminary verified, 3 not verified
VERIFICATION_LABELS = {1: "verified", 2: "preliminary verified", 3: "not verified"}

UNIT_ALIASES = {
    "ug.m-3": "µg/m³",
    "µg/m3": "µg/m³",
    "ug/m3": "µg/m³",
    "μg/m³": "µg/m³",  # Greek mu (U+03BC) -> micro sign (U+00B5)
    "µg/m³": "µg/m³",
    "mg.m-3": "mg/m³",
    "mg/m3": "mg/m³",
    "mg/m³": "mg/m³",
    "ppb": "ppb",
    "ppm": "ppm",
}


class UnitConversionError(ValueError):
    pass


def canonical_unit_name(raw_unit: str | None) -> str:
    if raw_unit is None:
        raise UnitConversionError("missing unit")
    key = str(raw_unit).strip()
    if key in UNIT_ALIASES:
        return UNIT_ALIASES[key]
    lowered = key.lower().replace("μ", "u").replace("µ", "u")
    for alias, canon in UNIT_ALIASES.items():
        if alias.lower().replace("μ", "u").replace("µ", "u") == lowered:
            return canon
    raise UnitConversionError(f"unsupported unit: {raw_unit!r}")


def convert_value(value: float | None, raw_unit: str, pollutant: str) -> float | None:
    """Convert a single value to the canonical unit of ``pollutant``.

    Gas mixing ratios (ppb/ppm) are converted at 20 °C and 1013.25 hPa, the reference
    conditions used for EU reporting of gaseous pollutants.
    """
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    target = POLLUTANTS[pollutant].unit
    unit = canonical_unit_name(raw_unit)
    v = float(value)
    if unit in ("ppb", "ppm"):
        if pollutant not in MOLAR_MASS:
            raise UnitConversionError(f"cannot convert mixing ratio for {pollutant}")
        ug = v * MOLAR_MASS[pollutant] / MOLAR_VOLUME_20C  # ppb -> µg/m³
        if unit == "ppm":
            ug *= 1000.0
        unit, v = "µg/m³", ug
    if unit == target:
        return v
    if unit == "µg/m³" and target == "mg/m³":
        return v / 1000.0
    if unit == "mg/m³" and target == "µg/m³":
        return v * 1000.0
    raise UnitConversionError(f"cannot convert {unit} to {target}")


def convert_series(values: pd.Series, raw_units: pd.Series, pollutant: str) -> pd.Series:
    out = np.full(len(values), np.nan)
    vals = pd.to_numeric(values, errors="coerce").to_numpy(dtype=float)
    units = raw_units.astype(str).to_numpy()
    for unit in pd.unique(units):
        mask = units == unit
        factor_probe = convert_value(1.0, unit, pollutant)
        offset_probe = convert_value(0.0, unit, pollutant)
        out[mask] = vals[mask] * (factor_probe - offset_probe) + offset_probe
    return pd.Series(out, index=values.index)


def local_fixed_offset_to_utc(ts: pd.Series, offset_hours: int) -> pd.Series:
    """Convert naive timestamps expressed in a fixed UTC offset to naive UTC."""
    ts = pd.to_datetime(ts)
    if getattr(ts.dt, "tz", None) is not None:
        return ts.dt.tz_convert("UTC").dt.tz_localize(None)
    return ts - pd.Timedelta(hours=offset_hours)


def is_valid_flag(validity: pd.Series) -> pd.Series:
    return validity.isin(list(VALID_FLAGS))


def deduplicate(df: pd.DataFrame, keys: list[str], value_col: str = "value") -> tuple[pd.DataFrame, int, int]:
    """Drop duplicate rows on ``keys``.

    Returns (deduplicated frame, number of exact duplicates, number of conflicting duplicates).
    For conflicting duplicates (same key, different value) the row with the most recent
    ``result_time`` (if present) or the last occurrence is kept.
    """
    if df.empty:
        return df, 0, 0
    dup_mask = df.duplicated(keys, keep=False)
    if not dup_mask.any():
        return df, 0, 0
    dups = df[dup_mask]
    conflicting = 0
    for _, grp in dups.groupby(keys, sort=False):
        if grp[value_col].nunique(dropna=False) > 1:
            conflicting += len(grp) - 1
    exact = int(dup_mask.sum() - df[dup_mask].drop_duplicates(keys).shape[0]) - conflicting
    sort_cols = [c for c in ["result_time"] if c in df.columns]
    if sort_cols:
        df = df.sort_values(sort_cols, kind="stable")
    out = df.drop_duplicates(keys, keep="last").sort_values(keys).reset_index(drop=True)
    return out, max(exact, 0), conflicting
