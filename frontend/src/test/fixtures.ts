import { vi } from "vitest";

const reading = (pollutant: string, display: string, unit: string, value: number | null, extra: object = {}) => value === null
  ? { pollutant, display, unit, available: false, station_name: null, freshness: { status: "none", age_hours: null, label: "No data" }, message: "No valid measurement for this pollutant at any accessible station." }
  : {
    pollutant, display, unit, available: true, station_id: "HU0023A", station_name: "Debrecen Kalotaszeg tér", value, interval: "hour",
    ts_utc: "2026-12-12T09:00:00Z", ts_end_utc: "2026-12-12T10:00:00Z", source: "eea_e2a", verified: false,
    freshness: { status: "current", age_hours: 1.2, label: "Current" }, status_value: value, status_basis: "latest hourly value",
    eaqi: { index: 1, label: "Good" }, references: [{ label: "EU limit value", value: 200, averaging: "1h", source: "EU", note: "", comparable: true, ratio: value / 200 }], ...extra,
  };

export const station = {
  id: "HU0023A", name: "Debrecen Kalotaszeg tér", network: "OLM automatic network", station_type: "Urban background", latitude: 47.513384, longitude: 21.624621,
  coordinate_source: "HungaroMet OLM", eea_station_code: "HU0023A", olm_station_id: 25, data_access: "eea", pollutants_listed: ["no2", "o3"], notes: null, is_demo: false,
  latest: [], pollutants_available: ["no2", "o3"], completeness_30d: 99.1, quality_score_30d: 98, last_observation: "2026-12-12T09:00:00Z",
};
export const stationNoAccess = { ...station, id: "OLM-91", name: "Debrecen Hajnal u.", station_type: "Urban traffic", latitude: 47.53, longitude: 21.639, eea_station_code: null, data_access: "none", pollutants_available: [], completeness_30d: null, quality_score_30d: null, last_observation: null };

export const status = (demo = false) => ({
  demo_mode: demo, observations: 1000, synthetic_observations: demo ? 1000 : 0,
  sync: { running: false, phase: "idle", started_at: null, finished_at: null, last_error: null, initial_import_done: true, log: [] },
  auto_sync: true, sync_interval_minutes: 60, history_start: "2020-01-01", last_analysis: { id: 1, status: "success", finished_at: "2026-12-12T09:30:00Z" },
});

export const seriesList = [
  { station_id: "HU0023A", pollutant: "no2", display: "NO₂", unit: "µg/m³", interval: "hour", primary: true, start: "2020-01-01T00:00:00Z", end: "2026-12-12T09:00:00Z", records: 60000, valid_records: 59000, method_note: "Hourly automatic measurement" },
  { station_id: "HU0023A", pollutant: "o3", display: "O₃", unit: "µg/m³", interval: "hour", primary: true, start: "2020-01-01T00:00:00Z", end: "2026-12-12T09:00:00Z", records: 60000, valid_records: 59000, method_note: "Hourly automatic measurement" },
];

export const overview = {
  generated_at: "2026-12-12T10:10:00Z",
  air_quality: { basis: "Worst EAQI band of current values", band: { index: 1, label: "Good" }, driver: "NO₂", pollutants_considered: ["NO₂", "O₃"], note: null },
  cards: [reading("pm25", "PM2.5", "µg/m³", null), reading("pm10", "PM10", "µg/m³", null), reading("no2", "NO₂", "µg/m³", 9.4), reading("o3", "O₃", "µg/m³", 43.8), reading("so2", "SO₂", "µg/m³", null), reading("co", "CO", "mg/m³", null)],
  stations: { total: 2, with_data: 1, without_access: 1 },
  recent_changes: [{ pollutant: "no2", display: "NO₂", unit: "µg/m³", available: true, mean_24h: 12, mean_prev_7d: 10, change_pct: 20, period_end: "2026-12-12T10:00:00Z", spark: [["2026-12-11T00:00:00Z", 10], ["2026-12-12T00:00:00Z", 12]] }],
  anomalies_30d: { A: 2, B: 1, C: 0, D: 5 },
  recent_anomalies: [{ id: 7, pollutant: "no2", display: "NO₂", category: "A", ts_peak: "2026-12-01T07:00:00Z", peak_value: 88.9, unit: "µg/m³", confidence: "high", station_id: "HU0023A" }],
  completeness_30d: [{ pollutant: "no2", display: "NO₂", completeness_pct: 99, valid_pct: 98, score: 98, grade: "good" }],
  last_successful_sync: "2026-12-12T09:25:00Z",
  sources: [{ source: "eea_e2a", name: "EEA up-to-date data (E2a)", status: "available", last_success: "2026-12-12T09:25:00Z", last_attempt: "2026-12-12T09:25:00Z", message: "ok" }],
  eaqi_labels: ["Good", "Fair", "Moderate", "Poor", "Very poor", "Extremely poor"],
};

