import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import { useSelection } from "../hooks/useSelection";
import type { ComparePeriodsResponse, EpisodesResponse, ProfilesResponse, ReferencesResponse, SummaryResponse, TimeseriesResponse } from "../types/api";
import { SeriesPicker, seriesRange } from "../components/SeriesPicker";
import { RangePicker, defaultRange, rangeToApi, type DayRange } from "../components/RangePicker";
import { MultiProfileChart, ProfileChart, TimeChart } from "../components/charts";
import { CountText } from "../components/motion";
import { isReduced } from "../utils/motionPref";
import { Card, DateInput, NoSeriesState, EmptyState, ErrorState, Loading, Notice, PageHeader, Segmented, StatTile } from "../components/ui";
import { MONTHS, WEEKDAYS, addDays, fmtDate, fmtNum, fmtPct } from "../utils/format";
import { SERIES_COLORS, SOURCE_LABEL } from "../utils/domain";

type Res = "hour" | "day" | "week" | "month";

function autoResolution(r: DayRange): Res {
  const days = (Date.parse(r.end) - Date.parse(r.start)) / 86_400_000;
  return days <= 31 ? "hour" : days <= 730 ? "day" : "week";
}

export default function HistoryPage() {
  const { series, stations, catalogLoading } = useApp();
  const [sel, setSel] = useSelection();
  const stationName = stations.find((s) => s.id === sel.station)?.name ?? sel.station;
  const info = seriesRange(series, sel);
  const [range, setRange] = useState<DayRange | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [key, setKey] = useState("");

  // Reset the period when the series changes (default: last 30 days of available data, daily series: 1 year).
  const seriesKey = `${sel.station}|${sel.pollutant}|${sel.interval}|${info?.end ?? ""}`;
  useEffect(() => {
    if (!info || key === seriesKey) return;
    setKey(seriesKey);
    setRange(defaultRange(info.end, sel.interval === "day" ? 365 : 30));
    setRes(null);
  }, [info, key, seriesKey, sel.interval]);

  const r = range ?? defaultRange(info?.end, 30);
  const resolution: Res = sel.interval === "day" && (res ?? "day") === "hour" ? "day" : res ?? (sel.interval === "day" ? "day" : autoResolution(r));
  const api = rangeToApi(r);
  const tooLongForHourly = (Date.parse(r.end) - Date.parse(r.start)) / 86_400_000 > 399;
  const ready = Boolean(info && range);
  const base = { station: sel.station, pollutant: sel.pollutant, interval: sel.interval, start: api.start, end: api.end };

  const ts = useApi<TimeseriesResponse>(ready && !(resolution === "hour" && tooLongForHourly) ? "/api/history/timeseries" : null, { ...base, resolution });
  const summary = useApi<SummaryResponse>(ready ? "/api/history/summary" : null, base);
  const profiles = useApi<ProfilesResponse>(ready && sel.interval === "hour" ? "/api/history/profiles" : null, { station: sel.station, pollutant: sel.pollutant, start: api.start, end: api.end });
  const episodes = useApi<EpisodesResponse>(ready ? "/api/history/episodes" : null, base);
  const refs = useApi<ReferencesResponse>("/api/references");

  const refLines = useMemo(() => {
    const p = refs.data?.pollutants.find((x) => x.pollutant === sel.pollutant);
    // Only draw references whose averaging period matches the plotted values (1 h values vs. 1 h limits, daily means vs. 24 h limits).
    if (!p || (resolution !== "hour" && resolution !== "day")) return [];
    const avg = resolution === "hour" ? "1h" : "24h";
    return p.references.filter((x) => x.averaging === avg).slice(0, 2).map((x) => ({ y: x.value, label: `${x.label} (${x.averaging})` }));
  }, [refs.data, sel.pollutant, resolution]);

  return (
    <div className="space-y-4">
      <PageHeader title="Historical analysis" highlight="Historical"
        description="How have concentrations changed over hours, days and seasons? Periods follow local calendar time and need at least 75 % valid data." />
      <Card bodyClass="flex flex-wrap items-end gap-3">
        <SeriesPicker value={sel} onChange={setSel} />
        <RangePicker value={r} onChange={setRange} dataStart={info?.start} dataEnd={info?.end} />
      </Card>

      {!info ? (series.length === 0 ? <NoSeriesState loading={catalogLoading} /> : <EmptyState title="Select a station and pollutant with available data" />) : (
        <>
          <Card title={`${info.display} · ${stationName}`} subtitle={`${info.method_note} · data available ${fmtDate(info.start)} – ${fmtDate(info.end)}`}
            actions={<Segmented ariaLabel="Resolution" value={resolution} onChange={(v) => setRes(v)} options={[
              { value: "hour", label: "Hourly", disabled: sel.interval === "day" || tooLongForHourly },
              { value: "day", label: "Daily" }, { value: "week", label: "Weekly" }, { value: "month", label: "Monthly" },
            ]} />}>
            {resolution === "hour" && tooLongForHourly ? <Notice tone="warn">Hourly view is limited to 400 days. Choose a shorter period or a coarser resolution.</Notice> :
              ts.error ? <ErrorState message={ts.error} onRetry={ts.reload} /> : !ts.data ? <Loading height={280} /> :
              ts.data.points.every((p) => p.v === null) ? <EmptyState title="No valid values in this period">Try another period; the series has data from {fmtDate(info.start)} to {fmtDate(info.end)}.</EmptyState> : (
                <>
                  <TimeChart ariaLabel={`${info.display} time series`} unit={ts.data.unit} resolution={resolution} refLines={refLines}
                    series={[{ key: "v", name: info.display, color: SERIES_COLORS[0], points: ts.data.points }]} />
                  <p className="mt-2 text-[11px] text-sub">
                    {ts.data.coverage_rule ?? "Hourly values as reported."} Gaps are shown as breaks, never interpolated.
                    {ts.data.invalid_points > 0 && ` ${ts.data.invalid_points} value(s) flagged invalid by the provider are excluded.`}
                    {" "}Sources: {ts.data.sources.map((s) => SOURCE_LABEL[s] ?? s).join(", ")}. {refLines.length > 0 ? " Dashed lines: reference values with the same averaging period, for orientation only." : ""}
                  </p>
                </>
              )}
          </Card>

          <Card title="Statistical summary" subtitle="Valid values in the selected period">
            {summary.error ? <ErrorState message={summary.error} onRetry={summary.reload} /> : !summary.data ? <Loading height={100} /> : (
              <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                  <StatTile label="Mean" value={fmtNum(summary.data.stats.mean)} unit={summary.data.unit} />
                  <StatTile label="Median" value={fmtNum(summary.data.stats.median)} unit={summary.data.unit} />
                  <StatTile label="Minimum" value={fmtNum(summary.data.stats.min)} unit={summary.data.unit} />
                  <StatTile label="Maximum" value={fmtNum(summary.data.stats.max)} unit={summary.data.unit} />
                  <StatTile label="Std. deviation" value={fmtNum(summary.data.stats.std)} unit={summary.data.unit} />
                  <StatTile label="Valid values" value={summary.data.stats.n_valid.toLocaleString("en-GB")} hint={summary.data.stats.n_expected ? `of ${summary.data.stats.n_expected.toLocaleString("en-GB")} expected` : undefined} />
                  <StatTile label="Missing" value={fmtPct(summary.data.stats.missing_pct)} />
                </div>
                <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 text-[12px]" aria-label="Percentiles">
                  {([["P5", summary.data.stats.p05], ["P25", summary.data.stats.p25], ["P75", summary.data.stats.p75], ["P95", summary.data.stats.p95], ["P98", summary.data.stats.p98]] as const).map(([k, v]) => (
                    <div key={k} className="flex items-baseline gap-2"><dt className="text-sub">{k}</dt><dd className="num text-ink"><CountText text={fmtNum(v)} /></dd></div>
                  ))}
                </dl>
                {summary.data.reference_exceedances.length > 0 && (
                  <div className="mt-3">
                    <h3 className="mb-1 text-[12px] text-sub">Values above reference levels (indicative count, not a regulatory assessment)</h3>
                    <ul className="flex flex-wrap gap-2">
                      {summary.data.reference_exceedances.map((x) => (
                        <li key={x.label + x.averaging} className="rounded-md bg-bg-2/50 px-2.5 py-1.5 text-[12px] text-ink-2">
                          {x.label} ({x.averaging}, {x.value} {summary.data!.unit}): <b className="num">{x.count}</b> {x.basis}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </Card>

          {sel.interval === "hour" && (
            <Card collapsible defaultOpen={false} title="Temporal patterns" subtitle="Mean by local hour, weekday and month with interquartile range (valid hourly values in the selected period)">
              {profiles.error ? <ErrorState message={profiles.error} /> : !profiles.data ? <Loading /> : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                  <div><h3 className="mb-1 text-[12px] text-sub">Diurnal cycle</h3><ProfileChart ariaLabel="Diurnal profile" data={profiles.data.diurnal} unit={profiles.data.unit} /></div>
                  <div><h3 className="mb-1 text-[12px] text-sub">Day of week</h3><ProfileChart ariaLabel="Weekday profile" kind="bar" data={profiles.data.weekday} unit={profiles.data.unit} xLabels={WEEKDAYS} /></div>
                  <div><h3 className="mb-1 text-[12px] text-sub">Seasonal (month)</h3><ProfileChart ariaLabel="Monthly profile" kind="bar" data={profiles.data.monthly.map((m) => ({ ...m, key: m.key - 1 }))} unit={profiles.data.unit} xLabels={MONTHS} color={SERIES_COLORS[2]} /></div>
                </div>
              )}
            </Card>
          )}

          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            <Card collapsible defaultOpen={false} title="Pollution episodes" subtitle={episodes.data?.reference ? `Consecutive days with daily mean above ${episodes.data.reference}: ${episodes.data.threshold} ${episodes.data.unit ?? ""}` : "Days above a daily reference value"}>
              {episodes.error ? <ErrorState message={episodes.error} /> : !episodes.data ? <Loading /> : episodes.data.threshold === null ? <EmptyState title="No daily reference value defined for this pollutant">{episodes.data.note}</EmptyState> :
                episodes.data.episodes.length === 0 ? <EmptyState title="No episodes in this period">{episodes.data.note}</EmptyState> : (
                  <>
                    <div className="max-h-72 overflow-y-auto">
                      <table className="data-table">
                        <thead><tr><th className="py-1">Start</th><th className="">Days</th><th className="">Peak daily mean</th><th className="">Mean</th><th /></tr></thead>
                        <tbody>
                          {episodes.data.episodes.map((e) => (
                            <tr key={e.start} className="border-t border-line">
                              <td className="py-1.5">{fmtDate(e.start)}</td><td className="num">{e.days}</td>
                              <td className="num">{fmtNum(e.peak)} <span className="text-muted">({fmtDate(e.peak_date)})</span></td><td className="num">{fmtNum(e.mean)}</td>
                              <td><button type="button" className="link-caps cursor-pointer" onClick={() => { setRange({ start: addDays(e.start.slice(0, 10), -7), end: addDays(e.end.slice(0, 10), 7) }); setRes(sel.interval === "day" ? "day" : "hour"); window.scrollTo({ top: 0, behavior: isReduced() ? "auto" : "smooth" }); }}>View</button></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-[11px] text-sub">{episodes.data.note}</p>
                  </>
                )}
            </Card>
            <PeriodComparison sel={sel} info={info} />
          </div>
          <p className="text-[12px] text-sub">To compare several stations or a station against the CAMS regional model, use <Link to={`/compare?stations=${sel.station}&pollutant=${sel.pollutant}`} className="text-accent-ink hover:underline">Station comparison</Link>.</p>
        </>
      )}
    </div>
  );
}

function PeriodComparison({ sel, info }: { sel: ReturnType<typeof useSelection>[0]; info: NonNullable<ReturnType<typeof seriesRange>> }) {
  const end = info.end.slice(0, 10);
  const [a, setA] = useState({ start: addDays(end, -394), end: addDays(end, -365) });
  const [b, setB] = useState({ start: addDays(end, -29), end });
  useEffect(() => { setA({ start: addDays(end, -394), end: addDays(end, -365) }); setB({ start: addDays(end, -29), end }); }, [end, sel.station, sel.pollutant]);
  const q = useApi<ComparePeriodsResponse>("/api/history/compare-periods", {
    station: sel.station, pollutant: sel.pollutant, interval: sel.interval,
    a_start: `${a.start}T00:00:00`, a_end: `${addDays(a.end, 1)}T00:00:00`, b_start: `${b.start}T00:00:00`, b_end: `${addDays(b.end, 1)}T00:00:00`,
  });
  const d = q.data;
  return (
    <Card collapsible defaultOpen={false} title="Period comparison" subtitle="Compare two periods of the same series">
      <div className="flex flex-wrap items-end gap-2">
        <DateInput label="Period A from" value={a.start} max={a.end} onChange={(v) => setA({ ...a, start: v })} />
        <DateInput label="to" value={a.end} min={a.start} onChange={(v) => setA({ ...a, end: v })} />
        <DateInput label="Period B from" value={b.start} max={b.end} onChange={(v) => setB({ ...b, start: v })} />
        <DateInput label="to" value={b.end} min={b.start} onChange={(v) => setB({ ...b, end: v })} />
      </div>
      {q.error ? <div className="mt-3"><ErrorState message={q.error} /></div> : !d ? <Loading /> : (
        <>
          <div className="mt-3 overflow-x-auto"><table className="data-table">
            <thead><tr><th className="py-1">Period</th><th className="">Mean</th><th className="">Median</th><th className="">P95</th><th className="">Valid</th><th className="">Missing</th></tr></thead>
            <tbody>
              {d.periods.map((p, i) => (
                <tr key={p.label} className="border-t border-line">
                  <td className="py-1.5"><span className="mr-1.5 inline-block h-0.5 w-3 align-middle" style={{ background: SERIES_COLORS[i] }} />{p.label}: {fmtDate(p.start)}</td>
                  <td>{fmtNum(p.stats.mean)}</td><td>{fmtNum(p.stats.median)}</td><td>{fmtNum(p.stats.p95)}</td><td>{p.stats.n_valid}</td><td>{fmtPct(p.stats.missing_pct)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="mt-2 text-[12px] text-ink-2">Mean change B vs. A: <b>{d.mean_change_pct_b_vs_a === null ? "—" : `${d.mean_change_pct_b_vs_a > 0 ? "+" : ""}${fmtNum(d.mean_change_pct_b_vs_a, 1)} %`}</b> <span className="text-sub">(differences may reflect weather and season as much as emissions)</span></p>
          {sel.interval === "hour" && d.periods.every((p) => p.diurnal.some((x) => x.mean !== null)) && (
            <div className="mt-2">
              <h3 className="mb-1 text-[12px] text-sub">Diurnal cycle by period ({d.unit})</h3>
              <MultiProfileChart ariaLabel="Diurnal profiles of both periods" unit={d.unit} series={d.periods.map((p, i) => ({ name: `Period ${p.label}`, color: SERIES_COLORS[i], data: p.diurnal }))} />
            </div>
          )}
        </>
      )}
    </Card>
  );
}
