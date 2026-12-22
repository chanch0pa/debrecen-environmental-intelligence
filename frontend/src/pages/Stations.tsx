import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import type { AnomalyEvent, PollutantCode, Station, TimeseriesResponse } from "../types/api";
import { ACCENT, CATEGORY_META, GRADE_META, NO_DATA_COLOR, POLLUTANT_LABEL, PRIMARY, STATUS, eaqiColor } from "../utils/domain";
import { addDays, fmtDate, fmtDateTime, fmtNum, fmtPct, isoDay } from "../utils/format";
import { Card, EmptyState, Loading, PageHeader, Roll, Segmented, Tag, linkButtonCls, textLinkCls } from "../components/ui";
import { TimeChart } from "../components/charts";
import { CountText, EASE_OUT, Reveal } from "../components/motion";
import { useReduced } from "../utils/motionPref";

type Access = "all" | "data" | "none";

const grade = (score: number | null) => score === null ? "n/a" : score >= 90 ? "good" : score >= 75 ? "fair" : score >= 50 ? "poor" : "critical";
const freshColor = (s?: string) => (s === "current" ? STATUS.ok : s === "recent" ? STATUS.warn : STATUS.none);

function StationRow({ s, active, onSelect }: { s: Station; active: boolean; onSelect: () => void }) {
  const access = s.data_access !== "none";
  const reduce = useReduced();
  return (
    <motion.li layout={reduce ? false : "position"} initial={reduce ? { opacity: 0 } : { opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.3, ease: EASE_OUT, layout: { type: "spring", bounce: 0.1, duration: 0.45 } }}>
      <button type="button" onClick={onSelect} aria-current={active ? "true" : undefined} aria-label={`Open profile of ${s.name}`}
        className="tile px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[13.5px] text-ink">{s.name}</div>
            <div className="text-[11.5px] text-muted">{s.station_type ?? s.network}</div>
          </div>
          {access
            ? <Tag color={freshColor(s.last_observation_freshness?.status)}>{s.last_observation_freshness?.status ?? "no data"}</Tag>
            : <Tag color={NO_DATA_COLOR}>No access</Tag>}
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          {s.pollutants_listed.filter((p) => p !== "btex" && p !== "no").map((p) => {
            const on = s.pollutants_available.includes(p as PollutantCode);
            return <span key={p} className={`rounded px-1.5 py-[1px] text-[10px] ${on ? "bg-raised-2 text-ink" : "bg-raised text-muted"}`}
              title={on ? "Measurements available" : "Listed by OLM, no accessible data"}>{POLLUTANT_LABEL[p as PollutantCode] ?? p.toUpperCase()}</span>;
          })}
        </div>
        {access && (
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
            <span>Records (30 d) <span className="num text-ink-2">{fmtPct(s.completeness_30d, 0)}</span></span>
            <span className="inline-flex items-center gap-1">Quality <span className="num" style={{ color: GRADE_META[grade(s.quality_score_30d)].color }}>{fmtNum(s.quality_score_30d, 0)}</span></span>
          </div>
        )}
      </button>
    </motion.li>
  );
}

