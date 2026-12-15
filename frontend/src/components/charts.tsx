import { useMemo, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { EASE_EXPO, EASE_IN_OUT, EASE_OUT, useInViewOnce } from "./motion";
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart,
  Tooltip, XAxis, YAxis, ZAxis,
} from "recharts";
import { fmtDateTime, fmtNum, fmtTick } from "../utils/format";

const GRID = "rgba(216,234,255,0.07)";
const AXIS = "rgba(216,234,255,0.2)";
const INK2 = "#999999";
const ACCENT = "#4f7fff";
const CURSOR = "rgba(216,234,255,0.35)";
const tick = { fontSize: 11, fill: INK2, fontFamily: "var(--font-mono)" };

export interface ChartSeries {
  key: string;
  name: string;
  color: string;
  points: { t: string; v: number | null }[];
  dashed?: boolean;
}

export function TooltipBox({ title, rows }: { title: string; rows: { name: string; color: string; value: string }[] }) {
  return (
    <div className="glass-float rounded-lg px-3 py-2 text-[12px]">
      <div className="mb-1 text-ink">{title}</div>
      {rows.map((r) => (
        <div key={r.name} className="flex items-center gap-2 text-ink-2">
          <span className="h-0.5 w-3 rounded" style={{ background: r.color }} aria-hidden />
          <span className="text-sub">{r.name}</span>
          <span className="num ml-auto pl-3 text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { name: string; color: string; dashed?: boolean }[] }) {
  if (items.length < 2) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-sub" aria-label="Legend">
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-1.5">
          <svg width="16" height="6" aria-hidden><line x1="0" y1="3" x2="16" y2="3" stroke={i.color} strokeWidth="2" strokeDasharray={i.dashed ? "4 3" : undefined} /></svg>
          {i.name}
        </li>
      ))}
    </ul>
  );
}

/**
 * Reveals plotted data when it first comes into view and whenever it changes (new pollutant,
 * period or resolution). Time series wipe left to right, the way time runs; bar charts rise from
 * their baseline. Purpose: show where new data came from instead of swapping it in a flash.
 */
function DataReveal({ signature, direction = "x", children }: { signature: string; direction?: "x" | "y"; children: ReactNode }) {
  const reduce = useReducedMotion();
  const [ref, seen] = useInViewOnce<HTMLDivElement>("-40px");
  const live = typeof window !== "undefined" && "IntersectionObserver" in window;
  if (!live) return <div>{children}</div>;
  const hidden = reduce ? { opacity: 0 } : { clipPath: direction === "x" ? "inset(0 100% 0 0)" : "inset(100% 0 0 0)" };
  const shown = reduce ? { opacity: 1 } : { clipPath: "inset(0 0% 0 0)" };
  return (
    <div ref={ref}>
      <motion.div key={signature} initial={hidden} animate={seen ? shown : hidden}
        transition={{ duration: direction === "x" ? 0.7 : 0.55, ease: direction === "x" ? EASE_IN_OUT : EASE_OUT }}>
        {children}
      </motion.div>
    </div>
  );
}

const seriesSignature = (series: ChartSeries[]) =>
  series.map((s) => `${s.key}:${s.points.length}:${s.points[0]?.t ?? ""}:${s.points[s.points.length - 1]?.t ?? ""}`).join("|");

