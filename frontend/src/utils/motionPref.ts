import { useSyncExternalStore } from "react";

/**
 * Motion preference. By default the app follows the operating system ("reduce motion"); the footer
 * switch lets a visitor override that for this browser. The result is mirrored on <html data-motion>
 * so CSS and React agree on one answer.
 */
const KEY = "dei-motion-pref";
type Pref = "on" | "off" | null;

const query = () => (typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined);

function readPref(): Pref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "on" || v === "off" ? v : null;
  } catch {
    return null;
  }
}

let pref: Pref = readPref();
const listeners = new Set<() => void>();

/** True when movement should be avoided. Safe to call outside React. */
export function isReduced(): boolean {
  return pref === "off" || (pref === null && !!query()?.matches);
}

function apply() {
  if (typeof document !== "undefined") document.documentElement.dataset.motion = isReduced() ? "reduce" : "full";
  listeners.forEach((l) => l());
}

export function setMotion(on: boolean) {
  pref = on ? "on" : "off";
  try { localStorage.setItem(KEY, pref); } catch { /* private mode: applies to this visit only */ }
  apply();
}

/** Call once before the first render. */
export function initMotionPref() {
  query()?.addEventListener?.("change", apply);
  apply();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Reactive version of `isReduced`. Use this instead of Motion's `useReducedMotion`, which ignores the switch. */
export function useReduced(): boolean {
  return useSyncExternalStore(subscribe, isReduced, () => true);
}
