import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { EASE_OUT, usePlayOnce } from "./motion";

/** Primary surface: a carbon panel drawn with a hairline. `hud` marks a focal panel with cobalt corner dots. */
export function Card({ title, subtitle, actions, children, className = "", bodyClass = "", hud = false, eyebrow, collapsible = false, defaultOpen = true }: {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; hud?: boolean; eyebrow?: string;
  /** Secondary analyses can start collapsed; their content mounts only when expanded. */
  collapsible?: boolean; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const shown = !collapsible || open;
  return (
    <section className={`panel ${hud ? "frame" : ""} ${className}`}>
      {(title || actions) && (
        <header className={`flex flex-wrap items-start justify-between gap-2 px-5 pt-4 ${shown ? "pb-2" : "pb-4"}`}>
          <div className="min-w-0">
            {eyebrow && <div className="label-caps mb-1 !text-accent-ink">{eyebrow}</div>}
            {title && (collapsible ? (
              <h2 className="text-[15px]">
                <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)} className="pressable group inline-flex items-center gap-2.5 text-left hover:text-accent-ink">
                  <span aria-hidden className={`inline-flex h-5 w-5 items-center justify-center rounded-full border border-line-strong text-[11px] text-sub transition-transform duration-200 group-hover:border-accent-ink ${open ? "rotate-45" : ""}`}>+</span>{title}
                </button>
              </h2>
            ) : <h2 className="text-[15px]">{title}</h2>)}
            {subtitle && <p className={`mt-0.5 text-[12px] text-sub ${collapsible ? "pl-[30px]" : ""}`}>{subtitle}</p>}
          </div>
          {actions && shown && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {collapsible ? (
        <AnimatePresence initial={false}>
          {open && (
            <motion.div key="body" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.24, ease: EASE_OUT }} style={{ overflow: "hidden" }}>
              <div id={bodyId} className={`px-5 pb-5 pt-1 ${bodyClass}`}>{children}</div>
            </motion.div>
          )}
        </AnimatePresence>
      ) : <div id={bodyId} className={`px-5 pb-5 ${title || actions ? "pt-1" : "pt-5"} ${bodyClass}`}>{children}</div>}
    </section>
  );
}

/** Cobalt asterisk: Atlantic's section mark. */
export function Sparkle({ size = 18, className = "", spin = false }: { size?: number; className?: string; spin?: boolean }) {
  const reduce = useReducedMotion();
  return (
    <motion.svg viewBox="0 0 24 24" width={size} height={size} className={`sparkle ${className}`} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden
      initial={spin && !reduce ? { rotate: -60, opacity: 0 } : false} animate={{ rotate: 0, opacity: 1 }} transition={{ duration: 0.7, ease: EASE_OUT }}>
      <path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6" />
    </motion.svg>
  );
}

/** Renders `text` with one `highlight` word in the cobalt tracer colour. */
export function Tracer({ text, highlight }: { text: string; highlight?: string }) {
  if (!highlight || !text.includes(highlight)) return <>{text}</>;
  const i = text.indexOf(highlight);
  return <>{text.slice(0, i)}<span className="tracer">{highlight}</span>{text.slice(i + highlight.length)}</>;
}

/** Page opener: section mark, a short task title (one tracer word) and the question the page answers. */
export function PageHeader({ title, highlight, description, children }: { title: string; highlight?: string; description?: ReactNode; children?: ReactNode }) {
  // The section mark turns once, the first time a page is opened in a session; later visits are still.
  const spin = usePlayOnce(`page:${title}`);
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 pt-2">
      <div className="max-w-3xl">
        <div className="flex items-center gap-3">
          <Sparkle size={20} spin={spin} />
          <h1 className="text-[30px] sm:text-[34px]"><Tracer text={title} highlight={highlight} /></h1>
        </div>
        {description && <p className="mt-2 max-w-[640px] text-[14px] leading-relaxed text-sub">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-end gap-2">{children}</div>}
    </div>
  );
}

/** A compact control strip that sits above a workspace. */
export function Toolbar({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`panel flex flex-wrap items-end gap-x-3 gap-y-2 px-4 py-3 ${className}`}>{children}</div>;
}

export function Loading({ label = "Loading data…", height = 160 }: { label?: string; height?: number }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center justify-center gap-3 text-[12px] text-sub" style={{ minHeight: height }}>
      <span className="relative h-7 w-7" aria-hidden>
        <span className="absolute inset-0 rounded-full border border-line" />
        <span className="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-accent" style={{ animationDuration: "0.9s" }} />
      </span>
      <span className="label-caps">{label}</span>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-xl border border-crit/40 p-4 text-[13px] text-ink-2">
      <p><span className=" text-crit">Could not load data.</span> {message}</p>
      {onRetry && <Button variant="secondary" onClick={onRetry}>Retry</Button>}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line-strong px-4 py-8 text-center">
      <Sparkle size={20} className="mb-2" />
      <p className="text-[13px] text-ink-2">{title}</p>
      {children && <div className="mt-1 max-w-md text-[12px] text-muted">{children}</div>}
    </div>
  );
}

