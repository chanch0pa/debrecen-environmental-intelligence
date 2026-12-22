import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useReduced } from "../utils/motionPref";
import { CountText, EASE_OUT, Reveal, ScrambleText, useInViewOnce, useLive } from "./motion";

/** Primary surface: a black block drawn with a hairline, square corners. */
export function Card({ title, subtitle, actions, children, className = "", bodyClass = "", eyebrow, collapsible = false, defaultOpen = true }: {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; eyebrow?: string;
  /** Secondary analyses can start collapsed; their content mounts only when expanded. */
  collapsible?: boolean; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const shown = !collapsible || open;
  return (
    <Reveal as="section" className={`panel ${className}`}>
      {(title || actions) && (
        <header className={`flex flex-wrap items-start justify-between gap-2 px-5 pt-4 ${shown ? "pb-2" : "pb-4"}`}>
          <div className="min-w-0">
            {eyebrow && <div className="label-caps mb-1">{eyebrow}</div>}
            {title && (collapsible ? (
              <h2 className="text-[13px] uppercase tracking-[0.06em]">
                <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)} className="pressable group inline-flex items-center gap-3 text-left uppercase hover:text-white">
                  <span aria-hidden className="inline-flex h-5 w-5 items-center justify-center border border-line-strong text-[12px] text-sub group-hover:border-white">
                    {/* The plus loses its upright: + becomes − */}
                    <svg viewBox="0 0 9 9" className="h-[9px] w-[9px]" fill="currentColor"><rect y="4" width="9" height="1" /><motion.rect x="4" width="1" height="9" initial={false} animate={{ scaleY: open ? 0 : 1 }} transition={{ duration: 0.24, ease: EASE_OUT }} /></svg>
                  </span>{title}
                </button>
              </h2>
            ) : <h2 className="text-[13px] uppercase tracking-[0.06em]">{title}</h2>)}
            {subtitle && <p className={`mt-1 text-[12px] text-sub ${collapsible ? "pl-[32px]" : ""}`}>{subtitle}</p>}
          </div>
          {actions && shown && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {collapsible ? (
        <AnimatePresence initial={false}>
          {open && (
            <motion.div key="body" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.34, ease: EASE_OUT }} style={{ overflow: "hidden" }}>
              <div id={bodyId} className={`px-5 pb-5 pt-1 ${bodyClass}`}>{children}</div>
            </motion.div>
          )}
        </AnimatePresence>
      ) : <div id={bodyId} className={`px-5 pb-5 ${title || actions ? "pt-1" : "pt-5"} ${bodyClass}`}>{children}</div>}
    </Reveal>
  );
}

/** Page opener: a pixel-type title and the question the page answers (reference: "DEVELOPING BETTER SOFTWARE"). */
export function PageHeader({ title, description, children }: { title: string; highlight?: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-6 pt-4">
      <div className="max-w-3xl">
        <h1 className="pixel text-[30px] sm:text-[40px]"><ScrambleText text={title} duration={650} /></h1>
        {description && <Reveal delay={0.25}><p className="mt-4 max-w-[600px] text-[14px] leading-relaxed text-sub">{description}</p></Reveal>}
      </div>
      {children && <div className="flex flex-wrap items-end gap-2">{children}</div>}
    </div>
  );
}

/** A compact control strip that sits above a workspace. */
export function Loading({ label = "Loading data…", height = 160 }: { label?: string; height?: number }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center justify-center gap-3 text-[12px] text-sub" style={{ minHeight: height }}>
      <span className="grid grid-cols-3 gap-[3px]" aria-hidden>
        {[0, 1, 2, 5, 8, 7, 6, 3].map((k, i) => (
          <span key={k} className="h-[5px] w-[5px] animate-pulse bg-ink" style={{ gridArea: `${Math.floor(k / 3) + 1} / ${(k % 3) + 1}`, animationDelay: `${i * 110}ms`, animationDuration: "0.9s" }} />
        ))}
      </span>
      <span className="label-caps">{label}</span>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2 border border-crit/50 p-4 text-[13px] text-ink-2">
      <p><span className=" text-crit">Could not load data.</span> {message}</p>
      {onRetry && <Button variant="secondary" onClick={onRetry}>Retry</Button>}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center border border-dashed border-line px-4 py-8 text-center">
      <p className="text-[13px] text-ink-2">{title}</p>
      {children && <div className="mt-1 max-w-md text-[12px] text-muted">{children}</div>}
    </div>
  );
}

