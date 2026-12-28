import crypto from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type {
  ClientPlatform,
  LoginActivityEvent,
  TrackedAuthProvider,
  TrackedUserAccount,
} from '../../src/services/firebase/trackingRepo.js';
import { resolveAdminEnv, type AdminEnvConfig } from './adminService.js';
import { toBase64Url } from './otpService.js';

export interface ServiceAccountCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface AdminFirebaseOverview {
  ok: true;
  firebaseAdminConnected: boolean;
  projectId: string | null;
  authUserCount: number;
  firestoreDirectoryCount: number;
  users: TrackedUserAccount[];
  events: LoginActivityEvent[];
  missing: string[];
  warning?: string;
}

interface CachedAccessToken {
  cacheKey: string;
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedAccessToken | null = null;

export function resetFirebaseAdminCacheForTests(): void {
  cachedToken = null;
}

export function resolveServiceAccountCredentials(
  source: Record<string, string | undefined> = process.env,
  fallbackProjectId?: string
): ServiceAccountCredentials | null {
  const inlineJson = source.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineJson) {
    try {
      const parsed = JSON.parse(inlineJson) as {
        project_id?: string;
        client_email?: string;
        private_key?: string;
      };
      if (parsed.client_email && parsed.private_key) {
        return {
          projectId: parsed.project_id || fallbackProjectId || '',
          clientEmail: parsed.client_email,
          privateKey: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch {
      // Ignore invalid inline JSON cleanly and fall through.
    }
  }

  const clientEmail = source.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = source.FIREBASE_PRIVATE_KEY?.trim();
  if (clientEmail && privateKey) {
    return {
      projectId:
        source.FIREBASE_PROJECT_ID?.trim() ||
        source.VITE_FIREBASE_PROJECT_ID?.trim() ||
        fallbackProjectId ||
        '',
      clientEmail,
      privateKey: privateKey.replace(/\\n/g, '\n'),
    };
  }

  const gacPath = source.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (gacPath) {
    try {
      const resolved = path.isAbsolute(gacPath)
        ? gacPath
        : path.resolve(process.cwd(), gacPath);
      if (existsSync(resolved)) {
        const parsed = JSON.parse(readFileSync(resolved, 'utf8')) as {
          project_id?: string;
          client_email?: string;
          private_key?: string;
        };
        if (parsed.client_email && parsed.private_key) {
          return {
            projectId: parsed.project_id || fallbackProjectId || '',
            clientEmail: parsed.client_email,
            privateKey: parsed.private_key.replace(/\\n/g, '\n'),
          };
        }
      }
    } catch {
      // Ignore unreadable file cleanly.
    }
  }

  return null;
}

export async function getGoogleAdminAccessToken(
  creds: ServiceAccountCredentials,
  fetchFn: typeof fetch = fetch,
  nowMs: number = Date.now()
): Promise<string> {
  const cacheKey = `${creds.projectId}:${creds.clientEmail}`;
  if (cachedToken && cachedToken.cacheKey === cacheKey && cachedToken.expiresAtMs > nowMs + 60_000) {
    return cachedToken.accessToken;
  }

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + 3600;
  const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = toBase64Url(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: [
        'https://www.googleapis.com/auth/cloud-platform',
        'https://www.googleapis.com/auth/identitytoolkit',
        'https://www.googleapis.com/auth/datastore',
      ].join(' '),
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp,
    })
  );

  const signingInput = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(creds.privateKey).toString('base64url');
  const assertion = `${signingInput}.${signature}`;

  const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`Google OAuth token exchange failed (${tokenRes.status}): ${errText}`);
  }

  const body = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) {
    throw new Error('Google OAuth response did not contain an access_token.');
  }

  cachedToken = {
    cacheKey,
    accessToken: body.access_token,
    expiresAtMs: nowMs + (body.expires_in ?? 3600) * 1000,
  };
  return body.access_token;
}

interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
}

function decodeFirestoreFields(fields: Record<string, FirestoreRestValue> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    if (v.stringValue !== undefined) out[k] = v.stringValue;
    else if (v.booleanValue !== undefined) out[k] = v.booleanValue;
    else if (v.integerValue !== undefined) out[k] = Number(v.integerValue);
    else if (v.doubleValue !== undefined) out[k] = v.doubleValue;
    else if (v.timestampValue !== undefined) out[k] = v.timestampValue;
  }
  return out;
}