export function Button({ children, onClick, variant = "primary", disabled, type = "button", title, ariaLabel, size = "md" }: {
  children: ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "ghost"; disabled?: boolean; type?: "button" | "submit"; title?: string; ariaLabel?: string; size?: "sm" | "md";
}) {
  const cls = {
    primary: "border-line-strong text-ink hover:border-ink hover:text-white",
    secondary: "border-line text-ink-2 hover:border-line-strong hover:text-ink",
    ghost: "border-transparent text-sub hover:text-ink",
  }[variant];
  return (
    <button type={type} title={title} aria-label={ariaLabel} disabled={disabled} onClick={onClick}
      className={`pressable inline-flex items-center justify-center gap-1.5 rounded-full border tracking-[0.02em] disabled:cursor-not-allowed disabled:border-line disabled:text-muted ${size === "sm" ? "h-7 px-3 text-[12px]" : "h-[34px] px-4 text-[13px]"} ${cls}`}>
      {children}
    </button>
  );
}

/** Classes for router links that should look like a primary button or a text link. */
export const linkButtonCls = "pressable pill";
/** Trailing arrow used on navigational pills (Cosmos ghost pill). */
export const Arrow = () => <span aria-hidden className="arrow text-[14px] leading-none">→</span>;
export const textLinkCls = "text-[12.5px] text-accent-ink underline-offset-4 hover:text-white hover:underline";

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="label-caps !text-[10px]">{label}{hint && <InfoTip text={hint} />}</span>
      {children}
    </label>
  );
}

export const inputCls = "control";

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
  const reduce = useReducedMotion();
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={`inline-flex rounded-full border border-line p-0.5 ${size === "sm" ? "h-7" : "h-[34px]"}`}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`pressable relative rounded-full disabled:text-muted/60 ${size === "sm" ? "px-2.5 text-[11.5px]" : "px-3.5 text-[12.5px]"} ${value === o.value ? "text-white" : "text-sub hover:text-ink"}`}>
          {value === o.value && (
            <motion.span layoutId={`seg-${group}`} aria-hidden className="absolute inset-0 rounded-full bg-raised-2"
              transition={reduce ? { duration: 0 } : { type: "spring", bounce: 0, duration: 0.3 }} />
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
  const pos = align === "left" ? "left-0" : align === "right" ? "right-0" : "left-1/2 -translate-x-1/2";
  return (
    <span className="relative ml-1 inline-flex align-middle normal-case tracking-normal">
      <button type="button" aria-label={label} aria-describedby={open ? id : undefined}
        onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-line-strong text-[9.5px] text-sub hover:border-accent hover:text-accent-ink">i</button>
      {open && (
        <span id={id} role="tooltip" className={`glass-float absolute top-5 z-[1000] w-64 rounded-lg px-3 py-2 text-left text-[11.5px] font-normal leading-snug text-ink-2 ${pos}`}>
          {text}{children}
        </span>
      )}
    </span>
  );
}

/** A popover anchored to its trigger; closes on outside click or Escape. */
export function Popover({ trigger, children, label, align = "right", width = 300 }: { trigger: ReactNode; children: ReactNode; label: string; align?: "left" | "right"; width?: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const reduce = useReducedMotion();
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
        className="pressable inline-flex items-center rounded-md text-sub hover:text-accent-ink">{trigger}</button>
      <AnimatePresence>
        {open && (
          <motion.div id={id} role="dialog" aria-label={label} style={{ width, transformOrigin: align === "right" ? "top right" : "top left" }}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98 }} transition={{ duration: 0.16, ease: EASE_OUT }}
            className={`glass-float absolute top-8 z-[1000] rounded-xl p-4 text-left text-[12px] text-ink-2 ${align === "right" ? "right-0" : "left-0"}`}>
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </span>
  );
}

export function Badge({ children, className = "", title }: { children: ReactNode; className?: string; title?: string }) {
  return <span title={title} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${className}`}>{children}</span>;
}

/** Mono uppercase tag, outlined in the colour of its meaning. */
export function Tag({ children, color, className = "" }: { children: ReactNode; color?: string; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-[1px] font-mono text-[10px] uppercase tracking-[0.14em] ${color ? "" : "border-line-strong text-sub"} ${className}`}
      style={color ? { color, borderColor: `${color}66` } : undefined}>
      {color && <span className="status-dot !h-[5px] !w-[5px]" aria-hidden />}
      {children}
    </span>
  );
}

export function Dot({ color, className = "" }: { color: string; className?: string; glow?: boolean }) {
  return <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${className}`} style={{ background: color }} />;
}

export function StatTile({ label, value, unit, hint, tone }: { label: string; value: ReactNode; unit?: string; hint?: ReactNode; tone?: string }) {
  return (
    <div className="inset px-3 py-2.5">
      <div className="label-caps !text-[10px]">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className={`num text-[20px] ${tone ?? "text-ink"}`}>{value}</span>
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
  return (
    <div className="text-[12px]">
      {(label || valueLabel) && (
        <div className="mb-1 flex items-baseline justify-between gap-2"><span className="text-ink-2">{label}</span><span className="num text-[11.5px] text-sub">{valueLabel}</span></div>
      )}
      <div className="h-1 w-full overflow-hidden rounded-full bg-raised-2" aria-hidden>
        <div className="h-full w-full origin-left rounded-full transition-transform duration-700 [transition-timing-function:var(--ease-out)]" style={{ transform: `scaleX(${pct / 100})`, background: color }} />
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
