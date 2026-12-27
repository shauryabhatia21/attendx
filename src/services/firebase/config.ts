import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  initializeAppCheck,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { logger } from '../../lib/logger';

const PLACEHOLDER_VALUES = new Set([
  '',
  'your-api-key',
  'your-project.firebaseapp.com',
  'your-project-id',
  'your-project.firebasestorage.app',
  '000000000000',
  '1:000000000000:web:0000000000000000000000',
]);

const GLOBAL_CONNECTED_AUTH_KEY = '__attendx_connected_auth__';
const GLOBAL_CONNECTED_DB_KEY = '__attendx_connected_db__';
const GLOBAL_APP_CHECK_KEY = '__attendx_app_check__';

function getConnectedSet(globalKey: string): WeakSet<object> {
  const store = globalThis as Record<string, unknown>;
  if (!(store[globalKey] instanceof WeakSet)) {
    store[globalKey] = new WeakSet<object>();
  }
  return store[globalKey] as WeakSet<object>;
}

function readEnv(key: string): string {
  const env = import.meta.env as Record<string, string | boolean | undefined> | undefined;
  const raw = env?.[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function isRealValue(value: string): boolean {
  if (!value || PLACEHOLDER_VALUES.has(value)) {
    return false;
  }
  return !value.startsWith('your-');
}

export function isEmulatorEnabled(): boolean {
  return (
    readEnv('VITE_USE_FIREBASE_EMULATORS').toLowerCase() === 'true' ||
    readEnv('VITE_USE_FIREBASE_EMULATOR').toLowerCase() === 'true'
  );
}

export function isFirebaseConfigured(): boolean {
  const apiKey = readEnv('VITE_FIREBASE_API_KEY');
  const projectId = readEnv('VITE_FIREBASE_PROJECT_ID');
  const appId = readEnv('VITE_FIREBASE_APP_ID');
  const authDomain = readEnv('VITE_FIREBASE_AUTH_DOMAIN');
  return (
    isRealValue(apiKey) &&
    isRealValue(projectId) &&
    isRealValue(appId) &&
    isRealValue(authDomain)
  );
}

export function getFirebaseVapidKey(): string {
  return readEnv('VITE_FIREBASE_VAPID_KEY');
}

export function getFirebaseAppCheckSiteKey(): string {
  return readEnv('VITE_FIREBASE_APPCHECK_SITE_KEY');
}

export function getFirebaseOptions(): FirebaseOptions | null {
  const emulator = isEmulatorEnabled();
  const configured = isFirebaseConfigured();

  if (!configured && !emulator) {
    return null;
  }

  const projectId = isRealValue(readEnv('VITE_FIREBASE_PROJECT_ID'))
    ? readEnv('VITE_FIREBASE_PROJECT_ID')
    : 'attendx-demo';

  return {
    apiKey: isRealValue(readEnv('VITE_FIREBASE_API_KEY'))
      ? readEnv('VITE_FIREBASE_API_KEY')
      : 'demo-attendx-api-key',
    authDomain: isRealValue(readEnv('VITE_FIREBASE_AUTH_DOMAIN'))
      ? readEnv('VITE_FIREBASE_AUTH_DOMAIN')
      : `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: isRealValue(readEnv('VITE_FIREBASE_STORAGE_BUCKET'))
      ? readEnv('VITE_FIREBASE_STORAGE_BUCKET')
      : `${projectId}.firebasestorage.app`,
    messagingSenderId: isRealValue(readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID'))
      ? readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID')
      : '000000000000',
    appId: isRealValue(readEnv('VITE_FIREBASE_APP_ID'))
      ? readEnv('VITE_FIREBASE_APP_ID')
      : '1:000000000000:web:attendx00000000000001',
  };
}

export function initializeAppCheckIfConfigured(app: FirebaseApp): AppCheck | null {
  if (typeof window === 'undefined') return null;
  const store = globalThis as Record<string, unknown>;
  if (store[GLOBAL_APP_CHECK_KEY]) {
    return store[GLOBAL_APP_CHECK_KEY] as AppCheck;
  }

  const siteKey = getFirebaseAppCheckSiteKey();
  if (!siteKey) {
    return null;
  }

  try {
    if (import.meta.env?.DEV || isEmulatorEnabled()) {
      (self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    const appCheck = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(siteKey),
      isTokenAutoRefreshEnabled: true,
    });
    store[GLOBAL_APP_CHECK_KEY] = appCheck;
    logger.info('firebase.appcheck.initialized');
    return appCheck;
  } catch (error) {
    logger.warn('firebase.appcheck.init_failed', { error });
    return null;
  }
}

export function getFirebaseApp(): FirebaseApp | null {
  if (getApps().length > 0) {
    const existing = getApp();
    initializeAppCheckIfConfigured(existing);
    return existing;
  }

  const options = getFirebaseOptions();
  if (!options) {
    return null;
  }

  const app = initializeApp(options);
  initializeAppCheckIfConfigured(app);
  logger.info('firebase.app.initialized', {
    projectId: options.projectId,
    emulatorMode: isEmulatorEnabled(),
  });
  return app;
}

export function getFirebaseAuth(): Auth | null {
  const app = getFirebaseApp();
  if (!app) {
    return null;
  }

  const auth = getAuth(app);
  const connected = getConnectedSet(GLOBAL_CONNECTED_AUTH_KEY);

  if (isEmulatorEnabled() && !connected.has(auth)) {
    const host = readEnv('VITE_FIREBASE_EMULATOR_HOST') || '127.0.0.1';
    const port = readEnv('VITE_FIREBASE_AUTH_EMULATOR_PORT') || '9099';
    connectAuthEmulator(auth, `http://${host}:${port}`, { disableWarnings: true });
    connected.add(auth);
    logger.info('firebase.auth.emulator_connected', { host, port });
  }

  return auth;
}

export function getFirebaseDb(): Firestore | null {
  const app = getFirebaseApp();
  if (!app) {
    return null;
  }

  const db = getFirestore(app);
  const connected = getConnectedSet(GLOBAL_CONNECTED_DB_KEY);

  if (isEmulatorEnabled() && !connected.has(db)) {
    const host = readEnv('VITE_FIREBASE_EMULATOR_HOST') || '127.0.0.1';
    const portRaw = readEnv('VITE_FIRESTORE_EMULATOR_PORT') || '8080';
    const port = Number.parseInt(portRaw, 10) || 8080;
    connectFirestoreEmulator(db, host, port);
    connected.add(db);
    logger.info('firebase.firestore.emulator_connected', { host, port });
  }

  return db;
}

export function requireFirebaseAuth(): Auth {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error(
      'Firebase Auth is not configured. Copy .env.example to .env.local with your AttendX Firebase project keys or enable Firebase Emulators.'
    );
  }
  return auth;
}

export function requireFirebaseDb(): Firestore {
  const db = getFirebaseDb();
  if (!db) {
    throw new Error(
      'Cloud Firestore is not configured. Copy .env.example to .env.local with your AttendX Firebase project keys or enable Firebase Emulators.'
    );
  }
  return db;
}
