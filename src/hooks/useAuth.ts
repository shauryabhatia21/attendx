import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  GoogleRedirectStartedError,
  changeUserPassword,
  clearStoredAdminSession,
  confirmPasswordResetOtpRequest,
  consumeGoogleRedirectResult,
  defaultOtpClientService,
  deleteCurrentAuthUser,
  isEmulatorEnabled,
  isFirebaseConfigured,
  mapAuthErrorMessage,
  readStoredAdminSession,
  recordAuthActivity,
  saveStoredAdminSession,
  sendPasswordReset,
  sendPasswordResetOtpRequest,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeAuthState,
  updateAuthDisplayName,
  verifyAdminCredentials,
  verifyAdminSession,
  type AdminSessionRecord,
  type OtpChallengeState,
  type OtpClientService,
  type OtpFlowMode,
} from '../services/firebase';

const PENDING_SIGNUP_NAME_PREFIX = 'attendx_pending_signup_name_v1:';
const PENDING_SIGNUP_OTP_PREFIX = 'attendx_pending_signup_otp_v1:';

function readPendingSignupOtpFlag(uid?: string): boolean {
  if (!uid || typeof window === 'undefined') return false;
  try {
    return (
      window.localStorage?.getItem(`${PENDING_SIGNUP_OTP_PREFIX}${uid}`) === '1' ||
      window.sessionStorage?.getItem(`${PENDING_SIGNUP_OTP_PREFIX}${uid}`) === '1'
    );
  } catch {
    return false;
  }
}

