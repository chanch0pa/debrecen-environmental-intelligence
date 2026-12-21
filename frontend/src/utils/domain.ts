import type { Category, Confidence, PollutantCode } from "../types/api";

export const POLLUTANT_LABEL: Record<PollutantCode, string> = {
  pm25: "PM2.5", pm10: "PM10", no2: "NO₂", o3: "O₃", so2: "SO₂", co: "CO", nox: "NOₓ",
};
export const POLLUTANT_NAME: Record<PollutantCode, string> = {
  pm25: "Fine particulate matter", pm10: "Particulate matter", no2: "Nitrogen dioxide", o3: "Ozone",
  so2: "Sulphur dioxide", co: "Carbon monoxide", nox: "Nitrogen oxides",
};
export const PRIMARY: PollutantCode[] = ["pm25", "pm10", "no2", "o3", "so2", "co"];

// Status palette (reserved for meaning; always rendered with a text label).
export const STATUS = { ok: "#56c98b", warn: "#e6b04a", serious: "#e2834c", crit: "#e5534b", none: "#5f5f5f", info: "#ededed" };

// EAQI bands Good → Extremely poor, tuned for the dark surface.
export const EAQI_COLORS = ["#56c98b", "#9fcf5c", "#e6b04a", "#e2834c", "#e5534b", "#c45a9a"];
export const NO_DATA_COLOR = "#5f5f5f";

export function eaqiColor(index: number | null | undefined): string {
  return index ? EAQI_COLORS[Math.min(Math.max(index, 1), 6) - 1] : NO_DATA_COLOR;
}

/** Map marker identity: green good/fair, amber moderate, red poor or worse, white when measured without an index. */
export function markerColor(index: number | null | undefined, hasAccess: boolean): string {
  if (!hasAccess) return NO_DATA_COLOR;
  if (!index) return "#ededed";
  return index <= 2 ? STATUS.ok : index === 3 ? STATUS.warn : STATUS.crit;
}

export const CATEGORY_META: Record<Category, { label: string; short: string; color: string }> = {
  A: { label: "Potential environmental anomaly", short: "Environmental", color: "#e5534b" },
  B: { label: "Potential sensor or measurement anomaly", short: "Sensor / measurement", color: "#a38be0" },
  C: { label: "Missing or insufficient data", short: "Insufficient data", color: "#8c8c8c" },
  D: { label: "Unusual but potentially valid observation", short: "Unusual, possibly valid", color: "#e6b04a" },
  E: { label: "Normal observation", short: "Normal", color: "#56c98b" },
};

export const CONFIDENCE_META: Record<Confidence, { label: string; color: string }> = {
  high: { label: "High confidence", color: "#ededed" },
  medium: { label: "Medium confidence", color: "#8c8c8c" },
  low: { label: "Low confidence", color: "#5f5f5f" },
};

export const GRADE_META: Record<string, { color: string; label: string }> = {
  good: { color: STATUS.ok, label: "Good" },
  fair: { color: STATUS.warn, label: "Fair" },
  poor: { color: STATUS.serious, label: "Poor" },
  critical: { color: STATUS.crit, label: "Critical" },
  "n/a": { color: NO_DATA_COLOR, label: "n/a" },
};

export const SERIES_COLORS = ["#ededed", "#8c8c8c", "#5f5f5f"];
/** Primary data colour: off-white; secondary series step down the grey ramp. */
export const ACCENT = "#ededed";
export const MODEL_COLOR = "#8c8c8c";

export const SOURCE_LABEL: Record<string, string> = {
  eea_e1a: "EEA verified (E1a)",
  eea_e2a: "EEA up-to-date, unverified (E2a)",
  "synthetic-demo": "Synthetic demonstration data",
};
