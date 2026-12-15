import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import type { AnomalyEvent, MapResponse, Overview as OverviewData, PollutantCode, Reading, TimeseriesResponse } from "../types/api";
import { ACCENT, CATEGORY_META, GRADE_META, POLLUTANT_LABEL, POLLUTANT_NAME, SOURCE_LABEL, STATUS, eaqiColor } from "../utils/domain";
import { addDays, fmtAge, fmtDate, fmtDateTime, fmtNum, fmtTime, isoDay, relativeFromNow } from "../utils/format";
import { Arrow, Card, EmptyState, ErrorState, InfoTip, Loading, Popover, Segmented, Sparkle, Tag, textLinkCls } from "../components/ui";
import { Sparkline, StatusRing, TimeChart, WeeklyStack } from "../components/charts";
import { MapLegend, StationMap, type MapStation } from "../components/StationMap";
import { CountUp, Reveal, Waterfall, staggerDelay, useInViewOnce, useNow, usePlayOnce } from "../components/motion";

type Change = OverviewData["recent_changes"][number];

const FRESH = { current: { l: "Current", c: STATUS.ok }, recent: { l: "Recent", c: STATUS.warn }, historical: { l: "Historical", c: STATUS.none }, none: { l: "No data", c: STATUS.none } };

function Trend({ ch }: { ch?: Change }) {
  if (!ch?.available || ch.change_pct == null) return <span className="text-[12px] text-muted">No recent trend</span>;
  const v = ch.change_pct;
  const flat = Math.abs(v) < 5;
  const color = flat ? "#999999" : v > 0 ? STATUS.warn : STATUS.ok;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px]" title="Mean of the last 24 hours compared with the mean of the preceding 7 days (valid hourly values)">
      <span className="num" style={{ color }}>{flat ? "→ steady" : `${v > 0 ? "↑" : "↓"} ${fmtNum(Math.abs(v), 0)}%`}</span>
      <span className="text-muted">vs last week</span>
    </span>
  );
}

/** Reference load: a thin bar to 100 % of the main comparable EU/WHO value. */
function LoadBar({ r, delay = 0 }: { r: Reading; delay?: number }) {
  const [barRef, seen] = useInViewOnce<HTMLDivElement>("0px");
  const live = typeof window !== "undefined" && "IntersectionObserver" in window;
  const ref = (r.references ?? []).find((x) => x.comparable && x.ratio !== null);
  if (!ref || r.freshness.status === "historical") return <span className="text-[12px] text-muted">No comparable limit</span>;
  const pct = ref.ratio! * 100;
  const color = ref.ratio! > 1 ? STATUS.crit : ref.ratio! > 0.75 ? STATUS.warn : "#4f7fff";
  return (
    <div className="w-full" title={`${fmtNum(pct, 0)} % of the ${ref.label} (${ref.averaging}: ${ref.value} ${r.unit})`}>
      <div className="mb-1 flex justify-between text-[11px]"><span className="text-muted">{ref.label.replace(" value", "")}</span><span className="num" style={{ color: ref.ratio! > 0.75 ? color : undefined }}>{fmtNum(pct, 0)}%</span></div>
      <div ref={barRef} className="relative h-1 w-full rounded-full bg-raised-2" aria-hidden>
        <div className="h-full w-full origin-left rounded-full motion-safe:transition-transform motion-safe:duration-[900ms] motion-safe:[transition-timing-function:var(--ease-out)]"
          style={{ transform: `scaleX(${!live || seen ? Math.min(pct, 100) / 100 : 0})`, background: color, transitionDelay: `${delay}s` }} />
      </div>
    </div>
  );
}