function epochMsToIso(raw?: string): string {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return new Date(0).toISOString();
  return new Date(num).toISOString();
}

interface IdentityToolkitUser {
  localId: string;
  email?: string;
  displayName?: string;
  emailVerified?: boolean;
  createdAt?: string;
  lastLoginAt?: string;
  customAttributes?: string;
  providerUserInfo?: Array<{ providerId?: string }>;
}

function inferProvider(info?: Array<{ providerId?: string }>): TrackedAuthProvider {
  const hasGoogle = info?.some((p) => p.providerId === 'google.com');
  return hasGoogle ? 'google' : 'email_otp';
}

function asPlatform(val: unknown): ClientPlatform {
  return val === 'android' || val === 'ios' ? val : 'web';
}

export async function fetchFirebaseAdminOverview(
  sourceEnv: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch
): Promise<AdminFirebaseOverview> {
  const env: AdminEnvConfig = resolveAdminEnv(sourceEnv);
  const creds = resolveServiceAccountCredentials(sourceEnv, env.firebaseProjectId);
  if (!creds || !creds.projectId) {
    return {
      ok: true,
      firebaseAdminConnected: false,
      projectId: env.firebaseProjectId ?? null,
      authUserCount: 0,
      firestoreDirectoryCount: 0,
      users: [],
      events: [],
      missing: ['FIREBASE_SERVICE_ACCOUNT_JSON'],
    };
  }

  const accessToken = await getGoogleAdminAccessToken(creds, fetchFn);
  const authUsers: IdentityToolkitUser[] = [];
  const authErrors: string[] = [];

  try {
    const authRes = await fetchFn(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
        creds.projectId
      )}/accounts:batchGet?maxResults=500`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (authRes.ok) {
      const data = (await authRes.json()) as { users?: IdentityToolkitUser[] };
      if (Array.isArray(data.users)) {
        authUsers.push(...data.users);
      }
    } else {
      authErrors.push(`Auth list failed (${authRes.status})`);
    }
  } catch (err) {
    authErrors.push(err instanceof Error ? err.message : 'Auth lookup failed');
  }

  // Ensure configured admin account carries Firebase role: 'admin' claim automatically.
  if (env.adminEmail) {
    const adminAuthUser = authUsers.find(
      (u) => (u.email ?? '').trim().toLowerCase() === env.adminEmail
    );
    if (adminAuthUser) {
      let hasAdminClaim = false;
      try {
        const claims = adminAuthUser.customAttributes
          ? (JSON.parse(adminAuthUser.customAttributes) as Record<string, unknown>)
          : {};
        hasAdminClaim = claims.role === 'admin';
      } catch {
        hasAdminClaim = false;
      }
      if (!hasAdminClaim) {
        await fetchFn(
          `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
            creds.projectId
          )}/accounts:update`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              localId: adminAuthUser.localId,
              customAttributes: JSON.stringify({ role: 'admin' }),
              emailVerified: true,
            }),
          }
        ).catch(() => {});
      }
    }
  }

  const directoryByUid = new Map<string, TrackedUserAccount>();
  try {
    const dirRes = await fetchFn(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        creds.projectId
      )}/databases/(default)/documents/accountDirectory?pageSize=250`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (dirRes.ok) {
      const data = (await dirRes.json()) as {
        documents?: Array<{ name: string; fields?: Record<string, FirestoreRestValue> }>;
      };
      for (const docSnap of data.documents ?? []) {
        const docUid = docSnap.name.split('/').pop() || '';
        const fields = decodeFirestoreFields(docSnap.fields);
        if (!docUid) continue;
        directoryByUid.set(docUid, {
          uid: docUid,
          email: String(fields.email ?? '').toLowerCase(),
          displayName: String(fields.displayName ?? 'Student'),
          authProvider: fields.authProvider === 'google' ? 'google' : 'email_otp',
          role: fields.role === 'admin' ? 'admin' : 'student',
          emailVerified: Boolean(fields.emailVerified),
          ...(typeof fields.otpVerifiedAt === 'string'
            ? { otpVerifiedAt: fields.otpVerifiedAt }
            : {}),
          lastLoginStatus: fields.lastLoginStatus === 'otp_pending' ? 'otp_pending' : 'verified',
          onboardingCompleted: Boolean(fields.onboardingCompleted),
          ...(typeof fields.collegeName === 'string'
            ? { collegeName: fields.collegeName }
            : {}),
          ...(typeof fields.course === 'string' ? { course: fields.course } : {}),
          ...(typeof fields.semesterLabel === 'string'
            ? { semesterLabel: fields.semesterLabel }
            : {}),
          loginCount: Number(fields.loginCount ?? 1) || 1,
          firstLoginAt: String(fields.firstLoginAt ?? new Date().toISOString()),
          lastLoginAt: String(fields.lastLoginAt ?? new Date().toISOString()),
          lastPlatform: asPlatform(fields.lastPlatform),
          ...(typeof fields.userAgentSummary === 'string'
            ? { userAgentSummary: fields.userAgentSummary }
            : {}),
          updatedAt: String(fields.updatedAt ?? new Date().toISOString()),
        });
      }
    }
  } catch {
    // Non-fatal if accountDirectory hasn't been created yet.
  }

  // Merge Firebase Auth users with Firestore accountDirectory so ALL existing signed-up users appear.
  const mergedByUid = new Map<string, TrackedUserAccount>(directoryByUid);
  for (const authUser of authUsers) {
    const uid = authUser.localId;
    const email = (authUser.email ?? '').trim().toLowerCase();
    if (!uid || !email) continue;

    let isClaimAdmin = false;
    try {
      const claims = authUser.customAttributes
        ? (JSON.parse(authUser.customAttributes) as Record<string, unknown>)
        : {};
      isClaimAdmin = claims.role === 'admin';
    } catch {
      isClaimAdmin = false;
    }

    const existing = mergedByUid.get(uid);
    const provider = inferProvider(authUser.providerUserInfo);
    const authCreatedIso = epochMsToIso(authUser.createdAt);
    const authLastLoginIso = epochMsToIso(authUser.lastLoginAt || authUser.createdAt);
    const isAdminEmail = Boolean(env.adminEmail) && email === env.adminEmail;
    const isRegistered =
      Boolean(existing?.emailVerified) ||
      Boolean(authUser.emailVerified) ||
      provider === 'google' ||
      isClaimAdmin ||
      isAdminEmail;

    if (existing) {
      mergedByUid.set(uid, {
        ...existing,
        email: existing.email || email,
        displayName: isRegistered
          ? (existing.displayName && existing.displayName !== 'Not Registered User'
              ? existing.displayName
              : authUser.displayName?.trim() || email.split('@')[0] || 'Student')
          : 'Not Registered User',
        role: isClaimAdmin || isAdminEmail ? 'admin' : existing.role,
        emailVerified: isRegistered,
        lastLoginStatus: isRegistered ? existing.lastLoginStatus : 'otp_pending',
        onboardingCompleted: isRegistered ? existing.onboardingCompleted : false,
        lastLoginAt:
          authLastLoginIso > existing.lastLoginAt ? authLastLoginIso : existing.lastLoginAt,
      });
    } else {
      mergedByUid.set(uid, {
        uid,
        email,
        displayName: isRegistered
          ? authUser.displayName?.trim() || email.split('@')[0] || 'Student'
          : 'Not Registered User',
        authProvider: provider,
        role: isClaimAdmin || isAdminEmail ? 'admin' : 'student',
        emailVerified: isRegistered,
        lastLoginStatus: isRegistered ? 'verified' : 'otp_pending',
        onboardingCompleted: false,
        loginCount: 1,
        firstLoginAt: authCreatedIso,
        lastLoginAt: authLastLoginIso,
        lastPlatform: 'web',
        userAgentSummary: 'Firebase Auth Record',
        updatedAt: authLastLoginIso,
      });
    }
  }

  const events: LoginActivityEvent[] = [];
  try {
    const evtRes = await fetchFn(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        creds.projectId
      )}/databases/(default)/documents/loginEvents?pageSize=200`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (evtRes.ok) {
      const data = (await evtRes.json()) as {
        documents?: Array<{ name: string; fields?: Record<string, FirestoreRestValue> }>;
      };
      for (const docSnap of data.documents ?? []) {
        const id = docSnap.name.split('/').pop() || '';
        const fields = decodeFirestoreFields(docSnap.fields);
        if (!id) continue;
        events.push({
          id,
          uid: String(fields.uid ?? ''),
          email: String(fields.email ?? '').toLowerCase(),
          displayName: String(fields.displayName ?? 'Student'),
          authProvider: fields.authProvider === 'google' ? 'google' : 'email_otp',
          eventType:
            fields.eventType === 'google_login' ||
            fields.eventType === 'signup_otp_pending' ||
            fields.eventType === 'login_otp_pending'
              ? fields.eventType
              : 'otp_verified',
          platform: asPlatform(fields.platform),
          ...(typeof fields.userAgentSummary === 'string'
            ? { userAgentSummary: fields.userAgentSummary }
            : {}),
          createdAt: String(fields.createdAt ?? new Date().toISOString()),
        });
      }
    }
  } catch {
    // Non-fatal if loginEvents hasn't been created yet.
  }

  const users = Array.from(mergedByUid.values()).sort((a, b) =>
    b.lastLoginAt.localeCompare(a.lastLoginAt)
  );
  events.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    ok: true,
    firebaseAdminConnected: true,
    projectId: creds.projectId,
    authUserCount: authUsers.length,
    firestoreDirectoryCount: directoryByUid.size,
    users,
    events,
    missing: [],
    ...(authErrors.length > 0 ? { warning: authErrors.join('; ') } : {}),
  };
}

export interface AdminAuthLookupUser {
  uid: string;
  email: string;
  displayName?: string;
  emailVerified: boolean;
  isAdminClaim: boolean;
}

export async function lookupFirebaseAuthUserByEmail(
  emailInput: string,
  sourceEnv: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch
): Promise<AdminAuthLookupUser | null> {
  const env: AdminEnvConfig = resolveAdminEnv(sourceEnv);
  const creds = resolveServiceAccountCredentials(sourceEnv, env.firebaseProjectId);
  if (!creds || !creds.projectId) {
    throw new Error('FIREBASE_ADMIN_NOT_CONFIGURED');
  }

  const normalizedEmail = emailInput.trim().toLowerCase();
  if (!normalizedEmail) return null;

  const accessToken = await getGoogleAdminAccessToken(creds, fetchFn);
  const res = await fetchFn(
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      creds.projectId
    )}/accounts:lookup`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: [normalizedEmail] }),
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Firebase Auth lookup failed (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as { users?: IdentityToolkitUser[] };
  const found = data.users?.[0];
  if (!found?.localId) return null;

  let isAdminClaim = false;
  try {
    const claims = found.customAttributes
      ? (JSON.parse(found.customAttributes) as Record<string, unknown>)
      : {};
    isAdminClaim = claims.role === 'admin';
  } catch {
    isAdminClaim = false;
  }

  return {
    uid: found.localId,
    email: (found.email ?? normalizedEmail).trim().toLowerCase(),
    displayName: found.displayName?.trim() || undefined,
    emailVerified: Boolean(found.emailVerified),
    isAdminClaim,
  };
}