export function Button({ children, onClick, variant = "primary", disabled, type = "button", title, ariaLabel, size = "md" }: {
  children: ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "ghost"; disabled?: boolean; type?: "button" | "submit"; title?: string; ariaLabel?: string; size?: "sm" | "md";
}) {
  const cls = {
    primary: "pill",
    secondary: "pill pill-quiet",
    ghost: "pressable cursor-pointer inline-flex items-center uppercase tracking-[0.06em] text-sub hover:text-white",
  }[variant];
  return (
    <button type={type} title={title} aria-label={ariaLabel} disabled={disabled} onClick={onClick}
      className={`${cls} ${size === "sm" ? "pill-sm" : "pill-md"} ${variant === "ghost" ? "h-9 text-[12px]" : ""}`}>
      {typeof children === "string" && variant !== "ghost" ? <Roll>{children}</Roll> : children}
    </button>
  );
}

/** Label that rolls up to a second copy of itself when its button is hovered or focused. */
export function Roll({ children }: { children: string }) {
  return <span className="roll" data-text={children}><span>{children}</span></span>;
}

/** Classes for router links that should look like a primary button or a text link. */
export const linkButtonCls = "pill";
/** Trailing ↗ on outlined buttons, as in the reference. */
export const Arrow = () => <span aria-hidden className="arrow text-[14px] leading-none">↗</span>;
export const textLinkCls = "link-caps";

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="label-caps flex h-4 items-center !text-[10px]">{label}{hint && <InfoTip text={hint} />}</span>
      {children}
    </label>
  );
}

export function Select<T extends string>({ value, onChange, options, label, hint, ariaLabel }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string; disabled?: boolean }[]; label?: string; hint?: string; ariaLabel?: string;
}) {
  const sel = (
    <select aria-label={ariaLabel ?? label} className="control pr-7" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
    </select>
  );
  return label ? <Field label={label} hint={hint}>{sel}</Field> : sel;
}

export function DateInput({ label, value, onChange, min, max }: { label: string; value: string; onChange: (v: string) => void; min?: string; max?: string }) {
  return (
    <Field label={label}>
      <input type="date" aria-label={label} className="control num" value={value} min={min} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </Field>
  );
}

export function Segmented<T extends string>({ value, onChange, options, ariaLabel, size = "md" }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string; disabled?: boolean }[]; ariaLabel: string; size?: "sm" | "md";
}) {
  const group = useId();
  const reduce = useReduced();
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={`inline-flex max-w-full border border-white/25 ${size === "sm" ? "h-7" : "h-9"}`}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`pressable relative flex-1 cursor-pointer whitespace-nowrap disabled:cursor-not-allowed disabled:text-muted/60 ${size === "sm" ? "px-2.5 text-[11.5px]" : "px-3.5 text-[12.5px]"} ${value === o.value ? "text-black" : "text-sub hover:text-ink"}`}>
          {value === o.value && (
            <motion.span layoutId={`seg-${group}`} aria-hidden className="absolute inset-0 bg-[#ededed]"
              transition={reduce ? { duration: 0 } : { type: "spring", bounce: 0.2, duration: 0.45 }} />
          )}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Small "i" button with an accessible tooltip (hover, focus or tap). */
export function InfoTip({ text, children, label = "More information", align = "center" }: { text?: string; children?: ReactNode; label?: string; align?: "center" | "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const reduce = useReduced();
  const pos = align === "left" ? "left-0" : align === "right" ? "right-0" : "left-1/2 -translate-x-1/2";
  return (
    <span className="relative ml-1 inline-flex align-middle normal-case tracking-normal">
      <button type="button" aria-label={label} aria-describedby={open ? id : undefined}
        onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-4 w-4 cursor-help items-center justify-center border border-line-strong text-[9.5px] text-sub transition-colors hover:border-white hover:bg-white hover:text-black">i</button>
      <AnimatePresence>
        {open && (
          <span className={`absolute top-5 z-[1000] ${pos}`}>
            <motion.span id={id} role="tooltip" initial={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16, ease: EASE_OUT }}
              className="glass-float block w-64 px-3 py-2 text-left text-[11.5px] leading-snug text-ink-2">
              {text}{children}
            </motion.span>
          </span>
        )}
      </AnimatePresence>
    </span>
  );
}