export const anomalyEvent = {
  id: 7, station_id: "HU0023A", station_name: "Debrecen Kalotaszeg tér", pollutant: "no2", display: "NO₂", unit: "µg/m³",
  ts_start: "2026-12-01T06:00:00Z", ts_end: "2026-12-01T09:00:00Z", ts_peak: "2026-12-01T07:00:00Z", n_hours: 4, peak_value: 88.9, baseline: 20.1, deviation: 68.8,
  robust_z: 6.2, ml_percentile: 0.998, anomaly_score: 0.998, methods: ["statistical", "isolation_forest"], method_labels: ["Rolling median/MAD robust z-score", "Isolation Forest"],
  category: "A", category_label: "Potential environmental anomaly", confidence: "high", confidence_points: 6,
  explanation: "NO₂ concentration at this station increased substantially compared with its recent historical baseline. Its cause cannot be established from these measurements alone.",
};
export const anomalyDetail = {
  ...anomalyEvent,
  confidence_criteria: [{ criterion: "Multiple detection methods agree", met: true, detail: "2 methods" }, { criterion: "Event lasts at least 2 hours", met: true, detail: "4 h" }],
  quality_context: { context_completeness_48h: 1, flags_in_event: {}, flags_within_6h: {}, verified: false },
  weather_context: { temperature_c: -4.1, wind_speed_ms: 0.8 },
  context_series: [["2026-12-01T05:00:00Z", 20], ["2026-12-01T06:00:00Z", 60], ["2026-12-01T07:00:00Z", 88.9]],
};

export const mapData = {
  pollutant: "no2", display: "NO₂", unit: "µg/m³", date: null,
  stations: [
    { ...station, measures_pollutant: true, value: 9.4, value_kind: "latest hourly value", coverage: null, eaqi: { index: 1, label: "Good" } },
    { ...stationNoAccess, measures_pollutant: false, value: null, value_kind: null, coverage: null, eaqi: null },
  ],
  interpolation: { available: false, reason: "Spatial interpolation is not shown: only 1 station(s) with valid data." },
};

type Handler = unknown | ((url: URL) => unknown);

/** Install a fetch mock that answers by path prefix (longest match wins). Returns the spy. */
export function mockApi(routes: Record<string, Handler>, failures: Record<string, number> = {}) {
  const spy = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    const fail = Object.keys(failures).find((p) => url.pathname === p);
    if (fail) return new Response(JSON.stringify({ detail: "Upstream failure" }), { status: failures[fail], headers: { "Content-Type": "application/json" } });
    const key = Object.keys(routes).filter((p) => url.pathname === p || url.pathname.startsWith(p + "/")).sort((a, b) => b.length - a.length)[0];
    if (!key) return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
    const h = routes[key];
    const body = typeof h === "function" ? (h as (u: URL) => unknown)(url) : h;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

export const baseRoutes = (demo = false) => ({
  "/api/system/status": status(demo),
  "/api/stations": [station, stationNoAccess],
  "/api/series": seriesList,
  "/api/overview": overview,
  "/api/sources": { sources: overview.sources, runs: [] },
});
