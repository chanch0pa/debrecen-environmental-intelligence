/**
 * Motion kit. Patterns follow the Motion examples library (motion.dev/examples): scroll-linked with spring,
 * scroll-triggered, word reveal on scroll, scramble text, number counter, line graph, staggered grid,
 * follow pointer with spring, rolling-text button and CSS spring.
 *
 * Rules:
 * - Movement explains something: what arrived, what changed, where you are, that a press landed.
 * - Strong ease-out for entrances, a short spring for presses. transform / opacity / clip-path only.
 * - Entrances play once per element, as it scrolls into view. Staggers use shrinking gaps and are capped.
 * - Values are correct in the DOM at all times (screen readers and tests never see a half-counted number).
 * - Reduced motion (system setting or footer switch): fades only, numbers and charts appear at their value.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useMotionValue, useScroll, useSpring, useTransform, type MotionValue } from "motion/react";
import { isReduced, useReduced } from "../utils/motionPref";

/** cubic-bezier(0.23, 1, 0.32, 1): strong ease-out for UI entrances. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** cubic-bezier(0.77, 0, 0.175, 1): strong ease-in-out for on-screen movement and wipes. */
export const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;
/** power4.out-like curve used by HyperFrames' waterfall entry. */
export const EASE_EXPO = [0.16, 1, 0.3, 1] as const;

/** Delays with shrinking gaps (50, 40, 30, 25, 20 … ms): a wave, not a metronome. Capped. */
export function staggerDelay(i: number, start = 0): number {
  const gaps = [0, 50, 40, 30, 25, 20];
  let d = start;
  for (let k = 1; k <= i; k++) d += gaps[Math.min(k, gaps.length - 1)];
  return Math.min(d, start + 220) / 1000;
}

export const canObserve = () => typeof window !== "undefined" && "IntersectionObserver" in window;

/** Whether movement may play at all: a real browser, and motion not reduced. */
export function useLive(): boolean {
  const reduce = useReduced();
  return canObserve() && !reduce;
}

/**
 * Whether entrance choreography should play for `key` in this browser session.
 * The first view of a page gets the moment; returning to it later shows it at rest.
 */
export function usePlayOnce(key: string): boolean {
  const [play] = useState(() => {
    if (!canObserve()) return false;
    try {
      const k = `dei-motion:${key}`;
      if (sessionStorage.getItem(k)) return false;
      sessionStorage.setItem(k, "1");
      return true;
    } catch {
      return true;
    }
  });
  return play;
}

/**
 * Fires once when the element first scrolls into view (false forever where IO is unavailable).
 * Returns a callback ref (so observing starts whenever the element mounts, even late), the flag,
 * and an object ref for imperative access.
 */
