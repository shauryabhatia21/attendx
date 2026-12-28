import { getApps } from 'firebase/app';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';

export type TrackedAuthProvider = 'email_otp' | 'google';
export type TrackedLoginStatus = 'verified' | 'otp_pending';
export type TrackedLoginEventType =
  | 'signup_otp_pending'
  | 'login_otp_pending'
  | 'otp_verified'
  | 'google_login';
export type ClientPlatform = 'web' | 'android' | 'ios';

export interface TrackedUserAccount {
  uid: string;
  email: string;
  displayName: string;
  authProvider: TrackedAuthProvider;
  role: 'student' | 'admin';
  emailVerified: boolean;
  otpVerifiedAt?: string;
  lastLoginStatus: TrackedLoginStatus;
  onboardingCompleted: boolean;
  collegeName?: string;
  course?: string;
  semesterLabel?: string;
  loginCount: number;
  firstLoginAt: string;
  lastLoginAt: string;
  lastPlatform: ClientPlatform;
  userAgentSummary?: string;
  updatedAt: string;
}

export interface LoginActivityEvent {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  authProvider: TrackedAuthProvider;
  eventType: TrackedLoginEventType;
  platform: ClientPlatform;
  userAgentSummary?: string;
  createdAt: string;
}

function getActiveFirestore(): Firestore | null {
  const app = getApps()[0];
  return app ? getFirestore(app) : null;
}

export function detectClientPlatform(): ClientPlatform {
  const g = globalThis as {
    Capacitor?: { getPlatform?: () => string };
    navigator?: { userAgent?: string };
  };
  const capPlatform = g.Capacitor?.getPlatform?.();
  if (capPlatform === 'android') return 'android';
  if (capPlatform === 'ios') return 'ios';
  const ua = g.navigator?.userAgent ?? '';
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  return 'web';
}