export function TimeChart({ series, unit, resolution = "hour", height = 280, refLines = [], highlight, ariaLabel }: {
  series: ChartSeries[]; unit: string; resolution?: string; height?: number;
  refLines?: { y: number; label: string }[]; highlight?: { from: string; to: string }; ariaLabel: string;
}) {
  const { rows, span } = useMemo(() => {
    const map = new Map<number, Record<string, number | null>>();
    for (const s of series) {
      for (const p of s.points) {
        const t = new Date(p.t).getTime();
        const row = map.get(t) ?? { t };
        row[s.key] = p.v;
        map.set(t, row);
      }
    }
    const rows = [...map.values()].sort((a, b) => (a.t as number) - (b.t as number));
    const span = rows.length > 1 ? ((rows[rows.length - 1].t as number) - (rows[0].t as number)) / 86_400_000 : 1;
    return { rows, span };
  }, [series]);
  const fmtTitle = (t: number) => (resolution === "month" ? new Date(t).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "Europe/Budapest" }) : resolution === "hour" ? fmtDateTime(t) : new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Europe/Budapest" }) + (resolution === "week" ? " (week)" : ""));
  return (
    <div role="img" aria-label={ariaLabel}>
      <Legend items={series.map((s) => ({ name: s.name, color: s.color, dashed: s.dashed }))} />
      <DataReveal signature={seriesSignature(series)}>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tick={tick} stroke={AXIS}
            tickFormatter={(v: number) => fmtTick(v, resolution, span)} minTickGap={40} />
          <YAxis tick={tick} stroke={AXIS} width={48} tickFormatter={(v: number) => fmtNum(v)}
            label={{ value: unit, angle: -90, position: "insideLeft", style: { fontSize: 11, fill: INK2 }, offset: 10 }} />
          {highlight && <ReferenceArea x1={new Date(highlight.from).getTime()} x2={new Date(highlight.to).getTime()} fill="#ffb547" fillOpacity={0.12} stroke="#ffb547" strokeOpacity={0.35} />}
          {refLines.map((r) => (
            <ReferenceLine key={r.label} y={r.y} stroke="#ffb547" strokeOpacity={0.6} strokeDasharray="4 4"
              label={{ value: r.label, position: "insideTopRight", fontSize: 10, fill: "#ffb547" }} />
          ))}
          <Tooltip cursor={{ stroke: CURSOR, strokeWidth: 1 }}
            content={({ active, payload, label }) => active && payload?.length ? (
              <TooltipBox title={fmtTitle(label as number)} rows={payload.map((p) => ({
                name: String(p.name), color: String(p.color), value: p.value === null || p.value === undefined ? "no valid data" : `${fmtNum(p.value as number)} ${unit}`,
              }))} />
            ) : null} />
          {series.map((s) => (
            <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={s.dashed ? 1.5 : 2} strokeDasharray={s.dashed ? "5 4" : undefined}
              dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "#050b14", fill: s.color }} connectNulls={false} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
      </DataReveal>
    </div>
  );
}

