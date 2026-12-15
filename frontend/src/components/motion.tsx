/**
 * Motion kit. Rules (Emil Kowalski's animation skills + HyperFrames' motion doctrine):
 * - Every animation has a named purpose; data the user reads never moves for style.
 * - Strong ease-out for entrances, UI motion ≤ 300 ms; first-visit hero moments may run longer.
 * - transform / opacity / clip-path only. Staggers use shrinking gaps, never uniform ones.
 * - Entrances play once per session (sessionStorage) and once per element (in-view, once).
 * - No idle wobble: anything that keeps moving carries information (ticking counts, timers).
 * - Reduced motion: no movement, opacity only, numbers jump to their value.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useReducedMotion } from "motion/react";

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

const canObserve = () => typeof window !== "undefined" && "IntersectionObserver" in window;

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

/** Fires once when the element first scrolls into view (false forever where IO is unavailable). */
export function useInViewOnce<T extends Element>(margin = "-60px"): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!canObserve() || !ref.current || seen) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); }
    }, { rootMargin: `0px 0px ${margin} 0px` });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [margin, seen]);
  return [ref, seen];
}

/**
 * One-shot reveal. `rise`: fade + small lift (support content). `wipe`: left-to-right clip,
 * for charts arriving with their data. `fade`: decoration.
 */
export function Reveal({ children, kind = "rise", delay = 0, play = true, className = "", as = "div", ...rest }: {
  children: ReactNode; kind?: "rise" | "wipe" | "fade"; delay?: number; play?: boolean; className?: string; as?: "div" | "li" | "section";
  [attr: `data-${string}` | `aria-${string}`]: string | undefined;
}) {
  const reduce = useReducedMotion();
  const [ref, seen] = useInViewOnce<HTMLElement>();
  const M = motion[as] as typeof motion.div;
  if (!play || !canObserve()) { const Tag = as; return <Tag className={className} {...rest}>{children}</Tag>; }
  const hidden = reduce || kind === "fade" ? { opacity: 0 }
    : kind === "wipe" ? { clipPath: "inset(0 100% 0 0)" }
    : { opacity: 0, y: 14 };
  const shown = reduce || kind === "fade" ? { opacity: 1 }
    : kind === "wipe" ? { clipPath: "inset(0 0% 0 0)" }
    : { opacity: 1, y: 0 };
  return (
    <M ref={ref as React.Ref<HTMLDivElement>} className={className} {...rest} initial={hidden} animate={seen ? shown : hidden}
      transition={{ duration: kind === "wipe" ? 0.7 : 0.45, ease: kind === "wipe" ? EASE_IN_OUT : EASE_OUT, delay }}>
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
  const reduce = useReducedMotion();
  const [ref, seen] = useInViewOnce<HTMLSpanElement>("0px");
  const prev = useRef<number | null>(null);
  const final = value == null ? "—" : format(value);
  // Animated only in real browsers; elsewhere (tests, no IntersectionObserver) it is plain text.
  const [animated] = useState(() => canObserve() && !reduce && value != null);
  useEffect(() => {
    const el = ref.current;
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
  }, [value, seen, reduce, duration, fromZero, format, ref]);
  if (!animated) return <span ref={ref} className={className}>{final}</span>;
  return (
    <span className={className}>
      <span ref={ref} aria-hidden>{fromZero && value != null ? format(0) : final}</span>
      <span className="sr-only">{final}</span>
    </span>
  );
}

/**
 * Waterfall entry (HyperFrames §6, adapted for the web): words rise from below their own line
 * box, overlapping, with shrinking gaps. The climax word waits a short "dramatic comma" and
 * travels furthest. Reduced motion: the line fades in as one piece.
 */
export function Waterfall({ words, play, climax, className = "" }: {
  words: { text: string; color?: string }[]; play: boolean; climax?: number; className?: string;
}) {
  const reduce = useReducedMotion();
  if (!play) return <span className={className}>{words.map((w, i) => <span key={i} style={w.color ? { color: w.color } : undefined}>{w.text}{i < words.length - 1 ? " " : ""}</span>)}</span>;
  if (reduce) {
    return (
      <motion.span className={className} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }}>
        {words.map((w, i) => <span key={i} style={w.color ? { color: w.color } : undefined}>{w.text}{i < words.length - 1 ? " " : ""}</span>)}
      </motion.span>
    );
  }
  let t = 0.05;
  const gaps = [0, 0.07, 0.06, 0.05, 0.045, 0.04, 0.035];
  return (
    <span className={className}>
      {words.map((w, i) => {
        if (i > 0) t += gaps[Math.min(i, gaps.length - 1)];
        const isClimax = i === climax;
        const delay = isClimax ? t + 0.22 : t;
        if (isClimax) t += 0.22;
        return (
          <span key={i}>
            <span className="inline-block overflow-hidden pb-[0.12em] align-bottom" style={{ marginBottom: "-0.12em" }}>
              <motion.span className="inline-block will-change-transform" style={w.color ? { color: w.color } : undefined}
                initial={{ y: isClimax ? "115%" : "105%" }} animate={{ y: "0%" }}
                transition={{ duration: isClimax ? 0.75 : 0.6, ease: EASE_EXPO, delay }}>
                {w.text}
              </motion.span>
            </span>
            {i < words.length - 1 ? " " : ""}
          </span>
        );
      })}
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
