import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useApi } from "./useApi";
import type { SeriesInfo, Station, SystemStatus } from "../types/api";

interface AppData {
  status: SystemStatus | null;
  statusError: string | null;
  statusKnown: boolean;
  reloadStatus: () => void;
  stations: Station[];
  dataStations: Station[];
  series: SeriesInfo[];
  reloadCatalog: () => void;
  catalogLoading: boolean;
  catalogError: string | null;
}

const Ctx = createContext<AppData | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const status = useApi<SystemStatus>("/api/system/status", undefined, 15_000);
  const syncKey = status.data?.last_analysis?.finished_at ?? "";
  // Wait for the first status answer so the catalogue is requested once (keyed by the latest analysis run).
  const statusKnown = status.data !== null || status.error !== null;
  const stations = useApi<Station[]>(statusKnown ? "/api/stations" : null, { v: syncKey });
  const series = useApi<SeriesInfo[]>(statusKnown ? "/api/series" : null, { v: syncKey });
  const value = useMemo<AppData>(() => {
    const st = stations.data ?? [];
    return {
      status: status.data,
      statusError: status.error,
      statusKnown,
      reloadStatus: status.reload,
      stations: st,
      dataStations: st.filter((s) => s.data_access !== "none"),
      series: series.data ?? [],
      reloadCatalog: () => { stations.reload(); series.reload(); },
      catalogLoading: !statusKnown || stations.loading || series.loading,
      catalogError: stations.error ?? series.error,
    };
  }, [status.data, status.error, status.reload, statusKnown, stations, series]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
}

/** Available series for a station (optionally filtered to one pollutant). */
export function seriesFor(series: SeriesInfo[], stationId: string, pollutant?: string) {
  return series.filter((s) => s.station_id === stationId && (!pollutant || s.pollutant === pollutant));
}
