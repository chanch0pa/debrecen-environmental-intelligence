import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import type { ReferencesResponse, SourcesResponse } from "../types/api";
import { fmtDateTime, relativeFromNow } from "../utils/format";
import { Badge, Card, ErrorState, Loading, PageHeader } from "../components/ui";

const SOURCE_DOCS = [
  {
    org: "European Environment Agency (EEA)",
    dataset: "Air Quality e-Reporting — E1a (verified, 2013 – previous year) and E2a (up-to-date, unverified)",
    url: "https://eeadmz1-downloads-api-appservice.azurewebsites.net",
    access: "Public REST API (ParquetFile/urls) returning Parquet files per sampling point; no key required",
    coverage: "Debrecen Kalotaszeg tér (HU0023A): NO₂, NOₓ, O₃, SO₂, CO, PM10 hourly; PM10 and PM2.5 daily (reference method)",
    frequency: "E2a hourly, typically 1–2 h delay; E1a annually after validation",
    license: "EEA standard re-use policy (attribution)",
  },
  {
    org: "HungaroMet — Hungarian Air Quality Network (OLM)",
    dataset: "Station network metadata (names, types, coordinates, measured components)",
    url: "https://legszennyezettseg.met.hu/levegominoseg/informacio/allomashalozat",
    access: "Public web page with embedded station JSON; a bundled snapshot is used when the page is unreachable. The OLM measurement download requires a reCAPTCHA and is therefore not used.",
    coverage: "All official Debrecen stations (automatic and manual)",
    frequency: "Checked at every synchronisation",
    license: "Public information of HungaroMet; attribution",
  },
  {
    org: "Open-Meteo (ECMWF ERA5 reanalysis)",
    dataset: "Historical weather API (ERA5/ERA5-Land) + forecast API past hours for the most recent days",
    url: "https://open-meteo.com/en/docs/historical-weather-api",
    access: "Public REST API, no key, at the station coordinates",
    coverage: "Temperature, humidity, precipitation, pressure, wind speed/direction, boundary-layer height, hourly since 2020",
    frequency: "Archive ~5-day delay; recent hours from the forecast model's analysis",
    license: "CC BY 4.0 (Open-Meteo); ERA5 © ECMWF / Copernicus",
  },
  {
    org: "Copernicus Atmosphere Monitoring Service (CAMS)",
    dataset: "CAMS European air-quality ensemble (analysis + forecast) via Open-Meteo Air Quality API",
    url: "https://open-meteo.com/en/docs/air-quality-api",
    access: "Public REST API, no key; ~10 km grid cell containing the station",
    coverage: "PM2.5, PM10, NO₂, O₃, SO₂, CO, hourly since 2020; forecast hours flagged and never shown as observations",
    frequency: "Updated daily",
    license: "Copernicus licence (attribution); CC BY 4.0 (Open-Meteo)",
  },
];

const STATUS_CLS: Record<string, string> = {
  available: "bg-ok/10 text-ok ring-1 ring-ok/30", success: "bg-ok/10 text-ok ring-1 ring-ok/30",
  degraded: "bg-warn/10 text-warn ring-1 ring-warn/30", partial: "bg-warn/10 text-warn ring-1 ring-warn/30",
  unavailable: "bg-crit/10 text-crit ring-1 ring-crit/30", failed: "bg-crit/10 text-crit ring-1 ring-crit/30",
};

