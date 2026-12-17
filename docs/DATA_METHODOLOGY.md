# Data methodology

This document describes how raw source data become the values, statistics and quality assessments shown in the application. The code references are relative to `backend/app/`.

## 1. Normalisation (`ingestion/normalize.py`, `ingestion/eea.py`)

### Timestamps
- All timestamps are stored as **naive UTC** at the **start** of the averaging interval.
- EEA Parquet `Start`/`End` are local standard time (UTC+01:00, without daylight saving). One hour is subtracted, so 2024-07-01 10:00+01:00 becomes 09:00 UTC.
- Daily EEA values are stored at 00:00 of their calendar date. A daily value describes a local-standard-time day.
- Open-Meteo is requested with `timezone=UTC`. Its hourly values are valid at the stated time; precipitation is the sum over the preceding hour.
- Display, aggregation periods (day, week, month, season), diurnal profiles and reports use **Europe/Budapest** local time, including daylight saving.

### Units
| Pollutant | Stored unit |
|---|---|
| NO₂, NOₓ (as NO₂), O₃, SO₂, PM10, PM2.5 | µg/m³ |
| CO | mg/m³ |

Unit strings are canonicalised (e.g. `ug.m-3`, `µg/m3` → µg/m³). Gas mixing ratios are converted with the molar mass and the molar volume at 20 °C and 1013.25 hPa (24.055 L/mol), the EU reference conditions. CAMS CO arrives in µg/m³ and is divided by 1000. The original value and unit are stored next to the normalised value.

### Validity
EEA validity codes are preserved in `validity`. Codes 1–4 count as valid. Code −1 (not valid) and −99 (maintenance or calibration) are stored but excluded from every statistic, aggregate, model and chart line. They remain visible as quality issues. The verification code is stored as well: 1 verified, 2 preliminary, 3 not verified.

### Duplicates and precedence
- Within a batch, rows sharing a key (station, pollutant, interval, timestamp) are deduplicated. Exact duplicates are dropped. For conflicting duplicates, the row with the latest `ResultTime` is kept. Both counts are recorded in the sync run.
- Across batches, the upsert compares each row with the stored one: new rows are inserted, changed rows updated, identical rows counted as unchanged. Re-running a sync is therefore idempotent, and this is tested.
- A verified (E1a) value is never replaced by an up-to-date (E2a) value for the same hour. E1a replaces E2a when the provider publishes the validated year.
- ERA5 archive weather replaces short-range analysis weather for the same hour, never the reverse.

### Missing data
Missing values are never filled. Gaps stay gaps in charts (lines break) and are reported as missing in statistics and quality metrics.

## 2. Aggregation (`analytics/aggregation.py`)

- Means are computed **per station, pollutant, source interval and unit**. Different stations, intervals or units are never averaged together.
- Periods are local calendar periods: day, ISO week starting Monday, month.
- A period mean is reported only when **≥ 75 %** of the expected values in the *full* calendar period are valid. Examples: 18 of 24 hours, 23 of 31 days. The expected count is derived from the calendar period, so a DST day has 23 or 25 hours, and a period cut by the selected date range is not inflated. Periods below the threshold are shown as gaps.
- Rolling means for current-status comparisons (e.g. the last 24 h for PM10) also require 75 % coverage.
- Hourly data cannot be shown at hourly resolution from daily series (422), and daily series cannot be disaggregated.

## 3. Statistics (`analytics/stats.py`)

For a selected series and range the platform reports:

- valid count and expected count
- missing percentage: (expected − valid) / expected
- mean, median, minimum, maximum and standard deviation
- the 5th, 25th, 75th, 95th and 98th percentiles

Statistics use valid values only.

Profiles:
- **diurnal:** by local hour
- **weekly:** by weekday
- **seasonal:** by month

Each profile gives the mean, median and interquartile range.

Exceedance episodes are runs of consecutive days whose daily mean exceeds a reference value (EU daily limit or WHO 2021 guideline).

### Reference values (`core/pollutants.py`)
| Pollutant | Values used (Directive 2008/50/EC; WHO Air Quality Guidelines 2021) |
|---|---|
| PM2.5 | EU limit 25 µg/m³ (1 y); WHO 15 µg/m³ (24 h), 5 µg/m³ (1 y) |
| PM10 | EU limit 50 µg/m³ (24 h, max. 35 exceedances/y), 40 µg/m³ (1 y); WHO 45 µg/m³ (24 h), 15 µg/m³ (1 y) |
| NO₂ | EU limit 200 µg/m³ (1 h, max. 18 exceedances/y), 40 µg/m³ (1 y); WHO 25 µg/m³ (24 h), 10 µg/m³ (1 y) |
| O₃ | EU information threshold 180 µg/m³ (1 h), alert threshold 240 µg/m³ (1 h), target value 120 µg/m³ (max. daily 8-h mean); WHO 100 µg/m³ (8 h) |
| SO₂ | EU limit 350 µg/m³ (1 h, max. 24 exceedances/y), 125 µg/m³ (24 h); WHO 40 µg/m³ (24 h) |
| CO | EU limit 10 mg/m³ (max. daily 8-h mean); WHO 4 mg/m³ (24 h) |