export function summarizeUserAgent(): string {
  const ua = (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent;
  if (!ua) return 'Unknown client';
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome/')
      ? 'Chrome'
      : ua.includes('Firefox/')
        ? 'Firefox'
        : ua.includes('Safari/')
          ? 'Safari'
          : 'App WebView';
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X/i.test(ua)
          ? 'macOS'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Device';
  return `${browser} · ${os}`;
}

export async function recordAuthActivity(params: {
  uid: string;
  email: string;
  displayName?: string | null;
  authProvider: TrackedAuthProvider;
  eventType: TrackedLoginEventType;
  isAdmin?: boolean;
  verifiedAt?: string;
}): Promise<void> {
  const db = getActiveFirestore();
  if (!db || !params.uid || !params.email) return;

  const nowIso = new Date().toISOString();
  const platform = detectClientPlatform();
  const userAgentSummary = summarizeUserAgent();
  const normalizedEmail = params.email.trim().toLowerCase();
  const isCompletedLogin =
    params.eventType === 'otp_verified' || params.eventType === 'google_login';

  const accountRef = doc(db, 'accountDirectory', params.uid);
  const existingSnap = await getDoc(accountRef);
  const existing = existingSnap.exists()
    ? (existingSnap.data() as Partial<TrackedUserAccount>)
    : null;

  const isRegistered =
    isCompletedLogin || Boolean(existing?.emailVerified) || params.authProvider === 'google';

  const rawName = params.displayName?.trim() || '';
  const sanitizedExistingName =
    existing?.displayName && existing.displayName !== 'Not Registered User'
      ? existing.displayName
      : '';
  const resolvedName = isRegistered
    ? (rawName && rawName !== 'Not Registered User' ? rawName : sanitizedExistingName) ||
      normalizedEmail.split('@')[0] ||
      'Student'
    : 'Not Registered User';

  const nextLoginCount = isCompletedLogin
    ? Math.max(1, Number(existing?.loginCount ?? 0) + 1)
    : Math.max(1, Number(existing?.loginCount ?? 0));

  const nextRole: 'student' | 'admin' = params.isAdmin
    ? 'admin'
    : existing?.role === 'admin'
      ? 'admin'
      : 'student';

  const payload: TrackedUserAccount = {
    uid: params.uid,
    email: normalizedEmail,
    displayName: resolvedName,
    authProvider: params.authProvider,
    role: nextRole,
    emailVerified: isRegistered,
    ...(isRegistered && params.verifiedAt
      ? { otpVerifiedAt: params.verifiedAt }
      : isRegistered && existing?.otpVerifiedAt
        ? { otpVerifiedAt: existing.otpVerifiedAt }
        : {}),
    lastLoginStatus: isCompletedLogin ? 'verified' : 'otp_pending',
    onboardingCompleted: isRegistered ? Boolean(existing?.onboardingCompleted) : false,
    ...(isRegistered && existing?.collegeName ? { collegeName: existing.collegeName } : {}),
    ...(isRegistered && existing?.course ? { course: existing.course } : {}),
    ...(isRegistered && existing?.semesterLabel ? { semesterLabel: existing.semesterLabel } : {}),
    loginCount: nextLoginCount,
    firstLoginAt: existing?.firstLoginAt || nowIso,
    lastLoginAt: nowIso,
    lastPlatform: platform,
    userAgentSummary,
    updatedAt: nowIso,
  };

  await setDoc(accountRef, payload, { merge: true });

  await addDoc(collection(db, 'loginEvents'), {
    uid: params.uid,
    email: normalizedEmail,
    displayName: resolvedName,
    authProvider: params.authProvider,
    eventType: params.eventType,
    platform,
    userAgentSummary,
    createdAt: nowIso,
  });
}

export async function syncTrackedProfileMetadata(params: {
  uid: string;
  email?: string;
  displayName?: string;
  collegeName?: string;
  course?: string;
  semesterLabel?: string;
  onboardingCompleted?: boolean;
}): Promise<void> {
  const db = getActiveFirestore();
  if (!db || !params.uid) return;

  const accountRef = doc(db, 'accountDirectory', params.uid);
  const existing = await getDoc(accountRef);
  if (!existing.exists()) return;
  const existingData = existing.data() as Partial<TrackedUserAccount>;
  if (!existingData.emailVerified && existingData.authProvider !== 'google') {
    return;
  }

  await setDoc(
    accountRef,
    {
      ...(params.email ? { email: params.email.trim().toLowerCase() } : {}),
      ...(params.displayName ? { displayName: params.displayName.trim() } : {}),
      ...(params.collegeName ? { collegeName: params.collegeName.trim() } : {}),
      ...(params.course ? { course: params.course.trim() } : {}),
      ...(params.semesterLabel ? { semesterLabel: params.semesterLabel.trim() } : {}),
      ...(typeof params.onboardingCompleted === 'boolean'
        ? { onboardingCompleted: params.onboardingCompleted }
        : {}),
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );
}

export async function deleteTrackedUserDirectoryEntry(uid: string): Promise<void> {
  const db = getActiveFirestore();
  if (!db || !uid) return;
  await deleteDoc(doc(db, 'accountDirectory', uid));
}

export async function deleteTrackedUserFirestoreRecordsAsAdmin(uid: string): Promise<number> {
  const db = getActiveFirestore();
  if (!db || !uid) return 0;

  const refs: Array<ReturnType<typeof doc>> = [
    doc(db, 'accountDirectory', uid),
    doc(db, 'users', uid, 'profile', 'default'),
    doc(db, 'users', uid, 'settings', 'default'),
    doc(db, 'users', uid, 'setupDraft', 'default'),
  ];

  const [subjectsSnap, timetableSnap, attendanceSnap, eventsSnap] = await Promise.all([
    getDocs(collection(db, 'users', uid, 'subjects')).catch(() => null),
    getDocs(collection(db, 'users', uid, 'timetable')).catch(() => null),
    getDocs(collection(db, 'users', uid, 'attendance')).catch(() => null),
    getDocs(query(collection(db, 'loginEvents'), where('uid', '==', uid), limit(300))).catch(
      () => null
    ),
  ]);

  for (const snap of [subjectsSnap, timetableSnap, attendanceSnap, eventsSnap]) {
    if (snap) {
      for (const item of snap.docs) {
        refs.push(item.ref);
      }
    }
  }

  let deleted = 0;
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    const slice = refs.slice(i, i + 400);
    for (const ref of slice) {
      batch.delete(ref);
    }
    await batch.commit();
    deleted += slice.length;
  }
  return deleted;
}

export function subscribeAdminUserDirectory(
  onData: (users: TrackedUserAccount[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const db = getActiveFirestore();
  if (!db) {
    onData([]);
    return () => {};
  }

  const q = query(
    collection(db, 'accountDirectory'),
    orderBy('lastLoginAt', 'desc'),
    limit(250)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((docSnap) => ({
        uid: docSnap.id,
        ...(docSnap.data() as Omit<TrackedUserAccount, 'uid'>),
      }));
      onData(items);
    },
    (error) => {
      onError?.(error instanceof Error ? error : new Error('Unable to load user directory.'));
    }
  );
}

export function subscribeAdminLoginEvents(
  onData: (events: LoginActivityEvent[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const db = getActiveFirestore();
  if (!db) {
    onData([]);
    return () => {};
  }

  const q = query(
    collection(db, 'loginEvents'),
    orderBy('createdAt', 'desc'),
    limit(300)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...(docSnap.data() as Omit<LoginActivityEvent, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      onError?.(error instanceof Error ? error : new Error('Unable to load login activity log.'));
    }
  );
}
