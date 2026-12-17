# Machine-learning and anomaly methodology

Code: `backend/app/ml/features.py`, `detectors.py`, `classify.py`; orchestration in `backend/app/services/analysis.py`.

## Scope

Anomaly detection runs on every **hourly** series of a primary pollutant (NO₂, O₃, SO₂, CO, PM10) at stations with accessible data. Daily reference-method series (PM10, PM2.5) and the auxiliary NOₓ series get data-quality assessment only, because daily values are too sparse for the hourly feature set and NOₓ duplicates NO₂ information. Detection looks for **unusually high** concentrations. Unusually low values are handled by the data-quality checks (flat-lines, low variability, invalid flags), not as environmental anomalies.

## Pipeline

```mermaid
flowchart LR
  O["Normalised hourly series"] --> Q["Data-quality flags<br/>per hour"]
  O --> F["Features<br/>(past-only)"]
  W["Hourly weather (ERA5)"] --> F
  F --> S["Statistical baseline<br/>robust z ≥ 4"]
  F --> M["Walk-forward IF + LOF<br/>> 99.5th training percentile<br/>and z ≥ 2.5"]
  S & M --> G["Candidate hours → events<br/>(gaps ≤ 1 h merged)"]
  Q --> C["Classification A–E<br/>confidence (7 criteria)"]
  G --> C --> X["Explanation"] --> DB[("anomaly_events")]
```

1. **Receive** the normalised hourly series. Only valid values are used, and invalid and missing hours are NaN.
2. **Check quality:** the data-quality engine produces per-hour flags (missing, invalid, spike, discontinuity, flat-line, low variability, out-of-range, inconsistency).
3. **Prepare** the hours that are valid and unflagged. These are the only ones eligible as training data.
4. **Construct features.**
5. **Detect** with the statistical baseline and two ML models.
6. **Classify** the events.
7. **Score** them.
8. **Explain** them.
9. **Store** them, tagged with the analysis run.
10. **Display** them via `/api/anomalies`.

## Features (`features.py`)

| Feature | Definition | Leakage control |
|---|---|---|
| `log_value` | log(1 + concentration) | — |
| `baseline`, `scale` | median and 1.4826 × MAD of log values over the **preceding** 168 hours (≥ 72 valid) | window ends at t − 1 h |
| `robust_z` | (log_value − baseline) / max(scale, floor) | past-only baseline |
| `delta_1h`, `delta_3h` | change vs. 1 h and 3 h earlier | past values only |
| `ratio_24h` | value / mean of the previous 24 h (≥ 12 valid) | past values only |
| `hour_sin/cos`, `month_sin/cos`, `weekend` | local-time cycles | calendar only |
| `temperature_c`, `relative_humidity`, `wind_speed_ms`, `wind_u`, `wind_v`, `precipitation_mm`, `log_blh` | ERA5 at the end of the hour | concurrent weather (an exogenous condition, not the target) |

The log transform makes the scale of right-skewed concentrations comparable between clean and polluted periods. The robust statistics (median, MAD) stop past episodes from inflating the baseline.

## Detection methods (`detectors.py`)

### 1. Statistical baseline (always active)
An hour is flagged when `robust_z ≥ 4`, meaning the concentration is far above the station's own recent behaviour. This method needs no training, so it is the transparent fallback.

### 2. Isolation Forest
`IsolationForest(n_estimators=200, contamination="auto", random_state=42)` on the standardised feature vector.

### 3. Local Outlier Factor
`LocalOutlierFactor(n_neighbors=35, novelty=True)`, fitted on up to 4,000 training rows (random subsample, fixed seed).

### Walk-forward training (no leakage)
For each calendar year *Y* to be scored:
- the training set is the **clean hours from 1 Jan (Y − 2) to 31 Dec (Y − 1)**: valid, no quality flag, with a robust z available;
- the scaler is fitted on that training set only, with feature medians from training used for imputation;
- the decision threshold is the **99.5th percentile** of the training scores for each model;
- an ML flag additionally requires `robust_z ≥ 2.5`, so that ML-only detections are still elevated relative to the baseline. This suppresses flags that are merely unusual *combinations* of weather and time.

No observation of year *Y* (or later) influences the model that scores year *Y*. A test (`test_walk_forward_training_never_uses_scored_year`) asserts this.

### Statistical fallback
If the training window contains fewer than **2,000 clean hours** (about three months), the year is scored by the statistical baseline only. The reason is recorded in the run's fold information and shown on the Anomalies page under *Model training*. With the current data this applies to:
- **2020** for all pollutants (no earlier data);
- **PM10 hourly 2026**, which is the first year of hourly PM10.

