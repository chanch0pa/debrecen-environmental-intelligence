import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useApi } from "../hooks/useApi";
import type { AnomalyEvent, MapResponse, PollutantCode, TimeseriesResponse } from "../types/api";
import { ACCENT, CATEGORY_META, NO_DATA_COLOR, POLLUTANT_LABEL, PRIMARY, eaqiColor, markerColor } from "../utils/domain";
import { addDays, fmtDate, fmtDateTime, fmtNum, fmtPct, isoDay } from "../utils/format";
import { Button, DateInput, ErrorState, Loading, Notice, Select, Tag, linkButtonCls, textLinkCls } from "../components/ui";
import { Sparkline } from "../components/charts";
import { MapLegend, StationMap, type MapStation } from "../components/StationMap";

type Filter = "all" | "data" | "pollutant";

function StationPanel({ s, pollutant, unit, display, onClose, compare, onToggleCompare }: {
  s: MapStation; pollutant: PollutantCode; unit: string; display: string; onClose: () => void; compare: boolean; onToggleCompare: () => void;
}) {
  const access = s.data_access !== "none";
  const last = s.last_observation ? s.last_observation.slice(0, 10) : isoDay(new Date());
  const ts = useApi<TimeseriesResponse>(access && s.measures_pollutant ? "/api/history/timeseries" : null,
    { station: s.id, pollutant, interval: "hour", resolution: "hour", start: `${addDays(last, -6)}T00:00:00`, end: `${addDays(last, 1)}T00:00:00` });
  const an = useApi<{ items: AnomalyEvent[]; total: number }>(access ? "/api/anomalies" : null, { station: s.id, category: "A,B,D", start: `${addDays(isoDay(new Date()), -30)}T00:00:00`, limit: 3, sort: "recent" });
  return (
    <div className="glass-float hud flex max-h-full flex-col overflow-hidden rounded-2xl" role="dialog" aria-label={`${s.name} details`}>
      <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <div className="label-caps !text-[9.5px] !text-accent-ink">{s.station_type ?? "Station"}</div>
          <div className="text-[16px] text-ink">{s.name}</div>
          <div className="num mt-0.5 text-[11px] text-muted">{s.latitude.toFixed(5)}, {s.longitude.toFixed(5)}</div>
        </div>
        <button type="button" aria-label="Close station details" onClick={onClose} className="pressable rounded-md p-1 text-muted hover:text-ink">✕</button>
      </div>
      <div className="space-y-3 overflow-y-auto px-4 py-3">
        <div className="flex flex-wrap gap-1.5">
          <Tag color={access ? (s.is_demo ? "#e6b04a" : ACCENT) : NO_DATA_COLOR}>{access ? (s.is_demo ? "Synthetic" : `EEA ${s.eea_station_code}`) : "No data access"}</Tag>
          {access && s.freshness && <Tag color={s.freshness.status === "current" ? "#56c98b" : "#5f5f5f"}>{s.freshness.status}</Tag>}
        </div>
        {access ? (
          <>
            <div>
              <div className="label-caps !text-[9.5px]">{display} · {s.value_kind ?? "latest value"}</div>
              {s.value !== null ? (
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="num text-[30px] leading-none text-ink">{fmtNum(s.value)}</span>
                  <span className="text-[12px] text-sub">{unit}</span>
                  {s.eaqi && <span className="ml-auto text-[11px] uppercase tracking-[0.1em]" style={{ color: eaqiColor(s.eaqi.index) }}>{s.eaqi.label}</span>}
                </div>
              ) : <p className="mt-1 text-[12px] text-sub">{s.measures_pollutant ? "No valid value for this selection." : `${display} is not measured here.`}</p>}
              {s.ts_utc && <div className="mt-1 text-[11px] text-muted">{fmtDateTime(s.ts_utc)}</div>}
            </div>
            {ts.data && ts.data.points.length > 1 && (
              <div>
                <div className="label-caps mb-1 !text-[9.5px]">Last 7 days · hourly</div>
                <Sparkline points={ts.data.points.map((p) => [p.t, p.v])} width={280} height={54} />
              </div>
            )}
            <dl className="grid grid-cols-2 gap-2 text-[12px]">
              <div className="rounded-lg border border-line bg-bg-2/50 px-2.5 py-1.5"><dt className="label-caps !text-[9px]">Records (30 d)</dt><dd className="num text-ink">{fmtPct(s.completeness_30d)}</dd></div>
              <div className="rounded-lg border border-line bg-bg-2/50 px-2.5 py-1.5"><dt className="label-caps !text-[9px]">Quality score</dt><dd className="num text-ink">{fmtNum(s.quality_score_30d, 0)}</dd></div>
            </dl>
            <div>
              <div className="label-caps mb-1 !text-[9.5px]">Anomalies · last 30 days</div>
              {!an.data ? <span className="text-[11px] text-muted">Loading…</span> : an.data.total === 0 ? <span className="text-[12px] text-sub">None detected</span> : (
                <ul className="space-y-1">
                  {an.data.items.map((a) => (
                    <li key={a.id}><Link to={`/anomalies?id=${a.id}`} className="flex items-center gap-2 rounded-md px-1 py-0.5 text-[11.5px] hover:bg-accent/5">
                      <span className="status-dot !h-[6px] !w-[6px]" style={{ color: CATEGORY_META[a.category].color }} aria-hidden />
                      <span className="text-ink-2">{a.display}</span><span className="text-muted">{fmtDateTime(a.ts_peak)}</span>
                    </Link></li>
                  ))}
                  {an.data.total > 3 && <li className="text-[11px] text-muted">+{an.data.total - 3} more</li>}
                </ul>
              )}
            </div>
            <label className="flex items-center gap-2 text-[12px] text-ink-2">
              <input type="checkbox" checked={compare} onChange={onToggleCompare} aria-label={`Add ${s.name} to comparison`} /> Add to comparison
            </label>
            <div className="flex flex-wrap gap-3 border-t border-line pt-2.5">
              <Link className={textLinkCls} to={`/history?station=${s.id}&pollutant=${pollutant}`}>Analytics</Link>
              <Link className={textLinkCls} to={`/quality?station=${s.id}`}>Data quality</Link>
              <Link className={textLinkCls} to={`/stations?id=${s.id}`}>Station profile</Link>
            </div>
          </>
        ) : (
          <p className="text-[12px] leading-relaxed text-sub">{s.notes ?? "Official monitoring station; its measurements are not published through an open interface."}</p>
        )}
        <p className="break-words text-[10.5px] text-muted">Coordinates: {s.coordinate_source}</p>
      </div>
    </div>
  );
}

