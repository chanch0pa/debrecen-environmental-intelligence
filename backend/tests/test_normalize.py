import math

import pandas as pd
import pytest

from app.ingestion import eea
from app.ingestion.normalize import (
    UnitConversionError, canonical_unit_name, convert_series, convert_value, deduplicate, is_valid_flag,
    local_fixed_offset_to_utc,
)


def test_unit_aliases():
    assert canonical_unit_name("ug.m-3") == "µg/m³"
    assert canonical_unit_name("μg/m³") == "µg/m³"  # Greek mu from Open-Meteo
    assert canonical_unit_name("mg.m-3") == "mg/m³"
    with pytest.raises(UnitConversionError):
        canonical_unit_name("furlongs")


def test_convert_mass_units():
    assert convert_value(1500, "ug.m-3", "co") == pytest.approx(1.5)
    assert convert_value(1.5, "mg.m-3", "co") == pytest.approx(1.5)
    assert convert_value(0.02, "mg.m-3", "no2") == pytest.approx(20)
    assert convert_value(None, "ug.m-3", "no2") is None
    assert convert_value(float("nan"), "ug.m-3", "no2") is None


def test_convert_ppb_to_ugm3_at_20c():
    # 1 ppb NO2 = 46.0055 / 24.055 = 1.9125 µg/m³ at 20 °C, 1013.25 hPa
    assert convert_value(1, "ppb", "no2") == pytest.approx(1.9125, rel=1e-3)
    assert convert_value(1, "ppm", "co") == pytest.approx(1.1644, rel=1e-3)  # mg/m³
    with pytest.raises(UnitConversionError):
        convert_value(1, "ppb", "pm10")


def test_convert_series_vectorised():
    out = convert_series(pd.Series([1000.0, None, 2500.0]), pd.Series(["ug.m-3"] * 3), "co")
    assert out.iloc[0] == pytest.approx(1.0)
    assert math.isnan(out.iloc[1])
    assert out.iloc[2] == pytest.approx(2.5)


def test_fixed_offset_timestamps_to_utc():
    ts = pd.Series(pd.to_datetime(["2026-01-01 00:00", "2026-07-01 12:00"]))
    out = local_fixed_offset_to_utc(ts, 1)
    assert list(out) == [pd.Timestamp("2025-12-31 23:00"), pd.Timestamp("2026-07-01 11:00")]
    aware = pd.Series(pd.to_datetime(["2026-01-01 01:00+01:00"]))
    assert local_fixed_offset_to_utc(aware, 1).iloc[0] == pd.Timestamp("2026-01-01 00:00")


def test_validity_flags():
    assert list(is_valid_flag(pd.Series([1, 2, 3, 4, -1, -99, 0]))) == [True, True, True, True, False, False, False]


def test_deduplicate_counts_exact_and_conflicting():
    df = pd.DataFrame({
        "ts_utc": pd.to_datetime(["2024-01-01 00:00", "2024-01-01 00:00", "2024-01-01 01:00", "2024-01-01 01:00", "2024-01-01 02:00"]),
        "value": [1.0, 1.0, 2.0, 3.0, 4.0],
    })
    out, exact, conflicting = deduplicate(df, ["ts_utc"])
    assert len(out) == 3
    assert exact == 1 and conflicting == 1
    assert out.loc[out.ts_utc == pd.Timestamp("2024-01-01 01:00"), "value"].item() == 3.0  # last occurrence kept


def _raw_eea(starts, values, unit="ug.m-3", agg="hour", validity=None):
    n = len(starts)
    return pd.DataFrame({
        "Samplingpoint": ["HU/SPO-HU0023A_00008_100"] * n, "Pollutant": [8] * n,
        "Start": pd.to_datetime(starts), "End": pd.to_datetime(starts) + pd.Timedelta(hours=1),
        "Value": [None if v is None else f"{v:.6f}" for v in values], "Unit": [unit] * n, "AggType": [agg] * n,
        "Validity": validity or [1] * n, "Verification": [3] * n, "ResultTime": pd.to_datetime(starts), "DataCapture": [None] * n,
        "FkObservationLog": ["x"] * n,
    })


def test_eea_normalize_frame_hourly():
    raw = _raw_eea(["2026-01-01 00:00", "2026-01-01 01:00", "2026-01-01 01:00", "2026-01-01 02:30", "2026-01-01 03:00"],
                   [10.0, 11.0, 11.0, 99.0, None], validity=[1, 1, 1, 1, -1])
    [sf] = eea.normalize_frame(raw, "HU0023A", "no2", "eea_e2a")
    f = sf.frame
    assert sf.interval == "hour"
    assert sf.duplicates == 1
    assert list(f.ts_utc) == [pd.Timestamp("2025-12-31 23:00"), pd.Timestamp("2026-01-01 00:00"), pd.Timestamp("2026-01-01 02:00")]
    assert f.is_valid.tolist() == [True, True, False]  # missing value with invalid flag
    assert any("irregular" in n for n in sf.notes)  # 02:30 dropped
    assert (f.unit == "µg/m³").all()


def test_eea_daily_values_keyed_by_local_date():
    raw = _raw_eea(["2024-03-05 00:00", "2024-03-06 00:00"], [30.0, 40.0], agg="day")
    [sf] = eea.normalize_frame(raw, "HU0023A", "pm10", "eea_e1a")
    assert sf.interval == "day"
    assert list(sf.frame.ts_utc) == [pd.Timestamp("2024-03-05"), pd.Timestamp("2024-03-06")]


def test_eea_parse_url():
    assert eea.parse_url("https://x/airquality-p/HU/SPO-HU0023A_06001_100.parquet") == ("HU0023A", "pm25")
    assert eea.parse_url("https://x/airquality-p/HU/SPO-HU0023A_00020_100.parquet") is None  # benzene not ingested
    assert eea.parse_url("https://x/other.csv") is None
