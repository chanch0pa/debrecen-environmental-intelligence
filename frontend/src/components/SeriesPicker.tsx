import { useEffect, useMemo } from "react";
import { useApp, seriesFor } from "../hooks/AppContext";
import type { PollutantCode } from "../types/api";
import { POLLUTANT_LABEL } from "../utils/domain";
import { Select } from "./ui";

export interface SeriesSelection {
  station: string;
  pollutant: PollutantCode;
  interval: "hour" | "day";
}

/** Station + pollutant (+ averaging interval) picker restricted to series that actually exist. */
export function SeriesPicker({ value, onChange, allowDaily = true, primaryOnly = true, hourlyOnly = false }: {
  value: SeriesSelection; onChange: (v: SeriesSelection) => void; allowDaily?: boolean; primaryOnly?: boolean; hourlyOnly?: boolean;
}) {
  const { dataStations, series } = useApp();
  const stationSeries = useMemo(() => seriesFor(series, value.station).filter((s) => (!primaryOnly || s.primary) && (!hourlyOnly || s.interval === "hour")), [series, value.station, primaryOnly, hourlyOnly]);
  const pollutants = [...new Set(stationSeries.map((s) => s.pollutant))];
  const intervals = stationSeries.filter((s) => s.pollutant === value.pollutant).map((s) => s.interval);

  useEffect(() => {
    if (!dataStations.length) return;
    let next = value;
    if (!dataStations.some((s) => s.id === value.station)) next = { ...next, station: dataStations[0].id };
    if (pollutants.length && !pollutants.includes(next.pollutant)) next = { ...next, pollutant: pollutants[0] };
    const ivs = stationSeries.filter((s) => s.pollutant === next.pollutant).map((s) => s.interval);
    if (ivs.length && !ivs.includes(next.interval)) next = { ...next, interval: ivs.includes("hour") ? "hour" : ivs[0] };
    if (next !== value) onChange(next);
  }, [dataStations, pollutants.join(","), stationSeries, value, onChange]);

  return (
    <>
      <Select label="Station" value={value.station} onChange={(v) => onChange({ ...value, station: v })}
        options={dataStations.map((s) => ({ value: s.id, label: s.name }))} />
      <Select label="Pollutant" value={value.pollutant} onChange={(v) => onChange({ ...value, pollutant: v as PollutantCode })}
        options={(pollutants.length ? pollutants : [value.pollutant]).map((p) => ({ value: p, label: POLLUTANT_LABEL[p] }))} />
      {allowDaily && !hourlyOnly && intervals.length > 0 && (
        <Select label="Measurement series" hint="Hourly automatic analyser values or daily reference-method (gravimetric) values. They are never mixed."
          value={value.interval} onChange={(v) => onChange({ ...value, interval: v as "hour" | "day" })}
          options={[{ value: "hour", label: "Hourly (automatic)", disabled: !intervals.includes("hour") }, { value: "day", label: "Daily (reference method)", disabled: !intervals.includes("day") }]} />
      )}
    </>
  );
}

export function seriesRange(series: ReturnType<typeof useApp>["series"], sel: SeriesSelection) {
  return series.find((s) => s.station_id === sel.station && s.pollutant === sel.pollutant && s.interval === sel.interval);
}
