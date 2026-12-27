import { useCallback, useEffect, useRef, useState } from 'react';

const OFFSET_STORAGE_KEY = 'attendx_clock_offset_ms';
const MIN_VALID_EPOCH_MS = 1_600_000_000_000; // Sep 2020 sanity floor
const RESYNC_INTERVAL_MS = 5 * 60 * 1000;

export function parseCloudflareTraceTimestampMs(body: string): number | null {
  const match = /^ts=([0-9]+(?:\.[0-9]+)?)$/m.exec(body);
  if (!match) return null;
  const epochMs = Math.round(Number(match[1]) * 1000);
  if (!Number.isFinite(epochMs) || epochMs < MIN_VALID_EPOCH_MS) return null;
  return epochMs;
}

export function parseIsoTimestampMs(body: string): number | null {
  const epochMs = Date.parse(body.trim());
  if (!Number.isFinite(epochMs) || epochMs < MIN_VALID_EPOCH_MS) return null;
  return epochMs;
}

async function fetchWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = 3500
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetchImpl(url, { cache: 'no-store' });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { cache: 'no-store', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Queries reliable CORS-enabled internet time endpoints to determine the real
 * current UTC epoch milliseconds even when the local device clock is skewed.
 */
export async function fetchInternetTimeMs(
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<number | null> {
  if (typeof fetchImpl !== 'function') return null;

  const sources: ReadonlyArray<{
    url: string;
    parse: (body: string) => number | null;
  }> = [
    {
      url: 'https://cloudflare.com/cdn-cgi/trace',
      parse: parseCloudflareTraceTimestampMs,
    },
    {
      url: 'https://time.akamai.com/?iso',
      parse: parseIsoTimestampMs,
    },
  ];

  for (const source of sources) {
    try {
      const t0 = Date.now();
      const res = await fetchWithTimeout(source.url, fetchImpl);
      const t1 = Date.now();
      if (!res.ok) continue;
      const body = await res.text();
      const parsed = source.parse(body);
      if (parsed !== null) {
        return parsed + Math.round((t1 - t0) / 2);
      }
    } catch {
      // Try next endpoint cleanly when offline or blocked
    }
  }

  return null;
}

function readCachedOffsetMs(): number {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return 0;
    const raw = window.sessionStorage.getItem(OFFSET_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeCachedOffsetMs(offsetMs: number): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(OFFSET_STORAGE_KEY, String(offsetMs));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export interface UseNetworkClockResult {
  clock: () => Date;
  isNetworkSynced: boolean;
  isOnline: boolean;
}

/**
 * Provides a clock that automatically syncs with internet time as soon as
 * network access becomes available (`online` event, focus, or initial mount),
 * updating day and date across the entire app. Honors an explicit test `clock`
 * override deterministically without performing network calls.
 */
export function useNetworkClock(
  overrideClock?: () => Date,
  options?: { fetchImpl?: typeof fetch }
): UseNetworkClockResult {
  const customFetch = options?.fetchImpl;
  const shouldSyncNetwork =
    !overrideClock &&
    (Boolean(customFetch) || import.meta.env.MODE !== 'test');

  const [offsetMs, setOffsetMs] = useState<number>(() =>
    overrideClock ? 0 : readCachedOffsetMs()
  );
  const [isNetworkSynced, setIsNetworkSynced] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [, setTick] = useState(0);

  const lastAttemptRef = useRef(0);
  const syncingRef = useRef(false);
  const offsetRef = useRef(offsetMs);

  useEffect(() => {
    offsetRef.current = offsetMs;
  }, [offsetMs]);

  useEffect(() => {
    if (!shouldSyncNetwork || typeof window === 'undefined') return;

    let cancelled = false;

    const runSync = async (force = false) => {
      if (syncingRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const nowMs = Date.now();
      if (!force && nowMs - lastAttemptRef.current < RESYNC_INTERVAL_MS) return;

      syncingRef.current = true;
      lastAttemptRef.current = nowMs;

      try {
        const internetEpochMs = await fetchInternetTimeMs(
          customFetch ?? globalThis.fetch
        );
        if (cancelled || internetEpochMs === null) return;
        const measuredOffset = internetEpochMs - Date.now();
        // Ignore sub-2s jitter to preserve smooth local clock continuity
        const nextOffset = Math.abs(measuredOffset) < 2000 ? 0 : measuredOffset;
        offsetRef.current = nextOffset;
        writeCachedOffsetMs(nextOffset);
        setOffsetMs(nextOffset);
        setIsNetworkSynced(true);
      } finally {
        syncingRef.current = false;
      }
    };

    void runSync(true);

    const handleOnline = () => {
      setIsOnline(true);
      void runSync(true);
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    const handleVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void runSync(false);
      }
      setTick((t) => t + 1);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleVisible);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisible);
    }

    let minuteTimer: ReturnType<typeof setTimeout> | undefined;
    const armMinuteTick = () => {
      const currentEpoch = Date.now() + offsetRef.current;
      const msUntilNextMin = Math.max(250, 60_050 - (currentEpoch % 60_000));
      minuteTimer = setTimeout(() => {
        if (cancelled) return;
        setTick((t) => t + 1);
        armMinuteTick();
      }, msUntilNextMin);
    };
    armMinuteTick();

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleVisible);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisible);
      }
      if (minuteTimer !== undefined) {
        clearTimeout(minuteTimer);
      }
    };
  }, [shouldSyncNetwork, customFetch]);

  const liveClock = useCallback(() => new Date(Date.now() + offsetMs), [offsetMs]);

  if (overrideClock) {
    return {
      clock: overrideClock,
      isNetworkSynced: false,
      isOnline: true,
    };
  }

  return {
    clock: liveClock,
    isNetworkSynced,
    isOnline,
  };
}
