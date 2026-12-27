import '@testing-library/jest-dom/vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchInternetTimeMs,
  parseCloudflareTraceTimestampMs,
  parseIsoTimestampMs,
  useNetworkClock,
} from '../../src/hooks/useNetworkClock';
import { formatLocalDateKey } from '../../src/lib/timetable';

describe('useNetworkClock & Internet Date Auto-Detection', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses Cloudflare trace timestamps and ISO UTC responses accurately', () => {
    expect(
      parseCloudflareTraceTimestampMs('fl=678f51\nh=cloudflare.com\nts=1798374048.500\nloc=IN\n')
    ).toBe(1798374048500);
    expect(parseIsoTimestampMs('2026-12-27T12:20:49Z\n')).toBe(
      Date.parse('2026-12-27T12:20:49Z')
    );
    expect(parseCloudflareTraceTimestampMs('invalid')).toBeNull();
    expect(parseIsoTimestampMs('not-a-date')).toBeNull();
  });

  it('falls back to secondary time source when primary fails and returns null when offline', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce(
        new Response('2026-12-27T12:20:49Z\n', { status: 200 })
      );

    const epoch = await fetchInternetTimeMs(fetchMock);
    expect(epoch).toBeGreaterThanOrEqual(Date.parse('2026-12-27T12:20:49Z'));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const offlineFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('Offline'));
    expect(await fetchInternetTimeMs(offlineFetch)).toBeNull();
  });

  it('auto-detects accurate internet date as soon as online event fires', async () => {
    const skewedPast = Date.parse('2025-01-01T10:00:00Z');
    const realInternetMs = Date.parse('2026-12-27T12:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(skewedPast);

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    });

    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(`ts=${realInternetMs / 1000}\n`, { status: 200 })
    );

    const { result } = renderHook(() => useNetworkClock(undefined, { fetchImpl: fetchMock }));
    expect(formatLocalDateKey(result.current.clock())).toBe('2025-01-01');
    expect(result.current.isNetworkSynced).toBe(false);

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });

    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(result.current.isNetworkSynced).toBe(true);
    });
    expect(formatLocalDateKey(result.current.clock())).toBe('2026-12-27');
  });
});
