import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useApp } from "../hooks/AppContext";
import { useApi } from "../hooks/useApi";
import { apiPost } from "../services/api";
import type { SourceInfo } from "../types/api";
import { fmtDateTime, fmtTime, relativeFromNow } from "../utils/format";
import { STATUS } from "../utils/domain";
import { Popover } from "./ui";
import { useNow } from "./motion";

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

/** Concentric mark: white rings with the cobalt station node. */
function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <circle cx="20" cy="20" r="18" fill="none" stroke="#d8eaff" strokeWidth="1.2" />
      <circle cx="20" cy="20" r="12" fill="none" stroke="#d8eaff" strokeOpacity="0.5" strokeWidth="1" />
      <circle cx="20" cy="20" r="6" fill="none" stroke="#d8eaff" strokeOpacity="0.3" strokeWidth="1" strokeDasharray="2 2" />
      <circle cx="28.5" cy="11.5" r="3" fill="#1f58f2" />
    </svg>
  );
}

function Wordmark() {
  return (
    <Link to="/" className="flex shrink-0 items-center gap-2.5" aria-label="Debrecen Environmental Intelligence home">
      <Logo />
      <span className="leading-none">
        <span className="block text-[15px] tracking-[0.02em] text-white">Debrecen</span>
        <span className="mt-1 hidden font-mono text-[8.5px] uppercase tracking-[0.22em] text-sub sm:block">Environmental intelligence</span>
      </span>
    </Link>
  );
}

/** Mono links; the current page carries Atlantic's orange marker dot. */
function NavLinks({ onNavigate, vertical = false }: { onNavigate?: () => void; vertical?: boolean }) {
  const loc = useLocation();
  const reduce = useReducedMotion();
  return (
    <nav aria-label="Main" className={vertical ? "flex flex-col" : "flex items-center gap-0.5 2xl:gap-1"}>
      {NAV.map((n) => {
        const active = isActive(n, loc.pathname);
        return (
          <NavLink key={n.to} to={n.to} end={n.to === "/"} onClick={onNavigate} title={vertical ? undefined : n.hint}
            aria-current={active ? "page" : undefined}
            className={`pressable group relative flex items-center gap-1.5 whitespace-nowrap rounded-full ${vertical ? "px-2 py-3" : "px-2 py-1.5 2xl:px-2.5"} ${active ? "text-white" : "text-sub hover:text-ink"}`}>
            <span aria-hidden className="relative h-[5px] w-[5px] shrink-0">
              {active && <motion.span layoutId={vertical ? "nav-dot-v" : "nav-dot"} className="absolute inset-0 rounded-full bg-action"
                transition={reduce ? { duration: 0 } : { type: "spring", bounce: 0, duration: 0.35 }} />}
            </span>
            <span className="min-w-0">
              <span className={`block font-mono uppercase ${vertical ? "text-[12px] tracking-[0.16em]" : "text-[10.5px] tracking-[0.1em] 2xl:tracking-[0.14em]"}`}>{n.label}</span>
              {vertical && <span className="mt-0.5 block text-[12.5px] normal-case tracking-[0.01em] text-muted">{n.hint}</span>}
            </span>
          </NavLink>
        );
      })}
    </nav>
  );
}

/** One status control: a mint "Live" readout that opens system, pipeline, source and error details. */
function SystemStatus({ sources }: { sources: SourceInfo[] }) {
  const { status, statusError } = useApp();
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
        <span className="inline-flex h-[34px] items-center gap-2 whitespace-nowrap rounded-full border border-line px-3 hover:border-line-strong">
          <span className="relative inline-flex" style={{ color: state.color }} aria-hidden>
            <span className={`status-dot ${running ? "pulse" : ""}`} />
            {ping > 0 && <span key={ping} className="ping" />}
          </span>
          <span className="font-mono text-[10.5px] uppercase tracking-[0.14em]" style={{ color: state.color }}>{state.label}</span>
          {lastSync && <span className="num hidden whitespace-nowrap text-[11.5px] text-sub 2xl:inline">{fmtTime(lastSync)}</span>}
          {items.length > 0 && <span className="num rounded-full border border-warn/60 px-1.5 text-[10px] text-warn">{items.length}</span>}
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
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-3 px-4 sm:gap-4 sm:px-6">
        <button type="button" className="pressable -ml-1 rounded-full p-1.5 text-ink-2 hover:text-white xl:hidden" aria-label="Open navigation" onClick={onMenu}>
          <Icon d="M4 8h16M4 16h16" />
        </button>
        <Wordmark />
        <div className="ml-2 hidden min-w-0 xl:block 2xl:ml-4"><NavLinks /></div>
        <div className="ml-auto flex items-center gap-2">
          {msg && <span role="status" className="hidden text-[12px] text-sub 2xl:inline">{msg}</span>}
          <SystemStatus sources={sources.data?.sources ?? []} />
          {status?.auto_sync && (
            <button type="button" onClick={sync} disabled={running} title="Fetch new data from all sources now"
              className="pressable pill pill-action shrink-0 whitespace-nowrap !h-[34px] !px-2.5 disabled:cursor-not-allowed disabled:opacity-60 sm:!px-4">
              <Icon d="M4 12a8 8 0 0114-5.3L20 9M20 4v5h-5M20 12a8 8 0 01-14 5.3L4 15m0 5v-5h5" className={`h-3.5 w-3.5 ${running ? "animate-spin" : ""}`} />
              <span className="max-sm:sr-only">{running ? "Syncing…" : "Sync now"}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { status } = useApp();
  const [menu, setMenu] = useState(false);
  const loc = useLocation();
  const reduce = useReducedMotion();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  const wide = loc.pathname === "/map";
  return (
    <div className="min-h-screen">
      <AnimatePresence>
        {menu && (
          <>
            <motion.div key="scrim" className="fixed inset-0 z-[800] bg-black/70 xl:hidden" onClick={() => setMenu(false)}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
            <motion.aside key="drawer" className="fixed inset-y-0 left-0 z-[900] flex w-[300px] flex-col gap-6 overflow-y-auto border-r border-line bg-bg-2 px-4 py-5 xl:hidden"
              initial={reduce ? { opacity: 0 } : { x: -320 }} animate={reduce ? { opacity: 1 } : { x: 0 }} exit={reduce ? { opacity: 0 } : { x: -320 }}
              transition={{ type: "spring", bounce: 0, duration: 0.35 }} aria-label="Navigation menu" role="dialog">
              <div className="flex items-center justify-between">
                <Wordmark />
                <button type="button" aria-label="Close navigation" onClick={() => setMenu(false)} className="pressable rounded-full p-1.5 text-sub hover:text-white">
                  <Icon d="M6 6l12 12M18 6L6 18" />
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
          <span className="status-dot pulse text-accent-ink" aria-hidden />
          Initial data import in progress: {status.sync.phase}. Pages fill in automatically when it finishes (usually 1–3 minutes).
        </div>
      )}
      <motion.main key={loc.pathname} className={`mx-auto px-4 sm:px-6 ${wide ? "max-w-none py-4" : "max-w-[1600px] py-6 lg:py-8"}`}
        initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}>
        {children}
      </motion.main>
      <footer className="mt-10 border-t border-line">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-6 text-[12px] text-muted sm:px-6">
          <span>Measurements: EEA / HungaroMet OLM · Weather: Open-Meteo (ERA5) · Model reference: CAMS</span>
          <Link to="/sources" className="hover:text-ink">Sources &amp; methodology →</Link>
        </div>
      </footer>
    </div>
  );
}
