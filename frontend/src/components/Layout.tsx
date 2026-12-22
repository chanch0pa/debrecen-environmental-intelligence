import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useApp } from "../hooks/AppContext";
import { useApi } from "../hooks/useApi";
import { apiPost } from "../services/api";
import type { SourceInfo } from "../types/api";
import { fmtDateTime, fmtTime, relativeFromNow } from "../utils/format";
import { STATUS } from "../utils/domain";
import { setMotion, useReduced } from "../utils/motionPref";
import { Popover, Roll } from "./ui";
import { EASE_OUT, ScrollProgress, staggerDelay, useNow, usePixelBurst } from "./motion";

export const NAV: { to: string; label: string; hint: string; also?: string[] }[] = [
  { to: "/", label: "Overview", hint: "How is the air right now?" },
  { to: "/map", label: "Map", hint: "Where are the stations and what do they read?" },
  { to: "/stations", label: "Stations", hint: "What does each station measure?", also: ["/compare"] },
  { to: "/history", label: "Trends", hint: "How have concentrations changed over time?" },
  { to: "/weather", label: "Weather", hint: "How does weather relate to pollution?" },
  { to: "/anomalies", label: "Anomalies", hint: "Which readings were unusual, and why?" },
  { to: "/quality", label: "Data quality", hint: "Can the measurements be trusted?" },
  { to: "/reports", label: "Reports", hint: "Export a period as PDF or CSV" },
  { to: "/sources", label: "Sources", hint: "Where does the data come from?" },
];

const isActive = (n: (typeof NAV)[number], path: string) =>
  n.to === "/" ? path === "/" : path.startsWith(n.to) || (n.also ?? []).some((a) => path.startsWith(a));