export function useInViewOnce<T extends Element>(margin = "-60px"): [(node: T | null) => void, boolean, React.RefObject<T | null>] {
  const obj = useRef<T | null>(null);
  const [el, setEl] = useState<T | null>(null);
  const [seen, setSeen] = useState(false);
  const ref = useCallback((node: T | null) => { obj.current = node; setEl(node); }, []);
  useEffect(() => {
    if (!canObserve() || !el || seen) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); }
    }, { rootMargin: `0px 0px ${margin} 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, [el, margin, seen]);
  return [ref, seen, obj];
}

/**
 * One-shot reveal. `rise`: fade + small lift (support content). `wipe`: left-to-right clip,
 * for charts arriving with their data. `fade`: decoration.
 */
export function Reveal({ children, kind = "rise", delay = 0, play = true, className = "", as = "div", ...rest }: {
  children: ReactNode; kind?: "rise" | "wipe" | "fade"; delay?: number; play?: boolean; className?: string; as?: "div" | "li" | "section";
  role?: string;
  [attr: `data-${string}` | `aria-${string}`]: string | undefined;
}) {
  const reduce = useReduced();
  const [ref, seen] = useInViewOnce<HTMLElement>();
  const M = motion[as] as typeof motion.div;
  if (!play || !canObserve()) { const Tag = as; return <Tag className={className} {...rest}>{children}</Tag>; }
  const hidden = reduce || kind === "fade" ? { opacity: 0 }
    : kind === "wipe" ? { clipPath: "inset(0 100% 0 0)" }
    : { opacity: 0, y: 22 };
  const shown = reduce || kind === "fade" ? { opacity: 1 }
    : kind === "wipe" ? { clipPath: "inset(0 0% 0 0)" }
    : { opacity: 1, y: 0 };
  return (
    <M ref={ref as unknown as React.Ref<HTMLDivElement>} className={className} {...rest} data-seen={seen ? "" : undefined} initial={hidden} animate={seen ? shown : hidden}
      transition={{ duration: kind === "wipe" ? 0.8 : 0.6, ease: kind === "wipe" ? EASE_IN_OUT : EASE_OUT, delay }}>
      {children}
    </M>
  );
}

/**
 * Number that counts to its value: from 0 when it first comes into view, and from the previous
 * value when live data changes (HyperFrames' "sequenced UI life": counts tick, they don't wobble).
 * Renders the final text first, so screen readers and tests always see the real value.
 */
export function CountUp({ value, format, className = "", duration = 0.9, fromZero = true }: {
  value: number | null | undefined; format: (v: number) => string; className?: string; duration?: number; fromZero?: boolean;
}) {
  const reduce = useReduced();
  const [ref, seen, obj] = useInViewOnce<HTMLSpanElement>("0px");
  const prev = useRef<number | null>(null);
  const final = value == null ? "—" : format(value);
  // Animated only in real browsers; elsewhere (tests, no IntersectionObserver) it is plain text.
  const [animated] = useState(() => canObserve() && !reduce && value != null);
  useEffect(() => {
    const el = obj.current;
    if (!el || value == null || !seen) return;
    const from = prev.current ?? (fromZero ? 0 : value);
    prev.current = value;
    if (reduce || from === value) { el.textContent = format(value); return; }
    const controls = animate(from, value, {
      duration, ease: EASE_OUT,
      onUpdate: (v) => { el.textContent = format(v); },
      onComplete: () => { el.textContent = format(value); },
    });
    return () => controls.stop();
  }, [value, seen, reduce, duration, fromZero, format, obj]);
  if (!animated) return <span ref={ref} className={className}>{final}</span>;
  return (
    <span className={className}>
      <span ref={ref} aria-hidden>{fromZero && value != null ? format(0) : final}</span>
      <span className="sr-only">{final}</span>
    </span>
  );
}

/** Re-renders every `ms` so relative times ("3 min ago", "in 41 min") stay true while you watch. */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const live = () => canObserve() && !isReduced();

/**
 * Pixel scramble for pixel-type titles and figures: when it comes into view, each character
 * cycles through pixel glyphs and settles left to right, like a dot-matrix display locking in.
 * Screen readers and tests get the final text only.
 */
const GLYPHS = "0123456789#%+/<>=*";
export function ScrambleText({ text, className = "", delay = 0, duration = 700 }: { text: string; className?: string; delay?: number; duration?: number }) {
  const [ref, seen, obj] = useInViewOnce<HTMLSpanElement>("0px");
  const [animated] = useState(live);
  useEffect(() => {
    const el = obj.current;
    if (!animated || !seen || !el) return;
    let raf = 0;
    const t0 = performance.now() + delay * 1000;
    const tick = (now: number) => {
      const p = Math.max(0, (now - t0) / duration);
      el.textContent = [...text].map((ch, i) => {
        if (ch === " " || p >= 1) return ch;
        const settle = (i + 1) / text.length;
        return p >= settle ? ch : GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      }).join("");
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [animated, seen, text, delay, duration, obj]);
  if (!animated) return <span className={className}>{text}</span>;
  return (
    <span className={className}>
      <span ref={ref} aria-hidden className="inline-block min-w-[1ch]">{text.replace(/\S/g, "\u00a0")}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}

/** Headline words that rise out of their own line box, one after another. */
export function WordsUp({ text, className = "", delay = 0 }: { text: string; className?: string; delay?: number }) {
  const reduce = useReduced();
  const [ref, seen] = useInViewOnce<HTMLSpanElement>("0px");
  if (!canObserve() || reduce) return <span className={className}>{text}</span>;
  const words = text.split(" ");
  return (
    <span ref={ref} className={className} aria-label={text} role="text">
      {words.map((w, i) => (
        <span key={i} aria-hidden>
          <span className="inline-block overflow-hidden pb-[0.1em] align-bottom" style={{ marginBottom: "-0.1em" }}>
            <motion.span className="inline-block" initial={{ y: "110%" }} animate={seen ? { y: "0%" } : { y: "110%" }}
              transition={{ duration: 0.7, ease: EASE_EXPO, delay: delay + staggerDelay(i) * 1.6 }}>{w}</motion.span>
          </span>
          {i < words.length - 1 ? " " : ""}
        </span>
      ))}
    </span>
  );
}

/** A dotted rule that draws itself from the left when it scrolls into view. */
export function DotsRule({ className = "" }: { className?: string }) {
  const reduce = useReduced();
  const [ref, seen] = useInViewOnce<HTMLDivElement>("0px");
  if (!canObserve()) return <div className={`dots-x ${className}`} />;
  return (
    <motion.div ref={ref as unknown as React.Ref<HTMLDivElement>} className={`dots-x ${className}`}
      initial={reduce ? { opacity: 0 } : { clipPath: "inset(0 100% 0 0)" }} animate={seen ? (reduce ? { opacity: 1 } : { clipPath: "inset(0 0% 0 0)" }) : undefined}
      transition={{ duration: 0.9, ease: EASE_IN_OUT }} />
  );
}

/**
 * Pixel burst: on pressing a button, a few square pixels fly out from the press point and fade.
 * Feedback that the press landed; colour follows the button text. Skipped under reduced motion.
 */
export function usePixelBurst() {
  useEffect(() => {
    if (typeof window === "undefined" || !document.body.animate) return;
    const onDown = (e: PointerEvent) => {
      if (isReduced()) return;
      const btn = (e.target as Element | null)?.closest?.(".pill, .press-burst");
      if (!btn || btn.matches(":disabled, [aria-disabled=true]")) return;
      const color = getComputedStyle(btn).color;
      for (let i = 0; i < 8; i++) {
        const px = document.createElement("span");
        const a = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.5;
        const d = 18 + Math.random() * 14;
        Object.assign(px.style, { position: "fixed", left: `${e.clientX - 2}px`, top: `${e.clientY - 2}px`, width: "4px", height: "4px", background: color, pointerEvents: "none", zIndex: "2000" });
        document.body.appendChild(px);
        px.animate([
          { transform: "translate(0,0)", opacity: 1 },
          { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d}px)`, opacity: 0 },
        ], { duration: 420 + Math.random() * 120, easing: "steps(6)", fill: "forwards" }).onfinish = () => px.remove();
      }
    };
    window.addEventListener("pointerdown", onDown, { passive: true });
    return () => window.removeEventListener("pointerdown", onDown);
  }, []);
}

