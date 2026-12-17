# Architecture

## Overview

The application is a single deployable unit: a FastAPI process that exposes a REST API under `/api`, serves the built React dashboard, and runs a background scheduler for data synchronisation and analysis. Persistent state lives in one SQLite database (WAL mode).

```mermaid
flowchart TB
  subgraph Process["FastAPI process (uvicorn)"]
    direction TB
    MW["Middleware<br/>CORS · rate limit · safe errors · request logging"]
    R["api/routes.py<br/>parameter validation"]
    S["services/*<br/>overview · history · weather · quality · anomalies · compare · reports · catalog"]
    A["analytics/* · quality/engine.py · ml/*"]
    P["ingestion/pipeline.py<br/>sources → normalise → upsert"]
    SCH["services/scheduler.py<br/>startup + periodic sync"]
    AN["services/analysis.py<br/>quality + anomaly runs"]
    STATIC["Static files<br/>frontend/dist (SPA fallback)"]
  end
  DB[("SQLite")]
  EXT["EEA · OLM · Open-Meteo · CAMS"]
  B["Browser"]

  B -->|HTTP| MW --> R --> S --> A
  S --> DB
  B --> STATIC
  SCH --> P --> EXT
  P --> DB
  SCH --> AN --> A
  AN --> DB
```

## Layers

| Layer | Package | Responsibility |
|---|---|---|
| Configuration | `app/core/config.py` | `pydantic-settings` with the `DEI_` prefix; all paths derive from `DEI_DATA_DIR`; no secrets are needed |
| Domain constants | `app/core/pollutants.py` | Pollutant metadata, units, plausible ranges, EU/WHO reference values, EAQI bands, quality-check parameters |
| Persistence | `app/models/entities.py`, `app/database/session.py` | SQLAlchemy 2 models; engine creation (SQLite pragmas: WAL, foreign keys, busy timeout) |
| Ingestion | `app/ingestion/` | HTTP client (timeouts, retries with exponential back-off, user agent), source adapters, normalisation, idempotent upsert, run bookkeeping |
| Analytics | `app/analytics/` | Local-time aggregation with coverage rules, descriptive statistics, weather alignment and correlation |
| Quality | `app/quality/engine.py` | Per-series checks, flags per timestamp, issues, score |
| Machine learning | `app/ml/` | Feature construction, statistical baseline, walk-forward IF/LOF, event segmentation, classification, explanations |
| Services | `app/services/` | Use-case logic for each module; analysis runner; scheduler; PDF/CSV report generation |
| API | `app/api/routes.py` | Thin HTTP layer: validate, call a service, return JSON or a file |
| Frontend | `frontend/src` | React SPA: pages per module, shared UI and chart components, typed API client |

Business rules are not implemented in routes or React components. The frontend renders what the API computes, and it does not recompute statistics. It only selects and counts API results for display: the Overview's intelligence feed picks at most four findings from the overview payload (A/B anomalies, poor or critical 30-day quality grades, 24 h vs. 7 d changes of at least 25 %, failing sources), the anomaly-activity chart counts returned events per week, and the quality diagnostics strip sums the per-series counts the API reports.

## Database schema

| Table | Key | Content |
|---|---|---|
| `stations` | `id` | Official station metadata (name, network, type, coordinates, OLM id, EEA code, measured components, data access) |
| `observations` | unique (`station_id`, `pollutant`, `interval`, `ts_utc`, `source`) | Normalised concentration values with unit, validity, verification flag, provider flags, sampling point, result time |
| `weather` | unique (`latitude`, `longitude`, `ts_utc`) | Hourly ERA5/recent weather at station coordinates, with source label |
| `model_estimates` | unique (`latitude`, `longitude`, `pollutant`, `ts_utc`) | CAMS model concentrations; `is_forecast` marks future hours |
| `sync_runs` | `id` | One row per source run: status, counts (fetched, inserted, updated, duplicates, invalid), message, timings |
| `source_status` | `source` | Latest availability per source (ok / degraded / error), last success, last error |
| `quality_snapshots` | (`run`, `station`, `pollutant`, `interval`, `period`) | Quality metrics and score per series for the 30-day window, the full record and each month |
| `quality_issues` | `id` | Individual issues (type, severity, interval, count, description, value) |
| `analysis_runs` | `id` | Analysis runs with status, timings and the per-year model folds (JSON) |
| `anomaly_events` | `id` | Detected events: category, scores, methods, baseline, deviation, confidence and criteria, weather and quality context, explanation |