function Details({ r }: { r: Reading }) {
  const refs = (r.references ?? []).filter((x) => x.comparable && x.ratio !== null);
  return (
    <Popover label={`Details for ${r.display}`} width={300} trigger={<span className="flex h-7 w-7 items-center justify-center rounded-full border border-line text-[13px] hover:border-line-strong">⋯</span>}>
      <div className="label-caps mb-2">{r.display} · measurement details</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[12px]">
        <dt className="text-muted">Period</dt><dd>{r.interval === "day" ? `Daily mean, ${fmtDate(r.ts_utc)}` : `Hour ending ${fmtDateTime(r.ts_end_utc)}`}</dd>
        <dt className="text-muted">Station</dt><dd>{r.station_name}</dd>
        <dt className="text-muted">Source</dt><dd>{SOURCE_LABEL[r.source ?? ""] ?? r.source}</dd>
        <dt className="text-muted">Data age</dt><dd>{fmtAge(r.freshness.age_hours)}</dd>
        <dt className="text-muted">Status basis</dt><dd>{r.status_basis}{r.status_value != null ? ` (${fmtNum(r.status_value)} ${r.unit})` : ""}</dd>
      </dl>
      {refs.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-line pt-3 text-[12px]">
          {refs.map((x) => (
            <li key={x.label + x.averaging} className="flex justify-between gap-2">
              <span className="text-sub">{x.label} ({x.averaging}: {x.value})</span>
              <span className="num" style={{ color: (x.ratio ?? 0) > 1 ? STATUS.crit : undefined }}>{Math.round((x.ratio ?? 0) * 100)}%</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[11px] text-muted">Reference comparisons are indicative, not regulatory assessments.</p>
    </Popover>
  );
}

/** One pollutant as a readable row: what it is, how much, how it rates, how close to its limit, which way it is heading. */
export function PollutantCard({ r, change, index = 0, play = false }: { r: Reading; change?: Change; index?: number; play?: boolean }) {
  const delay = staggerDelay(index);
  const fresh = FRESH[r.freshness.status] ?? FRESH.none;
  const name = (
    <div className="min-w-0">
      <div className="flex items-center gap-2"><span className="text-[17px] text-white">{r.display}</span><Tag color={fresh.c}>{fresh.l}</Tag></div>
      <div className="mt-0.5 truncate text-[12px] text-muted">{POLLUTANT_NAME[r.pollutant]}</div>
    </div>
  );
  if (!r.available) {
    return (
      <Reveal as="li" play={play} delay={delay} className="grid grid-cols-1 gap-2 border-b border-line py-4 last:border-b-0 lg:grid-cols-[170px_1fr]" data-testid={`card-${r.pollutant}`}>
        {name}
        <div className="text-[13px] text-sub">No valid measurement currently available.{r.message && <span className="block text-[12px] text-muted">{r.message}</span>}</div>
      </Reveal>
    );
  }
  const historical = r.freshness.status === "historical";
  return (
    <Reveal as="li" play={play} delay={delay} className={`row-hover -mx-2 grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-3 rounded-lg border-b border-line px-2 py-4 last:border-b-0 lg:grid-cols-[170px_140px_150px_minmax(120px,1fr)_230px_auto] ${historical ? "opacity-75" : ""}`} data-testid={`card-${r.pollutant}`}>
      {name}
      <div className="order-first col-span-2 flex items-baseline gap-1.5 lg:order-none lg:col-span-1">
        <CountUp value={r.value} format={(v) => fmtNum(v)} className={`num text-[30px] leading-none ${historical ? "text-sub" : "text-white"}`} />
        <span className="text-[12px] text-sub">{r.unit}</span>
      </div>
      <div className="text-[12px]">
        {r.eaqi ? (
          <span className="inline-flex items-center gap-1.5" style={{ color: eaqiColor(r.eaqi.index) }}><span className="status-dot !h-[6px] !w-[6px]" aria-hidden />{r.eaqi.label}</span>
        ) : <span className="text-muted">{historical ? "Historical value" : "No EAQI band"}</span>}
        <div className="mt-0.5 text-[11.5px] text-muted">{r.interval === "day" ? `Daily mean · ${fmtDate(r.ts_utc)}` : `Hour ending ${fmtTime(r.ts_end_utc)}`}</div>
      </div>
      <div className="col-span-2 lg:col-span-1"><LoadBar r={r} delay={delay + 0.15} /></div>
      <div className="flex items-center gap-3">
        {change?.spark ? <Sparkline points={change.spark} width={64} height={24} color={historical ? "#6c757f" : ACCENT} delay={delay + 0.2} /> : null}
        <Trend ch={change} />
      </div>
      <div className="justify-self-end"><Details r={r} /></div>
    </Reveal>
  );
}

interface Finding { key: string; severity: "high" | "medium" | "info"; title: string; text: string; ts: string | null; to: string }
const SEV = { high: { c: STATUS.crit, l: "Needs attention" }, medium: { c: STATUS.warn, l: "Worth a look" }, info: { c: STATUS.info, l: "For context" } };

/** Findings derived only from analytical results returned by the API. */
function deriveFindings(d: OverviewData): Finding[] {
  const out: Finding[] = [];
  for (const a of d.recent_anomalies.filter((x) => x.category === "A" || x.category === "B").slice(0, 2)) {
    out.push({
      key: `a${a.id}`, severity: a.category === "A" && a.confidence !== "low" ? "high" : "medium",
      title: `Unusual ${a.display} peak, ${a.category === "A" ? "likely environmental" : "likely a sensor or measurement problem"}`,
      text: `Peaked at ${fmtNum(a.peak_value)} ${a.unit}. ${a.confidence[0].toUpperCase()}${a.confidence.slice(1)} confidence; a statistical finding, not a confirmed event.`,
      ts: a.ts_peak, to: `/anomalies?id=${a.id}`,
    });
  }
  for (const c of d.completeness_30d.filter((x) => x.grade === "poor" || x.grade === "critical")) {
    out.push({ key: `q${c.pollutant}`, severity: c.grade === "critical" ? "high" : "medium", title: `${c.display} data has ${c.grade} quality this month`,
      text: `Only ${fmtNum(c.valid_pct, 0)}% of expected hours have a valid value (quality score ${fmtNum(c.score, 0)}).`, ts: null, to: `/quality` });
  }
  for (const ch of d.recent_changes.filter((x) => x.available && x.change_pct != null && Math.abs(x.change_pct) >= 25)) {
    out.push({ key: `c${ch.pollutant}`, severity: "info", title: `${ch.display} is ${ch.change_pct! > 0 ? "up" : "down"} ${fmtNum(Math.abs(ch.change_pct!), 0)}% on last week`,
      text: `The last 24 hours averaged ${fmtNum(ch.mean_24h)} ${ch.unit}, against ${fmtNum(ch.mean_prev_7d)} ${ch.unit} over the 7 days before.`, ts: ch.period_end ?? null, to: `/history?pollutant=${ch.pollutant}` });
  }
  for (const s of d.sources.filter((x) => x.status !== "available")) {
    out.push({ key: `s${s.source}`, severity: s.status === "degraded" ? "medium" : "high", title: `${s.name} is ${s.status}`, text: s.message ?? "The source did not respond at the last synchronisation.", ts: s.last_attempt, to: "/sources" });
  }
  const rank = { high: 0, medium: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]).slice(0, 4);
}

function WhatChanged({ data, play = false }: { data: OverviewData; play?: boolean }) {
  const items = useMemo(() => deriveFindings(data), [data]);
  return (
    <Card eyebrow="Environmental intelligence" title="Key findings" subtitle="What the latest analysis noticed in the last 30 days" className="h-full" bodyClass="!pt-1">
      {items.length === 0 ? (
        <EmptyState title="Nothing stands out">No environmental or sensor anomalies, quality problems, large changes or source failures in the last 30 days.</EmptyState>
      ) : (
        <ol className="divide-y divide-line">
          {items.map((f, i) => (
            <Reveal as="li" key={f.key} play={play} delay={staggerDelay(i, 0.1)}>
              <Link to={f.to} className="group flex gap-3 py-3.5">
                <span className="status-dot mt-[7px]" style={{ color: SEV[f.severity].c }} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-mono text-[10px] uppercase tracking-[0.16em]" style={{ color: SEV[f.severity].c }}>{SEV[f.severity].l}</span>
                    {f.ts && <span className="num text-[11px] text-muted">{fmtDateTime(f.ts)}</span>}
                  </span>
                  <span className="mt-1 block text-[14px] text-white group-hover:text-accent-ink">{f.title}</span>
                  <span className="mt-0.5 block text-[12.5px] leading-snug text-sub">{f.text}</span>
                </span>
                <span aria-hidden className="mt-5 text-sub transition-transform group-hover:translate-x-0.5 group-hover:text-white">→</span>
              </Link>
            </Reveal>
          ))}
        </ol>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[12px]">
        <span className="text-muted">Anomalies in 30 days</span>
        {(["A", "B", "D"] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5" title={CATEGORY_META[k].label}>
            <span className="status-dot !h-[6px] !w-[6px]" style={{ color: CATEGORY_META[k].color }} aria-hidden />
            <span className="text-sub">{CATEGORY_META[k].short}</span><span className="num text-white">{data.anomalies_30d[k]}</span>
          </span>
        ))}
      </div>
    </Card>
  );
}

function OverviewMap({ stationsWithData }: { stationsWithData: number }) {
  const [pollutant, setPollutant] = useState<PollutantCode>("no2");
  const [sel, setSel] = useState<MapStation | null>(null);
  const { data, error } = useApi<MapResponse>("/api/map", { pollutant }, undefined, { keepPrevious: true });
  const selected = sel && data ? data.stations.find((s) => s.id === sel.id) ?? null : null;
  return (
    <section className="panel frame relative h-full min-h-[440px] overflow-hidden" aria-label="Station map">
      {data ? (
        <StationMap stations={data.stations} unit={data.unit} pollutantLabel={data.display} selected={selected?.id} onSelect={setSel} className="absolute inset-[1px] rounded-[15px]" zoom={13}>
          <div className="absolute left-3 top-3 z-[500] flex flex-col items-start gap-2">
            <div className="glass-float rounded-xl px-3.5 py-2.5">
              <div className="label-caps !text-[9.5px]">Where is it measured?</div>
              <div className="mt-0.5 text-[14px] text-white">{stationsWithData} of {data.stations.length} official stations report data</div>
            </div>
            <Segmented size="sm" ariaLabel="Map pollutant" value={pollutant} onChange={(v) => setPollutant(v as PollutantCode)}
              options={(["pm10", "no2", "o3", "so2", "co"] as PollutantCode[]).map((p) => ({ value: p, label: POLLUTANT_LABEL[p] }))} />
          </div>
          <MapLegend className="absolute bottom-7 left-3 z-[500] hidden sm:block" />
          {selected && (
            <div className="glass-float absolute right-3 top-3 z-[500] w-64 rounded-xl p-4" role="dialog" aria-label={selected.name}>
              <div className="flex items-start justify-between gap-2">
                <div><div className="text-[13px] text-ink">{selected.name}</div><div className="text-[11px] text-sub">{selected.station_type}</div></div>
                <button type="button" aria-label="Close station details" onClick={() => setSel(null)} className="pressable text-muted hover:text-ink">✕</button>
              </div>
              {selected.value !== null ? (
                <div className="mt-2 flex items-baseline gap-1.5"><span className="num text-[22px] text-ink">{fmtNum(selected.value)}</span><span className="text-[11px] text-sub">{data.unit} {data.display}</span></div>
              ) : <p className="mt-2 text-[12px] text-sub">{selected.data_access === "none" ? "Official station without accessible measurements." : `No valid ${data.display} value.`}</p>}
              {selected.eaqi && <div className="mt-1 text-[11px] uppercase tracking-[0.1em]" style={{ color: eaqiColor(selected.eaqi.index) }}>{selected.eaqi.label}</div>}
              {selected.ts_utc && <div className="mt-1 text-[11px] text-muted">{selected.value_kind} · {fmtDateTime(selected.ts_utc)}</div>}
              <Link to={`/stations?id=${selected.id}`} className={`${textLinkCls} mt-2 inline-block`}>Station profile →</Link>
            </div>
          )}
        </StationMap>
      ) : error ? <div className="p-4"><ErrorState message={error} /></div> : <Loading height={400} label="Loading map" />}
    </section>
  );
}

function TrendPanel({ stationId, end }: { stationId: string; end?: string }) {
  const [pollutant, setPollutant] = useState<PollutantCode>("no2");
  const last = end ? end.slice(0, 10) : isoDay(new Date());
  const { data, error } = useApi<TimeseriesResponse>(stationId ? "/api/history/timeseries" : null,
    { station: stationId, pollutant, interval: "hour", resolution: "hour", start: `${addDays(last, -6)}T00:00:00`, end: `${addDays(last, 1)}T00:00:00` });
  return (
    <Card title={`How has ${POLLUTANT_LABEL[pollutant]} moved this week?`} subtitle="Hourly means over the last 7 days" actions={
      <Segmented size="sm" ariaLabel="Trend pollutant" value={pollutant} onChange={(v) => setPollutant(v as PollutantCode)}
        options={(["pm10", "no2", "o3", "so2", "co"] as PollutantCode[]).map((p) => ({ value: p, label: POLLUTANT_LABEL[p] }))} />}>
      {!stationId ? <EmptyState title="No station with data" /> : error ? <ErrorState message={error} /> : !data ? <Loading height={220} /> : data.points.length === 0 ? <EmptyState title="No hourly data in the last 7 days" /> : (
        <TimeChart series={[{ key: "v", name: data.display, color: ACCENT, points: data.points }]} unit={data.unit} height={220} ariaLabel={`${data.display} hourly time series, last 7 days`} />
      )}
      <Link to={`/history?pollutant=${pollutant}`} className={`${textLinkCls} mt-3 inline-block`}>Explore the full record →</Link>
    </Card>
  );
}

function AnomalyActivity() {
  const today = isoDay(new Date());
  const start = addDays(today, -26 * 7);
  const { data, error } = useApi<{ items: AnomalyEvent[]; total: number }>("/api/anomalies", { category: "A,B,D", start: `${start}T00:00:00`, limit: 500, sort: "recent" });
  const rows = useMemo(() => {
    if (!data) return [];
    const weeks = new Map<string, Record<string, number | string>>();
    const monday = (d: Date) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x; };
    for (let w = monday(new Date(start)); w <= new Date(); w = new Date(w.getTime() + 7 * 86_400_000)) {
      weeks.set(w.toISOString().slice(0, 10), { label: fmtDate(w).slice(0, 6), A: 0, B: 0, D: 0 });
    }
    for (const e of data.items) {
      const row = weeks.get(monday(new Date(e.ts_peak)).toISOString().slice(0, 10));
      if (row) row[e.category] = (row[e.category] as number) + 1;
    }
    return [...weeks.values()];
  }, [data, start]);
  return (
    <Card title="When were unusual readings detected?" subtitle="Events per week over the last 26 weeks, by likely cause" actions={<Link to="/anomalies" className={textLinkCls}>Investigate →</Link>}>
      {error ? <ErrorState message={error} /> : !data ? <Loading height={190} /> : data.total === 0 ? <EmptyState title="No events detected in this period" /> : (
        <WeeklyStack rows={rows} height={196} ariaLabel="Weekly anomaly events by category"
          keys={(["A", "B", "D"] as const).map((k) => ({ key: k, name: CATEGORY_META[k].short, color: CATEGORY_META[k].color }))} />
      )}
    </Card>
  );
}

/** "3 min ago", re-evaluated every 30 s so it never goes stale on an open page. */
function SyncAge({ at }: { at: string | null }) {
  useNow(30_000);
  return <>{at ? relativeFromNow(at) : "—"}</>;
}

const BAND_SENTENCE: Record<number, string> = { 1: "good", 2: "fair", 3: "moderate", 4: "poor", 5: "very poor", 6: "extremely poor" };

export default function OverviewPage() {
  const { status, statusKnown, dataStations, series } = useApp();
  // Re-fetch when a new analysis run completes, and every 5 minutes for freshness labels.
  const { data, error, loading, reload } = useApi<OverviewData>(statusKnown ? "/api/overview" : null, { v: status?.last_analysis?.finished_at ?? "" }, 5 * 60_000);
  // The entrance choreography is a first-visit moment; coming back to the page shows it at rest.
  const play = usePlayOnce("overview");
  if (error) return <><h1 className="sr-only">Environmental overview</h1><ErrorState message={error} onRetry={reload} /></>;
  if (!data) return <><h1 className="sr-only">Environmental overview</h1><Loading height={420} label="Reading the latest measurements" /></>;
  const aq = data.air_quality;
  const station = dataStations[0]?.id ?? "";
  const stationName = dataStations[0]?.name ?? "the reporting station";
  const seriesEnd = series.find((s) => s.station_id === station && s.pollutant === "no2" && s.interval === "hour")?.end;
  const latest = data.cards.filter((c) => c.available && c.freshness.status === "current").map((c) => c.ts_end_utc!).sort().pop();
  const changes = new Map(data.recent_changes.map((c) => [c.pollutant, c]));
  const anomalies30 = data.anomalies_30d.A + data.anomalies_30d.B + data.anomalies_30d.D;
  const bandColor = aq.band ? eaqiColor(aq.band.index) : "#6c757f";
  const headline = aq.band
    ? [..."The air here is".split(" ").map((text) => ({ text })), { text: BAND_SENTENCE[aq.band.index] ?? aq.band.label.toLowerCase(), color: bandColor }, { text: "right" }, { text: "now." }]
    : "No current air-quality band is available.".split(" ").map((text) => ({ text }));
  return (
    <div className="space-y-6">
      <h1 className="sr-only">Environmental overview</h1>

      {/* 1 · The answer first: how is the air? (Cosmos two-column hero) */}
      <section aria-label="Air quality summary" className="grid grid-cols-1 items-center gap-8 pb-2 pt-2 lg:grid-cols-[minmax(0,1.25fr)_minmax(260px,0.75fr)]">
        <div>
          <Reveal kind="fade" play={play} className="flex items-center gap-2.5">
            <Sparkle size={16} />
            <span className="label-caps">{stationName}{latest ? ` · hour ending ${fmtTime(latest)}, ${fmtDate(latest)}` : ""}</span>
          </Reveal>
          {/* Lead: a waterfall entry; the band word is the climax, landing after a short pause. */}
          <h2 className="text-display mt-4 max-w-[760px] text-[38px] sm:text-[52px] 2xl:text-[60px]">
            <Waterfall words={headline} play={play} climax={aq.band ? 4 : undefined} />
          </h2>
          <Reveal play={play} delay={0.75}>
          <p className="mt-4 max-w-[560px] text-[15px] leading-relaxed text-sub">
            {aq.band ? <>The band is driven by <span className="text-white">{aq.driver}</span>, the pollutant with the highest index. </> : <>{aq.note} </>}
            These readings come from one urban-background station, so they describe this part of Debrecen, not the whole city.
            <InfoTip align="left" text={`${aq.basis}${aq.pollutants_considered.length ? `: ${aq.pollutants_considered.join(", ")}` : ""}. Only Debrecen Kalotaszeg tér (urban background) publishes accessible data; it does not represent traffic-exposed streets or the whole city.`} />
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <a href="#in-the-air" className="pressable pill">What's in the air <Arrow /></a>
            <Link to="/map" className="pressable pill">Open the map <Arrow /></Link>
          </div>
          </Reveal>
          {/* Cosmos stat strip: value in white, descriptor in grey, no dividers */}
          {/* Numbers tick up as they arrive; "ago" keeps itself true while the page is open. */}
          <Reveal play={play} delay={0.9}>
          <dl className="mt-8 flex flex-wrap gap-x-10 gap-y-4">
            {[
              { v: <><CountUp value={data.stations.with_data} format={(v) => String(Math.round(v))} /><span className="text-muted">/{data.stations.total}</span></>, l: "stations reporting" },
              { v: <CountUp value={anomalies30} format={(v) => String(Math.round(v))} />, l: "anomalies in 30 days" },
              { v: <SyncAge at={data.last_successful_sync} />, l: "since the last sync", mono: false },
            ].map((x) => (
              <div key={x.l} className="flex items-baseline gap-2.5">
                <dd className={`${x.mono === false ? "" : "num"} order-first text-[26px] leading-none text-white`}>{x.v}</dd>
                <dt className="text-[13px] text-sub">{x.l}</dt>
              </div>
            ))}
          </dl>
          </Reveal>
        </div>
        <div className="flex justify-center lg:justify-end">
          <StatusRing index={aq.band?.index ?? null} color={bandColor} label={aq.band?.label ?? "N/A"} annotation={aq.driver ? `driver ${aq.driver}` : undefined} size={300} play={play} />
        </div>
      </section>

      {/* 2 · What's in the air: one readable row per pollutant */}
      <section id="in-the-air" aria-label="Latest pollutant measurements" className="panel scroll-mt-24 px-5 pb-1 pt-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[20px]">What's in the air?</h2>
            <p className="mt-1 text-[13px] text-sub">Latest valid value of each pollutant, how close it is to its EU or WHO reference, and where it is heading.</p>
          </div>
          <div className="hidden gap-6 font-mono text-[10px] uppercase tracking-[0.16em] text-muted lg:flex">
            <span>Value · band · share of limit · 24 h vs 7 d</span>
          </div>
        </div>
        <ul className="mt-2">
          {data.cards.map((c, i) => <PollutantCard key={c.pollutant} r={c} change={changes.get(c.pollutant)} index={i} play={play} />)}
        </ul>
      </section>

      {/* 3 · Where, and what changed */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(340px,1fr)]">
        <Reveal play={play} className="h-full"><OverviewMap stationsWithData={data.stations.with_data} /></Reveal>
        <Reveal play={play} delay={0.06} className="h-full"><WhatChanged data={data} play={play} /></Reveal>
      </div>

      {/* 4 · How it has moved */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <TrendPanel stationId={station} end={seriesEnd} />
        <AnomalyActivity />
      </div>

      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
        <span className="label-caps !text-[9.5px]">Valid data capture · 30 days</span>
        {data.completeness_30d.map((c) => (
          <span key={c.pollutant} className="inline-flex items-center gap-1.5"><span className="status-dot !h-[5px] !w-[5px]" style={{ color: GRADE_META[c.grade]?.color }} aria-hidden />{c.display} <span className="num text-sub">{fmtNum(c.valid_pct, 0)}%</span></span>
        ))}
        <Link to="/quality" className={textLinkCls}>Can I trust this data? →</Link>
      </p>
      {loading && <span className="sr-only" role="status">Refreshing</span>}
    </div>
  );
}
