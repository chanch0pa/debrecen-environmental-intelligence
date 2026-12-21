/**
 * Motion kit. Rules (Emil Kowalski's animation skills + HyperFrames' motion doctrine):
 * - Every animation has a named purpose; data the user reads never moves for style.
 * - Strong ease-out for entrances, UI motion ≤ 300 ms; first-visit hero moments may run longer.
 * - transform / opacity / clip-path only. Staggers use shrinking gaps, never uniform ones.
 * - Entrances play once per session (sessionStorage) and once per element (in-view, once).
 * - No idle wobble: anything that keeps moving carries information (ticking counts, timers).
 * - Reduced motion: no movement, opacity only, numbers jump to their value.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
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
    <M ref={ref as unknown as React.Ref<HTMLDivElement>} className={className} {...rest} initial={hidden} animate={seen ? shown : hidden}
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

const live = () => canObserve() && !(typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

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
      <span ref={ref} aria-hidden className="inline-block min-w-[1ch]">{seen ? text.replace(/\S/g, "\u00a0") : text.replace(/\S/g, "\u00a0")}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}

/** Headline words that rise out of their own line box, one after another. */
export function WordsUp({ text, className = "", delay = 0 }: { text: string; className?: string; delay?: number }) {
  const reduce = useReducedMotion();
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
  const reduce = useReducedMotion();
  const [ref, seen] = useInViewOnce<HTMLDivElement>("0px");
  if (!canObserve()) return <div className={`dots-x ${className}`} />;
  return (
    <motion.div ref={ref as unknown as React.Ref<HTMLDivElement>} className={`dots-x origin-left ${className}`}
      initial={reduce ? { opacity: 0 } : { scaleX: 0 }} animate={seen ? (reduce ? { opacity: 1 } : { scaleX: 1 }) : undefined}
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
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      const btn = (e.target as Element | null)?.closest?.(".pill, .press-burst");
      if (!btn) return;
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
