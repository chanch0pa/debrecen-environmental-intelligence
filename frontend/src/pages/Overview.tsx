import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion, useMotionValue, useScroll, useSpring, useTransform } from "motion/react";
import { useApi } from "../hooks/useApi";
import { useApp } from "../hooks/AppContext";
import type { MapResponse, Overview as OverviewData, PollutantCode, Reading, TimeseriesResponse } from "../types/api";
import { ACCENT, POLLUTANT_LABEL, POLLUTANT_NAME, SOURCE_LABEL, STATUS, eaqiColor } from "../utils/domain";
import { addDays, fmtAge, fmtDate, fmtDateTime, fmtNum, fmtTime, isoDay } from "../utils/format";
import { Arrow, EmptyState, ErrorState, InfoTip, Loading, Popover, Roll, Tag } from "../components/ui";
import { Sparkline } from "../components/charts";
import { StationMap } from "../components/StationMap";
import { useReduced } from "../utils/motionPref";
import { CountUp, DotsRule, Drift, EASE_EXPO, EASE_OUT, Reveal, ScrambleText, ScrollWords, WordsUp, staggerDelay, useInViewOnce, usePlayOnce } from "../components/motion";

type Change = OverviewData["recent_changes"][number];

const FRESH = { current: { l: "Current", c: STATUS.ok }, recent: { l: "Recent", c: STATUS.warn }, historical: { l: "Historical", c: STATUS.none }, none: { l: "No data", c: STATUS.none } };
const BAND_SENTENCE: Record<number, string> = { 1: "good", 2: "fair", 3: "moderate", 4: "poor", 5: "very poor", 6: "extremely poor" };

/* ─────────────────────────  Pixel field  ─────────────────────────
   The hero is the last 7 days of the pollutant that sets the band, drawn as pixels:
   each column is a 3-hour mean rising from the bottom, the detached pixel above it is the
   hourly peak inside that block, and a grey digit marks where each day begins. */
const COLS = 56, ROWS = 22, MAX_H = 11;

