import { useEffect, useState } from "react";
import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import { buildUrl } from "../services/api";
import { addDays, fmtDateTime, fmtNum, fmtPct, isoDay } from "../utils/format";
import { POLLUTANT_LABEL, PRIMARY } from "../utils/domain";
import { Card, DateInput, EmptyState, ErrorState, Loading, Notice, PageHeader, Roll } from "../components/ui";
import type { PollutantCode } from "../types/api";

interface ReportData {
  generated_at: string;
  start: string;
  end: string;
  stations: { id: string; name: string; type: string | null }[];
  summary: ({ station: string; station_id: string; pollutant: string; unit: string; interval: string; available: boolean } & Record<string, number | string | boolean | null>)[];
  anomalies: { station: string; id: number; pollutant: string; unit: string; ts_peak: string; peak_value: number; baseline: number | null; category: string; category_label: string; confidence: string; explanation: string }[];
  quality: { station: string; pollutant: string; issue: string; occurrences: number; points: number }[];
  weather: ({ station: string; summary?: boolean } & Record<string, number | string | boolean | null>)[];
  sources: [string, string][];
  limitations: string[];
}

const DOWNLOADS = [
  { kind: "summary", label: "Summary statistics", desc: "One row per station and pollutant" },
  { kind: "observations", label: "Observations", desc: "All hourly/daily values with validity flags and source" },
  { kind: "anomalies", label: "Anomaly events", desc: "Detected events with category and explanation" },
  { kind: "quality", label: "Quality issues", desc: "Individual data-quality findings" },
];
const MAX_DAYS = 366 * 3;

