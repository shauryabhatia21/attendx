import { act, renderHook, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OtpClientService } from '../../src/services/firebase';

function ensureTestStorage() {
  if (
    typeof window !== 'undefined' &&
    window.localStorage &&
    typeof window.localStorage.clear === 'function'
  ) {
    return;
  }
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => Array.from(store.keys())[index] ?? null,
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, val) => {
      store.set(key, String(val));
    },
  };
  Object.defineProperty(window, 'localStorage', {
    value: mockStorage,
    configurable: true,
  });
}

const mocks = vi.hoisted(() => {
  let authCallback: ((user: User | null) => void) | null = null;
  const mockSignInWithEmail = vi.fn();
  const mockSignUpWithEmail = vi.fn();
  const mockSignInWithGoogle = vi.fn();
  const mockSignOutUser = vi.fn(async () => {
    authCallback?.(null);
  });
  const mockRecordAuthActivity = vi.fn(async () => undefined);
  const mockUpdateAuthDisplayName = vi.fn(async () => undefined);

  const mockConsumeGoogleRedirectResult = vi.fn(async () => null);
  const mockSendFirebaseEmailVerification = vi.fn(async () => undefined);
  const mockReloadFirebaseUser = vi.fn(async (u: User | null) => u);

  return {
    setAuthCallback(cb: ((user: User | null) => void) | null) {
      authCallback = cb;
    },
    emitAuth(user: User | null) {
      authCallback?.(user);
    },
    mockSignInWithEmail,
    mockSignUpWithEmail,
    mockSignInWithGoogle,
    mockSignOutUser,
    mockRecordAuthActivity,
    mockUpdateAuthDisplayName,
    mockConsumeGoogleRedirectResult,
    mockSendFirebaseEmailVerification,
    mockReloadFirebaseUser,
  };
});

vi.mock('../../src/services/firebase', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/firebase')>();
  return {
    ...actual,
    isFirebaseConfigured: () => true,
    isEmulatorEnabled: () => false,
    subscribeAuthState: (cb: (u: User | null) => void) => {
      mocks.setAuthCallback(cb);
      return () => mocks.setAuthCallback(null);
    },
    signInWithEmail: mocks.mockSignInWithEmail,
    signUpWithEmail: mocks.mockSignUpWithEmail,
    signInWithGoogle: mocks.mockSignInWithGoogle,
    consumeGoogleRedirectResult: mocks.mockConsumeGoogleRedirectResult,
    sendFirebaseEmailVerification: mocks.mockSendFirebaseEmailVerification,
    reloadFirebaseUser: mocks.mockReloadFirebaseUser,
    updateAuthDisplayName: mocks.mockUpdateAuthDisplayName,
    signOutUser: mocks.mockSignOutUser,
    recordAuthActivity: mocks.mockRecordAuthActivity,
  };
});

import { useAuth } from '../../src/hooks/useAuth';

function makeFirebaseUser(params: {
  uid: string;
  email: string;
  provider: 'password' | 'google.com';
  lastSignInTime: string;
  role?: 'student' | 'admin';
}): User {
  return {
    uid: params.uid,
    email: params.email,
    displayName: 'Shaurya',
    emailVerified: params.provider === 'google.com',
    isAnonymous: false,
    metadata: { lastSignInTime: params.lastSignInTime } as User['metadata'],
    providerData: [{ providerId: params.provider }] as User['providerData'],
    getIdToken: vi.fn(async () => 'firebase-id-token'),
    getIdTokenResult: vi.fn(async () => ({
      claims: { role: params.role ?? 'student' },
      signInProvider: params.provider,
    })) as unknown as User['getIdTokenResult'],
  } as unknown as User;
}

