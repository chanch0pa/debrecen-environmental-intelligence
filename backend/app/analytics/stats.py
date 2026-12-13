"""Descriptive statistics."""
from __future__ import annotations

import numpy as np
import pandas as pd


def _r(x, nd=3):
    if x is None:
        return None
    x = float(x)
    return None if not np.isfinite(x) else round(x, nd)


def summary_stats(values: pd.Series, n_expected: int | None = None) -> dict:
    """Summary of valid values. ``n_expected`` = number of expected records in the period."""
    v = pd.to_numeric(values, errors="coerce").dropna()
    n = int(len(v))
    out = {
        "n_valid": n,
        "n_expected": n_expected,
        "missing_pct": _r(100 * (1 - n / n_expected), 2) if n_expected else None,
        "mean": None, "median": None, "min": None, "max": None, "std": None,
        "p05": None, "p25": None, "p75": None, "p95": None, "p98": None,
    }
    if n == 0:
        return out
    q = v.quantile([0.05, 0.25, 0.75, 0.95, 0.98])
    out.update(
        mean=_r(v.mean()), median=_r(v.median()), min=_r(v.min()), max=_r(v.max()),
        std=_r(v.std(ddof=1)) if n > 1 else None,
        p05=_r(q[0.05]), p25=_r(q[0.25]), p75=_r(q[0.75]), p95=_r(q[0.95]), p98=_r(q[0.98]),
    )
    return out


def expected_count(start: pd.Timestamp, end: pd.Timestamp, interval: str) -> int:
    step = pd.Timedelta(hours=1) if interval == "hour" else pd.Timedelta(days=1)
    return max(int((end - start) / step), 0)
