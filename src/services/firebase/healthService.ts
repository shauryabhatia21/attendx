import { doc, getDoc } from 'firebase/firestore';
import { logger } from '../../lib/logger';
import { withTimeout } from '../../lib/timeout';
import type { HealthCheckResult } from '../../types/domain';
import {
  getFirebaseAuth,
  getFirebaseDb,
  isEmulatorEnabled,
  isFirebaseConfigured,
} from './config';

const DEFAULT_HEALTH_TIMEOUT_MS = 5_000;

export interface DetailedHealthCheckResult extends HealthCheckResult {
  firebaseConfigured: boolean;
  emulatorMode: boolean;
  staticHealthOk: boolean;
  latencyMs: number | null;
}

interface StaticHealthPayload {
  service?: string;
  status?: string;
  version?: string;
}

async function fetchStaticHealth(timeoutMs: number): Promise<{
  ok: boolean;
  service: string;
  version: string;
}> {
  if (typeof fetch !== 'function') {
    return { ok: false, service: 'attendx', version: '1.0.0' };
  }

  try {
    const response = await withTimeout(
      fetch('/health.json', { cache: 'no-store' }),
      timeoutMs,
      'Static health fetch'
    );
    if (!response.ok) {
      return { ok: false, service: 'attendx', version: '1.0.0' };
    }
    const payload = (await response.json()) as StaticHealthPayload;
    return {
      ok: payload.status === 'ok',
      service: typeof payload.service === 'string' ? payload.service : 'attendx',
      version: typeof payload.version === 'string' ? payload.version : '1.0.0',
    };
  } catch {
    return { ok: false, service: 'attendx', version: '1.0.0' };
  }
}

function isFirestorePermissionDenied(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    String((error as { code: unknown }).code) === 'permission-denied'
  );
}

export async function checkSystemHealth(options?: {
  timeoutMs?: number;
}): Promise<DetailedHealthCheckResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  const timestamp = new Date().toISOString();
  const firebaseConfigured = isFirebaseConfigured();
  const emulatorMode = isEmulatorEnabled();

  const staticCheck = await fetchStaticHealth(timeoutMs);
  const auth = getFirebaseAuth();
  const db = getFirebaseDb();
  const authReady = Boolean(auth);

  if (!db) {
    const detail = 'Not connected yet.';
    return {
      ok: staticCheck.ok,
      service: staticCheck.service,
      version: staticCheck.version,
      firestoreReachable: false,
      authReady,
      firebaseConfigured,
      emulatorMode,
      staticHealthOk: staticCheck.ok,
      latencyMs: null,
      timestamp,
      detail,
    };
  }

  const startedAt = Date.now();
  let firestoreReachable = false;
  let detail = '';

  try {
    const targetUid = auth?.currentUser?.uid ?? '__health_ping__';
    await withTimeout(
      getDoc(doc(db, 'users', targetUid, 'profile', 'default')),
      timeoutMs,
      'Firestore connectivity check'
    );
    firestoreReachable = true;
    const latencyMs = Math.max(1, Date.now() - startedAt);
    detail = `Connected (${latencyMs}ms)`;

    return {
      ok: firestoreReachable,
      service: staticCheck.service,
      version: staticCheck.version,
      firestoreReachable,
      authReady,
      firebaseConfigured,
      emulatorMode,
      staticHealthOk: staticCheck.ok,
      latencyMs,
      timestamp,
      detail,
    };
  } catch (error) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (isFirestorePermissionDenied(error)) {
      firestoreReachable = true;
      detail = `Connected (${latencyMs}ms)`;

      return {
        ok: true,
        service: staticCheck.service,
        version: staticCheck.version,
        firestoreReachable: true,
        authReady,
        firebaseConfigured,
        emulatorMode,
        staticHealthOk: staticCheck.ok,
        latencyMs,
        timestamp,
        detail,
      };
    }

    detail =
      error instanceof Error
        ? `Connection failed: ${error.message}`
        : 'Connection failed.';
    logger.warn('health.firestore.unreachable', { error, latencyMs });

    return {
      ok: false,
      service: staticCheck.service,
      version: staticCheck.version,
      firestoreReachable: false,
      authReady,
      firebaseConfigured,
      emulatorMode,
      staticHealthOk: staticCheck.ok,
      latencyMs,
      timestamp,
      detail,
    };
  }
}
