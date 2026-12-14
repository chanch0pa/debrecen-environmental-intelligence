export const TZ = "Europe/Budapest";

const dtFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const dFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "short", day: "2-digit" });
const mFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "short" });
const hFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const shortFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, month: "short", day: "2-digit" });

const asDate = (v: string | number | Date) => (v instanceof Date ? v : new Date(v));

/** Local (Budapest) date-time, e.g. "12 Dec 2026, 11:00". */
export function fmtDateTime(v: string | number | Date | null | undefined): string {
  if (v === null || v === undefined) return "—";
  const d = asDate(v);
  return Number.isNaN(d.getTime()) ? "—" : dtFmt.format(d);
}

export function fmtDate(v: string | number | Date | null | undefined): string {
  if (v === null || v === undefined) return "—";
  const d = asDate(v);
  return Number.isNaN(d.getTime()) ? "—" : dFmt.format(d);
}

export function fmtMonth(v: string | number | Date): string {
  return mFmt.format(asDate(v));
}

export function fmtTick(v: number, resolution: string, spanDays: number): string {
  const d = new Date(v);
  if (resolution === "month") return mFmt.format(d);
  if (spanDays <= 2) return hFmt.format(d);
  if (spanDays <= 120) return shortFmt.format(d);
  return mFmt.format(d);
}

export function fmtNum(v: number | null | undefined, digits?: number): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const d = digits ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2);
  return v.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtPct(v: number | null | undefined, digits = 1): string {
  return v === null || v === undefined ? "—" : `${fmtNum(v, digits)} %`;
}

export function fmtAge(hours: number | null | undefined): string {
  if (hours === null || hours === undefined) return "—";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min ago`;
  if (hours < 48) return `${Math.round(hours)} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function relativeFromNow(iso: string | null | undefined): string {
  if (!iso) return "never";
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  return fmtAge(h);
}

/** ISO without timezone suffix for API query parameters (interpreted as UTC). */
export function toApiDate(d: Date): string {
  return d.toISOString().slice(0, 19);
}

/** yyyy-mm-dd from an input[type=date] value -> UTC midnight ISO for the API. */
export function dayToApi(day: string): string {
  return `${day}T00:00:00`;
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
}

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Local (Budapest) clock time with zone label, e.g. "14:00 CET". */
export function fmtTime(v: string | number | Date | null | undefined): string {
  if (v === null || v === undefined) return "—";
  const d = asDate(v);
  if (Number.isNaN(d.getTime())) return "—";
  const zone = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "";
  return `${hFmt.format(d)} ${zone}`.trim();
}
