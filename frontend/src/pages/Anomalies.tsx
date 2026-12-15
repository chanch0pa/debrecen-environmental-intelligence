import React, { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import type { AnomalyEvent, AnomalySummary, Category, Paged } from "../types/api";
import { CATEGORY_META, CONFIDENCE_META, POLLUTANT_LABEL } from "../utils/domain";
import { fmtDate, fmtDateTime, fmtNum, fmtPct } from "../utils/format";
import { Button, Card, EmptyState, ErrorState, Loading, Notice, PageHeader, Pagination, Select, Tag } from "../components/ui";
import { TimeChart, WeeklyStack } from "../components/charts";
import { ACCENT } from "../utils/domain";

const WEATHER_LABEL: Record<string, [string, string]> = {
  temperature_c: ["Temperature", "°C"], relative_humidity: ["Relative humidity", "%"], wind_speed_ms: ["Wind speed", "m/s"],
  wind_direction_deg: ["Wind direction", "°"], precipitation_mm: ["Precipitation", "mm"], boundary_layer_m: ["Boundary-layer height", "m"], pressure_hpa: ["Pressure", "hPa"],
};

export function CategoryBadge({ c }: { c: Category }) {
  const m = CATEGORY_META[c];
  return <Tag color={m.color}>{c} · {m.short}</Tag>;
}

export function ConfidenceTag({ c, children }: { c: AnomalyEvent["confidence"]; children?: React.ReactNode }) {
  return <Tag color={CONFIDENCE_META[c].color}>{children ?? c}</Tag>;
}

function YearTimeline({ s }: { s: AnomalySummary }) {
  const rows = useMemo(() => {
    const years = [...new Set(s.by_year.map((r) => r.year))].sort();
    return years.map((y) => Object.fromEntries([["label", y], ...(["A", "B", "D"] as const).map((k) => [k, s.by_year.filter((r) => r.year === y && r.category === k).reduce((a, r) => a + r.count, 0)])]));
  }, [s]);
  if (rows.length === 0) return null;
  return <WeeklyStack rows={rows} height={120} ariaLabel="Detected events per year by category"
    keys={(["A", "B", "D"] as const).map((k) => ({ key: k, name: CATEGORY_META[k].short, color: CATEGORY_META[k].color }))} />;
}

export default function AnomaliesPage() {
  const { dataStations } = useApp();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("id");
  const [station, setStation] = useState("");
  const [pollutant, setPollutant] = useState("");
  const [category, setCategory] = useState("A,B,D");
  const [confidence, setConfidence] = useState("");
  const [sort, setSort] = useState("recent");
  const [offset, setOffset] = useState(0);
  const st = station || dataStations[0]?.id || "";
  const summary = useApi<AnomalySummary>(st ? "/api/anomalies/summary" : null, { station: st });
  const list = useApi<Paged<AnomalyEvent>>(st ? "/api/anomalies" : null, { station: st, pollutant: pollutant || undefined, category: category || undefined, confidence: confidence || undefined, sort, limit: 20, offset });
  const select = (id: number | null) => setParams((p) => { const q = new URLSearchParams(p); if (id === null) q.delete("id"); else q.set("id", String(id)); return q; });
  const pollutants = useMemo(() => [...new Set((summary.data?.models ?? []).map((m) => m.pollutant))], [summary.data]);
  const totals = useMemo(() => {
    const t: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };
    for (const r of summary.data?.by_pollutant ?? []) t[r.category] = (t[r.category] ?? 0) + r.count;
    return t;
  }, [summary.data]);

  return (
    <div className="space-y-4">
      <PageHeader title="Anomaly detection" highlight="Anomaly"
        description="Which readings were unusual, and is the cause more likely the environment or the sensor? Each event is classified and explained; none is a confirmed pollution episode.">
        <Select label="Station" value={st} onChange={(v) => { setStation(v); setOffset(0); }} options={dataStations.map((s) => ({ value: s.id, label: s.name }))} />
      </PageHeader>
      {summary.data && <Notice tone="warn">{summary.data.method.disclaimer}</Notice>}

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {(["A", "B", "D", "C"] as const).map((c) => (
            <button key={c} type="button" onClick={() => { setCategory(category === c ? "A,B,D" : c); setOffset(0); }}
              className={`panel panel-interactive pressable p-3 text-left ${category === c ? "!border-accent/70" : ""}`}
              aria-pressed={category === c}>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.12em]" style={{ color: CATEGORY_META[c].color }}>
                <span className="status-dot !h-[6px] !w-[6px]" aria-hidden />Category {c}</div>
              <div className="num mt-1.5 text-[26px] leading-none text-ink">{summary.data ? totals[c].toLocaleString("en-GB") : "–"}</div>
              <div className="mt-1 text-[11.5px] leading-snug text-sub">{CATEGORY_META[c].label}</div>
            </button>
          ))}
        </div>
        <Card title="Event timeline" subtitle="Detected events per year (all pollutants)">{summary.data ? <YearTimeline s={summary.data} /> : <Loading height={120} />}</Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Card title="Detected events" subtitle={list.data ? `${list.data.total.toLocaleString("en-GB")} event(s)` : undefined} bodyClass="p-0" actions={<>
          <Select ariaLabel="Pollutant" value={pollutant} onChange={(v) => { setPollutant(v); setOffset(0); }} options={[{ value: "", label: "All pollutants" }, ...pollutants.map((p) => ({ value: p, label: POLLUTANT_LABEL[p] }))]} />
          <Select ariaLabel="Category" value={category} onChange={(v) => { setCategory(v); setOffset(0); }} options={[{ value: "A,B,D", label: "Categories A, B, D" }, { value: "A", label: "A · Environmental" }, { value: "B", label: "B · Sensor / measurement" }, { value: "C", label: "C · Insufficient data" }, { value: "D", label: "D · Unusual, possibly valid" }, { value: "A,B,C,D", label: "All categories" }]} />
          <Select ariaLabel="Confidence" value={confidence} onChange={(v) => { setConfidence(v); setOffset(0); }} options={[{ value: "", label: "Any confidence" }, { value: "high", label: "High" }, { value: "medium", label: "Medium" }, { value: "low", label: "Low" }]} />
          <Select ariaLabel="Sort" value={sort} onChange={(v) => { setSort(v); setOffset(0); }} options={[{ value: "recent", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, { value: "score", label: "Highest score" }]} />
        </>}>
          {list.error ? <div className="p-4"><ErrorState message={list.error} onRetry={list.reload} /></div> : !list.data ? <Loading /> : list.data.items.length === 0 ? <div className="p-4"><EmptyState title="No events match these filters" /></div> : (
            <>
              <ul className="divide-y divide-line">
                {list.data.items.map((e) => (
                  <li key={e.id}>
                    <button type="button" onClick={() => select(e.id)} aria-current={String(e.id) === selectedId}
                      className={`pressable flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-accent/5 ${String(e.id) === selectedId ? "bg-accent/10" : ""}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] text-ink">{e.display}</span>
                        <CategoryBadge c={e.category} />
                        <ConfidenceTag c={e.confidence} />
                        <span className="num ml-auto text-[11.5px] text-sub">{fmtDateTime(e.ts_peak)}</span>
                      </div>
                      <div className="num text-[11.5px] text-muted">
                        Peak {fmtNum(e.peak_value)} {e.unit} · baseline {fmtNum(e.baseline)} · {e.n_hours} h · score {fmtNum(e.anomaly_score, 2)}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="border-t border-line px-4 py-3"><Pagination total={list.data.total} limit={list.data.limit} offset={list.data.offset} onChange={setOffset} /></div>
            </>
          )}
        </Card>
        <div>
          {selectedId ? <AnomalyDetail id={selectedId} onClose={() => select(null)} /> : (
            <Card title="Event explanation"><EmptyState title="Select an event to see its explanation">Each event shows the observed value, its historical baseline, detection methods, data-quality context, weather conditions and a transparent confidence assessment.</EmptyState></Card>
          )}
        </div>
      </div>

      {summary.data && <ModelSummary s={summary.data} />}
    </div>
  );
}

function AnomalyDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error } = useApi<AnomalyEvent>(`/api/anomalies/${encodeURIComponent(id)}`);
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Single-column layout: the panel sits below the list, so bring it into view on selection.
    if (window.matchMedia?.("(max-width: 1279px)").matches) ref.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [id, reduce]);
  return (
    <AnimatePresence mode="wait">
      <motion.div key={id} ref={ref} className="scroll-mt-16" initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }} animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ type: "spring", bounce: 0, duration: 0.3 }}>
        <Card title={data ? `${data.display} event · ${fmtDateTime(data.ts_peak)}` : "Event explanation"} subtitle={data ? `${data.station_name} · ${fmtDateTime(data.ts_start)} – ${fmtDateTime(data.ts_end)} (${data.n_hours} h, local time)` : undefined}
          actions={<Button variant="ghost" onClick={onClose} ariaLabel="Close explanation">Close</Button>}>
          {error ? <ErrorState message={error} /> : !data ? <Loading height={300} /> : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <CategoryBadge c={data.category} />
                <ConfidenceTag c={data.confidence}>{CONFIDENCE_META[data.confidence].label} · {data.confidence_points}/7 criteria</ConfidenceTag>
              </div>
              <p className="rounded-xl border border-accent/20 bg-accent/5 p-3 text-[13px] leading-relaxed text-ink-2">{data.explanation}</p>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  ["Observed peak", `${fmtNum(data.peak_value)} ${data.unit}`],
                  ["Historical baseline", data.baseline === null ? "—" : `${fmtNum(data.baseline)} ${data.unit}`],
                  ["Deviation", data.deviation === null ? "—" : `${data.deviation > 0 ? "+" : ""}${fmtNum(data.deviation)} ${data.unit}`],
                  ["Robust z-score", fmtNum(data.robust_z, 1)],
                  ["Anomaly score", fmtNum(data.anomaly_score, 2)],
                  ["ML training percentile", data.ml_percentile === null ? "not scored" : fmtPct(data.ml_percentile * 100, 2)],
                  ["Detection methods", data.method_labels.join(", ")],
                  ["Provider verification", data.quality_context?.verified ? "Verified (E1a)" : "Not yet verified"],
                ].map(([k, v]) => (
                  <div key={k} className={`rounded-lg border border-line bg-bg-2/50 px-3 py-2 ${k === "Detection methods" ? "col-span-2" : ""}`}>
                    <dt className="label-caps !text-[9px]">{k}</dt><dd className={`text-[13px] text-ink ${k === "Detection methods" || k === "Provider verification" ? "" : "num"}`}>{v}</dd>
                  </div>
                ))}
              </dl>
              {data.context_series && data.context_series.length > 0 && (
                <div>
                  <h3 className="mb-1 text-[12px] text-sub">Context: hourly values ±3 days (event highlighted)</h3>
                  <TimeChart ariaLabel="Event context time series" height={210} unit={data.unit} resolution="hour"
                    highlight={{ from: data.ts_start, to: data.ts_end }}
                    refLines={data.baseline !== null ? [{ y: data.baseline, label: "Baseline" }] : []}
                    series={[{ key: "v", name: data.display, color: ACCENT, points: data.context_series.map(([t, v]) => ({ t, v })) }]} />
                </div>
              )}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <h3 className="mb-1 text-[12px] text-sub">Confidence criteria</h3>
                  <ul className="space-y-1.5">
                    {data.confidence_criteria?.map((c) => (
                      <li key={c.criterion} className="flex gap-2 text-[12px]">
                        <span aria-hidden className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] ${c.met ? "bg-ok/20 text-ok ring-1 ring-ok/50" : "bg-raised-2 text-muted"}`}>{c.met ? "✓" : "–"}</span>
                        <div><span className=" text-ink">{c.criterion}</span><span className="sr-only">{c.met ? " (met)" : " (not met)"}</span><div className="text-sub">{c.detail}</div></div>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-3">
                  <div>
                    <h3 className="mb-1 text-[12px] text-sub">Data-quality context</h3>
                    {data.quality_context ? (
                      <ul className="space-y-0.5 text-[12px] text-ink-2">
                        <li>Completeness in surrounding 48 h: <b>{fmtPct(data.quality_context.context_completeness_48h * 100, 0)}</b></li>
                        <li>Quality flags inside event: {Object.keys(data.quality_context.flags_in_event).length ? Object.entries(data.quality_context.flags_in_event).map(([k, v]) => `${k.replaceAll("_", " ")} (${v})`).join(", ") : "none"}</li>
                        <li>Quality flags within ±6 h: {Object.keys(data.quality_context.flags_within_6h).length ? Object.entries(data.quality_context.flags_within_6h).map(([k, v]) => `${k.replaceAll("_", " ")} (${v})`).join(", ") : "none"}</li>
                      </ul>
                    ) : <p className="text-[12px] text-sub">Not available.</p>}
                  </div>
                  <div>
                    <h3 className="mb-1 text-[12px] text-sub">Weather at peak hour (ERA5)</h3>
                    {data.weather_context ? (
                      <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[12px] text-ink-2">
                        {Object.entries(data.weather_context).map(([k, v]) => <li key={k}>{WEATHER_LABEL[k]?.[0] ?? k}: <b className="num">{fmtNum(v as number | null, 1)}</b> {WEATHER_LABEL[k]?.[1]}</li>)}
                      </ul>
                    ) : <p className="text-[12px] text-sub">No weather data for this hour.</p>}
                  </div>
                </div>
              </div>
            </div>
          )}
        </Card>
      </motion.div>
    </AnimatePresence>
  );
}

function ModelSummary({ s }: { s: AnomalySummary }) {
  return (
    <Card eyebrow="Methodology" title="Models and method" subtitle={s.last_run ? `Last analysis ${fmtDateTime(s.last_run.finished_at)}` : "No analysis run yet"}>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <dl className="space-y-2 text-[12px] leading-relaxed text-ink-2">
          {(["statistical", "machine_learning", "fallback", "confidence"] as const).map((k) => (
            <div key={k}><dt className=" text-ink">{{ statistical: "Statistical baseline", machine_learning: "Machine learning", fallback: "Fallback", confidence: "Confidence" }[k]}</dt><dd>{s.method[k]}</dd></div>
          ))}
        </dl>
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead><tr><th>Pollutant</th><th>Year</th><th>Method</th><th>Training hours</th><th>Scored hours</th></tr></thead>
            <tbody>
              {s.models.flatMap((m) => m.folds.map((f) => (
                <tr key={`${m.pollutant}-${f.year}`} title={f.reason ?? (f.train_start ? `Trained on ${fmtDate(f.train_start)} – ${fmtDate(f.train_end)}` : undefined)}>
                  <td>{POLLUTANT_LABEL[m.pollutant]}</td><td className="num">{f.year}</td>
                  <td>{f.method === "statistical" ? <span className="text-warn">statistical only</span> : "IF + LOF + statistical"}</td>
                  <td className="num">{f.n_train.toLocaleString("en-GB")}</td><td className="num">{f.n_scored.toLocaleString("en-GB")}</td>
                </tr>
              )))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-sub">Each year is scored by models trained only on the two preceding years (walk-forward), so no future data is used. Hover a row for details.</p>
        </div>
      </div>
    </Card>
  );
}