export default function MapPage() {
  const [pollutant, setPollutant] = useState<PollutantCode>("no2");
  const [day, setDay] = useState<string>("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [compare, setCompare] = useState<string[]>([]);
  const [fly, setFly] = useState<[number, number] | null>(null);
  const reduce = useReducedMotion();
  const { data, error, loading, reload } = useApi<MapResponse>("/api/map", { pollutant, day: day || undefined }, undefined, { keepPrevious: true });

  const visible = useMemo(() => (data?.stations ?? []).filter((s) =>
    filter === "all" ? true : filter === "data" ? s.data_access !== "none" : s.measures_pollutant), [data, filter]);
  const sel = data?.stations.find((s) => s.id === selected) ?? null;
  const choose = (s: MapStation) => { setSelected(s.id); setFly([s.latitude, s.longitude]); };
  const toggleCompare = (id: string) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-3)));

  return (
    <div className="flex flex-col gap-3">
      <h1 className="sr-only">Air-quality map</h1>
      {error && <ErrorState message={error} onRetry={reload} />}
      <div className="panel hud relative h-[calc(100vh-112px)] min-h-[560px] overflow-hidden">
        {!data ? <Loading height={560} label="Loading map" /> : (
          <StationMap stations={visible} unit={data.unit} pollutantLabel={data.display} selected={selected} onSelect={choose} fly={fly} className="absolute inset-0 rounded-[14px]">
            {/* Floating command strip */}
            <div className="glass-float absolute left-3 right-3 top-3 z-[500] flex flex-wrap items-end gap-x-3 gap-y-2 rounded-xl px-3 py-2.5 lg:right-auto">
              <div className="mr-2 hidden xl:block">
                <div className="label-caps !text-[9.5px] !text-accent-ink">Live map</div>
                <div className="text-[14px] text-ink">Official stations · Debrecen</div>
              </div>
              <Select label="Pollutant" value={pollutant} onChange={(v) => setPollutant(v as PollutantCode)} options={PRIMARY.map((p) => ({ value: p, label: POLLUTANT_LABEL[p] }))} />
              <DateInput label="Date (daily mean)" value={day || isoDay(new Date())} max={isoDay(new Date())} onChange={setDay} />
              {day && <Button variant="ghost" onClick={() => setDay("")}>Latest</Button>}
              <Select label="Show" value={filter} onChange={(v) => setFilter(v as Filter)}
                options={[{ value: "all", label: "All official stations" }, { value: "data", label: "Stations with data access" }, { value: "pollutant", label: `Stations measuring ${POLLUTANT_LABEL[pollutant]}` }]} />
              {loading && <span className="label-caps self-center !text-accent-ink">Updating…</span>}
            </div>

            {/* Station index (left) */}
            <div className="glass-float absolute bottom-7 left-3 top-[96px] z-[500] hidden w-64 flex-col overflow-hidden rounded-xl md:flex lg:top-[84px]">
              <div className="border-b border-line px-3 py-2">
                <div className="label-caps !text-[9.5px]">Stations</div>
                <div className="text-[11px] text-muted">{data.display} · {data.date ? `daily mean ${fmtDate(data.date)}` : "latest valid value"}</div>
              </div>
              <ul className="flex-1 overflow-y-auto py-1">
                {visible.map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => choose(s)} aria-label={`Select ${s.name}`}
                      className={`pressable flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-accent/5 ${selected === s.id ? "bg-accent/10" : ""}`}>
                      <span className="status-dot mt-1.5 !h-[7px] !w-[7px]" style={{ color: markerColor(s.eaqi?.index, s.data_access !== "none" && s.value !== null) }} aria-hidden />
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] text-ink">{s.name}</span>
                        <span className="block text-[11px] text-muted">
                          {s.value !== null ? <><span className="num text-ink-2">{fmtNum(s.value)}</span> {data.unit} · {s.eaqi?.label ?? "no index"}</> : s.data_access === "none" ? "No accessible measurements" : "No valid value"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
                {visible.length === 0 && <li className="px-3 py-6 text-center text-[12px] text-muted">No station matches this filter.</li>}
              </ul>
              <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2">
                <span className="text-[11px] text-muted">{compare.length} selected for comparison</span>
                {compare.length > 0 ? <Link to={`/compare?stations=${compare.join(",")}&pollutant=${pollutant}`} className={`${linkButtonCls} !h-7 !px-2.5 !text-[12px]`}>Compare</Link> : null}
              </div>
            </div>

            {!sel && <MapLegend className="absolute bottom-7 right-16 z-[500] hidden sm:block" />}
            {!data.interpolation.available && (
              <div className="absolute bottom-7 left-1/2 z-[500] hidden max-w-md -translate-x-1/2 lg:block">
                <Notice tone="neutral"><b className="text-ink-2">No interpolated surface.</b> {data.interpolation.reason}</Notice>
              </div>
            )}

            <AnimatePresence>
              {sel && (
                <motion.div key={sel.id} className="absolute bottom-7 right-3 top-[96px] z-[550] w-[min(340px,calc(100%-24px))] lg:top-[84px]"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, x: 24 }}
                  transition={{ type: "spring", bounce: 0, duration: 0.35 }}>
                  <StationPanel s={sel} pollutant={pollutant} unit={data.unit} display={data.display} onClose={() => setSelected(null)}
                    compare={compare.includes(sel.id)} onToggleCompare={() => toggleCompare(sel.id)} />
                </motion.div>
              )}
            </AnimatePresence>
          </StationMap>
        )}
      </div>
      {/* Small screens: station index below the map */}
      {data && (
        <ul className="panel divide-y divide-line md:hidden">
          {visible.map((s) => (
            <li key={s.id}><button type="button" onClick={() => choose(s)} className="pressable flex w-full items-center gap-2 px-3 py-2.5 text-left text-[13px] text-ink">
              <span className="status-dot !h-[7px] !w-[7px]" style={{ color: markerColor(s.eaqi?.index, s.data_access !== "none" && s.value !== null) }} aria-hidden />{s.name}
              <span className="num ml-auto text-sub">{s.value !== null ? `${fmtNum(s.value)} ${data.unit}` : "—"}</span>
            </button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