function PixelField({ station, pollutant, end, play }: { station: string; pollutant: PollutantCode; end?: string; play: boolean }) {
  const reduce = useReduced();
  const last = end ? end.slice(0, 10) : isoDay(new Date());
  // One extra day of history so the 7-day window can be anchored to the newest hour.
  const { data } = useApi<TimeseriesResponse>(station ? "/api/history/timeseries" : null,
    { station, pollutant, interval: "hour", resolution: "hour", start: `${addDays(last, -7)}T00:00:00`, end: `${addDays(last, 1)}T00:00:00` });
  const [hover, setHover] = useState<number | null>(null);
  const cols = useMemo(() => {
    if (!data || data.points.length === 0) return null;
    const pts = data.points;
    // Anchor the window to the latest measured hour (hours still to come are listed as empty), so the field ends at the newest data.
    const newest = pts.filter((p) => p.v !== null).at(-1) ?? pts[pts.length - 1];
    const t0 = new Date(newest.t).getTime() - (COLS * 3 - 1) * 3600_000;
    const blocks: { start: number; vals: number[] }[] = Array.from({ length: COLS }, (_, i) => ({ start: t0 + i * 3 * 3600_000, vals: [] }));
    for (const p of pts) {
      const i = Math.floor((new Date(p.t).getTime() - t0) / (3 * 3600_000));
      if (i >= 0 && i < COLS && p.v !== null) blocks[i].vals.push(p.v);
    }
    const peak = Math.max(...pts.map((p) => p.v ?? 0), 1);
    const h = (v: number) => Math.max(1, Math.round((v / peak) * MAX_H));
    const dayKey = (t: number) => new Date(t).toLocaleDateString("en-GB", { timeZone: "Europe/Budapest" });
    return blocks.map((b, i) => {
      const mean = b.vals.length ? b.vals.reduce((a, v) => a + v, 0) / b.vals.length : null;
      const max = b.vals.length ? Math.max(...b.vals) : null;
      const newDay = i === 0 || dayKey(b.start) !== dayKey(blocks[i - 1].start);
      return { start: b.start, mean, max, hMean: mean === null ? 0 : h(mean), hMax: max === null ? 0 : h(max),
        dayLabel: newDay ? new Date(b.start).toLocaleDateString("en-GB", { day: "numeric", timeZone: "Europe/Budapest" }) : null };
    });
  }, [data]);
  const hovered = hover !== null && cols ? cols[hover] : null;
  const animate = play && !reduce;
  // The value label follows the pointer on a spring (motion.dev: follow pointer with spring).
  const box = useRef<HTMLDivElement>(null);
  const px = useMotionValue(0), py = useMotionValue(0);
  const x = useSpring(px, { stiffness: 520, damping: 38 }), y = useSpring(py, { stiffness: 520, damping: 38 });
  const move = (e: React.PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !cols) return;
    const lx = Math.min(Math.max(e.clientX - r.left, 0), r.width - 1), ly = e.clientY - r.top;
    // Flip sides near the edges so the label always stays inside the field.
    const tx = lx > r.width - 220 ? lx - 208 : lx + 16, ty = Math.min(Math.max(ly - 56, 8), r.height - 56);
    if (hover === null || reduce) { x.jump(tx); y.jump(ty); }
    px.set(tx); py.set(ty);
    setHover(Math.floor((lx / r.width) * COLS));
  };
  return (
    <div ref={box} className="relative touch-pan-y" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${COLS} ${ROWS}`} className="block h-auto w-full" shapeRendering="crispEdges" role="img"
        aria-label={data ? `${data.display}: 3-hour means and hourly peaks over the last 7 days` : "Loading the last 7 days"}>
        {cols?.map((c, i) => {
          const active = hover === i;
          return (
            <g key={i}>
              {active && <rect x={i} y={0} width={1} height={ROWS} fill="#d0d0d0" />}
              {/* Slightly wider than its cell so neighbouring columns meet without a hairline. */}
              <rect x={i} y={ROWS - c.hMean} width={1.02} height={c.hMean + 0.02} className={animate ? "px-rise" : undefined}
                fill={active ? "#4a4a4a" : "#1c1c1c"}
                style={{ transition: "fill 220ms ease", ...(animate ? { animationDelay: `${i * 14}ms`, animationTimingFunction: `steps(${Math.max(c.hMean, 1)})`, transformOrigin: `0 ${ROWS}px`, transformBox: "view-box" } : {}) }} />
              {c.hMax > c.hMean + 1 && (
                <rect x={i} y={ROWS - c.hMax} width={1} height={1} fill={active ? "#4a4a4a" : "#1c1c1c"}
                  className={animate ? "px-pop" : undefined} style={animate ? { animationDelay: `${600 + i * 14}ms` } : undefined} />
              )}
              {c.dayLabel && <text x={i + 0.5} y={ROWS - Math.max(c.hMean, c.hMax) - 0.35} textAnchor="middle" fontSize={0.42} fill="#6b6b6b" fontFamily="var(--font-sans)" className="max-sm:hidden">{c.dayLabel}</text>}
            </g>
          );
        })}
      </svg>
      <AnimatePresence>
        {hovered && data && (
          <motion.div key="value" aria-hidden style={{ x, y }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}
            className="pointer-events-none absolute left-0 top-0 z-20 w-48 bg-black px-3 py-2 text-[11px] leading-snug text-[#bdbdbd]">
            <div className="text-white">{fmtDateTime(new Date(hovered.start).toISOString())}</div>
            {hovered.mean === null ? "No valid data" : <>Mean {fmtNum(hovered.mean)} · peak {fmtNum(hovered.max)} {data.unit}</>}
          </motion.div>
        )}
      </AnimatePresence>
      {data && (
        <div className="pointer-events-none absolute right-8 top-8 hidden max-w-[240px] text-right text-[11px] leading-snug text-[#5a5a5a] sm:block">
          <div className="uppercase tracking-[0.06em] text-[#1c1c1c]">{data.display} · last 7 days</div>
          <div>Each column is a 3-hour mean, the loose pixel is the hourly peak. Numbers mark the start of each day</div>
        </div>
      )}
    </div>
  );
}

/** Grey hero. As you scroll on, the headline sinks behind the pixel field instead of just leaving the screen. */
function Hero({ children, headline }: { children: React.ReactNode; headline: React.ReactNode }) {
  const reduce = useReduced();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const y = useTransform(scrollYProgress, [0, 1], [0, 150]);
  const opacity = useTransform(scrollYProgress, [0.25, 0.75], [1, 0]);
  return (
    <section ref={ref} aria-label="Air quality summary" className="pixel-field relative -mx-5 overflow-hidden sm:mx-0">
      <motion.div style={reduce ? undefined : { y, opacity }} className="pointer-events-none relative z-10 px-5 pt-6 sm:absolute sm:left-8 sm:top-8 sm:max-w-[620px] sm:p-0">{headline}</motion.div>
      {children}
    </section>
  );
}

/* ─────────────────────────  Readings  ───────────────────────── */
function Trend({ ch }: { ch?: Change }) {
  if (!ch?.available || ch.change_pct == null) return <span className="text-[12px] text-muted">No recent trend</span>;
  const v = ch.change_pct;
  const flat = Math.abs(v) < 5;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px]" title="Mean of the last 24 hours compared with the mean of the preceding 7 days (valid hourly values)">
      <span className="num text-ink">{flat ? "→ steady" : `${v > 0 ? "↑" : "↓"} ${fmtNum(Math.abs(v), 0)}%`}</span>
      <span className="text-muted">vs last week</span>
    </span>
  );
}

function LoadBar({ r, delay = 0 }: { r: Reading; delay?: number }) {
  const [barRef, seen] = useInViewOnce<HTMLDivElement>("0px");
  const reduce = useReduced();
  const ref = (r.references ?? []).find((x) => x.comparable && x.ratio !== null);
  if (!ref || r.freshness.status === "historical") return <span className="text-[12px] text-muted">No comparable limit</span>;
  const pct = ref.ratio! * 100;
  const color = ref.ratio! > 1 ? STATUS.crit : ref.ratio! > 0.75 ? STATUS.warn : "#ededed";
  return (
    <div className="w-full" title={`${fmtNum(pct, 0)} % of the ${ref.label} (${ref.averaging}: ${ref.value} ${r.unit})`}>
      <div className="mb-1.5 flex justify-between text-[11px]"><span className="text-muted">{ref.label.replace(" value", "")}</span><span className="num" style={{ color: ref.ratio! > 0.75 ? color : undefined }}>{fmtNum(pct, 0)}%</span></div>
      <div ref={barRef} className="h-1 w-full bg-raised-2" aria-hidden>
        <motion.div className="h-full origin-left" style={{ width: `${Math.min(pct, 100)}%`, background: color }}
          initial={reduce || typeof IntersectionObserver === "undefined" ? false : { scaleX: 0 }} animate={seen ? { scaleX: 1 } : undefined}
          transition={{ duration: 0.9, ease: EASE_OUT, delay }} />
      </div>
    </div>
  );
}

function Details({ r }: { r: Reading }) {
  const refs = (r.references ?? []).filter((x) => x.comparable && x.ratio !== null);
  return (
    <Popover label={`Details for ${r.display}`} width={300} trigger={<span className="flex h-7 w-7 items-center justify-center border border-white/25 text-[13px] transition-colors hover:border-white hover:bg-white hover:text-black">⋯</span>}>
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

export function PollutantCard({ r, change, index = 0 }: { r: Reading; change?: Change; index?: number }) {
  const delay = staggerDelay(index);
  const fresh = FRESH[r.freshness.status] ?? FRESH.none;
  const name = (
    <div className="min-w-0">
      <div className="flex items-center gap-2"><span className="text-[16px] text-white">{r.display}</span><Tag color={fresh.c}>{fresh.l}</Tag></div>
      <div className="mt-0.5 truncate text-[12px] text-muted">{POLLUTANT_NAME[r.pollutant]}</div>
    </div>
  );
  if (!r.available) {
    return (
      <Reveal as="li" delay={delay} className="dots-top grid grid-cols-1 gap-2 py-5 lg:grid-cols-[180px_1fr]" data-testid={`card-${r.pollutant}`}>
        {name}
        <div className="text-[13px] text-sub">No valid measurement currently available.{r.message && <span className="block text-[12px] text-muted">{r.message}</span>}</div>
      </Reveal>
    );
  }
  const historical = r.freshness.status === "historical";
  return (
    <Reveal as="li" delay={delay} className={`dots-top row-hover grid grid-cols-[1fr_auto] items-center gap-x-8 gap-y-3 py-5 lg:grid-cols-[160px_130px_140px_minmax(90px,1fr)_200px_auto] lg:gap-x-4 xl:grid-cols-[180px_150px_150px_minmax(120px,1fr)_230px_auto] xl:gap-x-8 ${historical ? "opacity-70" : ""}`} data-testid={`card-${r.pollutant}`}>
      {name}
      <div className="order-first col-span-2 flex items-baseline gap-2 lg:order-none lg:col-span-1">
        <CountUp value={r.value} format={(v) => fmtNum(v)} className={`pixel num text-[28px] ${historical ? "text-sub" : "text-white"}`} />
        <span className="text-[12px] text-sub">{r.unit}</span>
      </div>
      <div className="text-[12px]">
        {r.eaqi ? (
          <span className="inline-flex items-center gap-2" style={{ color: eaqiColor(r.eaqi.index) }}><span className="status-dot !h-[6px] !w-[6px]" aria-hidden />{r.eaqi.label}</span>
        ) : <span className="text-muted">{historical ? "Historical value" : "No EAQI band"}</span>}
        <div className="mt-0.5 text-[11.5px] text-muted">{r.interval === "day" ? `Daily mean · ${fmtDate(r.ts_utc)}` : `Hour ending ${fmtTime(r.ts_end_utc)}`}</div>
      </div>
      <div className="col-span-2 lg:col-span-1"><LoadBar r={r} delay={delay + 0.15} /></div>
      <div className="flex items-center gap-3">
        {change?.spark ? <Sparkline points={change.spark} width={64} height={24} color={historical ? "#5f5f5f" : ACCENT} delay={delay + 0.25} /> : null}
        <Trend ch={change} />
      </div>
      <div className="justify-self-end"><Details r={r} /></div>
    </Reveal>
  );
}

/* ─────────────────────────  Findings  ───────────────────────── */
interface Finding { key: string; severity: "high" | "medium" | "info"; title: string; text: string; ts: string | null; to: string }
const SEV = { high: { c: STATUS.crit, l: "Needs attention" }, medium: { c: STATUS.warn, l: "Worth a look" }, info: { c: "#8c8c8c", l: "For context" } };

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

/* ─────────────────────────  Line drawing and pixel art (built in code)  ───────────────────────── */
/** Outline of an air-monitoring cabin: inlet mast, sample head, air conditioner, door, vents. */
function CabinDrawing() {
  const [ref, seen] = useInViewOnce<SVGSVGElement>("0px");
  const reduce = useReduced();
  const draw = !reduce && typeof IntersectionObserver !== "undefined";
  let n = 0;
  // Each stroke draws in after the previous one: the cabin is sketched from the ground up.
  const s = () => {
    const i = n++;
    return { fill: "none", stroke: "#8c8c8c", strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const,
      initial: draw ? { pathLength: 0, opacity: 0 } : false, animate: seen || !draw ? { pathLength: 1, opacity: 1 } : undefined,
      transition: { pathLength: { duration: 0.9, ease: EASE_OUT, delay: i * 0.12 }, opacity: { duration: 0.01, delay: i * 0.12 } } } as const;
  };
  return (
    <svg ref={ref} viewBox="0 0 220 300" className="h-full w-auto" aria-hidden>
      <motion.path d="M40 80h150v200H40z" {...s()} />
      <motion.path d="M34 74h162v6H34z" {...s()} />
      <motion.path d="M150 74V18M144 18h12M146 10h8v8h-8zM150 10V4" {...s()} />
      <motion.path d="M128 74V40M124 40h8" {...s()} />
      <motion.path d="M58 120h52v150H58zM100 196v12" {...s()} />
      <motion.path d="M130 120h42v30h-42zM134 126h34M134 132h34M134 138h34M134 144h34" {...s()} />
      <motion.path d="M130 170h42v70h-42zM151 170v70" {...s()} />
      <motion.circle cx="151" cy="205" r="12" {...s()} />
      <motion.path d="M30 286h170" {...s()} />
      {[[48, 90], [182, 90], [48, 270], [182, 270]].map(([x, y]) => <motion.path key={`${x}-${y}`} d={`M${x - 3} ${y}h6M${x} ${y - 3}v6`} {...s()} />)}
    </svg>
  );
}

/** "How it works" art: a pixel time series with one outlying column, stacked like layers of checks (after the reference's layered mark). */
const ART = [3, 4, 3, 5, 4, 9, 4, 3, 4];
function LayeredSeries() {
  const W = ART.length * 2, H = 12;
  const [ref, seen] = useInViewOnce<SVGSVGElement>("0px");
  const reduce = useReduced();
  const live = !reduce && typeof IntersectionObserver !== "undefined";
  const layer = (dy: number, filled: boolean, k: number) => (
    <motion.g key={k} initial={live ? { y: 0, opacity: filled ? 1 : 0 } : false} animate={seen || !live ? { y: dy, opacity: 1 } : undefined}
      transition={{ duration: 0.6, ease: EASE_EXPO, delay: 0.9 + k * 0.12 }}>
      {ART.map((h, i) => (
        <motion.rect key={i} x={i * 2} y={H - h} width={1.6} height={h} fill={filled ? "#ededed" : "#000"} stroke={filled ? "none" : "#ededed"} strokeWidth={0.12}
          style={{ transformBox: "fill-box", transformOrigin: "bottom" }}
          initial={live && filled ? { scaleY: 0 } : false} animate={seen || !live ? { scaleY: 1 } : undefined}
          transition={{ duration: 0.5, ease: EASE_EXPO, delay: i * 0.06 + (i === 5 ? 0.25 : 0) }} />
      ))}
    </motion.g>
  );
  return (
    <svg ref={ref} viewBox={`-0.5 -0.5 ${W + 1} ${H + 3}`} className="h-auto w-full max-w-[240px]" aria-hidden>
      {layer(2.8, false, 2)}{layer(1.4, false, 1)}{layer(0, true, 0)}
    </svg>
  );
}

/* ─────────────────────────  Page  ───────────────────────── */
function SectionLabel({ children }: { children: string }) {
  return <Reveal kind="fade" className="hidden w-10 shrink-0 lg:block"><span className="block rotate-180 text-[13px] uppercase tracking-[0.06em] text-white [writing-mode:vertical-rl]">{children}</span></Reveal>;
}

function SectionTitle({ children }: { children: string }) {
  return (
    <>
      <h2 className="text-[18px] uppercase tracking-[0.04em]"><WordsUp text={children} /></h2>
      <Bar />
    </>
  );
}

/** The short white bar under section titles grows out from the left after the title lands. */
function Bar() {
  const [ref, seen] = useInViewOnce<HTMLDivElement>("0px");
  const reduce = useReduced();
  const live = !reduce && typeof IntersectionObserver !== "undefined";
  return <motion.div ref={ref as unknown as React.Ref<HTMLDivElement>} className="mt-3 h-[2px] w-8 origin-left bg-white" aria-hidden
    initial={live ? { scaleX: 0 } : false} animate={seen || !live ? { scaleX: 1 } : undefined} transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.35 }} />;
}

const compact = (n: number) => (n >= 1e6 ? `${fmtNum(n / 1e6, 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));

export default function OverviewPage() {
  const { status, statusKnown, dataStations, series } = useApp();
  const { data, error, loading, reload } = useApi<OverviewData>(statusKnown ? "/api/overview" : null, { v: status?.last_analysis?.finished_at ?? "" }, 5 * 60_000);
  const mapData = useApi<MapResponse>("/api/map", { pollutant: "no2" }, undefined, { keepPrevious: true });
  const play = usePlayOnce("overview");
  if (error) return <><h1 className="sr-only">Environmental overview</h1><ErrorState message={error} onRetry={reload} /></>;
  if (!data) return <><h1 className="sr-only">Environmental overview</h1><Loading height={420} label="Reading the latest measurements" /></>;
  const aq = data.air_quality;
  const st = dataStations[0];
  const station = st?.id ?? "";
  const driver = data.cards.find((c) => c.display === aq.driver)?.pollutant;
  const fieldPollutant: PollutantCode = driver && driver !== "pm25" ? driver : "no2";
  const seriesEnd = series.find((s) => s.station_id === station && s.pollutant === fieldPollutant && s.interval === "hour")?.end;
  const latest = data.cards.filter((c) => c.available && c.freshness.status === "current").map((c) => c.ts_end_utc!).sort().pop();
  const changes = new Map(data.recent_changes.map((c) => [c.pollutant, c]));
  const anomalies30 = data.anomalies_30d.A + data.anomalies_30d.B + data.anomalies_30d.D;
  const findings = deriveFindings(data);
  const bandWord = aq.band ? BAND_SENTENCE[aq.band.index] ?? aq.band.label.toLowerCase() : null;
  const stats = [
    { v: aq.band ? aq.band.label : "—", l: aq.band ? `air quality · EAQI ${aq.band.index}/6` : "air quality" },
    { v: `${data.stations.with_data}/${data.stations.total}`, l: "stations reporting" },
    { v: String(anomalies30), l: "anomalies in 30 days" },
    { v: status ? compact(status.observations) : "—", l: "measurements since 2020" },
  ];
  return (
    <div>
      <h1 className="sr-only">Environmental overview</h1>

      {/* Hero: grey pixel field, the answer in its calm upper part */}
      <Hero headline={<>
        <Reveal kind="fade" className="text-[11px] uppercase tracking-[0.06em] text-[#5a5a5a]">{st?.name ?? "Debrecen"}{latest ? ` · hour ending ${fmtTime(latest)}, ${fmtDate(latest)}` : ""}</Reveal>
        <h2 className="text-display mt-3 text-[34px] font-normal !text-[#1c1c1c] sm:text-[52px] xl:text-[64px]">
          <WordsUp text={bandWord ? `The air here is ${bandWord} right now.` : "No current air-quality band."} delay={0.1} />
        </h2>
      </>}>
        {station ? <PixelField station={station} pollutant={fieldPollutant} end={seriesEnd} play={play} /> : <div className="h-[320px]" />}
      </Hero>

      {/* Intro: context, one primary and one secondary action */}
      <Reveal as="section" delay={0.2} className="grid grid-cols-1 gap-8 py-12 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <p className="max-w-[620px] text-[15px] leading-relaxed text-sub">
          {aq.band ? <>The band is driven by <span className="text-white">{aq.driver}</span>, the pollutant with the highest index. </> : <>{aq.note} </>}
          These readings come from one urban-background station, so they describe this part of Debrecen, not the whole city.
          <InfoTip align="left" text={`${aq.basis}${aq.pollutants_considered.length ? `: ${aq.pollutants_considered.join(", ")}` : ""}. Only Debrecen Kalotaszeg tér (urban background) publishes accessible data; it does not represent traffic-exposed streets or the whole city.`} />
        </p>
        <div className="flex flex-wrap items-center gap-6">
          <Link to="/map" className="pill pill-solid"><Roll>Open the map</Roll> <Arrow /></Link>
          <a href="#in-the-air" className="link-caps">What's in the air</a>
        </div>
      </Reveal>

      {/* Stat strip, dotted separators */}
      <DotsRule />
      <dl className="grid grid-cols-2 lg:grid-cols-4">
        {stats.map((x, i) => (
          <div key={x.l} className="relative flex flex-col items-center px-4 py-8 text-center">
            {i > 0 && <div className={`dots-y absolute bottom-6 left-0 top-6 ${i === 2 ? "max-lg:hidden" : ""}`} />}
            <dd className="pixel num text-[30px] text-white sm:text-[40px]"><ScrambleText text={x.v} delay={i * 0.12} duration={800} /></dd>
            <dt className="mt-2 text-[13px] text-sub">{x.l}</dt>
          </div>
        ))}
      </dl>
      <DotsRule />

      {/* Latest readings */}
      <section id="in-the-air" aria-label="Latest pollutant measurements" className="flex scroll-mt-24 gap-8 py-14">
        <SectionLabel>Latest readings</SectionLabel>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-end justify-between gap-4 pb-6">
            <div><SectionTitle>What's in the air?</SectionTitle></div>
            <p className="max-w-[520px] text-[13px] text-sub">Latest valid value of each pollutant, how close it is to its EU or WHO reference, and where it is heading.</p>
          </div>
          <ul>{data.cards.map((c, i) => <PollutantCard key={c.pollutant} r={c} change={changes.get(c.pollutant)} index={i} />)}</ul>
        </div>
      </section>
      <DotsRule />

      {/* Reporting station: map, specs and actions */}
      {st && (
        <section className="relative flex gap-8 overflow-hidden py-14" aria-label="Reporting station">
          <SectionLabel>Reporting station</SectionLabel>
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-10 md:grid-cols-[280px_minmax(0,1fr)] xl:mr-[200px]">
            <Reveal kind="wipe" className="relative h-[320px] border border-line" role="region" aria-label="Station map">
              {mapData.data ? (
                <StationMap stations={mapData.data.stations} unit={mapData.data.unit} pollutantLabel={mapData.data.display} selected={st.id} onSelect={() => undefined}
                  className="absolute inset-0" zoom={13} interactive={false} />
              ) : <Loading height={318} label="Loading map" />}
            </Reveal>
            <div>
              <SectionTitle>{st.name.replace(/^Debrecen /, "")}</SectionTitle>
              <dl className="mt-8 space-y-4 text-[13px]">
                {[
                  { k: "Type", v: st.station_type ?? "—", d: "M4 20h16M6 20V8l6-4 6 4v12M10 20v-6h4v6" },
                  { k: "Measures", v: st.pollutants_available.map((p) => POLLUTANT_LABEL[p]).join(", "), d: "M4 18c3-6 5-6 8-2s5 4 8-4M4 6h4M4 10h6" },
                  { k: "Data", v: st.is_demo ? "Synthetic demonstration data" : `EEA ${st.eea_station_code ?? ""}, verified and up-to-date series`, d: "M5 5h14v14H5zM5 10h14M10 10v9" },
                  { k: "Location", v: `${st.latitude.toFixed(5)}, ${st.longitude.toFixed(5)}`, d: "M12 21s-6-5.3-6-10a6 6 0 1112 0c0 4.7-6 10-6 10zm0-8a2 2 0 100-4 2 2 0 000 4z" },
                ].map((x, i) => (
                  <Reveal key={x.k} delay={0.2 + staggerDelay(i)} className="flex gap-3">
                    <svg viewBox="0 0 24 24" className="mt-0.5 h-4 w-4 shrink-0 text-sub" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="square" aria-hidden><path d={x.d} /></svg>
                    <div><dt className="inline text-sub">{x.k}: </dt><dd className="inline text-ink">{x.v}</dd></div>
                  </Reveal>
                ))}
              </dl>
              <div className="mt-10 flex flex-wrap items-center gap-8">
                <Link to={`/stations?id=${st.id}`} className="pill pill-solid"><Roll>Open station</Roll> <Arrow /></Link>
                <Link to={`/history?station=${st.id}`} className="link-caps">Detailed history</Link>
              </div>
            </div>
          </div>
          <Drift distance={28} className="pointer-events-none absolute -right-16 top-10 hidden h-[300px] xl:block"><CabinDrawing /></Drift>
        </section>
      )}
      <DotsRule />

      {/* Key findings */}
      <section className="flex gap-8 py-14" aria-label="Key findings">
        <SectionLabel>Findings</SectionLabel>
        <div className="min-w-0 flex-1">
          <SectionTitle>Key findings</SectionTitle>
          <p className="mt-6 text-[13px] text-sub">What the latest analysis noticed in the last 30 days</p>
          {findings.length === 0 ? (
            <div className="mt-6"><EmptyState title="Nothing stands out">No environmental or sensor anomalies, quality problems, large changes or source failures in the last 30 days.</EmptyState></div>
          ) : (
            <ol className="mt-6">
              {findings.map((f, i) => (
                <Reveal as="li" key={f.key} delay={staggerDelay(i)} className="dots-top">
                  <Link to={f.to} className="group row-hover grid grid-cols-[auto_1fr_auto] items-start gap-x-4 py-5 pl-3 pr-1">
                    <span className="status-dot mt-[6px]" style={{ color: SEV[f.severity].c }} aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-[11px] uppercase tracking-[0.06em]" style={{ color: SEV[f.severity].c }}>{SEV[f.severity].l}{f.ts ? <span className="text-muted"> · {fmtDateTime(f.ts)}</span> : null}</span>
                      <span className="mt-1 block text-[15px] text-white">{f.title}</span>
                      <span className="mt-1 block text-[13px] leading-snug text-sub">{f.text}</span>
                    </span>
                    <span aria-hidden className="text-sub transition-transform duration-500 [transition-timing-function:var(--spring)] group-hover:-translate-y-1 group-hover:translate-x-1 group-hover:text-white">↗</span>
                  </Link>
                </Reveal>
              ))}
            </ol>
          )}
        </div>
      </section>
      <DotsRule />

      {/* How it works (reference: "WHY AND HOW?") */}
      <section className="grid grid-cols-1 items-center gap-10 py-14 md:grid-cols-[260px_minmax(0,1fr)] lg:pl-[72px]" aria-label="How it works">
        <LayeredSeries />
        <Reveal delay={0.1} className="max-w-[620px]">
          <SectionTitle>How it works</SectionTitle>
          <ScrollWords className="mt-6 text-[16px] leading-relaxed text-ink"
            text="Every hour the app downloads official measurements, checks them for gaps and sensor faults, and compares each value with the week before it. Unusual readings are labelled as likely environmental, likely a sensor problem, or unclear, each with an explanation." />
          <p className="mt-4 text-[14px] text-sub"><Link to="/sources" className="text-white underline decoration-white/40 underline-offset-4 transition-colors hover:decoration-white">Read</Link> about the data and methods</p>
        </Reveal>
      </section>
      {loading && <span className="sr-only" role="status">Refreshing</span>}
    </div>
  );
}
