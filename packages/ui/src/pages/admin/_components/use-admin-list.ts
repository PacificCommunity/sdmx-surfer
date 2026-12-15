import { useCallback, useEffect, useState } from "react";
import { requestJson, type RequestResult } from "../../../lib/request-json";

export interface AdminList<T> {
  /** The list under `key` in the route's answer; null until a load succeeds. */
  rows: T[] | null;
  /** Why the last load or action failed, in the route's words. */
  error: string | null;
  /**
   * An admin write: a refusal (demoting the last administrator, say) becomes
   * `error` rather than a click that silently does nothing; success reloads
   * the list.
   */
  act: <R>(url: string, init: RequestInit) => Promise<RequestResult<R>>;
}

/** An admin page's list, loaded from `url`, and the writes that change it. */
export function useAdminList<T>(url: string, key: string): AdminList<T> {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await requestJson<Record<string, T[] | undefined>>(url);
    if (result.ok) setRows(result.data[key] ?? []);
    else setError(result.error);
  }, [url, key]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = useCallback(
    async <R>(actionUrl: string, init: RequestInit): Promise<RequestResult<R>> => {
      setError(null);
      const result = await requestJson<R>(actionUrl, init);
      if (result.ok) await load();
      else setError(result.error);
      return result;
    },
    [load],
  );

  return { rows, error, act };
}
