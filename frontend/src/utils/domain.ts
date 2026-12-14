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
export const STATUS = { ok: "#22e2a8", warn: "#ffb547", serious: "#ff8a4c", crit: "#ff4d68", none: "#6c757f", info: "#7aa0ff" };

// EAQI bands Good → Extremely poor, tuned for the dark surface.
export const EAQI_COLORS = ["#22e2a8", "#8fdc5c", "#ffb547", "#ff8a4c", "#ff4d68", "#d1468f"];
export const NO_DATA_COLOR = "#6c757f";

export function eaqiColor(index: number | null | undefined): string {
  return index ? EAQI_COLORS[Math.min(Math.max(index, 1), 6) - 1] : NO_DATA_COLOR;
}

/** Map marker identity: mint for good/fair, amber for moderate, red for poor or worse, cobalt when measured without an index. */
export function markerColor(index: number | null | undefined, hasAccess: boolean): string {
  if (!hasAccess) return NO_DATA_COLOR;
  if (!index) return "#4f7fff";
  return index <= 2 ? STATUS.ok : index === 3 ? STATUS.warn : STATUS.crit;
}

export const CATEGORY_META: Record<Category, { label: string; short: string; color: string }> = {
  A: { label: "Potential environmental anomaly", short: "Environmental", color: "#ff4d68" },
  B: { label: "Potential sensor or measurement anomaly", short: "Sensor / measurement", color: "#9b7bea" },
  C: { label: "Missing or insufficient data", short: "Insufficient data", color: "#999999" },
  D: { label: "Unusual but potentially valid observation", short: "Unusual, possibly valid", color: "#ffb547" },
  E: { label: "Normal observation", short: "Normal", color: "#22e2a8" },
};

export const CONFIDENCE_META: Record<Confidence, { label: string; color: string }> = {
  high: { label: "High confidence", color: "#d8eaff" },
  medium: { label: "Medium confidence", color: "#999999" },
  low: { label: "Low confidence", color: "#6c757f" },
};

export const GRADE_META: Record<string, { color: string; label: string }> = {
  good: { color: STATUS.ok, label: "Good" },
  fair: { color: STATUS.warn, label: "Fair" },
  poor: { color: STATUS.serious, label: "Poor" },
  critical: { color: STATUS.crit, label: "Critical" },
  "n/a": { color: NO_DATA_COLOR, label: "n/a" },
};

export const SERIES_COLORS = ["#4f7fff", "#e57a3c", "#9b7bea"];
/** Primary data colour: Electric Cobalt lifted for data marks (validated on the panel surface). */
export const ACCENT = "#4f7fff";
export const MODEL_COLOR = "#6c757f";

export const SOURCE_LABEL: Record<string, string> = {
  eea_e1a: "EEA verified (E1a)",
  eea_e2a: "EEA up-to-date, unverified (E2a)",
  "synthetic-demo": "Synthetic demonstration data",
};
