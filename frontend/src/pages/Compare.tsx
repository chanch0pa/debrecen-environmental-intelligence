import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import type { CompareResponse, PollutantCode } from "../types/api";
import { MODEL_COLOR, POLLUTANT_LABEL, PRIMARY, SERIES_COLORS } from "../utils/domain";
import { fmtNum, fmtPct } from "../utils/format";
import { RangePicker, defaultRange, rangeToApi, type DayRange } from "../components/RangePicker";
import { TimeChart } from "../components/charts";
import { Card, EmptyState, ErrorState, Loading, Notice, PageHeader, Segmented, Select } from "../components/ui";
import { PlotReveal } from "../components/motion";

export default function ComparePage() {
  const { dataStations, series } = useApp();
  const [params, setParams] = useSearchParams();
  const initial = (params.get("stations") ?? "").split(",").filter(Boolean);
  const [stations, setStations] = useState<string[]>(initial);
  const [pollutant, setPollutant] = useState<PollutantCode>((params.get("pollutant") as PollutantCode) || "no2");
  const [resolution, setResolution] = useState<"hour" | "day" | "week">("day");
  const [model, setModel] = useState(true);
  const [range, setRange] = useState<DayRange | null>(null);

  useEffect(() => {
    if (stations.length === 0 && dataStations.length) setStations([dataStations[0].id]);
  }, [dataStations, stations.length]);
  const lastEnd = series.filter((s) => stations.includes(s.station_id) && s.pollutant === pollutant).map((s) => s.end).sort().at(-1);
  const firstStart = series.filter((s) => stations.includes(s.station_id) && s.pollutant === pollutant).map((s) => s.start).sort()[0];
  useEffect(() => { if (lastEnd && !range) setRange(defaultRange(lastEnd, 90)); }, [lastEnd, range]);
  useEffect(() => {
    setParams((p) => { const q = new URLSearchParams(p); q.set("stations", stations.join(",")); q.set("pollutant", pollutant); return q; }, { replace: true });
  }, [stations, pollutant, setParams]);

  const r = range ?? defaultRange(lastEnd, 90);
  const api = rangeToApi(r);
  const days = (Date.parse(r.end) - Date.parse(r.start)) / 86_400_000;
  const res = resolution === "hour" && days > 60 ? "day" : resolution;
  const q = useApi<CompareResponse>(stations.length ? "/api/compare" : null, { stations: stations.join(","), pollutant, start: api.start, end: api.end, resolution: res, include_model: model });
  const toggle = (id: string) => setStations((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(-3)));

  // Colour follows the entity: observation stations use fixed slots by their position in the station list, model is grey.
  const colorOf = (id: string) => id.startsWith("model:") ? MODEL_COLOR : SERIES_COLORS[Math.max(0, dataStations.findIndex((s) => s.id === id)) % SERIES_COLORS.length];
  const d = q.data;
  const avail = d?.series.filter((s) => s.available && s.points) ?? [];

  return (
    <div className="space-y-4">
      <PageHeader title="Station comparison" highlight="comparison"
        description="How do stations, or a station and the CAMS model, differ over the same hours?" />
      <Card bodyClass="flex flex-wrap items-end gap-3">
        <fieldset>
          <legend className="label-caps mb-1 flex h-4 items-center !text-[10px]">Stations (up to 3)</legend>
          <div className="flex h-9 flex-wrap items-center gap-3">
            {dataStations.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
                <input type="checkbox" checked={stations.includes(s.id)} onChange={() => toggle(s.id)} />{s.name}
              </label>
            ))}
          </div>
        </fieldset>
        <Select label="Pollutant" value={pollutant} onChange={(v) => setPollutant(v as PollutantCode)} options={PRIMARY.map((p) => ({ value: p, label: POLLUTANT_LABEL[p] }))} />
        <RangePicker value={r} onChange={setRange} dataStart={firstStart} dataEnd={lastEnd} />
        <Segmented ariaLabel="Resolution" value={res} onChange={setResolution} options={[{ value: "hour", label: "Hourly", disabled: days > 60 }, { value: "day", label: "Daily" }, { value: "week", label: "Weekly" }]} />
        <label className="flex h-9 cursor-pointer items-center gap-2 text-[13px] text-ink"><input type="checkbox" checked={model} onChange={(e) => setModel(e.target.checked)} />CAMS model reference</label>
      </Card>

      {d?.spatial_note && <Notice tone="neutral">{d.spatial_note}</Notice>}
      {q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : !d ? (stations.length ? <Loading height={300} /> : <EmptyState title="Select at least one station" />) : (
        <>
          <Card title={`${d.display} — synchronised time series`} subtitle={`${res === "hour" ? "Hourly" : res === "day" ? "Daily" : "Weekly"} means, ${d.unit}`}>
            {avail.length === 0 ? <EmptyState title="No data for the selected stations, pollutant and period" /> : (
              <TimeChart ariaLabel="Station comparison time series" unit={d.unit} resolution={res}
                series={avail.map((s) => ({ key: s.id, name: s.kind === "model" ? `${s.name} (model)` : s.name, color: colorOf(s.id), dashed: s.kind === "model", points: s.points ?? [] }))} />
            )}
            {d.series.filter((s) => !s.available).map((s) => <p key={s.id} className="mt-1 text-[12px] text-sub">{s.name}: {s.note ?? "no data"}</p>)}
          </Card>

          <Card title="Summary statistics" subtitle="Valid values in the period">
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead><tr>
                  {["Series", "Type", "Mean", "Median", "P95", "Max", "Valid values", "Missing", "Quality score", "Anomalies (A/B/D)", "Mean temperature", "Mean wind"].map((h) => <th key={h} className="whitespace-nowrap py-1.5 pr-3">{h}</th>)}
                </tr></thead>
                <tbody>
                  {d.series.filter((s) => s.available).map((s) => (
                    <tr key={s.id} className="border-t border-line">
                      <td className="whitespace-nowrap py-2 pr-3 text-ink"><span className="mr-1.5 inline-block h-0.5 w-3 align-middle" style={{ background: colorOf(s.id) }} />{s.name}</td>
                      <td className="pr-3">{s.kind === "model" ? "Model (CAMS)" : s.station_type ?? "Observation"}</td>
                      <td className="pr-3">{fmtNum(s.stats?.mean)}</td><td className="pr-3">{fmtNum(s.stats?.median)}</td><td className="pr-3">{fmtNum(s.stats?.p95)}</td><td className="pr-3">{fmtNum(s.stats?.max)}</td>
                      <td className="pr-3">{s.stats?.n_valid.toLocaleString("en-GB")}</td><td className="pr-3">{s.kind === "model" ? "—" : fmtPct(s.stats?.missing_pct)}</td>
                      <td className="pr-3">{s.quality_score == null ? "—" : fmtNum(s.quality_score, 0)}</td>
                      <td className="pr-3">{s.anomalies ? `${s.anomalies.A ?? 0} / ${s.anomalies.B ?? 0} / ${s.anomalies.D ?? 0}` : "—"}</td>
                      <td className="pr-3">{s.weather ? `${fmtNum(s.weather.mean_temperature_c, 1)} °C` : "—"}</td>
                      <td className="pr-3">{s.weather ? `${fmtNum(s.weather.mean_wind_speed_ms, 1)} m/s` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            <Card title="Distributions" subtitle={`Share of values per concentration class (${d.unit})`}>
              <div className="space-y-4">
                {avail.filter((s) => s.histogram?.length).map((s) => (
                  <div key={s.id}>
                    <div className="mb-1 flex items-center gap-1.5 text-[12px] text-ink-2"><span className="inline-block h-0.5 w-3" style={{ background: colorOf(s.id) }} />{s.name}</div>
                    <div role="img" aria-label={`Distribution of ${s.name}`}>
                      <PlotReveal signature={(s.histogram ?? []).map((b) => b.share).join(",")}><ResponsiveContainer width="100%" height={120}>
                        <BarChart data={s.histogram} margin={{ top: 4, right: 8, bottom: 0, left: 0 }} barCategoryGap={1}>
                          <CartesianGrid stroke="rgba(255,255,255,0.07)" vertical={false} />
                          <XAxis dataKey="low" tickFormatter={(v: number) => fmtNum(v, 0)} tick={{ fontSize: 10, fill: "#8c8c8c" }} stroke="rgba(255,255,255,0.2)" />
                          <YAxis tickFormatter={(v: number) => `${Math.round(v * 100)}%`} tick={{ fontSize: 10, fill: "#8c8c8c" }} stroke="rgba(255,255,255,0.2)" width={36} />
                          <Tooltip cursor={{ fill: "rgba(255,255,255,0.05)" }} content={({ active, payload }) => active && payload?.length ? (
                            <div className="glass-float px-2.5 py-1.5 text-[12px] text-ink-2">{fmtNum(payload[0].payload.low)}–{fmtNum(payload[0].payload.high)} {d.unit}: <b>{fmtPct(payload[0].payload.share * 100)}</b></div>) : null} />
                          <Bar dataKey="share" fill={colorOf(s.id)} isAnimationActive={false} />
                        </BarChart>
                      </ResponsiveContainer></PlotReveal>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
            <Card title="Paired comparison" subtitle="Only timestamps where both series have a valid value">
              {d.pairs.length === 0 ? <EmptyState title="Select two series to compare">Add another station or enable the CAMS model reference.</EmptyState> : (
                <div className="overflow-x-auto">
                <table className="data-table">
                  <thead><tr><th className="py-1.5">Pair</th><th className="">Paired values</th><th className="">Pearson r</th><th className="">Mean diff. (B − A)</th><th className="">MAE</th><th className="">Ratio of means</th></tr></thead>
                  <tbody>
                    {d.pairs.map((p) => {
                      const nm = (id: string) => d.series.find((s) => s.id === id)?.name ?? id;
                      return (
                        <tr key={p.a + p.b} className="border-t border-line">
                          <td className="py-2 pr-2">{nm(p.a)} vs. {nm(p.b)}{p.b.startsWith("model:") && " (model)"}</td>
                          <td>{p.n_paired.toLocaleString("en-GB")}</td><td>{fmtNum(p.pearson_r, 2)}</td><td>{fmtNum(p.mean_difference_b_minus_a)}</td><td>{fmtNum(p.mae)}</td><td>{fmtNum(p.ratio_of_means_b_over_a, 2)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table></div>
              )}
              <p className="mt-3 text-[11px] leading-relaxed text-sub">{d.alignment}</p>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
