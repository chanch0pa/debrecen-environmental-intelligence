import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { PollutantCode } from "../types/api";
import type { SeriesSelection } from "../components/SeriesPicker";

const POLLUTANTS = ["pm25", "pm10", "no2", "o3", "so2", "co", "nox"];

/** Series selection initialised from ?station=&pollutant=&interval= and kept in the URL. */
export function useSelection(defaults: Partial<SeriesSelection> = {}) {
  const [params, setParams] = useSearchParams();
  const p = params.get("pollutant");
  const [sel, setSel] = useState<SeriesSelection>({
    station: params.get("station") ?? defaults.station ?? "",
    pollutant: (p && POLLUTANTS.includes(p) ? p : defaults.pollutant ?? "no2") as PollutantCode,
    interval: params.get("interval") === "day" ? "day" : defaults.interval ?? "hour",
  });
  const update = useCallback((next: SeriesSelection) => {
    setSel(next);
    setParams((prev) => {
      const q = new URLSearchParams(prev);
      if (next.station) q.set("station", next.station);
      q.set("pollutant", next.pollutant);
      q.set("interval", next.interval);
      return q;
    }, { replace: true });
  }, [setParams]);
  return [sel, update] as const;
}