function savePendingSignupOtpFlag(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(`${PENDING_SIGNUP_OTP_PREFIX}${uid}`, '1');
    window.sessionStorage?.setItem(`${PENDING_SIGNUP_OTP_PREFIX}${uid}`, '1');
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

function clearPendingSignupOtpFlag(uid?: string): void {
  if (typeof window === 'undefined') return;
  try {
    for (const store of [window.localStorage, window.sessionStorage]) {
      if (!store) continue;
      if (uid) {
        store.removeItem(`${PENDING_SIGNUP_OTP_PREFIX}${uid}`);
      } else {
        for (let i = store.length - 1; i >= 0; i -= 1) {
          const key = store.key(i);
          if (key?.startsWith(PENDING_SIGNUP_OTP_PREFIX)) {
            store.removeItem(key);
          }
        }
      }
    }
  } catch {
    // Ignore storage errors cleanly.
  }
}

function readPendingSignupName(uid?: string): string {
  if (typeof window === 'undefined' || !uid) return '';
  try {
    return window.sessionStorage?.getItem(`${PENDING_SIGNUP_NAME_PREFIX}${uid}`)?.trim() || '';
  } catch {
    return '';
  }
}

function savePendingSignupName(uid: string, name: string): void {
  if (typeof window === 'undefined' || !uid || !name.trim()) return;
  try {
    window.sessionStorage?.setItem(`${PENDING_SIGNUP_NAME_PREFIX}${uid}`, name.trim());
  } catch {
    // Ignore storage errors cleanly.
  }
}

function clearPendingSignupName(uid?: string): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    if (uid) {
      window.sessionStorage.removeItem(`${PENDING_SIGNUP_NAME_PREFIX}${uid}`);
      return;
    }
    for (let i = window.sessionStorage.length - 1; i >= 0; i -= 1) {
      const key = window.sessionStorage.key(i);
      if (key?.startsWith(PENDING_SIGNUP_NAME_PREFIX)) {
        window.sessionStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors cleanly.
  }
}

export interface UseAuthState {
  user: User | null;
  pendingDisplayName?: string;
  isAdmin: boolean;
  loading: boolean;
  busy: boolean;
  configured: boolean;
  error: string | null;
  otpRequired?: boolean;
  otpMode?: OtpFlowMode;
  otpChallenge?: OtpChallengeState | null;
  otpSending?: boolean;
  otpVerifying?: boolean;
  otpError?: string | null;
  signIn: (email: string, password: string) => Promise<User>;
  signUp: (email: string, password: string, displayName?: string) => Promise<User>;
  signInGoogle: () => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  sendPasswordResetOtp?: (email: string) => Promise<OtpChallengeState>;
  confirmPasswordResetWithOtp?: (params: {
    email: string;
    otp: string;
    newPassword: string;
    challengeToken: string;
  }) => Promise<{ email: string; message: string }>;
  changePassword: (currentPassword: string, nextPassword: string) => Promise<void>;
  deleteAuthUser: () => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
  sendLoginOtp?: () => Promise<void>;
  verifyLoginOtp?: (otp: string) => Promise<void>;
  clearOtpError?: () => void;
}

async function saveBrowserCredentialHint(
  email: string,
  password: string,
  name?: string | null
): Promise<void> {
  if (typeof window === 'undefined' || !('PasswordCredential' in window)) return;
  try {
    const CredCtor = (
      window as unknown as {
        PasswordCredential?: new (init: {
          id: string;
          password: string;
          name?: string;
        }) => Credential;
      }
    ).PasswordCredential;
    if (!CredCtor || !navigator.credentials?.store) return;
    await navigator.credentials.store(
      new CredCtor({
        id: email,
        password,
        ...(name ? { name } : {}),
      })
    );
  } catch {
    // Ignore browser credential API denial cleanly.
  }
}

function buildFallbackAdminUser(session: AdminSessionRecord): User {
  const safeUid = session.uid || 'admin_shaurya';
  const syntheticUser = {
    uid: safeUid,
    email: session.email,
    displayName: session.displayName || 'Shaurya Bhatia (Admin)',
    emailVerified: true,
    isAnonymous: false,
    metadata: {
      lastSignInTime: new Date().toUTCString(),
    } as User['metadata'],
    providerData: [{ providerId: 'password' }] as User['providerData'],
    refreshToken: '',
    tenantId: null,
    phoneNumber: null,
    photoURL: null,
    providerId: 'firebase',
    delete: async () => undefined,
    getIdToken: async () => session.adminToken,
    getIdTokenResult: async () =>
      ({
        claims: { role: 'admin' },
        signInProvider: 'password',
      }) as unknown as Awaited<ReturnType<User['getIdTokenResult']>>,
    reload: async () => undefined,
    toJSON: () => ({ uid: safeUid, email: session.email }),
  };
  return syntheticUser as unknown as User;
}

export function useAuth(otpClient: OtpClientService = defaultOtpClientService): UseAuthState {
  const configured = isFirebaseConfigured() || isEmulatorEnabled();
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(configured);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [otpRequired, setOtpRequired] = useState<boolean>(false);
  const [otpMode, setOtpMode] = useState<OtpFlowMode>('signin');
  const [otpChallenge, setOtpChallenge] = useState<OtpChallengeState | null>(null);
  const [otpSending, setOtpSending] = useState<boolean>(false);
  const [otpVerifying, setOtpVerifying] = useState<boolean>(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [pendingDisplayName, setPendingDisplayName] = useState<string>('');

  const forceFreshOtpForEmailRef = useRef<string | null>(null);
  const authActionInFlightRef = useRef<boolean>(false);
  const pendingSignupNameRef = useRef<{ uid: string; name: string } | null>(null);

  const evaluateUserSession = useCallback(
    async (
      nextUser: User | null
    ): Promise<{
      resolvedUser: User | null;
      admin: boolean;
      needsOtp: boolean;
    }> => {
      if (!nextUser) {
        const storedAdmin = readStoredAdminSession();
        if (storedAdmin) {
          const check = await verifyAdminSession({ adminToken: storedAdmin.adminToken });
          if (check.isAdmin) {
            return {
              resolvedUser: buildFallbackAdminUser(storedAdmin),
              admin: true,
              needsOtp: false,
            };
          }
          clearStoredAdminSession();
        }
        return { resolvedUser: null, admin: false, needsOtp: false };
      }

      let admin = false;
      let signInProvider: string | null = null;
      if (typeof nextUser.getIdTokenResult === 'function') {
        try {
          const res = await nextUser.getIdTokenResult();
          admin = res.claims?.role === 'admin';
          signInProvider = res.signInProvider ?? null;
        } catch {
          admin = false;
        }
      }

      if (!signInProvider) {
        const hasGoogle = nextUser.providerData?.some((p) => p.providerId === 'google.com');
        const hasPassword = nextUser.providerData?.some((p) => p.providerId === 'password');
        signInProvider = hasPassword ? 'password' : hasGoogle ? 'google.com' : 'password';
      }

      const normalizedEmail = (nextUser.email ?? '').trim().toLowerCase();
      if (!admin) {
        const storedAdmin = readStoredAdminSession();
        if (storedAdmin && storedAdmin.email.toLowerCase() === normalizedEmail) {
          const check = await verifyAdminSession({ adminToken: storedAdmin.adminToken });
          if (check.isAdmin) {
            admin = true;
          } else {
            clearStoredAdminSession();
          }
        } else if (signInProvider === 'google.com' && typeof nextUser.getIdToken === 'function') {
          const idToken = await nextUser.getIdToken().catch(() => null);
          if (idToken) {
            const check = await verifyAdminSession({ idToken });
            if (check.isAdmin) {
              admin = true;
              if (check.adminToken && check.email) {
                saveStoredAdminSession({
                  email: check.email,
                  displayName: check.displayName || 'Shaurya Bhatia (Admin)',
                  uid: nextUser.uid,
                  adminToken: check.adminToken,
                });
              }
            }
          }
        }
      }

      const pendingSignupUid = forceFreshOtpForEmailRef.current === normalizedEmail;
      if (admin || signInProvider !== 'password') {
        return { resolvedUser: nextUser, admin, needsOtp: false };
      }

      // Sign-In uses password only (no 2FA OTP); OTP only remains required if an unverified Sign-Up OTP is still pending.
      const pendingSignup = pendingSignupUid || readPendingSignupOtpFlag(nextUser.uid);
      if (!pendingSignup) {
        return { resolvedUser: nextUser, admin: false, needsOtp: false };
      }

      const existing = otpClient.readVerifiedSession(
        nextUser.uid,
        otpClient.getSignInKey(nextUser)
      );
      if (existing) {
        clearPendingSignupOtpFlag(nextUser.uid);
        return { resolvedUser: nextUser, admin: false, needsOtp: false };
      }

      const health = await otpClient.checkBackendHealth().catch(() => null);
      return {
        resolvedUser: nextUser,
        admin: false,
        needsOtp: Boolean(health?.configured),
      };
    },
    [otpClient]
  );

  useEffect(() => {
    let mounted = true;
    void consumeGoogleRedirectResult()
      .then((redirectUser) => {
        if (!mounted || !redirectUser) return;
        void evaluateUserSession(redirectUser).then(({ resolvedUser, admin }) => {
          if (!mounted || !resolvedUser) return;
          setIsAdmin(admin);
          setOtpRequired(false);
          setUser(resolvedUser);
          setLoading(false);
          void recordAuthActivity({
            uid: resolvedUser.uid,
            email: resolvedUser.email ?? '',
            displayName: resolvedUser.displayName,
            authProvider: 'google',
            eventType: 'google_login',
            isAdmin: admin,
          }).catch(() => {});
        });
      })
      .catch((err) => {
        if (!mounted) return;
        setError(mapAuthErrorMessage(err));
      });

    const unsubscribe = subscribeAuthState(
      (nextUser) => {
        if (authActionInFlightRef.current) {
          return;
        }
        void evaluateUserSession(nextUser).then(({ resolvedUser, admin, needsOtp }) => {
          if (!mounted || authActionInFlightRef.current) return;
          if (!resolvedUser) {
            setUser(null);
            setIsAdmin(false);
            setOtpRequired(false);
            setOtpChallenge(null);
            setOtpError(null);
            setLoading(false);
            return;
          }
          setIsAdmin(admin);
          setOtpRequired(needsOtp);
          setUser(resolvedUser);
          setLoading(false);
        });
      },
      (err) => {
        if (!mounted) return;
        setError(mapAuthErrorMessage(err));
        setLoading(false);
      }
    );

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [evaluateUserSession]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const clearOtpError = useCallback(() => {
    setOtpError(null);
  }, []);

  const signIn = useCallback(
    async (email: string, password: string): Promise<User> => {
      setError(null);
      setOtpError(null);
      setOtpChallenge(null);
      setOtpMode('signin');
      setBusy(true);
      authActionInFlightRef.current = true;
      const normalizedEmail = email.trim().toLowerCase();
      forceFreshOtpForEmailRef.current = null;
      clearStoredAdminSession();

      let signedInUser: User | null = null;
      let firebaseError: unknown = null;

      try {
        signedInUser = await signInWithEmail(email, password);
      } catch (err) {
        firebaseError = err;
      }

      try {
        if (signedInUser) {
          await saveBrowserCredentialHint(
            signedInUser.email ?? normalizedEmail,
            password,
            signedInUser.displayName
          );
          let isClaimAdmin = false;
          if (typeof signedInUser.getIdTokenResult === 'function') {
            const tokenRes = await signedInUser.getIdTokenResult().catch(() => null);
            isClaimAdmin = tokenRes?.claims?.role === 'admin';
          }

          let serverAdmin = false;
          if (!isClaimAdmin && typeof signedInUser.getIdToken === 'function') {
            const idToken = await signedInUser.getIdToken().catch(() => null);
            if (idToken) {
              const sessionCheck = await verifyAdminSession({ idToken });
              if (sessionCheck.isAdmin) {
                serverAdmin = true;
                if (sessionCheck.adminToken && sessionCheck.email) {
                  saveStoredAdminSession({
                    email: sessionCheck.email,
                    displayName: sessionCheck.displayName || 'Shaurya Bhatia (Admin)',
                    uid: signedInUser.uid,
                    adminToken: sessionCheck.adminToken,
                  });
                }
              } else if (sessionCheck.needsPasswordCheck) {
                const adminLogin = await verifyAdminCredentials(normalizedEmail, password);
                if (adminLogin) {
                  serverAdmin = true;
                  saveStoredAdminSession({ ...adminLogin, uid: signedInUser.uid });
                }
              }
            }
          }

          const finalAdmin = isClaimAdmin || serverAdmin;
          if (finalAdmin) {
            forceFreshOtpForEmailRef.current = null;
            otpClient.clearVerifiedSession(signedInUser.uid);
            setOtpRequired(false);
            setIsAdmin(true);
            setUser(signedInUser);
            void recordAuthActivity({
              uid: signedInUser.uid,
              email: signedInUser.email ?? normalizedEmail,
              displayName: signedInUser.displayName || 'Shaurya Bhatia (Admin)',
              authProvider: 'email_otp',
              eventType: 'otp_verified',
              isAdmin: true,
            }).catch(() => {});
            return signedInUser;
          }

          // Password-only Login: skip OTP gate on sign-in and log user straight into the app
          clearPendingSignupOtpFlag(signedInUser.uid);
          forceFreshOtpForEmailRef.current = null;
          setIsAdmin(false);
          setOtpRequired(false);
          setOtpChallenge(null);
          setUser(signedInUser);
          void recordAuthActivity({
            uid: signedInUser.uid,
            email: signedInUser.email ?? normalizedEmail,
            displayName: signedInUser.displayName,
            authProvider: 'email_otp',
            eventType: 'otp_verified',
          }).catch(() => {});
          return signedInUser;
        }

        // Firebase Email sign-in failed — check if credentials belong to configured Admin account
        const adminSession = await verifyAdminCredentials(normalizedEmail, password);
        if (adminSession) {
          let firebaseAdminUser: User | null = null;
          try {
            firebaseAdminUser = await signUpWithEmail(
              normalizedEmail,
              password,
              'Shaurya Bhatia (Admin)'
            );
          } catch {
            // Account may already exist with another password or Firebase may be unavailable;
            // fall back cleanly to the HMAC-verified admin console session.
          }

          const resolvedUid = firebaseAdminUser?.uid || adminSession.uid;
          saveStoredAdminSession({ ...adminSession, uid: resolvedUid });
          forceFreshOtpForEmailRef.current = null;
          const activeUser = firebaseAdminUser ?? buildFallbackAdminUser(adminSession);
          setOtpRequired(false);
          setIsAdmin(true);
          setUser(activeUser);

          if (firebaseAdminUser) {
            void recordAuthActivity({
              uid: firebaseAdminUser.uid,
              email: firebaseAdminUser.email ?? normalizedEmail,
              displayName: 'Shaurya Bhatia (Admin)',
              authProvider: 'email_otp',
              eventType: 'otp_verified',
              isAdmin: true,
            }).catch(() => {});
          }
          return activeUser;
        }

        throw firebaseError ?? new Error('Incorrect email or password. Please try again.');
      } catch (err) {
        forceFreshOtpForEmailRef.current = null;
        setError(mapAuthErrorMessage(err));
        throw err;
      } finally {
        authActionInFlightRef.current = false;
        setBusy(false);
      }
    },
    [otpClient]
  );

  const signUp = useCallback(
    async (email: string, password: string, displayName?: string): Promise<User> => {
      setError(null);
      setOtpError(null);
      setOtpChallenge(null);
      setOtpMode('signup');
      setBusy(true);
      authActionInFlightRef.current = true;
      const normalizedEmail = email.trim().toLowerCase();
      const cleanName = displayName?.trim() || '';
      forceFreshOtpForEmailRef.current = normalizedEmail;
      otpClient.clearVerifiedSession();
      clearStoredAdminSession();
      try {
        const health = await otpClient.checkBackendHealth().catch(() => null);
        const otpActive = Boolean(health?.configured);
        // Defer saving user displayName to backend until OTP verification finishes.
        const created = await signUpWithEmail(
          email,
          password,
          otpActive ? undefined : cleanName
        );
        await saveBrowserCredentialHint(
          created.email ?? normalizedEmail,
          password,
          cleanName || created.displayName
        );
        otpClient.clearVerifiedSession(created.uid);
        if (otpActive) {
          savePendingSignupOtpFlag(created.uid);
          pendingSignupNameRef.current = cleanName
            ? { uid: created.uid, name: cleanName }
            : null;
          if (cleanName) {
            savePendingSignupName(created.uid, cleanName);
          }
          setPendingDisplayName(cleanName);
        } else {
          clearPendingSignupOtpFlag(created.uid);
          forceFreshOtpForEmailRef.current = null;
          pendingSignupNameRef.current = null;
          clearPendingSignupName(created.uid);
          setPendingDisplayName('');
        }
        setIsAdmin(false);
        setOtpRequired(otpActive);
        setUser(created);
        void recordAuthActivity({
          uid: created.uid,
          email: created.email ?? normalizedEmail,
          displayName: otpActive
            ? 'Not Registered User'
            : cleanName || created.displayName,
          authProvider: 'email_otp',
          eventType: otpActive ? 'signup_otp_pending' : 'otp_verified',
        }).catch(() => {});
        return created;
      } catch (err) {
        forceFreshOtpForEmailRef.current = null;
        pendingSignupNameRef.current = null;
        setPendingDisplayName('');
        setError(mapAuthErrorMessage(err));
        throw err;
      } finally {
        authActionInFlightRef.current = false;
        setBusy(false);
      }
    },
    [otpClient]
  );

  const signInGoogle = useCallback(async (): Promise<User> => {
    setError(null);
    setOtpError(null);
    setOtpChallenge(null);
    forceFreshOtpForEmailRef.current = null;
    clearStoredAdminSession();
    setBusy(true);
    authActionInFlightRef.current = true;
    try {
      const signedIn = await signInWithGoogle();
      setOtpRequired(false);
      setUser(signedIn);
      let adminFlag = false;
      if (typeof signedIn.getIdTokenResult === 'function') {
        const tokenRes = await signedIn.getIdTokenResult().catch(() => null);
        adminFlag = tokenRes?.claims?.role === 'admin';
      }
      if (!adminFlag && typeof signedIn.getIdToken === 'function') {
        const idToken = await signedIn.getIdToken().catch(() => null);
        if (idToken) {
          const check = await verifyAdminSession({ idToken });
          if (check.isAdmin) {
            adminFlag = true;
            if (check.adminToken && check.email) {
              saveStoredAdminSession({
                email: check.email,
                displayName: check.displayName || signedIn.displayName || 'Shaurya Bhatia (Admin)',
                uid: signedIn.uid,
                adminToken: check.adminToken,
              });
            }
          }
        }
      }
      setIsAdmin(adminFlag);
      void recordAuthActivity({
        uid: signedIn.uid,
        email: signedIn.email ?? '',
        displayName: signedIn.displayName,
        authProvider: 'google',
        eventType: 'google_login',
        isAdmin: adminFlag,
      }).catch(() => {});
      return signedIn;
    } catch (err) {
      if (err instanceof GoogleRedirectStartedError) {
        return null as unknown as User;
      }
      setError(mapAuthErrorMessage(err));
      throw err;
    } finally {
      authActionInFlightRef.current = false;
      setBusy(false);
    }
  }, []);

  const sendLoginOtp = useCallback(async (): Promise<void> => {
    if (!user || !user.email) {
      setOtpError('No active email account found for OTP verification.');
      return;
    }
    setOtpError(null);
    setOtpSending(true);
    try {
      const idToken = await user.getIdToken(true);
      const nextChallenge = await otpClient.sendOtp(idToken, otpMode);
      setOtpChallenge(nextChallenge);
    } catch (err) {
      setOtpError(
        err instanceof Error ? err.message : 'Unable to send 6-digit OTP email.'
      );
    } finally {
      setOtpSending(false);
    }
  }, [user, otpClient, otpMode]);

  const verifyLoginOtp = useCallback(
    async (otp: string): Promise<void> => {
      if (!user || !otpChallenge) {
        setOtpError('Request a 6-digit OTP code before verifying.');
        return;
      }
      setOtpError(null);
      setOtpVerifying(true);
      try {
        const idToken = await user.getIdToken();
        const verified = await otpClient.verifyOtp(
          idToken,
          otp,
          otpChallenge.challengeToken
        );
        const pendingName =
          (pendingSignupNameRef.current?.uid === user.uid
            ? pendingSignupNameRef.current.name
            : '') ||
          readPendingSignupName(user.uid) ||
          pendingDisplayName;
        const resolvedName = pendingName || user.displayName || '';
        if (pendingName) {
          await updateAuthDisplayName(user, pendingName);
          pendingSignupNameRef.current = null;
          clearPendingSignupName(user.uid);
        }

        forceFreshOtpForEmailRef.current = null;
        clearPendingSignupOtpFlag(user.uid);
        otpClient.saveVerifiedSession({
          uid: user.uid,
          email: verified.email || user.email || '',
          signInKey: otpClient.getSignInKey(user),
          verifiedAt: verified.verifiedAt,
          proofToken: verified.proofToken,
        });
        setOtpRequired(false);
        setOtpChallenge(null);
        void recordAuthActivity({
          uid: user.uid,
          email: verified.email || user.email || '',
          displayName: resolvedName,
          authProvider: 'email_otp',
          eventType: 'otp_verified',
          isAdmin,
          verifiedAt: verified.verifiedAt,
        }).catch(() => {});
      } catch (err) {
        setOtpError(
          err instanceof Error ? err.message : 'OTP verification failed. Please retry.'
        );
      } finally {
        setOtpVerifying(false);
      }
    },
    [user, otpChallenge, otpClient, isAdmin, pendingDisplayName]
  );

  const handlePasswordReset = useCallback(async (email: string): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      await sendPasswordReset(email);
    } catch (err) {
      setError(mapAuthErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  const handleSendPasswordResetOtp = useCallback(
    async (email: string): Promise<OtpChallengeState> => {
      setError(null);
      setBusy(true);
      try {
        const sendFn = otpClient.sendPasswordResetOtp ?? sendPasswordResetOtpRequest;
        return await sendFn(email);
      } catch (err) {
        const mapped = mapAuthErrorMessage(err);
        setError(mapped);
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [otpClient]
  );

  const handleConfirmPasswordResetOtp = useCallback(
    async (params: {
      email: string;
      otp: string;
      newPassword: string;
      challengeToken: string;
    }): Promise<{ email: string; message: string }> => {
      setError(null);
      setBusy(true);
      try {
        const confirmFn =
          otpClient.confirmPasswordResetOtp ?? confirmPasswordResetOtpRequest;
        return await confirmFn(params);
      } catch (err) {
        const mapped = mapAuthErrorMessage(err);
        setError(mapped);
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [otpClient]
  );

  const handleChangePassword = useCallback(
    async (currentPassword: string, nextPassword: string): Promise<void> => {
      setError(null);
      setBusy(true);
      try {
        await changeUserPassword(currentPassword, nextPassword);
      } catch (err) {
        setError(mapAuthErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleDeleteAuthUser = useCallback(async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      const uidToClear = user?.uid;
      await deleteCurrentAuthUser();
      otpClient.clearVerifiedSession(uidToClear);
      clearPendingSignupOtpFlag(uidToClear);
      clearPendingSignupName(uidToClear);
      clearStoredAdminSession();
      forceFreshOtpForEmailRef.current = null;
      pendingSignupNameRef.current = null;
      setPendingDisplayName('');
      setOtpRequired(false);
      setOtpChallenge(null);
      setIsAdmin(false);
      setUser(null);
    } catch (err) {
      setError(mapAuthErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, [user?.uid, otpClient]);

  const signOut = useCallback(async (): Promise<void> => {
    setError(null);
    setOtpError(null);
    setBusy(true);
    try {
      otpClient.clearVerifiedSession(user?.uid);
      clearPendingSignupOtpFlag(user?.uid);
      clearPendingSignupName(user?.uid);
      clearStoredAdminSession();
      forceFreshOtpForEmailRef.current = null;
      pendingSignupNameRef.current = null;
      setPendingDisplayName('');
      await signOutUser();
      setOtpRequired(false);
      setOtpChallenge(null);
      setIsAdmin(false);
      setUser(null);
    } catch (err) {
      setError(mapAuthErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, [user?.uid, otpClient]);

  return {
    user,
    pendingDisplayName,
    isAdmin,
    loading,
    busy,
    configured,
    error,
    otpRequired,
    otpMode,
    otpChallenge,
    otpSending,
    otpVerifying,
    otpError,
    signIn,
    signUp,
    signInGoogle,
    sendPasswordReset: handlePasswordReset,
    sendPasswordResetOtp: handleSendPasswordResetOtp,
    confirmPasswordResetWithOtp: handleConfirmPasswordResetOtp,
    changePassword: handleChangePassword,
    deleteAuthUser: handleDeleteAuthUser,
    signOut,
    clearError,
    sendLoginOtp,
    verifyLoginOtp,
    clearOtpError,
  };
}