export function Icon({ d, className = "h-[19px] w-[19px]" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** Pixel mark: a puff of air drawn on a 9×6 grid (after the pixel heart in the reference). */
const MARK = ["...XX....", "..XXXX.X.", ".XXXXXXXX", "XXXXXXXXX", "XXXXXXXXX", ".XXXXXXX."];
export function PixelMark({ cell = 3, color = "#ededed" }: { cell?: number; color?: string }) {
  return (
    <svg width={9 * cell} height={6 * cell} viewBox="0 0 9 6" shapeRendering="crispEdges" className="overflow-visible" aria-hidden>
      {MARK.flatMap((row, y) => [...row].map((c, x) => (c === "X" ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={color} style={{ "--i": x } as React.CSSProperties} /> : null)))}
    </svg>
  );
}

function Wordmark() {
  return (
    <Link to="/" className="wordmark flex shrink-0 items-center gap-3" aria-label="Debrecen Environmental Intelligence home">
      <PixelMark />
      <span className="text-[12px] leading-[1.15] text-white">
        <span className="block">Debrecen Environmental</span>
        <span className="block">Intelligence</span>
      </span>
    </Link>
  );
}

/** Uppercase text links, right-aligned (reference: "SERVICES  ABOUT  CONTACT"). */
function NavLinks({ onNavigate, vertical = false }: { onNavigate?: () => void; vertical?: boolean }) {
  const loc = useLocation();
  const reduce = useReduced();
  return (
    <nav aria-label="Main" className={vertical ? "flex flex-col" : "flex items-center gap-5 2xl:gap-6"}>
      {NAV.map((n, i) => {
        const active = isActive(n, loc.pathname);
        const link = (
          <NavLink key={n.to} to={n.to} end={n.to === "/"} onClick={onNavigate} title={vertical ? undefined : n.hint}
            aria-current={active ? "page" : undefined}
            className={`group whitespace-nowrap ${vertical ? "dots-top block py-4" : "py-1"} ${active ? "text-white" : "text-sub hover:text-white"}`}>
            <span className={vertical ? "pixel block text-[22px]" : "relative block text-[11px] uppercase tracking-[0.06em]"}>
              {n.label}
              {/* The underline slides to the page you open */}
              {!vertical && active && <motion.span layoutId="nav-underline" className="absolute -bottom-[6px] left-0 right-0 h-px bg-white"
                transition={reduce ? { duration: 0 } : { type: "spring", bounce: 0.2, duration: 0.5 }} />}
            </span>
            {vertical && <span className="mt-1 block text-[13px] text-muted">{n.hint}</span>}
          </NavLink>
        );
        // Drawer links arrive one after another as the panel slides in.
        return vertical ? (
          <motion.div key={n.to} initial={reduce ? { opacity: 0 } : { opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.4, ease: EASE_OUT, delay: 0.08 + staggerDelay(i) }}>{link}</motion.div>
        ) : link;
      })}
    </nav>
  );
}

/** One status control: a "● LIVE" readout that opens system, pipeline, source and error details. */
function SystemStatus({ sources }: { sources: SourceInfo[] }) {
  const { status, statusError } = useApp();
  const reduce = useReduced();
  const running = !!status?.sync.running;
  const lastSync = status?.sync.finished_at && !status.sync.last_error ? status.sync.finished_at : null;
  const items: { color: string; title: string; detail: string }[] = [];
  if (status?.sync.last_error) items.push({ color: STATUS.crit, title: "Last synchronisation failed", detail: status.sync.last_error });
  for (const s of sources) {
    if (s.status !== "available") {
      items.push({ color: s.status === "degraded" ? STATUS.warn : STATUS.crit, title: `${s.name}: ${s.status}`, detail: s.message ?? `Last success ${relativeFromNow(s.last_success)}` });
    }
  }
  const state = statusError ? { label: "Offline", color: STATUS.crit }
    : !status ? { label: "Connecting", color: STATUS.none }
    : running ? { label: "Syncing", color: STATUS.info }
    : items.length ? { label: "Attention", color: STATUS.warn }
    : { label: "Live", color: STATUS.ok };
  const pipeline = !status ? "—" : running ? status.sync.phase : status.sync.last_error ? "Degraded" : status.auto_sync ? "Automatic synchronisation active" : "Manual synchronisation";
  // A ring pings once when a newer sync result arrives (fresh data), never on a loop.
  const seenSync = useRef<string | null>(null);
  const [ping, setPing] = useState(0);
  useEffect(() => {
    if (!lastSync) return;
    if (seenSync.current && seenSync.current !== lastSync) setPing((p) => p + 1);
    seenSync.current = lastSync;
  }, [lastSync]);
  const now = useNow(30_000);
  const nextSync = status?.auto_sync && lastSync && !running ? new Date(lastSync).getTime() + status.sync_interval_minutes * 60_000 : null;
  const nextIn = nextSync ? Math.max(0, Math.round((nextSync - now) / 60_000)) : null;
  return (
    <Popover label={`System notifications (${items.length})`} width={340}
      trigger={
        <span className="inline-flex h-9 items-center gap-2 whitespace-nowrap px-1 hover:text-white">
          <span className="relative inline-flex" style={{ color: state.color }} aria-hidden>
            <span className={`status-dot ${running ? "pulse" : ""}`} />
            {ping > 0 && <span key={ping} className="ping" />}
          </span>
          <span className="relative inline-flex overflow-hidden text-[11px] uppercase tracking-[0.06em] text-ink">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span key={state.label} initial={reduce ? { opacity: 0 } : { y: "100%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={reduce ? { opacity: 0 } : { y: "-100%", opacity: 0 }}
                transition={{ duration: 0.3, ease: EASE_OUT }}>{state.label}</motion.span>
            </AnimatePresence>
          </span>
          {lastSync && <span className="num hidden whitespace-nowrap text-[11.5px] text-sub 2xl:inline">{fmtTime(lastSync)}</span>}
          {items.length > 0 && <span className="num border border-warn/60 px-1 text-[10px] text-warn">{items.length}</span>}
        </span>
      }>
      <div className="label-caps mb-2">System status</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12.5px]">
        <dt className="text-muted">API</dt><dd className="text-ink">{statusError ? `Unreachable: ${statusError}` : status ? "Operational" : "Connecting…"}</dd>
        <dt className="text-muted">Pipeline</dt><dd className="text-ink">{pipeline}</dd>
        <dt className="text-muted">Last sync</dt><dd className="text-ink">{lastSync ? `${fmtDateTime(lastSync)} · ${relativeFromNow(lastSync)}` : status?.sync.last_error ? "Failed" : "—"}</dd>
        {nextIn !== null && <><dt className="text-muted">Next sync</dt><dd className="text-ink">{nextIn === 0 ? "due now" : `in ${nextIn} min`}</dd></>}
      </dl>
      <div className="label-caps mb-2 mt-4 border-t border-line pt-3">System notifications</div>
      {items.length === 0 ? (
        <p className="text-[12.5px] text-sub">All data sources responded at the last synchronisation.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((i) => (
            <li key={i.title} className="flex gap-2">
              <span className="status-dot mt-1.5" style={{ color: i.color }} aria-hidden />
              <div><div className="text-ink">{i.title}</div><div className="text-[11.5px] text-muted">{i.detail}</div></div>
            </li>
          ))}
        </ul>
      )}
      {sources.length > 0 && (
        <>
          <div className="label-caps mb-2 mt-4 border-t border-line pt-3">Data sources</div>
          <ul className="space-y-1.5">
            {sources.map((s) => (
              <li key={s.source} className="flex items-center gap-2 text-[12px]">
                <span className="status-dot !h-[6px] !w-[6px]" style={{ color: s.status === "available" ? STATUS.ok : s.status === "degraded" ? STATUS.warn : STATUS.crit }} aria-hidden />
                <span className="min-w-0 flex-1 truncate text-ink-2">{s.name}</span>
                <span className="num text-[10.5px] text-muted">{s.last_success ? relativeFromNow(s.last_success) : s.status}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Link to="/sources" className="mt-4 inline-block text-[12.5px] text-accent-ink hover:underline">All source details →</Link>
    </Popover>
  );
}

/** Animations on/off. Starts from the system setting; the choice is remembered in this browser. */
function MotionSwitch() {
  const on = !useReduced();
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => setMotion(!on)}
      className="group pressable inline-flex cursor-pointer items-center gap-2 text-[11px] uppercase tracking-[0.06em] text-sub hover:text-white">
      Animations
      <span aria-hidden className={`flex h-4 w-7 items-center border p-[2px] transition-colors ${on ? "justify-end border-white bg-white" : "justify-start border-white/45 group-hover:border-white"}`}>
        <motion.span layout className={`h-[10px] w-[10px] ${on ? "bg-black" : "bg-white/70"}`} transition={{ type: "spring", bounce: 0.25, duration: 0.4 }} />
      </span>
      <span aria-hidden className="w-6 text-ink">{on ? "On" : "Off"}</span>
    </button>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { status, statusError, statusKnown, reloadStatus, reloadCatalog } = useApp();
  const [msg, setMsg] = useState<string | null>(null);
  const sources = useApi<{ sources: SourceInfo[] }>(statusKnown && !statusError ? "/api/sources" : null, { limit: 1, v: status?.last_analysis?.finished_at ?? "" });
  const running = !!status?.sync.running;
  const sync = async () => {
    setMsg(null);
    try {
      await apiPost("/api/system/sync");
      setMsg("Synchronisation started");
      reloadStatus();
      setTimeout(reloadCatalog, 2000);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  return (
    <header className="topbar sticky top-0 z-[600]">
      <div className="mx-auto flex h-[72px] max-w-[1600px] items-center gap-6 px-5 sm:px-8">
        <Wordmark />
        <div className="ml-auto hidden min-w-0 xl:block"><NavLinks /></div>
        <div className="ml-auto flex items-center gap-4 xl:ml-6">
          {msg && <span role="status" className="hidden text-[12px] text-sub 2xl:inline">{msg}</span>}
          <SystemStatus sources={sources.data?.sources ?? []} />
          {status?.auto_sync && (
            <button type="button" onClick={sync} disabled={running} title="Fetch new data from all sources now"
              className="pill shrink-0 !h-9 !px-3">
              <span className="inline-flex max-sm:sr-only"><Roll>{running ? "Syncing…" : "Sync now"}</Roll></span><span aria-hidden className={running ? "animate-spin" : "arrow"}>↻</span>
            </button>
          )}
          {/* Reference: "MENU ≡" */}
          <button type="button" className="group pressable flex cursor-pointer items-center gap-3 text-[12px] uppercase tracking-[0.06em] text-ink hover:text-white xl:hidden" aria-label="Open navigation" onClick={onMenu}>
            <span className="max-sm:hidden">Menu</span>
            <svg width="26" height="16" viewBox="0 0 26 16" fill="currentColor" aria-hidden><rect width="26" height="2" /><rect x="8" y="7" width="18" height="2" className="origin-right transition-transform duration-300 [transform-box:fill-box] [transition-timing-function:var(--ease-out)] group-hover:scale-x-[1.45]" /><rect y="14" width="26" height="2" /></svg>
          </button>
        </div>
      </div>
      <ScrollProgress />
    </header>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { status } = useApp();
  const [menu, setMenu] = useState(false);
  const loc = useLocation();
  const reduce = useReduced();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  usePixelBurst();
  const wide = loc.pathname === "/map";
  return (
    <MotionConfig reducedMotion={reduce ? "always" : "never"}>
    <div className="min-h-screen">
      <AnimatePresence>
        {menu && (
          <>
            <motion.div key="scrim" className="fixed inset-0 z-[800] bg-black/70 xl:hidden" onClick={() => setMenu(false)}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
            <motion.aside key="drawer" className="fixed inset-y-0 right-0 z-[900] flex w-[min(380px,100vw)] flex-col gap-6 overflow-y-auto border-l border-line bg-black px-6 py-6 xl:hidden"
              initial={reduce ? { opacity: 0 } : { x: 400 }} animate={reduce ? { opacity: 1 } : { x: 0 }} exit={reduce ? { opacity: 0 } : { x: 400 }}
              transition={{ type: "spring", bounce: 0, duration: 0.35 }} aria-label="Navigation menu" role="dialog">
              <div className="flex items-center justify-between">
                <Wordmark />
                <button type="button" aria-label="Close navigation" onClick={() => setMenu(false)} className="pressable text-[12px] uppercase tracking-[0.06em] text-ink hover:text-white">
                  Close ✕
                </button>
              </div>
              <NavLinks vertical onNavigate={() => setMenu(false)} />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <TopBar onMenu={() => setMenu(true)} />
      {status?.demo_mode && (
        <div role="alert" className="border-b border-warn/40 px-4 py-2.5 text-center text-[13px] text-warn sm:px-6">
          Demonstration mode: all values shown are synthetic, generated by code. They are not measurements and do not describe conditions in Debrecen.
        </div>
      )}
      {status && !status.sync.initial_import_done && status.observations === 0 && (
        <div role="status" className="flex items-center justify-center gap-2 border-b border-line px-4 py-2.5 text-[13px] text-ink-2 sm:px-6">
          <span className="status-dot pulse text-ink" aria-hidden />
          Initial data import in progress: {status.sync.phase}. Pages fill in automatically when it finishes (usually 1–3 minutes).
        </div>
      )}
      {/* Pages cross over with a short fade; their own blocks do the moving. Keyed on the motion switch so turning it on replays the page. */}
      <motion.main key={`${loc.pathname}|${reduce}`} className={`mx-auto px-5 sm:px-8 ${wide ? "max-w-none py-4" : "max-w-[1600px] py-6 lg:py-8"}`}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}>
        {children}
      </motion.main>
      {/* Reference footer: underlined links · centred credit · links */}
      <footer className="mt-16">
        <div className="dots-x" />
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-8 gap-y-4 px-5 py-8 sm:px-8">
          <nav aria-label="Footer" className="flex gap-6">
            <Link to="/" className="link-caps">Overview</Link>
            <Link to="/map" className="link-caps">Map</Link>
            <Link to="/sources" className="link-caps">Sources</Link>
          </nav>
          <span className="text-[11px] uppercase tracking-[0.06em] text-muted">Data: EEA · HungaroMet OLM · Open-Meteo · CAMS</span>
          <nav aria-label="Project" className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <MotionSwitch />
            <a href="https://github.com/chanch0pa/debrecen-environmental-intelligence" className="link-caps" target="_blank" rel="noreferrer">Source code</a>
            <a href="https://github.com/chanch0pa/debrecen-environmental-intelligence/blob/main/LICENSE" className="link-caps" target="_blank" rel="noreferrer">MIT licence</a>
          </nav>
        </div>
      </footer>
    </div>
    </MotionConfig>
  );
}