export default function ReportsPage() {
  const { dataStations, series } = useApp();
  const lastEnd = series.map((s) => s.end).sort().at(-1)?.slice(0, 10) ?? isoDay(new Date());
  const [stations, setStations] = useState<string[]>([]);
  const [pollutants, setPollutants] = useState<PollutantCode[]>([]);
  const [range, setRange] = useState({ start: addDays(lastEnd, -29), end: lastEnd });
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (!touched) setRange({ start: addDays(lastEnd, -29), end: lastEnd }); }, [lastEnd, touched]);
  useEffect(() => { if (!stations.length && dataStations.length) setStations(dataStations.map((s) => s.id)); }, [dataStations, stations.length]);

  const days = (Date.parse(range.end) - Date.parse(range.start)) / 86_400_000 + 1;
  const valid = stations.length > 0 && days > 0 && days <= MAX_DAYS;
  const params = { stations: stations.join(","), start: `${range.start}T00:00:00`, end: `${addDays(range.end, 1)}T00:00:00`, pollutants: pollutants.length ? pollutants.join(",") : undefined };
  const preview = useApi<ReportData>(valid ? "/api/reports/data" : null, params);
  const setR = (r: typeof range) => { setTouched(true); setRange(r); };
  const togglePol = (p: PollutantCode) => setPollutants((x) => (x.includes(p) ? x.filter((y) => y !== p) : [...x, p]));

  return (
    <div className="space-y-4">
      <PageHeader title="Environmental reports" highlight="reports"
        description="Export a period as a PDF report or CSV files, with statistics, anomalies, data quality, sources and limitations." />
      <Card title="Report parameters" bodyClass="flex flex-wrap items-end gap-4">
        <fieldset>
          <legend className="label-caps mb-1 flex h-4 items-center !text-[10px]">Stations</legend>
          <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
            {dataStations.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2 text-[13px]"><input type="checkbox" checked={stations.includes(s.id)} onChange={() => setStations((x) => (x.includes(s.id) ? x.filter((y) => y !== s.id) : [...x, s.id]))} />{s.name}</label>
            ))}
          </div>
        </fieldset>
        <DateInput label="From" value={range.start} max={range.end} onChange={(v) => setR({ ...range, start: v })} />
        <DateInput label="To" value={range.end} min={range.start} max={lastEnd} onChange={(v) => setR({ ...range, end: v })} />
        <fieldset>
          <legend className="label-caps mb-1 flex h-4 items-center !text-[10px]">Pollutants (none selected = all)</legend>
          <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
            {PRIMARY.map((p) => <label key={p} className="flex cursor-pointer items-center gap-2 text-[13px]"><input type="checkbox" checked={pollutants.includes(p)} onChange={() => togglePol(p)} />{POLLUTANT_LABEL[p]}</label>)}
          </div>
        </fieldset>
      </Card>
      {!valid && <Notice tone="warn">{stations.length === 0 ? "Select at least one station." : `The report period must be between 1 and ${MAX_DAYS} days.`}</Notice>}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
        <Card title="Export" className="xl:!sticky xl:top-[88px]">
          <div className="rows-in space-y-2">
            <a href={valid ? buildUrl("/api/reports/pdf", params) : undefined} aria-disabled={!valid} download
              className={`pill pill-solid w-full !justify-between ${valid ? "" : "pointer-events-none opacity-40"}`}>
              <Roll>PDF report</Roll><span className="flex items-center gap-2 text-[11px]">.pdf <span aria-hidden className="arrow-down">↓</span></span>
            </a>
            {DOWNLOADS.map((d) => (
              <a key={d.kind} href={valid ? buildUrl("/api/reports/csv", { ...params, kind: d.kind }) : undefined} aria-disabled={!valid} download className="tile press-burst px-3 py-2.5">
                <span className="flex justify-between text-[13px]">{d.label}<span className="flex items-center gap-2 text-[11px] text-sub">.csv <span aria-hidden className="arrow-down">↓</span></span></span>
                <span className="block text-[12px] text-sub">{d.desc}</span>
              </a>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-sub">Exports contain the generation timestamp, sources and the analytical results shown in the preview. Detected anomalies are statistical findings, not confirmed regulatory exceedances.</p>
        </Card>

        <Card title="Preview" subtitle={preview.data ? `Generated ${fmtDateTime(preview.data.generated_at)}` : undefined}>
          {!valid ? <EmptyState title="Adjust the parameters to preview the report" /> : preview.error ? <ErrorState message={preview.error} onRetry={preview.reload} /> : !preview.data ? <Loading height={260} /> : (
            <div className="space-y-5">
              <section>
                <h3 className="mb-1.5 text-[13px] text-ink">Pollutant summary</h3>
                <div className="overflow-x-auto">
                  <table className="data-table">
                    <thead><tr>{["Station", "Pollutant", "Mean", "Median", "P95", "Max", "Valid", "Missing", "Quality", "Anomalies A/B/D"].map((h) => <th key={h} className="whitespace-nowrap py-1 pr-3">{h}</th>)}</tr></thead>
                    <tbody>
                      {preview.data.summary.map((s) => (
                        <tr key={s.station_id + s.pollutant + s.interval} className="border-t border-line">
                          <td className="py-1.5 pr-3">{s.station}</td>
                          <td className="whitespace-nowrap pr-3">{s.pollutant} <span className="text-muted">{s.available ? (s.interval === "day" ? "daily" : "hourly") : ""}</span></td>
                          {s.available ? (<>
                            <td className="pr-3">{fmtNum(s.mean as number)} <span className="text-muted">{s.unit}</span></td><td className="pr-3">{fmtNum(s.median as number)}</td><td className="pr-3">{fmtNum(s.p95 as number)}</td><td className="pr-3">{fmtNum(s.max as number)}</td>
                            <td className="pr-3">{s.n_valid as number}</td><td className="pr-3">{fmtPct(s.missing_pct as number)}</td><td className="pr-3">{fmtNum(s.quality_score as number, 0)}</td>
                            <td className="pr-3">{s.anomalies_A as number} / {s.anomalies_B as number} / {s.anomalies_D as number}</td>
                          </>) : <td colSpan={8} className="text-sub">No valid measurements in this period</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <section>
                <h3 className="mb-1.5 text-[13px] text-ink">Detected anomalies ({preview.data.anomalies.length})</h3>
                {preview.data.anomalies.length === 0 ? <p className="text-[12px] text-sub">No anomaly events of categories A, B or D in this period.</p> : (
                  <ul className="rows-in max-h-64 space-y-2 overflow-y-auto">
                    {preview.data.anomalies.slice(0, 30).map((a) => (
                      <li key={a.id} className="rounded-lg bg-raised px-3 py-2 text-[12px]">
                        <div className="text-ink">{a.pollutant} · {fmtDateTime(a.ts_peak)} · {a.category} {a.category_label} · {a.confidence} confidence</div>
                        <div className="mt-0.5 text-sub">{a.explanation}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <h3 className="mb-1.5 text-[13px] text-ink">Data-quality findings</h3>
                  {preview.data.quality.length === 0 ? <p className="text-[12px] text-sub">No issues detected.</p> : (
                    <ul className="space-y-0.5 text-[12px] text-ink-2">{preview.data.quality.map((q) => <li key={q.station + q.pollutant + q.issue}>{q.pollutant}: {q.issue} — {q.occurrences} occurrence(s), {q.points} value(s)</li>)}</ul>
                  )}
                </div>
                <div>
                  <h3 className="mb-1.5 text-[13px] text-ink">Weather context</h3>
                  {preview.data.weather.filter((w) => w.summary).map((w) => (
                    <p key={String(w.station)} className="text-[12px] text-ink-2">{w.station}: mean {fmtNum(w.mean_temperature_c as number, 1)} °C, wind {fmtNum(w.mean_wind_speed_ms as number, 1)} m/s, precipitation {fmtNum(w.total_precipitation_mm as number, 1)} mm, humidity {fmtNum(w.mean_relative_humidity as number, 0)} %.</p>
                  ))}
                </div>
              </section>
              <section>
                <h3 className="mb-1.5 text-[13px] text-ink">Limitations</h3>
                <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-sub">{preview.data.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
              </section>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
