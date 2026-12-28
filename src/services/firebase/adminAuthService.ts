import type { LoginActivityEvent, TrackedUserAccount } from './trackingRepo';

export interface AdminSessionRecord {
  email: string;
  displayName: string;
  uid: string;
  adminToken: string;
  expiresAt?: string;
}

export interface AdminFirebaseOverviewResult {
  ok: boolean;
  firebaseAdminConnected: boolean;
  projectId: string | null;
  authUserCount: number;
  firestoreDirectoryCount: number;
  users: TrackedUserAccount[];
  events: LoginActivityEvent[];
  missing: string[];
  warning?: string;
}

export interface AdminSessionCheckResult {
  isAdmin: boolean;
  needsPasswordCheck?: boolean;
  email?: string;
  displayName?: string;
  adminToken?: string;
}

const ADMIN_SESSION_STORAGE_KEY = 'attendx_admin_session_v1';

function buildApiUrl(path: string): string {
  const env = import.meta.env as Record<string, string | undefined> | undefined;
  const base = (env?.VITE_OTP_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

export function readStoredAdminSession(): AdminSessionRecord | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AdminSessionRecord>;
    if (
      typeof parsed.email === 'string' &&
      parsed.email.length > 0 &&
      typeof parsed.adminToken === 'string' &&
      parsed.adminToken.length > 0
    ) {
      if (parsed.expiresAt && Date.now() > new Date(parsed.expiresAt).getTime()) {
        window.localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
        return null;
      }
      return {
        email: parsed.email,
        displayName: parsed.displayName || 'Shaurya Bhatia (Admin)',
        uid: parsed.uid || 'admin_shaurya',
        adminToken: parsed.adminToken,
        expiresAt: parsed.expiresAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredAdminSession(record: AdminSessionRecord): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage errors cleanly.
  }
}

export function clearStoredAdminSession(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors cleanly.
  }
}

export async function verifyAdminCredentials(
  email: string,
  password: string
): Promise<AdminSessionRecord | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const response = await fetch(buildApiUrl('/api/admin/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      isAdmin?: boolean;
      email?: string;
      displayName?: string;
      uid?: string;
      adminToken?: string;
      expiresAt?: string;
    } | null;
    if (!payload?.ok || !payload.isAdmin || !payload.adminToken || !payload.email) {
      return null;
    }
    return {
      email: payload.email,
      displayName: payload.displayName || 'Shaurya Bhatia (Admin)',
      uid: payload.uid || 'admin_shaurya',
      adminToken: payload.adminToken,
      expiresAt: payload.expiresAt,
    };
  } catch {
    return null;
  }
}

export async function verifyAdminSession(params?: {
  adminToken?: string;
  idToken?: string;
}): Promise<AdminSessionCheckResult> {
  if (typeof fetch !== 'function') return { isAdmin: false };
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (params?.idToken) {
      headers.Authorization = `Bearer ${params.idToken}`;
    }
    const response = await fetch(buildApiUrl('/api/admin/session'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...(params?.adminToken ? { adminToken: params.adminToken } : {}),
      }),
    });
    if (!response.ok) return { isAdmin: false };
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      isAdmin?: boolean;
      needsPasswordCheck?: boolean;
      email?: string;
      displayName?: string;
      adminToken?: string;
    } | null;
    if (!payload?.ok) {
      return { isAdmin: false };
    }
    if (!payload.isAdmin) {
      return {
        isAdmin: false,
        needsPasswordCheck: Boolean(payload.needsPasswordCheck),
      };
    }
    return {
      isAdmin: true,
      email: payload.email,
      displayName: payload.displayName,
      adminToken: payload.adminToken,
    };
  } catch {
    return { isAdmin: false };
  }
}

export async function fetchAdminFirebaseOverview(params?: {
  adminToken?: string;
  idToken?: string;
}): Promise<AdminFirebaseOverviewResult | null> {
  if (typeof fetch !== 'function') return null;
  const token = params?.adminToken || params?.idToken;
  if (!token) return null;

  try {
    const response = await fetch(buildApiUrl('/api/admin/overview'), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as
      | AdminFirebaseOverviewResult
      | null;
    if (!payload?.ok) return null;
    return payload;
  } catch {
    return null;
  }
}

export interface AdminDeleteUserResponse {
  ok: boolean;
  uid: string;
  deletedAuthUser?: boolean;
  deletedFirestoreDocs?: number;
  code?: string;
  error?: string;
}

export async function deleteAdminTrackedUser(params: {
  uid: string;
  email?: string;
  adminToken?: string;
  idToken?: string;
}): Promise<AdminDeleteUserResponse> {
  if (typeof fetch !== 'function') {
    return { ok: false, uid: params.uid, code: 'NETWORK_UNAVAILABLE', error: 'Fetch unavailable.' };
  }
  const token = params.adminToken || params.idToken;
  if (!token) {
    return {
      ok: false,
      uid: params.uid,
      code: 'ADMIN_REQUIRED',
      error: 'Admin session token is required to delete users.',
    };
  }

  try {
    const response = await fetch(buildApiUrl('/api/admin/delete-user'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        uid: params.uid,
        ...(params.email ? { email: params.email } : {}),
      }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      uid?: string;
      deletedAuthUser?: boolean;
      deletedFirestoreDocs?: number;
      code?: string;
      error?: string;
    };

    if (!response.ok || !payload.ok) {
      return {
        ok: false,
        uid: params.uid,
        code: payload.code || `HTTP_${response.status}`,
        error: payload.error || `Unable to delete user (HTTP ${response.status}).`,
      };
    }

    return {
      ok: true,
      uid: payload.uid || params.uid,
      deletedAuthUser: payload.deletedAuthUser,
      deletedFirestoreDocs: payload.deletedFirestoreDocs,
    };
  } catch (err) {
    return {
      ok: false,
      uid: params.uid,
      code: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : 'Network error deleting user.',
    };
  }
}
