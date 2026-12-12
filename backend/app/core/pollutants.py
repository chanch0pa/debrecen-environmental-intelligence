"""Pollutant definitions, canonical units and reference thresholds.

Reference values are taken from:
* EU Ambient Air Quality Directive 2008/50/EC (limit / target / information values).
* WHO Global Air Quality Guidelines (2021).
* EEA European Air Quality Index band definitions as used 2017-2023 (hourly NO2/O3/SO2,
  24-hour running mean for PM). The EEA revised the index bands later; see docs/LIMITATIONS.md.
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Reference:
    label: str
    value: float
    averaging: str  # "1h", "8h", "24h", "1y"
    source: str
    note: str = ""


@dataclass(frozen=True)
class PollutantInfo:
    code: str
    name: str
    display: str
    unit: str
    eea_code: int
    # Physically plausible upper bound for an ambient hourly value (canonical unit).
    plausible_max: float
    # Card/status averaging period ("1h" or "24h" running mean)
    status_averaging: str
    eaqi_bands: tuple[float, ...] | None = None  # upper bounds of bands 1..5 (6th open)
    references: tuple[Reference, ...] = field(default_factory=tuple)
    primary: bool = True  # shown as a headline pollutant
    # Minimum absolute change (canonical unit) considered meaningful for spike checks
    min_spike_delta: float = 20.0
    # Consecutive identical values (hours) after which a flatline is suspected
    flatline_hours: int = 6


EAQI_LABELS = ["Good", "Fair", "Moderate", "Poor", "Very poor", "Extremely poor"]

POLLUTANTS: dict[str, PollutantInfo] = {
    "pm25": PollutantInfo(
        code="pm25", name="Fine particulate matter", display="PM2.5", unit="µg/m³", eea_code=6001,
        plausible_max=1000, status_averaging="24h", eaqi_bands=(10, 20, 25, 50, 75),
        references=(
            Reference("WHO 2021 guideline", 15, "24h", "WHO AQG 2021"),
            Reference("WHO 2021 guideline", 5, "1y", "WHO AQG 2021"),
            Reference("EU limit value", 25, "1y", "Directive 2008/50/EC"),
        ),
        min_spike_delta=25,
    ),
    "pm10": PollutantInfo(
        code="pm10", name="Particulate matter", display="PM10", unit="µg/m³", eea_code=5,
        plausible_max=1500, status_averaging="24h", eaqi_bands=(20, 40, 50, 100, 150),
        references=(
            Reference("EU limit value", 50, "24h", "Directive 2008/50/EC", "Max. 35 exceedances per year"),
            Reference("EU limit value", 40, "1y", "Directive 2008/50/EC"),
            Reference("WHO 2021 guideline", 45, "24h", "WHO AQG 2021"),
            Reference("WHO 2021 guideline", 15, "1y", "WHO AQG 2021"),
        ),
        min_spike_delta=40,
    ),
    "no2": PollutantInfo(
        code="no2", name="Nitrogen dioxide", display="NO₂", unit="µg/m³", eea_code=8,
        plausible_max=1000, status_averaging="1h", eaqi_bands=(40, 90, 120, 230, 340),
        references=(
            Reference("EU limit value", 200, "1h", "Directive 2008/50/EC", "Max. 18 exceedances per year"),
            Reference("EU limit value", 40, "1y", "Directive 2008/50/EC"),
            Reference("WHO 2021 guideline", 25, "24h", "WHO AQG 2021"),
            Reference("WHO 2021 guideline", 10, "1y", "WHO AQG 2021"),
        ),
        min_spike_delta=40,
    ),
    "o3": PollutantInfo(
        code="o3", name="Ozone", display="O₃", unit="µg/m³", eea_code=7,
        plausible_max=600, status_averaging="1h", eaqi_bands=(50, 100, 130, 240, 380),
        references=(
            Reference("EU information threshold", 180, "1h", "Directive 2008/50/EC"),
            Reference("EU alert threshold", 240, "1h", "Directive 2008/50/EC"),
            Reference("EU target value", 120, "8h", "Directive 2008/50/EC", "Max. daily 8-hour mean"),
            Reference("WHO 2021 guideline", 100, "8h", "WHO AQG 2021"),
        ),
        min_spike_delta=40,
        flatline_hours=8,
    ),
    "so2": PollutantInfo(
        code="so2", name="Sulphur dioxide", display="SO₂", unit="µg/m³", eea_code=1,
        plausible_max=2500, status_averaging="1h", eaqi_bands=(100, 200, 350, 500, 750),
        references=(
            Reference("EU limit value", 350, "1h", "Directive 2008/50/EC", "Max. 24 exceedances per year"),
            Reference("EU limit value", 125, "24h", "Directive 2008/50/EC"),
            Reference("WHO 2021 guideline", 40, "24h", "WHO AQG 2021"),
        ),
        min_spike_delta=15,
        # Low SO2 concentrations are often reported at a constant resolution step; use a longer window.
        flatline_hours=12,
    ),
    "co": PollutantInfo(
        code="co", name="Carbon monoxide", display="CO", unit="mg/m³", eea_code=10,
        plausible_max=60, status_averaging="1h", eaqi_bands=None,
        references=(
            Reference("EU limit value", 10, "8h", "Directive 2008/50/EC", "Max. daily 8-hour mean"),
            Reference("WHO 2021 guideline", 4, "24h", "WHO AQG 2021"),
        ),
        min_spike_delta=1.0,
        flatline_hours=12,
    ),
    "nox": PollutantInfo(
        code="nox", name="Nitrogen oxides (as NO₂)", display="NOₓ", unit="µg/m³", eea_code=9,
        plausible_max=3000, status_averaging="1h", eaqi_bands=None, references=(),
        primary=False, min_spike_delta=80,
    ),
}

PRIMARY_POLLUTANTS = [p for p, info in POLLUTANTS.items() if info.primary]
EEA_CODE_TO_POLLUTANT = {info.eea_code: code for code, info in POLLUTANTS.items()}

# Molar masses (g/mol) for ppb -> µg/m³ conversion at 20 °C and 1013.25 hPa (EU convention).
MOLAR_MASS = {"no2": 46.0055, "nox": 46.0055, "o3": 47.9982, "so2": 64.066, "co": 28.010}
MOLAR_VOLUME_20C = 24.055  # litres/mol at 293.15 K, 101.325 kPa


def eaqi_band(pollutant: str, value: float | None) -> dict | None:
    info = POLLUTANTS.get(pollutant)
    if info is None or info.eaqi_bands is None or value is None:
        return None
    for idx, upper in enumerate(info.eaqi_bands):
        if value <= upper:
            return {"index": idx + 1, "label": EAQI_LABELS[idx]}
    return {"index": 6, "label": EAQI_LABELS[5]}


def references_payload() -> list[dict]:
    out = []
    for code, info in POLLUTANTS.items():
        if not info.primary:
            continue
        out.append(
            {
                "pollutant": code,
                "display": info.display,
                "unit": info.unit,
                "status_averaging": info.status_averaging,
                "eaqi_bands": list(info.eaqi_bands) if info.eaqi_bands else None,
                "references": [r.__dict__ for r in info.references],
            }
        )
    return out
