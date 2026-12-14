export type PollutantCode = "pm25" | "pm10" | "no2" | "o3" | "so2" | "co" | "nox";
export type Category = "A" | "B" | "C" | "D" | "E";
export type Confidence = "low" | "medium" | "high";

export interface Freshness {
  status: "current" | "recent" | "historical" | "none";
  age_hours: number | null;
  label: string;
}

export interface Eaqi {
  index: number;
  label: string;
}

export interface ReferenceComparison {
  label: string;
  value: number;
  averaging: string;
  source: string;
  note: string;
  comparable: boolean;
  ratio: number | null;
}

export interface Reading {
  pollutant: PollutantCode;
  display: string;
  unit: string;
  available: boolean;
  station_id?: string;
  station_name: string | null;
  value?: number | null;
  interval?: "hour" | "day";
  ts_utc?: string;
  ts_end_utc?: string;
  source?: string;
  verified?: boolean;
  freshness: Freshness;
  status_value?: number | null;
  status_basis?: string;
  eaqi?: Eaqi | null;
  references?: ReferenceComparison[];
  message?: string;
}

export interface Station {
  id: string;
  name: string;
  network: string;
  station_type: string | null;
  latitude: number;
  longitude: number;
  coordinate_source: string;
  eea_station_code: string | null;
  olm_station_id: number | null;
  data_access: "eea" | "none" | "demo";
  pollutants_listed: string[];
  notes: string | null;
  is_demo: boolean;
  latest: Reading[];
  pollutants_available: PollutantCode[];
  completeness_30d: number | null;
  quality_score_30d: number | null;
  last_observation: string | null;
  last_observation_freshness?: Freshness;
}

export interface SourceInfo {
  source: string;
  name: string;
  status: string;
  last_success: string | null;
  last_attempt: string | null;
  message: string | null;
}

export interface AnomalyBrief {
  id: number;
  pollutant: PollutantCode;
  display: string;
  category: Category;
  ts_peak: string;
  peak_value: number;
  unit: string;
  confidence: Confidence;
  station_id: string;
}

export interface Overview {
  generated_at: string;
  air_quality: { basis: string; band: Eaqi | null; driver: string | null; pollutants_considered: string[]; note: string | null };
  cards: Reading[];
  stations: { total: number; with_data: number; without_access: number };
  recent_changes: {
    pollutant: PollutantCode;
    display: string;
    unit: string;
    available: boolean;
    mean_24h?: number;
    mean_prev_7d?: number;
    change_pct?: number | null;
    period_end?: string;
    spark?: [string, number | null][];
    note?: string;
  }[];
  anomalies_30d: Record<"A" | "B" | "C" | "D", number>;
  recent_anomalies: AnomalyBrief[];
  completeness_30d: { pollutant: PollutantCode; display: string; completeness_pct: number; valid_pct: number; score: number; grade: string }[];
  last_successful_sync: string | null;
  sources: SourceInfo[];
  eaqi_labels: string[];
}

export interface SystemStatus {
  demo_mode: boolean;
  observations: number;
  synthetic_observations: number;
  sync: {
    running: boolean;
    phase: string;
    started_at: string | null;
    finished_at: string | null;
    last_error: string | null;
    initial_import_done: boolean;
    log: string[];
  };
  auto_sync: boolean;
  sync_interval_minutes: number;
  history_start: string;
  last_analysis: { id: number; status: string; finished_at: string | null } | null;
}

export interface SeriesInfo {
  station_id: string;
  pollutant: PollutantCode;
  display: string;
  unit: string;
  interval: "hour" | "day";
  primary: boolean;
  start: string;
  end: string;
  records: number;
  valid_records: number;
  method_note: string;
}

export interface Stats {
  n_valid: number;
  n_expected: number | null;
  missing_pct: number | null;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  std: number | null;
  p05: number | null;
  p25: number | null;
  p75: number | null;
  p95: number | null;
  p98: number | null;
}

export interface TimeseriesResponse {
  station_id: string;
  pollutant: PollutantCode;
  display: string;
  unit: string;
  interval: string;
  resolution: string;
  start: string;
  end: string;
  coverage_rule: string | null;
  points: { t: string; v: number | null; coverage: number; n: number }[];
  invalid_points: number;
  sources: string[];
}

export interface SummaryResponse {
  display: string;
  unit: string;
  start: string;
  end: string;
  stats: Stats;
  reference_exceedances: { label: string; value: number; averaging: string; count: number; basis: string; source: string }[];
  note: string;
}

export interface ProfileRow {
  key: number;
  mean: number | null;
  median: number | null;
  p25: number | null;
  p75: number | null;
  n: number;
}

export interface ProfilesResponse {
  unit: string;
  diurnal: ProfileRow[];
  weekday: ProfileRow[];
  monthly: ProfileRow[];
}

export interface EpisodesResponse {
  threshold: number | null;
  reference: string | null;
  basis?: string;
  unit?: string;
  episodes: { start: string; end: string; days: number; peak: number; peak_date: string; mean: number }[];
  note: string;
}

export interface ComparePeriodsResponse {
  unit: string;
  periods: { label: string; start: string; end: string; stats: Stats; daily: { day: number; t: string; v: number | null }[]; diurnal: { key: number; mean: number | null }[] }[];
  mean_change_pct_b_vs_a: number | null;
}

export interface WeatherVariable {
  variable: string;
  label: string;
  unit: string;
  n: number;
  pearson_r: number | null;
  pearson_p: number | null;
  spearman_rho: number | null;
  spearman_p: number | null;
  strength?: string;
  note?: string;
  binned: { bin_low: number; bin_high: number | null; mean: number; median: number; n: number }[];
  scatter: [number, number][];
}

