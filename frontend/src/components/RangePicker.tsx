import { addDays, isoDay } from "../utils/format";
import { DateInput, Segmented } from "./ui";

export interface DayRange { start: string; end: string } // inclusive local days, yyyy-mm-dd

const PRESETS = [
  { value: "7", label: "7 d" },
  { value: "30", label: "30 d" },
  { value: "90", label: "90 d" },
  { value: "365", label: "1 y" },
  { value: "all", label: "All" },
];

/** Date range control: presets relative to the last available data + custom start/end. */
export function RangePicker({ value, onChange, dataStart, dataEnd, maxDays }: {
  value: DayRange; onChange: (r: DayRange) => void; dataStart?: string; dataEnd?: string; maxDays?: number;
}) {
  const last = dataEnd ? dataEnd.slice(0, 10) : isoDay(new Date());
  const first = dataStart ? dataStart.slice(0, 10) : undefined;
  const span = Math.round((Date.parse(value.end) - Date.parse(value.start)) / 86_400_000) + 1;
  const active = value.end === last ? (first && value.start <= first ? "all" : PRESETS.find((p) => Number(p.value) === span)?.value ?? "") : "";
  return (
    <>
      <Segmented ariaLabel="Period preset" value={active} onChange={(v) => {
        if (v === "all") onChange({ start: first ?? addDays(last, -365), end: last });
        else onChange({ start: addDays(last, -Number(v) + 1), end: last });
      }} options={PRESETS.map((p) => ({ ...p, disabled: (p.value === "all" && !first) || (maxDays !== undefined && p.value !== "all" && Number(p.value) > maxDays) || (p.value === "all" && maxDays !== undefined && first !== undefined && (Date.parse(last) - Date.parse(first)) / 86_400_000 > maxDays) }))} />
      <DateInput label="From" value={value.start} min={first} max={value.end} onChange={(v) => onChange({ ...value, start: v })} />
      <DateInput label="To" value={value.end} min={value.start} max={last} onChange={(v) => onChange({ ...value, end: v })} />
    </>
  );
}

/** Convert inclusive local-day range to API [start, end) timestamps (UTC, ±1 h tolerance handled server-side). */
export function rangeToApi(r: DayRange): { start: string; end: string } {
  return { start: `${r.start}T00:00:00`, end: `${addDays(r.end, 1)}T00:00:00` };
}

export function defaultRange(dataEnd: string | undefined, days: number): DayRange {
  const last = dataEnd ? dataEnd.slice(0, 10) : isoDay(new Date());
  return { start: addDays(last, -days + 1), end: last };
}