2021 is scored by models trained on 2020 alone (about 8,300 clean hours). From 2022 on, every year has two full training years (about 12,800–17,400 clean hours per pollutant).

## Events (`classify.py`)

Candidate hours (any method) are grouped into events. Candidates separated by at most one non-candidate hour are merged. For each event:

- **peak:** the hour with the highest concentration
- **baseline:** the rolling median at the peak, back-transformed
- **deviation:** peak − baseline
- **methods:** every method that flagged at least one hour of the event
- **anomaly score:** max(min(|z| / 8, 1), maximum IF training percentile), on a 0–1 scale. A score of 1.0 means "as extreme as or beyond anything in the reference". It is **not** a probability.

### Categories

Rules are applied in this order:

| Category | Rule | Meaning |
|---|---|---|
| **B**: potential sensor or measurement anomaly | spike, flat-line, low-variability, out-of-range or inconsistency flags inside the event, or a discontinuity in a single-hour event | The pattern is typical of instrument or data problems |
| **C**: missing or insufficient data | < 50 % valid hours in the 48 h ending at the peak, or no baseline (fewer than 72 valid hours in the previous week) | The deviation cannot be assessed reliably |
| **A**: potential environmental anomaly | ≥ 2 independent methods agree **and** the event lasts ≥ 2 hours | A sustained, clean, multi-method deviation |
| **D**: unusual but potentially valid observation | all other candidates (one method, or a single hour) | Notable but weakly supported |
| **E**: normal observation | not a candidate | Counted per hour in the summary; not stored as events |

Hours that are missing or invalid count toward **C** in the per-hour breakdown and are never categorised as anomalies.

### Confidence (7 measurable criteria)

| # | Criterion |
|---|---|
| 1 | Multiple detection methods agree |
| 2 | Sustained for at least 3 hours |
| 3 | Surrounding data ≥ 90 % complete (48 h) |
| 4 | No data-quality flags within ±6 h |
| 5 | Weather data available |
| 6 | Data verified by the provider (E1a) |
| 7 | Large deviation (robust z ≥ 6) |

**High** means ≥ 6 criteria met, **medium** 4–5, and **low** ≤ 3. The UI shows every criterion with its value, for example "z = 6.0" or "not verified (near-real-time data)". These are counts of satisfied criteria, not probabilities, and they are labelled as such.

### Explanations
Each event gets a generated plain-language explanation. It includes the observed peak and baseline, the duration, the methods, the quality findings and the weather at the peak (temperature, wind, boundary-layer height). Weather wording is descriptive, for example "consistent with poor dispersion", and never causal. Category-specific wording:

- **A:** "classified as a potential environmental anomaly, but its cause cannot be established from these measurements alone."
- **B:** names the flagged pattern (spike, flat-line, etc.). For multi-hour events it adds that a genuine short episode cannot be ruled out.
- **C:** states the share of valid data and that the deviation cannot be assessed reliably.
- **D:** says that only one method flagged it, so the observation is unusual but potentially valid.

## Results on the real data (12 Dec 2026, station HU0023A)

| Pollutant | A | B | D | Total |
|---|---|---|---|---|
| CO | 90 | 1 | 158 | 249 |
| NO₂ | 7 | 4 | 96 | 107 |
| SO₂ | 19 | 0 | 26 | 45 |
| PM10 (hourly, 2026) | 0 | 1 | 1 | 2 |
| O₃ | 0 | 0 | 0 | 0 |

No category-C events occur, because events are only formed where a robust baseline exists. Missing data appear as C hours in the per-hour breakdown.

- **O₃:** has no events. Its large diurnal cycle widens the 7-day MAD, so a concentration far above the weekly median is rare, and summer photochemical peaks are part of the baseline.
- **CO:** has many A events in winter. These are sustained evening and night-time increases under calm, shallow boundary layers, consistent with residential heating emissions and poor dispersion. The platform does not assert the cause.

## Evaluation and honesty

- **No accuracy, precision or recall figures are reported.** No labelled ground truth of pollution episodes or sensor faults exists for this station, and inventing such metrics would be misleading.
- What is tested:
  - leakage-free baselines and folds;
  - detection of **synthetic injected** episodes as category A, and of injected flat-line faults as category B, on generated data in the test suite only;
  - grouping and per-hour category accounting.
- All detections are labelled in the UI, API and reports as **unverified statistical findings**, not confirmed pollution events or regulatory violations.
- A possible future weak-label source is the set of provider corrections (E2a values that change or become invalid in E1a). See LIMITATIONS.md.