Each analysis run replaces the quality issues, snapshots and anomaly events of every series it analyses (delete and insert in one transaction per series, tagged with the run id), so the API always reads one consistent result set per series.

## Synchronisation lifecycle

1. On start-up `create_app()` creates tables. If `DEI_AUTO_SYNC=true`, it starts the scheduler, which runs a sync immediately and then every `DEI_SYNC_INTERVAL_MINUTES`.
2. A sync with an empty database performs the **initial import** (history from `DEI_HISTORY_START`). Otherwise it runs **incrementally**: the E2a current-year files, recent weather and CAMS, and the E1a re-check once per day.
3. Only one sync runs at a time, enforced by a process-wide lock. `POST /api/system/sync` returns 409 while one is running.
4. Each source is isolated in its own try/except. A failing source is recorded with its error message, and the run continues.
5. After ingestion the analysis runs: data quality for every series, then anomaly detection and classification. The frontend polls `/api/system/status` and reloads when `last_analysis.finished_at` changes.

## Demo mode

`DEI_DEMO_MODE=true` switches the database to `data/demo/dei_demo.sqlite`, disables external synchronisation, and generates a synthetic dataset with injected sensor faults and episodes. Its stations are flagged `is_demo` and every record carries the source `synthetic-demo`. The API reports `demo_mode: true` and the UI shows a permanent banner. Demo data never enters the real database.

## Security and robustness

- Input validation: pollutant, interval, resolution and kind are enumerations. Dates, ranges and paging are bounded. Unknown stations or events return 404.
- Errors: unhandled exceptions return a generic 500 JSON body. Details are logged server-side only.
- Rate limiting: a per-client sliding window (`DEI_RATE_LIMIT_PER_MINUTE`, default 300) on `/api`, which returns 429 with `Retry-After`.
- CORS: an explicit origin list (`DEI_CORS_ORIGINS`). The production build is served from the same origin, so CORS is needed only for the Vite dev server.
- The container runs as a non-root user and writes only to its data volume.
- Outbound requests go only to the documented public endpoints, with timeouts and bounded retries.

## Frontend structure

- `App.tsx`: lazy-loaded routes (Overview, Live Map, Analytics, Weather, Data Quality, Anomalies, Stations, Station comparison, Reports, Sources), an error boundary and a not-found page.
- `components/Layout.tsx`: a single top navigation bar (a drawer below 1280 px, where each link also says what question its page answers). It includes one status control: a "Live / Syncing / Attention / Offline" readout that opens the API, pipeline, last-sync, notification and source-availability details from `/api/system/status` and `/api/sources`. There is no simulated live feed. The bar also holds the outlined Sync now action and a footer with source attribution.
- `components/StationMap.tsx`: the shared dark Leaflet map with status markers, tooltips, fly-to and legend. Overview, Live Map and Stations use it.
- `hooks/AppContext.tsx`: system status (polled every 15 s), station and series catalogue.
- `hooks/useApi.ts`: request state with abort on change; `keepPrevious` keeps maps mounted while a changed query loads. `hooks/useSelection.ts`: URL-synchronised station, pollutant and interval, so views are linkable.
- `components/charts.tsx`: Recharts-based time series, profiles, scatter, correlation matrix, wind rose and others. Every chart has hover tooltips and accessible names.
- `components/ui.tsx`: panels (optionally HUD-cornered or collapsible), controls, popovers, tags, meters, loading, empty and error states, info tips.
- Styling: the "Observatory" design system in `src/index.css`, which merges the Cosmos Network and Atlantic.vc style references (choices and reasons in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)). The canvas is flat black with hairline-bordered carbon panels. Type is Inter at a single weight; uppercase labels and numbers use JetBrains Mono. Electric cobalt is the tracer and primary data colour, signal orange marks only the active page and the Sync action, and mint marks live or good status. There are no shadows, glows, gradients or blur. Status colours always appear with a text label, and the chart palette is validated against the panel surface. Reduced-motion, reduced-transparency and increased-contrast preferences are honoured.
