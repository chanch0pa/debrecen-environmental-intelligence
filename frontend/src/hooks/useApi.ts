import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet } from "../services/api";

type Params = Record<string, string | number | boolean | null | undefined>;

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/**
 * Fetch JSON from the API; re-fetches when path/params change. Pass path=null to skip.
 * `keepPrevious` keeps the last result on screen while a changed query loads (used by maps, which
 * should not unmount on a filter change); `loading` still reports the refresh.
 */
export function useApi<T>(path: string | null, params?: Params, refreshMs?: number, opts?: { keepPrevious?: boolean }): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(path !== null);
  const [tick, setTick] = useState(0);
  const key = path === null ? null : `${path}?${JSON.stringify(params ?? {})}`;
  const lastKey = useRef<string | null>(null);

  useEffect(() => {
    if (key === null || path === null) {
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    // Keep previous data visible while refreshing the same query (no flashing).
    if (lastKey.current !== key && !opts?.keepPrevious) setData(null);
    lastKey.current = key;
    setLoading(true);
    setError(null);
    apiGet<T>(path, params, ctrl.signal)
      .then((d) => setData(d))
      .catch((e: Error) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);

  useEffect(() => {
    if (!refreshMs || key === null) return;
    const id = setInterval(() => setTick((t) => t + 1), refreshMs);
    return () => clearInterval(id);
  }, [refreshMs, key]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}