export async function updateFirebaseUserPasswordByAdmin(
  uid: string,
  newPassword: string,
  sourceEnv: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  const env: AdminEnvConfig = resolveAdminEnv(sourceEnv);
  const creds = resolveServiceAccountCredentials(sourceEnv, env.firebaseProjectId);
  if (!creds || !creds.projectId) {
    throw new Error('FIREBASE_ADMIN_NOT_CONFIGURED');
  }

  const accessToken = await getGoogleAdminAccessToken(creds, fetchFn);
  const res = await fetchFn(
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      creds.projectId
    )}/accounts:update`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        localId: uid,
        password: newPassword,
        emailVerified: true,
      }),
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Unable to update password in Firebase Auth (${res.status}): ${errText}`);
  }
}

export interface DeleteFirebaseUserResult {
  ok: true;
  uid: string;
  deletedAuthUser: boolean;
  deletedFirestoreDocs: number;
}

const USER_SUBCOLLECTIONS = [
  'profile',
  'subjects',
  'timetable',
  'attendance',
  'settings',
  'setupDraft',
] as const;

export async function deleteFirebaseUserCompletely(
  uidInput: string,
  sourceEnv: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch
): Promise<DeleteFirebaseUserResult> {
  const uid = uidInput.trim();
  if (!uid) {
    throw new Error('Target user ID is required.');
  }

  const env: AdminEnvConfig = resolveAdminEnv(sourceEnv);
  const creds = resolveServiceAccountCredentials(sourceEnv, env.firebaseProjectId);
  if (!creds || !creds.projectId) {
    throw new Error('FIREBASE_ADMIN_NOT_CONFIGURED');
  }

  const accessToken = await getGoogleAdminAccessToken(creds, fetchFn);
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  // Safety check: verify target is not an admin user
  const lookupRes = await fetchFn(
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      creds.projectId
    )}/accounts:lookup`,
    {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ localId: [uid] }),
    }
  );

  let authUserExists = false;
  if (lookupRes.ok) {
    const lookupData = (await lookupRes.json()) as { users?: IdentityToolkitUser[] };
    const targetUser = lookupData.users?.[0];
    if (targetUser) {
      authUserExists = true;
      const targetEmail = (targetUser.email ?? '').trim().toLowerCase();
      let isClaimAdmin = false;
      try {
        const claims = targetUser.customAttributes
          ? (JSON.parse(targetUser.customAttributes) as Record<string, unknown>)
          : {};
        isClaimAdmin = claims.role === 'admin';
      } catch {
        isClaimAdmin = false;
      }
      if (isClaimAdmin || (env.adminEmail && targetEmail === env.adminEmail)) {
        throw new Error('CANNOT_DELETE_ADMIN');
      }
    }
  }

  let deletedAuthUser = false;
  if (authUserExists) {
    const delAuthRes = await fetchFn(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
        creds.projectId
      )}/accounts:delete`,
      {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ localId: uid }),
      }
    );
    if (!delAuthRes.ok) {
      const errBody = await delAuthRes.text().catch(() => '');
      if (!/USER_NOT_FOUND/i.test(errBody)) {
        throw new Error(`Unable to delete Firebase Auth account (${delAuthRes.status}): ${errBody}`);
      }
    } else {
      deletedAuthUser = true;
    }
  }

  const docsBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    creds.projectId
  )}/databases/(default)/documents`;
  const docPathsToDelete = new Set<string>([`accountDirectory/${encodeURIComponent(uid)}`]);

  for (const subcol of USER_SUBCOLLECTIONS) {
    const listUrl = `${docsBase}/users/${encodeURIComponent(uid)}/${subcol}?pageSize=300`;
    const listRes = await fetchFn(listUrl, { headers: authHeaders });
    if (!listRes.ok) continue;
    const listJson = (await listRes.json()) as { documents?: Array<{ name?: string }> };
    for (const docItem of listJson.documents ?? []) {
      const marker = '/databases/(default)/documents/';
      const idx = docItem.name?.indexOf(marker) ?? -1;
      if (idx >= 0 && docItem.name) {
        docPathsToDelete.add(docItem.name.slice(idx + marker.length));
      }
    }
  }

  // Query loginEvents matching uid so login history is also wiped cleanly
  const queryRes = await fetchFn(`${docsBase}:runQuery`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'loginEvents' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'uid' },
            op: 'EQUAL',
            value: { stringValue: uid },
          },
        },
        limit: 300,
      },
    }),
  });
  if (queryRes.ok) {
    const rows = (await queryRes.json().catch(() => [])) as Array<{
      document?: { name?: string };
    }>;
    for (const row of rows) {
      const marker = '/databases/(default)/documents/';
      const docName = row.document?.name;
      const idx = docName?.indexOf(marker) ?? -1;
      if (idx >= 0 && docName) {
        docPathsToDelete.add(docName.slice(idx + marker.length));
      }
    }
  }

  let deletedFirestoreDocs = 0;
  for (const relPath of docPathsToDelete) {
    const delRes = await fetchFn(`${docsBase}/${relPath}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    if (delRes.ok) {
      deletedFirestoreDocs += 1;
    }
  }

  return {
    ok: true,
    uid,
    deletedAuthUser,
    deletedFirestoreDocs,
  };
}
