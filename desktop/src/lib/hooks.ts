import { useCallback, useEffect, useRef, useState } from 'react';
import { openEventStream, type StreamHandle } from './api';

export function usePolling<T>(loader: () => Promise<T>, intervalMs: number, enabled = true): {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  setData: (value: T | null) => void;
} {
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);

  const run = useCallback(async () => {
    try {
      const value = await loaderRef.current();
      if (!mounted.current) return;
      setData(value);
      setError(null);
    } catch (err) {
      if (!mounted.current) return;
      setError((err as Error).message);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (!enabled) { setLoading(false); return () => { mounted.current = false; }; }
    void run();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void run();
    }, intervalMs);
    const onVisible = () => { if (document.visibilityState === 'visible') void run(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, intervalMs, run]);

  return { data, error, loading, refresh: run, setData };
}

export function useEventStream(onEvent: (event: string, data: unknown) => void, enabled = true): void {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  useEffect(() => {
    if (!enabled) return;
    let handle: StreamHandle | null = null;
    let cancelled = false;
    void openEventStream((event, data) => handler.current(event, data))
      .then(h => { if (cancelled) h.close(); else handle = h; })
      .catch(() => { /* the page also polls as a fallback */ });
    return () => { cancelled = true; handle?.close(); };
  }, [enabled]);
}

export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