/** Parses "1,667", "99.5 %", "-0.24": one number with optional text around it. */
const ONE_NUMBER = /^([^\d-]*)(-?[\d,]*\.?\d+)([^\d]*)$/;

/**
 * Number counter for values that are already formatted. Counts up when it scrolls into view and from the
 * old value to the new one when the data changes. Text that is not a single number is shown as it is.
 */
export function CountText({ text, className = "" }: { text: string; className?: string }) {
  const live = useLive();
  const [ref, seen, obj] = useInViewOnce<HTMLSpanElement>("0px");
  const prev = useRef(0);
  const m = ONE_NUMBER.exec(text);
  const animated = live && m !== null;
  useEffect(() => {
    const el = obj.current;
    if (!animated || !seen || !el || !m) return;
    const [, pre, num, post] = m;
    const to = Number(num.replaceAll(",", ""));
    const decimals = num.split(".")[1]?.length ?? 0;
    const show = (v: number) => { el.textContent = pre + v.toLocaleString("en-GB", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: Math.abs(to) >= 1000 }) + post; };
    const controls = animate(prev.current, to, { duration: 0.9, ease: EASE_EXPO, onUpdate: show, onComplete: () => { el.textContent = text; } });
    prev.current = to;
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, seen, animated, obj]);
  if (!animated) return <span className={className}>{text}</span>;
  return (
    <span className={className}>
      <span ref={ref} aria-hidden>{"0"}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}