export interface WeatherResponse {
  display: string;
  unit: string;
  start: string;
  end: string;
  n_pairs_total: number;
  n_after_filters: number;
  variables: WeatherVariable[];
  wind_rose: { sector: string; mean: number | null; n: number; frequency_pct: number }[];
  daily: { t: string; value: number | null; temperature_c: number | null; wind_speed_ms: number | null; precipitation_mm: number | null; relative_humidity: number | null }[];
  alignment: string;
  causation_note: string;
}

export interface MatrixResponse {
  method: string;
  variables: string[];
  labels: string[];
  matrix: (number | null)[][];
  alignment: string;
  causation_note: string;
}

export interface QualitySnapshot {
  station_id: string;
  pollutant: PollutantCode;
  display: string;
  scope: string;
  period_start: string;
  period_end: string;
  score: number | null;
  grade: string;
  metrics: Record<string, number | string | null> & { components?: Record<string, number> };
}

export interface QualitySummary {
  series: QualitySnapshot[];
  issue_counts: { issue_type: string; label: string; issues: number; points: number }[];
  ingestion_duplicates: { exact: number; conflicting: number; note: string };
  score_method: { weights: Record<string, number>; description: string; grades: Record<string, string> };
  separation_note: string;
}

export interface QualityIssue {
  id: number;
  station_id: string;
  pollutant: PollutantCode;
  display: string;
  interval: string;
  issue_type: string;
  label: string;
  severity: "low" | "medium" | "high";
  ts_start: string;
  ts_end: string;
  n_points: number;
  value: number | null;
  unit: string;
  detail: string;
}

export interface Paged<T> {
  total: number;
  limit: number;
  offset: number;
  items: T[];
}

export interface QualityHistory {
  months: { period_start: string; score: number | null; grade: string; completeness_pct: number | null; valid_pct: number | null; missing: number; invalid: number; suspected_sensor_problems: number }[];
}

export interface AnomalyEvent {
  id: number;
  station_id: string;
  station_name: string | null;
  pollutant: PollutantCode;
  display: string;
  unit: string;
  ts_start: string;
  ts_end: string;
  ts_peak: string;
  n_hours: number;
  peak_value: number;
  baseline: number | null;
  deviation: number | null;
  robust_z: number | null;
  ml_percentile: number | null;
  anomaly_score: number;
  methods: string[];
  method_labels: string[];
  category: Category;
  category_label: string;
  confidence: Confidence;
  confidence_points: number;
  explanation: string;
  confidence_criteria?: { criterion: string; met: boolean; detail: string }[];
  quality_context?: { context_completeness_48h: number; flags_in_event: Record<string, number>; flags_within_6h: Record<string, number>; verified: boolean | null };
  weather_context?: Record<string, number | null> | null;
  context_series?: [string, number | null][];
}

export interface AnomalySummary {
  categories: Record<Category, string>;
  by_pollutant: { pollutant: PollutantCode; display: string; category: Category; count: number }[];
  by_year: { year: string; category: Category; count: number }[];
  last_run: { id: number; finished_at: string | null; status: string } | null;
  models: {
    station_id: string;
    pollutant: PollutantCode;
    events: number;
    hours_by_category: Record<Category, number>;
    weather_coverage: number;
    folds: { year: number; method: string; n_train: number; n_scored: number; reason: string | null; train_start: string | null; train_end: string | null }[];
  }[];
  method: Record<string, string>;
}

export interface CompareSeries {
  id: string;
  name: string;
  kind: "observation" | "model";
  available: boolean;
  station_type?: string | null;
  note?: string;
  stats?: Stats;
  points?: { t: string; v: number | null }[];
  histogram?: { low: number; high: number; share: number }[];
  anomalies?: Record<string, number>;
  quality_score?: number | null;
  weather?: { mean_temperature_c: number | null; mean_wind_speed_ms: number | null; total_precipitation_mm: number | null; mean_relative_humidity: number | null } | null;
}

export interface CompareResponse {
  display: string;
  unit: string;
  resolution: string;
  start: string;
  end: string;
  series: CompareSeries[];
  pairs: { a: string; b: string; n_paired: number; pearson_r?: number; mean_difference_b_minus_a?: number; mae?: number; ratio_of_means_b_over_a?: number | null; note?: string }[];
  alignment: string;
  spatial_note: string | null;
}

export interface MapResponse {
  pollutant: PollutantCode;
  display: string;
  unit: string;
  date: string | null;
  stations: (Pick<Station, "id" | "name" | "network" | "station_type" | "latitude" | "longitude" | "data_access" | "pollutants_listed" | "notes" | "coordinate_source" | "eea_station_code" | "completeness_30d" | "quality_score_30d" | "last_observation" | "is_demo"> & {
    measures_pollutant: boolean;
    value: number | null;
    value_kind: string | null;
    coverage: number | null;
    eaqi: Eaqi | null;
    ts_utc?: string;
    freshness?: Freshness;
  })[];
  interpolation: { available: boolean; reason: string | null };
}

export interface SourcesResponse {
  sources: SourceInfo[];
  runs: { id: number; source: string; status: string; started_at: string; finished_at: string | null; fetched: number; inserted: number; updated: number; duplicates: number; conflicting_duplicates: number; invalid: number; message: string | null }[];
}

export interface ReferencesResponse {
  pollutants: { pollutant: PollutantCode; display: string; unit: string; status_averaging: string; eaqi_bands: number[] | null; references: { label: string; value: number; averaging: string; source: string; note: string }[] }[];
  eaqi_note: string;
}
