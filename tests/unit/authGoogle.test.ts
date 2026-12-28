import type { User } from 'firebase/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const authMocks = vi.hoisted(() => ({
  signInWithPopup: vi.fn(),
  signInWithRedirect: vi.fn(),
  getRedirectResult: vi.fn(),
  mockAuth: { currentUser: null as User | null },
}));

vi.mock('firebase/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/auth')>();
  return {
    ...actual,
    signInWithPopup: authMocks.signInWithPopup,
    signInWithRedirect: authMocks.signInWithRedirect,
    getRedirectResult: authMocks.getRedirectResult,
  };
});

vi.mock('../../src/services/firebase/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/firebase/config')>();
  return {
    ...actual,
    getFirebaseAuth: () => authMocks.mockAuth,
    requireFirebaseAuth: () => authMocks.mockAuth,
  };
});

import {
  GoogleRedirectStartedError,
  consumeGoogleRedirectResult,
  mapAuthErrorMessage,
  signInWithGoogle,
} from '../../src/services/firebase/authService';

function ensureSessionStorage() {
  const store = new Map<string, string>();
  Object.defineProperty(window, 'sessionStorage', {
    configurable: true,
    value: {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (idx: number) => Array.from(store.keys())[idx] ?? null,
      removeItem: (key: string) => {
        store.delete(key);
      },
      setItem: (key: string, val: string) => {
        store.set(key, String(val));
      },
    } as Storage,
  });
}

describe('Google authentication reliability', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.mockAuth.currentUser = null;
    ensureSessionStorage();
  });

  it('maps Google provider and domain errors cleanly', () => {
    expect(mapAuthErrorMessage({ code: 'auth/operation-not-allowed' })).toContain(
      'Sign-in method'
    );
    expect(mapAuthErrorMessage({ code: 'auth/account-exists-with-different-credential' })).toContain(
      'Email & Password'
    );
    expect(mapAuthErrorMessage({ code: 'auth/web-storage-unsupported' })).toContain('cookies');

    const prevLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...prevLocation, hostname: '192.168.31.195' },
    });
    expect(mapAuthErrorMessage({ code: 'auth/unauthorized-domain' })).toContain(
      '192.168.31.195'
    );
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: prevLocation,
    });
  });

  it('tries popup first even in standalone PWA display mode', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: true }),
    });

    const fakeUser = { uid: 'google_u1', email: 'student@college.edu' } as User;
    authMocks.signInWithPopup.mockResolvedValueOnce({ user: fakeUser });

    const signedIn = await signInWithGoogle();
    expect(signedIn).toBe(fakeUser);
    expect(authMocks.signInWithPopup).toHaveBeenCalledTimes(1);
    expect(authMocks.signInWithRedirect).not.toHaveBeenCalled();
  });

  it('surfaces an actionable error when redirect returns null due to blocked third-party storage', async () => {
    authMocks.signInWithPopup.mockRejectedValueOnce({ code: 'auth/popup-blocked' });
    authMocks.signInWithRedirect.mockResolvedValueOnce(undefined);

    await expect(signInWithGoogle()).rejects.toBeInstanceOf(GoogleRedirectStartedError);
    expect(window.sessionStorage.getItem('attendx_google_redirect_pending_v1')).toBeTruthy();

    authMocks.getRedirectResult.mockResolvedValueOnce(null);
    await expect(consumeGoogleRedirectResult()).rejects.toThrow(/pop-ups|cookies/i);
  });
});