export default function SourcesPage() {
  const { status } = useApp();
  const src = useApi<SourcesResponse>("/api/sources", { limit: 40 });
  const refs = useApi<ReferencesResponse>("/api/references");
  return (
    <div className="space-y-4">
      <PageHeader title="Data sources and methodology" highlight="sources"
        description="Where does every number come from, how fresh is it, and how is it processed?" />

      <Card title="Source availability" subtitle={status ? `Automatic synchronisation ${status.auto_sync ? `every ${status.sync_interval_minutes} min` : "disabled"} · history from ${status.history_start}` : undefined}>
        {src.error ? <ErrorState message={src.error} onRetry={src.reload} /> : !src.data ? <Loading /> : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead><tr><th className="py-1.5">Source</th><th className="">Status</th><th className="">Last success</th><th className="">Last attempt</th><th className="">Message</th></tr></thead>
              <tbody>
                {src.data.sources.map((s) => (
                  <tr key={s.source} className="border-t border-line align-top">
                    <td className="py-2 pr-2 text-ink">{s.name}</td>
                    <td><Badge className={STATUS_CLS[s.status] ?? "bg-raised"}>{s.status}</Badge></td>
                    <td className="whitespace-nowrap pr-2">{fmtDateTime(s.last_success)} <span className="text-muted">({relativeFromNow(s.last_success)})</span></td>
                    <td className="whitespace-nowrap pr-2">{fmtDateTime(s.last_attempt)}</td>
                    <td className="max-w-lg text-sub">{s.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Integrated datasets">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {SOURCE_DOCS.map((d) => (
            <article key={d.org} className="rounded-lg border border-line p-3">
              <h3 className="text-[13px] text-ink">{d.org}</h3>
              <p className="text-[12px] text-sub">{d.dataset}</p>
              <dl className="mt-2 grid grid-cols-[110px_1fr] gap-x-2 gap-y-1 text-[12px]">
                <dt className="text-sub">Access</dt><dd>{d.access}</dd>
                <dt className="text-sub">Coverage</dt><dd>{d.coverage}</dd>
                <dt className="text-sub">Update frequency</dt><dd>{d.frequency}</dd>
                <dt className="text-sub">Licence</dt><dd>{d.license}</dd>
                <dt className="text-sub">URL</dt><dd className="break-all"><a className="text-accent-ink hover:underline" href={d.url} target="_blank" rel="noreferrer noopener">{d.url}</a></dd>
              </dl>
            </article>
          ))}
        </div>
      </Card>

      <Card collapsible defaultOpen={false} title="Processing methodology">
        <div className="grid grid-cols-1 gap-4 text-[12px] leading-relaxed text-ink-2 lg:grid-cols-3">
          <div>
            <h3 className="mb-1 text-ink">Normalisation</h3>
            <p>EEA timestamps (UTC+01:00, interval start) are converted to UTC. CO is stored in mg/m³, all other pollutants in µg/m³; ppb/ppm inputs are converted at 20 °C. Provider validity flags are kept: values flagged invalid (−1) or maintenance (−99) are stored but excluded from statistics. Exact duplicates are dropped; conflicting duplicates (same timestamp, different value) keep the most recently produced record (latest result time) and are counted.</p>
          </div>
          <div>
            <h3 className="mb-1 text-ink">Aggregation</h3>
            <p>Daily, weekly and monthly means use local (Europe/Budapest) calendar periods and require ≥ 75 % valid values. Hourly automatic measurements and daily reference-method (gravimetric) PM values are separate series and are never averaged together. Stations are never averaged with each other.</p>
          </div>
          <div>
            <h3 className="mb-1 text-ink">Freshness</h3>
            <p>Values up to 3 h old are labelled current, up to 24 h recent, older values historical. Index bands are only shown for current or recent values. CAMS forecast hours are never displayed as observations.</p>
          </div>
        </div>
      </Card>

      <Card title="Reference values" subtitle="Used for orientation only; comparisons are not regulatory compliance assessments">
        {refs.error ? <ErrorState message={refs.error} /> : !refs.data ? <Loading /> : (
          <>
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr><th className="py-1.5">Pollutant</th><th className="">Reference</th><th className="">Averaging</th><th className="">Value</th><th className="">Note</th></tr></thead>
                <tbody>
                  {refs.data.pollutants.flatMap((p) => p.references.map((r, i) => (
                    <tr key={p.pollutant + r.label + r.averaging} className="border-t border-line">
                      <td className="py-1.5">{i === 0 ? p.display : ""}</td><td>{r.label}</td><td>{r.averaging}</td><td className="num">{r.value} {p.unit}</td><td className="text-sub">{r.note}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-sub">{refs.data.eaqi_note}</p>
          </>
        )}
      </Card>

      {src.data && (
        <Card collapsible defaultOpen={false} title="Synchronisation log" subtitle="Most recent ingestion runs">
          <div className="max-h-80 overflow-auto">
            <table className="data-table">
              <thead className="sticky top-0 bg-panel"><tr className="text-left text-sub">{["Started", "Source", "Status", "Fetched", "Inserted", "Updated", "Duplicates", "Invalid", "Message"].map((h) => <th key={h} className="py-1.5 pr-3">{h}</th>)}</tr></thead>
              <tbody>
                {src.data.runs.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="whitespace-nowrap py-1.5 pr-3">{fmtDateTime(r.started_at)}</td><td className="pr-3">{r.source}</td>
                    <td className="pr-3"><Badge className={STATUS_CLS[r.status] ?? "bg-raised"}>{r.status}</Badge></td>
                    <td className="pr-3">{r.fetched.toLocaleString("en-GB")}</td><td className="pr-3">{r.inserted.toLocaleString("en-GB")}</td><td className="pr-3">{r.updated.toLocaleString("en-GB")}</td>
                    <td className="pr-3">{r.duplicates}{r.conflicting_duplicates ? ` (${r.conflicting_duplicates} conflicting)` : ""}</td><td className="pr-3">{r.invalid}</td>
                    <td className="max-w-md text-sub">{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