export function ProfileChart({ data, unit, xLabels, color = ACCENT, height = 200, ariaLabel, kind = "line" }: {
  data: { key: number; mean: number | null; p25?: number | null; p75?: number | null; n?: number }[]; unit: string; xLabels?: string[]; color?: string; height?: number; ariaLabel: string; kind?: "line" | "bar";
}) {
  const label = (k: number) => (xLabels ? xLabels[k] ?? String(k) : String(k).padStart(2, "0") + ":00");
  const tooltip = (
    <Tooltip cursor={{ fill: "rgba(122,160,255,0.06)", stroke: CURSOR }}
      content={({ active, payload }) => {
        if (!active || !payload?.length) return null;
        const row = payload[0].payload as { key: number; mean: number | null; p25?: number | null; p75?: number | null; n?: number };
        const rows = [{ name: "Mean", color, value: `${fmtNum(row.mean)} ${unit}` }];
        if (row.p25 !== undefined && row.p75 !== undefined) rows.push({ name: "Interquartile range", color: "#3d5a78", value: `${fmtNum(row.p25)}–${fmtNum(row.p75)}` });
        if (row.n !== undefined) rows.push({ name: "Valid hours", color: "transparent", value: String(row.n) });
        return <TooltipBox title={label(row.key)} rows={rows} />;
      }} />
  );
  return (
    <div role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height={height}>
        {kind === "bar" ? (
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="key" tick={tick} stroke={AXIS} tickFormatter={label} />
            <YAxis tick={tick} stroke={AXIS} width={44} />
            {tooltip}
            <Bar dataKey="mean" fill={color} fillOpacity={0.75} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        ) : (
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="key" tick={tick} stroke={AXIS} tickFormatter={label} interval={xLabels ? 0 : 2} />
            <YAxis tick={tick} stroke={AXIS} width={44} />
            {tooltip}
            <Line dataKey="p75" stroke="#3d5a78" strokeWidth={1} dot={false} isAnimationActive={false} />
            <Line dataKey="p25" stroke="#3d5a78" strokeWidth={1} dot={false} isAnimationActive={false} />
            <Line dataKey="mean" stroke={color} strokeWidth={2} dot={{ r: 2.5, fill: color, stroke: "#050b14" }} isAnimationActive={false} />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

export function ScatterPlot({ points, xLabel, yLabel, height = 260, ariaLabel }: {
  points: [number, number][]; xLabel: string; yLabel: string; height?: number; ariaLabel: string;
}) {
  const data = points.map(([x, y]) => ({ x, y }));
  return (
    <div role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height={height}>
        <ScatterChart margin={{ top: 8, right: 12, bottom: 18, left: 0 }}>
          <CartesianGrid stroke={GRID} />
          <XAxis dataKey="x" type="number" tick={tick} stroke={AXIS} name={xLabel}
            label={{ value: xLabel, position: "insideBottom", offset: -10, style: { fontSize: 11, fill: INK2 } }} />
          <YAxis dataKey="y" type="number" tick={tick} stroke={AXIS} width={48} name={yLabel}
            label={{ value: yLabel, angle: -90, position: "insideLeft", offset: 10, style: { fontSize: 11, fill: INK2 } }} />
          <ZAxis range={[14, 14]} />
          <Tooltip cursor={{ strokeDasharray: "3 3", stroke: CURSOR }} content={({ active, payload }) => active && payload?.length ? (
            <TooltipBox title="Hourly observation" rows={[
              { name: xLabel, color: "transparent", value: fmtNum(payload[0].payload.x) },
              { name: yLabel, color: ACCENT, value: fmtNum(payload[0].payload.y) },
            ]} />) : null} />
          <Scatter data={data} fill={ACCENT} fillOpacity={0.4} isAnimationActive={false} />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Diverging cobalt (negative) - neutral slate (0) - orange (positive), on the dark surface. */
function divergingColor(v: number | null): string {
  if (v === null) return "#0d0d0f";
  const a = Math.min(Math.abs(v), 1);
  const [r, g, b] = v >= 0 ? [229, 122, 60] : [79, 127, 255];
  const base = [43, 47, 51];
  const mix = (c: number, i: number) => Math.round(base[i] + (c - base[i]) * a);
  return `rgb(${mix(r, 0)}, ${mix(g, 1)}, ${mix(b, 2)})`;
}

export function CorrelationMatrix({ labels, matrix }: { labels: string[]; matrix: (number | null)[][] }) {
  const [hover, setHover] = useState<[number, number] | null>(null);
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-0.5 text-[11px]" aria-label="Correlation matrix">
        <thead>
          <tr>
            <th />
            {labels.map((l, j) => <th key={l} scope="col" className={`h-24 w-11 align-bottom ${hover?.[1] === j ? "text-accent-ink" : "text-sub"}`}>
              <div className="mx-auto w-4 rotate-180 whitespace-nowrap [writing-mode:vertical-rl]">{l}</div></th>)}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, i) => (
            <tr key={labels[i]}>
              <th scope="row" className={`whitespace-nowrap pr-2 text-right ${hover?.[0] === i ? "text-accent-ink" : "text-sub"}`}>{labels[i]}</th>
              {row.map((v, j) => (
                <td key={j} onMouseEnter={() => setHover([i, j])} onMouseLeave={() => setHover(null)}
                  title={`${labels[i]} × ${labels[j]}: ρ = ${v === null ? "n/a" : v.toFixed(2)}`}
                  className={`num h-11 w-11 rounded text-center ${hover && (hover[0] === i && hover[1] === j) ? "ring-2 ring-accent" : ""}`}
                  style={{ background: divergingColor(v), color: v === null ? "#6c757f" : "#d8eaff" }}>
                  {v === null ? "–" : v.toFixed(2)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center gap-2 text-[11px] text-sub">
        <span>−1</span>
        <span className="h-2 w-40 rounded" style={{ background: `linear-gradient(90deg, ${divergingColor(-1)}, ${divergingColor(0)}, ${divergingColor(1)})` }} aria-hidden />
        <span>+1</span>
        <span className="ml-2">Spearman ρ (negative = blue, positive = red)</span>
      </div>
    </div>
  );
}

export function WindRose({ data, unit }: { data: { sector: string; mean: number | null; n: number; frequency_pct: number }[]; unit: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const size = 240, c = size / 2, rMax = c - 26;
  const max = Math.max(...data.map((d) => d.mean ?? 0), 1e-6);
  const step = (2 * Math.PI) / data.length;
  const wedge = (i: number, r: number) => {
    const a0 = i * step - step / 2 - Math.PI / 2 + 0.03, a1 = i * step + step / 2 - Math.PI / 2 - 0.03;
    return `M${c},${c} L${c + r * Math.cos(a0)},${c + r * Math.sin(a0)} A${r},${r} 0 0 1 ${c + r * Math.cos(a1)},${c + r * Math.sin(a1)} Z`;
  };
  const h = hover !== null ? data[hover] : null;
  return (
    <div className="flex flex-col items-center gap-2 sm:flex-row sm:items-start">
      <svg viewBox={`0 0 ${size} ${size}`} className="h-60 w-60" role="img" aria-label="Mean concentration by wind direction">
        {[0.25, 0.5, 0.75, 1].map((f) => <circle key={f} cx={c} cy={c} r={rMax * f} fill="none" stroke={GRID} />)}
        {data.map((d, i) => (
          <path key={d.sector} d={wedge(i, d.mean ? (d.mean / max) * rMax : 0)} fill={ACCENT} fillOpacity={hover === i ? 0.85 : 0.42}
            stroke="#050b14" strokeWidth={1} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
        ))}
        {["N", "E", "S", "W"].map((s, k) => {
          const a = (k * Math.PI) / 2 - Math.PI / 2;
          return <text key={s} x={c + (rMax + 14) * Math.cos(a)} y={c + (rMax + 14) * Math.sin(a) + 4} textAnchor="middle" fontSize="11" fill={INK2}>{s}</text>;
        })}
      </svg>
      <div className="min-h-16 text-[12px] text-sub" aria-live="polite">
        {h ? (
          <>
            <div className=" text-ink">Wind from {h.sector}</div>
            <div>Mean: {fmtNum(h.mean)} {unit}</div>
            <div>{h.n} hours ({fmtNum(h.frequency_pct, 1)} % of non-calm hours)</div>
          </>
        ) : <p className="max-w-48">Wedge length = mean concentration when wind blows from that direction. Hover a wedge for values. Calm hours (&lt; 0.5 m/s) excluded.</p>}
      </div>
    </div>
  );
}

export function Sparkline({ points, color = ACCENT, width = 120, height = 32, delay = 0 }: { points: [string, number | null][]; color?: string; width?: number; height?: number; delay?: number }) {
  const reduce = useReducedMotion();
  const [ref, seen] = useInViewOnce<SVGSVGElement>("0px");
  const vals = points.map((p) => p[1]).filter((v): v is number => v !== null);
  if (vals.length < 2) return null;
  const min = Math.min(...vals), max = Math.max(...vals), w = width, h = height;
  const d = points.map((p, i) => (p[1] === null ? null : `${(i / (points.length - 1)) * w},${h - 2 - ((p[1] - min) / (max - min || 1)) * (h - 4)}`))
    .reduce<string>((acc, pt) => (pt === null ? acc + " " : acc + (acc === "" || acc.endsWith(" ") ? "M" : "L") + pt), "");
  const live = typeof window !== "undefined" && "IntersectionObserver" in window && !reduce;
  return (
    <svg ref={ref} width={w} height={h} aria-hidden className="overflow-visible">
      {live
        ? <motion.path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" initial={{ pathLength: 0, opacity: 0 }}
            animate={seen ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0 }} transition={{ pathLength: { duration: 0.9, ease: EASE_OUT, delay }, opacity: { duration: 0.15, delay } }} />
        : <path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />}
    </svg>
  );
}

export function HBar({ value, max, color }: { value: number; max: number; color: string }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-raised" aria-hidden>
      <div className="h-1.5 rounded-full" style={{ width: `${Math.max(0, Math.min(100, (value / (max || 1)) * 100))}%`, background: color }} />
    </div>
  );
}

/** Several profiles sharing one x category axis (e.g. hour of day) and one y-axis in the same unit. */
export function MultiProfileChart({ series, unit, height = 200, ariaLabel, xLabel = (k: number) => `${String(k).padStart(2, "0")}:00` }: {
  series: { name: string; color: string; data: { key: number; mean: number | null }[] }[]; unit: string; height?: number; ariaLabel: string; xLabel?: (k: number) => string;
}) {
  const keys = [...new Set(series.flatMap((s) => s.data.map((d) => d.key)))].sort((a, b) => a - b);
  const rows = keys.map((k) => Object.fromEntries([["key", k], ...series.map((s) => [s.name, s.data.find((d) => d.key === k)?.mean ?? null])]));
  return (
    <div role="img" aria-label={ariaLabel}>
      <Legend items={series.map((s) => ({ name: s.name, color: s.color }))} />
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="key" tick={tick} stroke={AXIS} tickFormatter={xLabel} interval={2} />
          <YAxis tick={tick} stroke={AXIS} width={44} />
          <Tooltip cursor={{ stroke: CURSOR }} content={({ active, payload, label }) => active && payload?.length ? (
            <TooltipBox title={xLabel(label as number)} rows={payload.map((p) => ({ name: String(p.name), color: String(p.color), value: `${fmtNum(p.value as number)} ${unit}` }))} />) : null} />
          {series.map((s) => <Line key={s.name} dataKey={s.name} stroke={s.color} strokeWidth={2} dot={false} isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Latest value of each pollutant as a share of its primary comparable reference value. */
export function RefBars({ rows, height = 200, ariaLabel }: {
  rows: { name: string; ratio: number; detail: string }[]; height?: number; ariaLabel: string;
}) {
  const max = Math.max(1.2, ...rows.map((r) => r.ratio));
  const data = rows.map((r) => ({ ...r, pct: r.ratio * 100 }));
  return (
    <div role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 0 }} barCategoryGap={6}>
          <CartesianGrid stroke={GRID} horizontal={false} />
          <XAxis type="number" domain={[0, Math.ceil(max * 10) * 10]} tick={tick} stroke={AXIS} tickFormatter={(v: number) => `${v}%`} />
          <YAxis type="category" dataKey="name" tick={{ ...tick, fill: "#c4d4e4" }} stroke={AXIS} width={52} />
          <ReferenceLine x={100} stroke="#ff4d68" strokeOpacity={0.7} strokeDasharray="3 3" label={{ value: "100 %", position: "top", fontSize: 10, fill: "#ff4d68" }} />
          <Tooltip cursor={{ fill: "rgba(122,160,255,0.05)" }} content={({ active, payload }) => active && payload?.length ? (
            <TooltipBox title={String(payload[0].payload.name)} rows={[
              { name: "Share of reference", color: ACCENT, value: `${fmtNum(payload[0].payload.pct, 0)} %` },
              { name: "Basis", color: "transparent", value: String(payload[0].payload.detail) },
            ]} />) : null} />
          <Bar dataKey="pct" radius={[0, 4, 4, 0]} isAnimationActive={false} barSize={12}>
            {data.map((d) => <Cell key={d.name} fill={d.ratio > 1 ? "#ff4d68" : d.ratio > 0.75 ? "#ffb547" : ACCENT} fillOpacity={0.8} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Weekly event counts stacked by category (colours carry meaning and are named in the legend). */
export function WeeklyStack({ rows, keys, height = 200, ariaLabel }: {
  rows: Record<string, number | string>[]; keys: { key: string; name: string; color: string }[]; height?: number; ariaLabel: string;
}) {
  return (
    <div role="img" aria-label={ariaLabel}>
      <Legend items={keys.map((k) => ({ name: k.name, color: k.color }))} />
      <DataReveal signature={`${rows.length}:${String(rows[0]?.label ?? "")}`} direction="y">
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }} barCategoryGap={2}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={tick} stroke={AXIS} minTickGap={24} />
          <YAxis tick={tick} stroke={AXIS} width={28} allowDecimals={false} />
          <Tooltip cursor={{ fill: "rgba(122,160,255,0.06)" }} content={({ active, payload, label }) => active && payload?.length ? (
            <TooltipBox title={`Week of ${label}`} rows={payload.map((p) => ({ name: String(p.name), color: String(p.color), value: String(p.value) }))} />) : null} />
          {keys.map((k, i) => (
            <Bar key={k.key} dataKey={k.key} name={k.name} stackId="a" fill={k.color} fillOpacity={0.85} isAnimationActive={false}
              radius={i === keys.length - 1 ? [3, 3, 0, 0] : undefined} stroke="#0d0d0f" strokeWidth={2} />
          ))}
        </BarChart>
      </ResponsiveContainer>
      </DataReveal>
    </div>
  );
}

const EAQI_RING_LABELS = ["Good", "Fair", "Moderate", "Poor", "Very poor", "Extremely poor"];

/**
 * Concentric EAQI scale (after Cosmos' concentric diagram): six rings, Good at the centre and
 * Extremely poor at the edge. The current band's ring is drawn in its status colour with a node
 * and a white annotation; the others stay as faint concentric-teal strokes.
 *
 * Entrance (first visit only), choreographed as cause and effect (HyperFrames' causal motion):
 * rings draw outward from the centre with shrinking gaps → a short pause → the node travels out
 * to its band → only once it lands does the leader line extend and the label arrive.
 * When live data moves the band later, the node travels from the old ring to the new one.
 */
export function StatusRing({ index, color, label, annotation, size = 260, play = false }: {
  index: number | null; color: string; label: string; annotation?: string; size?: number; play?: boolean;
}) {
  const reduce = useReducedMotion();
  const c = size / 2, step = (size / 2 - 14) / 6;
  const radius = (i: number) => step * (i + 0.5) + 4;
  const angle = (-38 * Math.PI) / 180;
  const cur = index ? Math.min(Math.max(index, 1), 6) - 1 : null;
  const nx = cur === null ? c : c + radius(cur) * Math.cos(angle), ny = cur === null ? c : c + radius(cur) * Math.sin(angle);
  const animateIn = play && !reduce;
  const ringDelay = (i: number) => 0.15 + [0, 0.06, 0.11, 0.15, 0.185, 0.215][i];
  const LAND = 1.05; // rings settle (~0.9 s) + a 0.15 s "dramatic comma" before the payoff
  const fade = (delay: number) => (play ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: reduce ? 0.3 : 0.4, delay: reduce ? 0 : delay } } : {});
  return (
    <figure className="m-0 w-full" style={{ maxWidth: size }}>
    <svg width="100%" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Air-quality band: ${label}${index ? `, EAQI ${index} of 6` : ""}`}>
      {EAQI_RING_LABELS.map((l, i) => (
        <g key={l}>
          <motion.circle cx={c} cy={c} r={radius(i)} fill="none" transform={`rotate(-90 ${c} ${c})`}
            stroke={i === cur ? color : i < (cur ?? -1) ? "#0b7577" : "#085556"} strokeWidth={i === cur ? 1.8 : 1.3}
            strokeDasharray={i === cur || i < (cur ?? -1) ? undefined : "3 4"}
            /* Reached rings draw themselves; dashed rings beyond the band keep their dashes and fade. */
            initial={animateIn ? (i <= (cur ?? -1) ? { pathLength: 0 } : { opacity: 0 }) : false}
            animate={i <= (cur ?? -1) ? { pathLength: 1 } : { opacity: 1 }}
            transition={{ duration: 0.7, ease: EASE_OUT, delay: ringDelay(i) }} />
          <motion.text x={c} y={c - radius(i) + 3.5} textAnchor="middle" fontSize="9" fontFamily="var(--font-mono)"
            fill={i === cur ? color : "#999999"} stroke="#000" strokeWidth={4} paintOrder="stroke" {...fade(ringDelay(i) + 0.3)}>{i + 1}</motion.text>
        </g>
      ))}
      <circle cx={c} cy={c} r={3} fill="#d8eaff" />
      {cur !== null && (
        <>
          <motion.line x1={nx} y1={ny} x2={size - 8} y2={ny} stroke="#d8eaff" strokeOpacity={0.5} strokeWidth={0.8}
            initial={animateIn ? { pathLength: 0 } : false} animate={{ pathLength: 1 }} transition={{ duration: 0.35, ease: EASE_OUT, delay: LAND + 0.5 }} />
          <motion.circle r={4.5} fill={color} stroke="#0d0d0f" strokeWidth={2}
            initial={animateIn ? { cx: c, cy: c, opacity: 0 } : false} animate={{ cx: nx, cy: ny, opacity: 1 }}
            transition={reduce ? { duration: 0 } : { duration: 0.6, ease: EASE_EXPO, delay: animateIn ? LAND : 0, opacity: { duration: 0.1, delay: animateIn ? LAND : 0 } }} />
          <motion.g initial={animateIn ? { opacity: 0, x: 6 } : false} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.4, ease: EASE_OUT, delay: LAND + 0.7 }}>
            <text x={size - 8} y={ny - 6} textAnchor="end" fontSize="9" letterSpacing="1.6" fontFamily="var(--font-mono)" fill="#ffffff">{label.toUpperCase()}</text>
            {annotation && <text x={size - 8} y={ny + 13} textAnchor="end" fontSize="8.5" letterSpacing="1.4" fontFamily="var(--font-mono)" fill="#999999">{annotation.toUpperCase()}</text>}
          </motion.g>
        </>
      )}
      {cur === null && <text x={c} y={c + 18} textAnchor="middle" fontSize="9" letterSpacing="1.6" fontFamily="var(--font-mono)" fill="#999999">NO INDEX</text>}
    </svg>
    <motion.figcaption className="mt-2 text-center font-mono text-[9.5px] uppercase tracking-[0.16em] text-muted" {...fade(LAND + 0.8)}>European AQI · 1 good at the centre → 6 extremely poor at the edge</motion.figcaption>
    </figure>
  );
}
