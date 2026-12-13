"""Anomaly detectors.

1. Statistical baseline: robust z-score against the rolling 7-day median / MAD (past only).
2. Isolation Forest and Local Outlier Factor (novelty mode), trained walk-forward: the model
   that scores calendar year Y is fitted only on data from the two years before Y, and only
   on hours that passed the data-quality checks. Decision thresholds are the 99.5th percentile
   of the *training* score distribution, so they are not tuned on the data being scored.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.neighbors import LocalOutlierFactor
from sklearn.preprocessing import StandardScaler

from app.ml.features import MODEL_FEATURES

log = logging.getLogger(__name__)

ROBUST_Z_THRESHOLD = 4.0
ML_MIN_Z = 2.5  # ML-only detections must also be elevated relative to the baseline
TRAIN_YEARS = 2
MIN_TRAIN_ROWS = 2000  # roughly three months of hourly data
THRESHOLD_QUANTILE = 0.995
LOF_MAX_TRAIN = 4000
RANDOM_STATE = 42


@dataclass
class FoldInfo:
    year: int
    train_start: str | None
    train_end: str | None
    n_train: int
    n_scored: int
    method: str
    reason: str | None = None
    if_threshold: float | None = None
    lof_threshold: float | None = None


@dataclass
class DetectionResult:
    scores: pd.DataFrame  # index = ts; columns stat_flag, if_score, if_pct, if_flag, lof_score, lof_flag
    folds: list[FoldInfo] = field(default_factory=list)


def statistical_flags(features: pd.DataFrame, threshold: float = ROBUST_Z_THRESHOLD) -> pd.Series:
    return (features["robust_z"] >= threshold) & features["value"].notna()


def _prepare(train: pd.DataFrame, score: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, list[str]]:
    cols = [c for c in MODEL_FEATURES if train[c].notna().mean() > 0.5]
    med = train[cols].median()
    xtr = train[cols].fillna(med).replace([np.inf, -np.inf], np.nan).fillna(0.0)
    xsc = score[cols].fillna(med).replace([np.inf, -np.inf], np.nan).fillna(0.0)
    scaler = StandardScaler().fit(xtr)
    return scaler.transform(xtr), scaler.transform(xsc), cols


def run_detectors(features: pd.DataFrame, clean_mask: pd.Series) -> DetectionResult:
    """``clean_mask``: True for hours eligible as training data (valid and no quality flags)."""
    out = pd.DataFrame(index=features.index)
    out["stat_flag"] = statistical_flags(features)
    out["if_score"] = np.nan
    out["if_pct"] = np.nan
    out["if_flag"] = False
    out["lof_score"] = np.nan
    out["lof_flag"] = False
    folds: list[FoldInfo] = []
    usable = features["value"].notna() & features["robust_z"].notna()
    years = sorted(set(features.index[usable].year))
    for year in years:
        y0, y1 = pd.Timestamp(year=year, month=1, day=1), pd.Timestamp(year=year + 1, month=1, day=1)
        tr0 = pd.Timestamp(year=year - TRAIN_YEARS, month=1, day=1)
        score_idx = features.index[(features.index >= y0) & (features.index < y1) & usable]
        train_mask = (features.index >= tr0) & (features.index < y0) & usable & clean_mask
        train = features[train_mask]
        if len(train) < MIN_TRAIN_ROWS:
            folds.append(FoldInfo(year, None, None, len(train), len(score_idx), "statistical",
                                  f"Only {len(train)} clean training hours before {year} (minimum {MIN_TRAIN_ROWS}); "
                                  "statistical baseline used without machine-learning models."))
            continue
        xtr, xsc, _cols = _prepare(train, features.loc[score_idx])
        iso = IsolationForest(n_estimators=200, contamination="auto", random_state=RANDOM_STATE, n_jobs=1).fit(xtr)
        tr_scores = -iso.score_samples(xtr)
        sc_scores = -iso.score_samples(xsc)
        if_thr = float(np.quantile(tr_scores, THRESHOLD_QUANTILE))
        sorted_tr = np.sort(tr_scores)
        out.loc[score_idx, "if_score"] = sc_scores
        out.loc[score_idx, "if_pct"] = np.searchsorted(sorted_tr, sc_scores, side="right") / len(sorted_tr)
        out.loc[score_idx, "if_flag"] = sc_scores > if_thr

        rng = np.random.default_rng(RANDOM_STATE)
        sub = xtr if len(xtr) <= LOF_MAX_TRAIN else xtr[rng.choice(len(xtr), LOF_MAX_TRAIN, replace=False)]
        lof = LocalOutlierFactor(n_neighbors=35, novelty=True).fit(sub)
        lof_tr = -lof.negative_outlier_factor_
        lof_thr = float(np.quantile(lof_tr, THRESHOLD_QUANTILE))
        lof_sc = -lof.score_samples(xsc)
        out.loc[score_idx, "lof_score"] = lof_sc
        out.loc[score_idx, "lof_flag"] = lof_sc > lof_thr
        folds.append(FoldInfo(year, str(train.index.min()), str(train.index.max()), len(train), len(score_idx),
                              "statistical+isolation_forest+lof", None, round(if_thr, 4), round(lof_thr, 4)))
    elevated = features["robust_z"] >= ML_MIN_Z
    out["if_flag"] = out["if_flag"].astype(bool) & elevated
    out["lof_flag"] = out["lof_flag"].astype(bool) & elevated
    return DetectionResult(scores=out, folds=folds)