/** A popover anchored to its trigger; closes on outside click or Escape. */
export function Popover({ trigger, children, label, align = "right", width = 300 }: { trigger: ReactNode; children: ReactNode; label: string; align?: "left" | "right"; width?: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const reduce = useReduced();
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  return (
    <span ref={ref} className="relative inline-flex">
      <button type="button" aria-label={label} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}
        className="pressable inline-flex cursor-pointer items-center text-sub hover:text-white">{trigger}</button>
      <AnimatePresence>
        {open && (
          <motion.div id={id} role="dialog" aria-label={label} style={{ width, transformOrigin: align === "right" ? "top right" : "top left" }}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98 }} transition={{ duration: 0.2, ease: EASE_OUT }}
            className={`glass-float absolute top-8 z-[1000] p-4 text-left text-[12px] text-ink-2 ${align === "right" ? "right-0" : "left-0"}`}>
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </span>
  );
}

/** Small uppercase tag, outlined in the colour of its meaning. */
export function Tag({ children, color, className = "" }: { children: ReactNode; color?: string; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap border px-1.5 py-px text-[10px] uppercase tracking-[0.06em] ${color ? "" : "border-white/30 text-sub"} ${className}`}
      style={color ? { color, borderColor: `${color}77` } : undefined}>
      {color && <span className="status-dot !h-[5px] !w-[5px]" aria-hidden />}
      {children}
    </span>
  );
}

export function StatTile({ label, value, unit, hint, tone }: { label: string; value: ReactNode; unit?: string; hint?: ReactNode; tone?: string }) {
  return (
    <div className="inset px-3 py-2.5">
      <div className="label-caps !text-[10px]">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className={`pixel num text-[20px] ${tone ?? "text-white"}`}>{typeof value === "string" ? <CountText text={value} /> : value}</span>
        {unit && <span className="text-[11px] text-muted">{unit}</span>}
      </div>
      {hint && <div className="mt-0.5 text-[11px] text-muted">{hint}</div>}
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "neutral"; children: ReactNode }) {
  const cls = {
    info: "border-accent/50 text-ink-2",
    warn: "border-warn/45 text-ink-2",
    neutral: "border-line text-sub",
  }[tone];
  return <div className={`rounded-xl border px-3 py-2 text-[12px] leading-relaxed ${cls}`}>{children}</div>;
}

/** Thin labelled meter: a value as a share of a maximum. */
export function Meter({ value, max = 100, color = "var(--color-series-1)", label, valueLabel }: { value: number | null; max?: number; color?: string; label?: ReactNode; valueLabel?: ReactNode }) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  const live = useLive();
  const [ref, seen] = useInViewOnce<HTMLDivElement>("0px");
  return (
    <div className="text-[12px]">
      {(label || valueLabel) && (
        <div className="mb-1 flex items-baseline justify-between gap-2"><span className="text-ink-2">{label}</span><span className="num text-[11.5px] text-sub">{valueLabel}</span></div>
      )}
      <div ref={ref} className="h-1 w-full overflow-hidden bg-raised-2" aria-hidden>
        <div className="h-full w-full origin-left transition-transform duration-1000 [transition-timing-function:var(--ease-out)]" style={{ transform: `scaleX(${live && !seen ? 0 : pct / 100})`, background: color }} />
      </div>
    </div>
  );
}

export function Pagination({ total, limit, offset, onChange }: { total: number; limit: number; offset: number; onChange: (o: number) => void }) {
  if (total <= limit) return <p className="text-[12px] text-muted">{total} item(s)</p>;
  return (
    <div className="flex items-center gap-2 text-[12px] text-sub">
      <Button variant="secondary" size="sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>Previous</Button>
      <span className="num">{offset + 1}–{Math.min(offset + limit, total)} of {total}</span>
      <Button variant="secondary" size="sm" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>Next</Button>
    </div>
  );
}

/** Shown where a page needs measurement series but none exist (yet). */
export function NoSeriesState({ loading }: { loading: boolean }) {
  if (loading) return <Loading />;
  return (
    <EmptyState title="No measurement series available yet">
      Measurements appear after the first data synchronisation has finished. Its progress is shown in the status bar; source status is listed under Sources.
    </EmptyState>
  );
}