Comparisons with these values are **indicative**. A single hourly value above a limit value is not a regulatory exceedance, because legal compliance depends on aggregation rules and allowed exceedance counts. The UI and reports state this.

### European Air Quality Index (EAQI)
Bands (Good … Extremely poor) use the EEA EAQI thresholds: hourly for NO₂, O₃ and SO₂, and 24-hour running means for PM10 and PM2.5. The overview band is the worst band among pollutants with a **current** (≤ 3 h old) valid measurement. CO has no EAQI band. Historical values get no band.

### Freshness
| Label | Age of the latest valid value |
|---|---|
| Current | ≤ 3 h |
| Recent | ≤ 24 h |
| Historical | > 24 h (the date is shown) |

## 4. Weather relationships (`analytics/weather_relations.py`)

- **Alignment:** an hourly concentration covering [t, t+1 h) is matched with weather valid at t+1 h (end of the hour). Precipitation is the sum over that hour. Only exact timestamp matches are used, with no interpolation.
- **Location:** weather comes from the ERA5 grid cell at the station's coordinates. It is a reanalysis estimate, not an on-site measurement.
- **Statistics:** Spearman ρ (rank, robust to skew and outliers) and Pearson r, with the number of matched hours. Strength labels are |ρ| < 0.1 negligible, < 0.3 weak, < 0.5 moderate, otherwise strong.
- **Caveats shown in the UI:** correlation is not causation. p-values are not shown as evidence, because autocorrelation in hourly data inflates significance. Associations reflect the joint seasonal and diurnal cycles of both variables, so the season filter is the first way to separate them.
- **Filters:** season (DJF/MAM/JJA/SON), wind speed range, precipitation (dry/wet), and wind-from sector (16 sectors).
- **Binned means:** quantile bins of the weather variable with the mean concentration per bin. **Wind rose:** mean concentration and frequency per 16 sectors; calm hours (< 0.5 m/s) are excluded because wind direction is undefined.

## 5. Data-quality engine (`quality/engine.py`)

Quality is assessed **per series** (station × pollutant × interval) on a regular time grid. Each timestamp receives flags; contiguous flagged timestamps form **issues** with type, severity, time interval, count, description and value.

| Check | Rule |
|---|---|
| Missing | expected timestamp has no record |
| Invalid (provider) | validity −1 |
| Maintenance | validity −99 |
| Invalid value | negative or non-numeric value carrying a valid flag |
| Out of range | value above a plausible ambient maximum (PM2.5 1000, PM10 1500, NO₂ 1000, O₃ 600, SO₂ 2500 µg/m³; CO 60 mg/m³) |
| Spike | value differs from both neighbours by more than max(Δmin, 6 × robust scale of hourly changes), in opposite directions, and from the neighbour mean by the same threshold |
| Discontinuity | step change larger than max(2 Δmin, 10 × robust scale) that does not revert |
| Flat-line | identical value (after rounding) for ≥ 6 h (8 h for O₃, 12 h for SO₂ and CO, which often sit near a constant background) |
| Low variability | a day with ≥ 18 values but at most 2 distinct values |
| Irregular interval | timestamp not aligned to the reporting grid |
| Duplicate | counted at ingestion (exact and conflicting) |
| Cross-pollutant inconsistency | NO₂ > 1.05 × NOₓ + 2, or PM2.5 > 1.05 × PM10 + 2 |
| Station inconsistency | |difference to another station| > max(8 × robust scale of differences, 3 Δmin). Active when ≥ 2 stations measure the same pollutant |

Δmin is a pollutant-specific minimum change (PM2.5 25, PM10/NO₂/O₃ 40, SO₂ 15, NOₓ 80 µg/m³; CO 1 mg/m³). The robust scale is 1.4826 × MAD.

### Score
```
completeness  = valid / expected                         (valid data capture)
validity      = valid / received
flatline_free = max(0, 1 − 10 × flat-line share)          10 % flat-lined → 0
spike_free    = max(0, 1 − 100 × (spike + discontinuity share))   1 % → 0
consistency   = max(0, 1 − 20 × inconsistent share)        5 % → 0

score = 40·completeness + 25·validity + 15·flatline_free + 10·spike_free + 10·consistency
```
Grades: **good** ≥ 90, **fair** ≥ 75, **poor** ≥ 50, **critical** < 50. Scores are computed for the last 30 days, the full record, and each calendar month (the quality history).

Metrics shown separately:
- **records received** (completeness of delivery)
- **valid data capture**
- missing percentage
- duplicates
- invalid count
- suspected sensor problems (spikes, flat-lines, low variability and out-of-range)

### Separation of concepts
- A **missing value** is a quality issue (category C when it affects an event), never an environmental anomaly.
- A **sensor fault pattern** (spike, flat-line, low variability, out-of-range, inconsistency) makes an overlapping event category **B**, never A.
- Quality flags are inputs to the anomaly classifier. Clean hours only are used to train the ML models.