function Profile({ s }: { s: Station }) {
  const access = s.data_access !== "none";
  const hourly = s.pollutants_available.filter((p) => p !== "pm25" && p !== "nox");
  const [pollutant, setPollutant] = useState<PollutantCode>(hourly.includes("no2") ? "no2" : hourly[0] ?? "no2");
  const last = s.last_observation ? s.last_observation.slice(0, 10) : isoDay(new Date());
  const ts = useApi<TimeseriesResponse>(access && hourly.length ? "/api/history/timeseries" : null,
    { station: s.id, pollutant, interval: "hour", resolution: "hour", start: `${addDays(last, -13)}T00:00:00`, end: `${addDays(last, 1)}T00:00:00` });
  const an = useApi<{ items: AnomalyEvent[]; total: number }>(access ? "/api/anomalies" : null,
    { station: s.id, category: "A,B,D", start: `${addDays(isoDay(new Date()), -30)}T00:00:00`, limit: 5, sort: "recent" });
  const readings = s.latest.filter((r) => PRIMARY.includes(r.pollutant));
  return (
    <div className="space-y-3">
      <Reveal as="section" className="panel p-5" aria-label="Station profile">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="label-caps">{s.network}</div>
            <h2 className="mt-0.5 text-[22px] text-ink">{s.name}</h2>
            <div className="mt-0.5 text-[12px] text-sub">{s.station_type} · <span className="num">{s.latitude.toFixed(5)}, {s.longitude.toFixed(5)}</span></div>
          </div>
          <div className="flex flex-wrap gap-2">
            {access && <Link to={`/history?station=${s.id}&pollutant=${pollutant}`} className={linkButtonCls}><Roll>Analytics</Roll></Link>}
            {access && <Link to={`/compare?stations=${s.id}&pollutant=${pollutant}`} className={`${linkButtonCls} pill-quiet`}><Roll>Compare</Roll></Link>}
            <Link to="/map" className={`${linkButtonCls} pill-quiet`}><Roll>Live map</Roll></Link>
          </div>
        </div>
        {!access && <p className="mt-3 max-w-2xl text-[12.5px] leading-relaxed text-sub">{s.notes ?? "This official station does not publish its measurements through an open interface."}</p>}
        {access && (
          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { l: "Data access", v: s.is_demo ? "Synthetic" : `EEA ${s.eea_station_code}` },
              { l: "Last observation", v: fmtDateTime(s.last_observation) },
              { l: "Records (30 d)", v: fmtPct(s.completeness_30d) },
              { l: "Quality score (30 d)", v: fmtNum(s.quality_score_30d, 0) },
            ].map((x) => (
              <div key={x.l} className="inset px-3 py-2.5"><dt className="label-caps !text-[10px]">{x.l}</dt><dd className="num mt-1 text-[14px] text-ink">{x.l.includes("30 d") ? <CountText text={x.v} /> : x.v}</dd></div>
            ))}
          </dl>
        )}
      </Reveal>

      {access && (
        <>
          <Reveal as="section" aria-label="Latest measurements" className="rows-in grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-6">
            {readings.map((r) => (
              <div key={r.pollutant} className="panel p-3">
                <div className="flex items-center justify-between"><span className="text-[12.5px] text-ink-2">{r.display}</span>
                  <span className="status-dot !h-[6px] !w-[6px]" style={{ color: freshColor(r.freshness.status) }} title={r.freshness.status} aria-hidden /></div>
                {r.available ? (
                  <>
                    <div className="mt-2 mb-1 flex items-baseline gap-1.5"><span className="pixel num text-[22px] text-white"><CountText text={fmtNum(r.value)} /></span><span className="text-[10.5px] text-muted">{r.unit}</span></div>
                    <div className="text-[10.5px] text-muted">{r.interval === "day" ? fmtDate(r.ts_utc) : fmtDateTime(r.ts_end_utc)}</div>
                    {r.eaqi && <div className="mt-1 text-[10px] uppercase tracking-[0.1em]" style={{ color: eaqiColor(r.eaqi.index) }}>{r.eaqi.label}</div>}
                  </>
                ) : <div className="mt-2 text-[11.5px] text-muted">No valid value</div>}
              </div>
            ))}
          </Reveal>
          <div className="grid grid-cols-1 gap-3 2xl:grid-cols-[minmax(0,1fr)_380px]">
            <Card title="Last 14 days" subtitle="Hourly means" actions={
              <Segmented size="sm" ariaLabel="Profile pollutant" value={pollutant} onChange={(v) => setPollutant(v as PollutantCode)} options={hourly.map((p) => ({ value: p, label: POLLUTANT_LABEL[p] }))} />}>
              {!ts.data ? <Loading height={220} /> : ts.data.points.length === 0 ? <EmptyState title="No hourly data in this period" /> : (
                <TimeChart series={[{ key: "v", name: ts.data.display, color: ACCENT, points: ts.data.points }]} unit={ts.data.unit} height={220} ariaLabel={`${ts.data.display} at ${s.name}, last 14 days`} />
              )}
            </Card>
            <Card title="Recent anomalies" subtitle="Last 30 days · unverified findings" actions={<Link to={`/anomalies`} className={textLinkCls}>All</Link>}>
              {!an.data ? <Loading height={120} /> : an.data.total === 0 ? <EmptyState title="No events in the last 30 days" /> : (
                <ul className="rows-in space-y-1.5">
                  {an.data.items.map((a) => (
                    <li key={a.id}><Link to={`/anomalies?id=${a.id}`} className="tile !flex items-center gap-2 px-2.5 py-2 text-[12px]">
                      <span className="status-dot !h-[6px] !w-[6px]" style={{ color: CATEGORY_META[a.category].color }} aria-hidden />
                      <span className="text-ink">{a.display}</span><span className="text-muted">{CATEGORY_META[a.category].short}</span>
                      <span className="num ml-auto text-[11px] text-sub">{fmtDateTime(a.ts_peak)}</span>
                    </Link></li>
                  ))}
                  {an.data.total > an.data.items.length && <li className="text-[11px] text-muted">+{an.data.total - an.data.items.length} more</li>}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

export default function StationsPage() {
  const { stations, catalogLoading } = useApp();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const [access, setAccess] = useState<Access>("all");
  const list = useMemo(() => stations.filter((s) =>
    (access === "all" || (access === "data" ? s.data_access !== "none" : s.data_access === "none")) &&
    (!q || `${s.name} ${s.station_type ?? ""} ${s.network}`.toLowerCase().includes(q.toLowerCase()))), [stations, q, access]);
  const selectedId = params.get("id") ?? stations.find((s) => s.data_access !== "none")?.id ?? stations[0]?.id;
  const selected = stations.find((s) => s.id === selectedId) ?? null;
  const select = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("id", id); return n; }, { replace: true });
  return (
    <div>
      <PageHeader title="Monitoring stations" highlight="stations"
        description="Which official stations exist in Debrecen, and which of them publish data?" />
      {catalogLoading && stations.length === 0 ? <Loading height={300} /> : stations.length === 0 ? <EmptyState title="No stations loaded yet" /> : (
        <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-[340px_minmax(0,1fr)]">
          <aside className="panel flex flex-col gap-2.5 p-3 xl:!sticky xl:top-[88px]" aria-label="Station list">
            <input type="search" className="control w-full" placeholder="Search stations…" aria-label="Search stations" value={q} onChange={(e) => setQ(e.target.value)} />
            <Segmented size="sm" ariaLabel="Data availability" value={access} onChange={(v) => setAccess(v as Access)}
              options={[{ value: "all", label: "All" }, { value: "data", label: "With data" }, { value: "none", label: "No access" }]} />
            <ul className="flex flex-col gap-2">
              <AnimatePresence initial={false} mode="popLayout">
                {list.map((s) => <StationRow key={s.id} s={s} active={s.id === selectedId} onSelect={() => select(s.id)} />)}
              </AnimatePresence>
              {list.length === 0 && <li className="py-6 text-center text-[12px] text-muted">No station matches.</li>}
            </ul>
          </aside>
          {selected ? <Profile key={selected.id} s={selected} /> : <EmptyState title="Select a station" />}
        </div>
      )}
    </div>
  );
}