/** Thin progress line under the header: how far down the page you are (scroll-linked, smoothed by a spring). */
export function ScrollProgress() {
  const reduce = useReduced();
  // Measured here rather than with useScroll: pages grow as their data arrives, and the share has to follow the height.
  const progress = useMotionValue(0);
  const smooth = useSpring(progress, { stiffness: 220, damping: 34, restDelta: 0.001 });
  useEffect(() => {
    const measure = () => {
      const room = document.documentElement.scrollHeight - window.innerHeight;
      progress.set(room > 8 ? Math.min(1, Math.max(0, window.scrollY / room)) : 0);
    };
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    return () => { window.removeEventListener("scroll", measure); ro.disconnect(); };
  }, [progress]);
  return <motion.div aria-hidden className="absolute inset-x-0 bottom-0 h-px origin-left bg-white" style={{ scaleX: reduce ? progress : smooth }} />;
}

function ScrollWord({ children, progress, range }: { children: string; progress: MotionValue<number>; range: [number, number] }) {
  const opacity = useTransform(progress, range, [0.35, 1]);
  return <motion.span style={{ opacity }}>{children}</motion.span>;
}

/** Paragraph whose words light up one after another as you scroll past it. */
export function ScrollWords({ text, className = "" }: { text: string; className?: string }) {
  const live = useLive();
  const ref = useRef<HTMLParagraphElement>(null);
  // Finishes while the paragraph is still low in the window, so the last words always light up near the page end.
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 0.95", "end 0.8"] });
  const words = text.split(" ");
  if (!live) return <p ref={ref} className={className}>{text}</p>;
  return (
    <p ref={ref} className={className}>
      {words.map((w, i) => (
        <span key={i}><ScrollWord progress={scrollYProgress} range={[i / words.length, Math.min(1, (i + 3) / words.length)]}>{w}</ScrollWord>{i < words.length - 1 ? " " : ""}</span>
      ))}
    </p>
  );
}

/** Drifts a decorative element against the scroll direction. Never used on data. */
export function Drift({ children, distance = 40, className = "" }: { children: ReactNode; distance?: number; className?: string }) {
  const live = useLive();
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const y = useTransform(scrollYProgress, [0, 1], [distance, -distance]);
  return <div ref={ref} className={className}><motion.div className="h-full" style={live ? { y } : undefined}>{children}</motion.div></div>;
}

/**
 * Draws plotted data: lines and points sweep in left to right, the way time runs; bars rise from the axis
 * one after another. Plays when the chart scrolls into view and again when `signature` changes, so a new
 * pollutant or period visibly replaces the old one. Axes stay still. The chart is never left hidden: the
 * waiting state is only set while motion can play, and it is lifted before anything is animated.
 */
export function PlotReveal({ signature, children }: { signature: string; children: ReactNode }) {
  const live = useLive();
  const [ref, seen, obj] = useInViewOnce<HTMLDivElement>("-6%");
  useLayoutEffect(() => {
    const root = obj.current;
    if (!root || !live || !seen) return;
    let raf = 0, tries = 0;
    const running: Animation[] = [];
    const run = () => {
      const strokes = [...root.querySelectorAll<SVGElement>(".recharts-line, .recharts-scatter")];
      const bars = [...root.querySelectorAll<SVGElement>(".recharts-bar-rectangle")];
      // Recharts renders after it has measured its container, so wait a few frames for the marks.
      if (!strokes.length && !bars.length && tries++ < 60) { raf = requestAnimationFrame(run); return; }
      root.removeAttribute("data-wait");
      if (!root.animate) return;
      for (const el of strokes) {
        running.push(el.animate([{ clipPath: "inset(-6px 100% -6px -6px)" }, { clipPath: "inset(-6px -6px -6px -6px)" }], { duration: 1100, easing: "cubic-bezier(0.65, 0, 0.35, 1)" }));
      }
      const groups = new Map<Element | null, SVGElement[]>();
      for (const b of bars) groups.set(b.parentElement, [...(groups.get(b.parentElement) ?? []), b]);
      const base = Math.max(0, ...bars.map((b) => { const r = (b as SVGGraphicsElement).getBBox(); return r.y + r.height; }));
      for (const g of groups.values()) {
        const step = Math.min(45, 700 / g.length);
        g.forEach((b, i) => {
          b.style.transformBox = "view-box";
          b.style.transformOrigin = `0px ${base}px`;
          running.push(b.animate([{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], { duration: 520, delay: i * step, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" }));
        });
      }
    };
    run();
    return () => { cancelAnimationFrame(raf); running.forEach((a) => a.cancel()); };
  }, [signature, seen, live, obj]);
  return <div ref={ref} data-wait={live && !seen ? "" : undefined} className="plot">{children}</div>;
}
