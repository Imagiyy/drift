import { invoke } from '@forge/bridge';
import { useCallback, useEffect, useState } from 'react';

export interface ResolverState<T> {
  data: T | undefined;
  loading: boolean;
  error: string | undefined;
  reload: () => Promise<void>;
}

export async function callResolver<T>(functionKey: string, payload?: Record<string, unknown>): Promise<T> {
  return (await invoke<T>(functionKey, payload)) as T;
}

export function useResolver<T>(
  functionKey: string,
  payload?: Record<string, unknown>,
  enabled = true,
): ResolverState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | undefined>(undefined);
  const serializedPayload = JSON.stringify(payload ?? {});

  const reload = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setError(undefined);
    try {
      const parsed = JSON.parse(serializedPayload) as Record<string, unknown>;
      const result = await callResolver<T>(functionKey, parsed);
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [functionKey, serializedPayload, enabled]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, loading, error, reload };
}