describe('useAuth Email OTP & Login Tracking state machine', () => {
  beforeEach(() => {
    ensureTestStorage();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it('requires fresh 6-digit OTP on every Email sign-in, remembers verified session across reloads, and clears on sign-out', async () => {
    let storedSession: {
      uid: string;
      email: string;
      signInKey: string;
      verifiedAt: string;
      proofToken: string;
    } | null = null;

    const otpClient: OtpClientService = {
      getSignInKey: (u) => u.metadata?.lastSignInTime ?? 'default',
      readVerifiedSession: (uid, key) =>
        storedSession && storedSession.uid === uid && storedSession.signInKey === key
          ? storedSession
          : null,
      saveVerifiedSession: (record) => {
        storedSession = record;
      },
      clearVerifiedSession: () => {
        storedSession = null;
      },
      sendOtp: vi.fn(async (_token, mode) => ({
        challengeToken: 'v1.chal.sig',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        cooldownSeconds: 25,
        maskedEmail: 'sh***@bennett.edu',
        sentAtMs: Date.now(),
        mode,
      })),
      verifyOtp: vi.fn(async () => ({
        verifiedAt: '2026-12-27T17:00:00.000Z',
        proofToken: 'v1.proof.sig',
        email: 'shaurya@bennett.edu',
      })),
      checkBackendHealth: vi.fn(async () => ({
        ok: true,
        configured: true,
        provider: 'resend' as const,
        hasResendKey: true,
        hasSigningSecret: true,
        hasProjectId: true,
        fromEmailConfigured: true,
        missing: [],
      })),
    };

    const userSession1 = makeFirebaseUser({
      uid: 'u_1',
      email: 'shaurya@bennett.edu',
      provider: 'password',
      lastSignInTime: 'login-1',
    });

    mocks.mockSignInWithEmail.mockImplementation(async () => {
      mocks.emitAuth(userSession1);
      return userSession1;
    });

    const { result } = renderHook(() => useAuth(otpClient));
    act(() => {
      mocks.emitAuth(null);
    });

    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.signIn('shaurya@bennett.edu', 'Pass1234!');
    });

    await waitFor(() => expect(result.current.otpRequired).toBe(true));
    expect(mocks.mockRecordAuthActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: 'u_1',
        authProvider: 'email_otp',
        eventType: 'login_otp_pending',
      })
    );

    await act(async () => {
      await result.current.sendLoginOtp?.();
    });
    expect(otpClient.sendOtp).toHaveBeenCalledWith('firebase-id-token', 'signin');

    await act(async () => {
      await result.current.verifyLoginOtp?.('482915');
    });

    expect(result.current.otpRequired).toBe(false);
    expect(storedSession?.signInKey).toBe('login-1');
    expect(mocks.mockRecordAuthActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: 'u_1',
        authProvider: 'email_otp',
        eventType: 'otp_verified',
      })
    );

    // Reloading the same verified login session skips re-prompting OTP
    act(() => {
      mocks.emitAuth(userSession1);
    });
    await waitFor(() => expect(result.current.otpRequired).toBe(false));

    // Signing out clears proof and subsequent login demands OTP again
    await act(async () => {
      await result.current.signOut();
    });
    expect(storedSession).toBeNull();
  });

  it('allows Google Sign-In directly without OTP prompt and records google_login tracking', async () => {
    const googleUser = makeFirebaseUser({
      uid: 'u_google',
      email: 'shaurya@gmail.com',
      provider: 'google.com',
      lastSignInTime: 'google-1',
      role: 'admin',
    });

    mocks.mockSignInWithGoogle.mockImplementation(async () => {
      mocks.emitAuth(googleUser);
      return googleUser;
    });

    const { result } = renderHook(() => useAuth());
    act(() => {
      mocks.emitAuth(null);
    });

    await act(async () => {
      await result.current.signInGoogle();
    });

    await waitFor(() => expect(result.current.user?.uid).toBe('u_google'));
    expect(result.current.otpRequired).toBe(false);
    expect(result.current.isAdmin).toBe(true);
    expect(mocks.mockRecordAuthActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: 'u_google',
        authProvider: 'google',
        eventType: 'google_login',
        isAdmin: true,
      })
    );
  });

  it('enforces the 6-digit OTP gate whenever OTP backend is configured (never swaps to link verification)', async () => {
    const newStudent = makeFirebaseUser({
      uid: 'u_new_student',
      email: 'friend@bennett.edu.in',
      provider: 'password',
      lastSignInTime: 'signup-1',
    });

    mocks.mockSignUpWithEmail.mockImplementation(async () => {
      mocks.emitAuth(newStudent);
      return newStudent;
    });

    const configuredOtpClient: OtpClientService = {
      getSignInKey: (u) => u.metadata?.lastSignInTime ?? 'default',
      readVerifiedSession: () => null,
      saveVerifiedSession: vi.fn(),
      clearVerifiedSession: vi.fn(),
      sendOtp: vi.fn(async (_t, mode) => ({
        challengeToken: 'v1.chal.sig',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        cooldownSeconds: 25,
        maskedEmail: 'fr***@bennett.edu.in',
        sentAtMs: Date.now(),
        mode,
      })),
      verifyOtp: vi.fn(async () => ({
        verifiedAt: '2026-12-27T17:00:00.000Z',
        proofToken: 'v1.proof.sig',
        email: 'friend@bennett.edu.in',
      })),
      checkBackendHealth: vi.fn(async () => ({
        ok: true,
        configured: true,
        universalDelivery: true,
        provider: 'gmail-smtp' as const,
        hasResendKey: false,
        hasSigningSecret: true,
        hasProjectId: true,
        fromEmailConfigured: true,
        missing: [],
      })),
    };

    const { result } = renderHook(() => useAuth(configuredOtpClient));
    act(() => {
      mocks.emitAuth(null);
    });
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.signUp('friend@bennett.edu.in', 'Secret123!', 'Friend');
    });

    expect(mocks.mockSignUpWithEmail).toHaveBeenCalledWith('friend@bennett.edu.in', 'Secret123!', undefined);
    expect(result.current.otpRequired).toBe(true);
    expect(result.current.otpMode).toBe('signup');
    expect(result.current.pendingDisplayName).toBe('Friend');
    expect(mocks.mockRecordAuthActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: 'u_new_student',
        displayName: 'Not Registered User',
        eventType: 'signup_otp_pending',
      })
    );
    expect(mocks.mockUpdateAuthDisplayName).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.sendLoginOtp?.();
    });
    expect(configuredOtpClient.sendOtp).toHaveBeenCalledWith('firebase-id-token', 'signup');

    await act(async () => {
      await result.current.verifyLoginOtp?.('482915');
    });

    expect(result.current.otpRequired).toBe(false);
    expect(result.current.pendingDisplayName).toBe('Friend');
    expect(mocks.mockUpdateAuthDisplayName).toHaveBeenCalledWith(newStudent, 'Friend');
    expect(mocks.mockRecordAuthActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: 'u_new_student',
        displayName: 'Friend',
        eventType: 'otp_verified',
      })
    );

    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.pendingDisplayName).toBe('');
  });
});
