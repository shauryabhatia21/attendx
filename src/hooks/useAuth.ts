import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  GoogleRedirectStartedError,
  changeUserPassword,
  clearStoredAdminSession,
  consumeGoogleRedirectResult,
  defaultOtpClientService,
  deleteCurrentAuthUser,
  isEmulatorEnabled,
  isFirebaseConfigured,
  mapAuthErrorMessage,
  readStoredAdminSession,
  recordAuthActivity,
  reloadFirebaseUser,
  saveStoredAdminSession,
  sendFirebaseEmailVerification,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeAuthState,
  verifyAdminCredentials,
  verifyAdminSession,
  type AdminSessionRecord,
  type OtpChallengeState,
  type OtpClientService,
  type OtpFlowMode,
} from '../services/firebase';

export type OtpVerificationChannel = 'code' | 'firebase-link';

export interface UseAuthState {
  user: User | null;
  isAdmin: boolean;
  loading: boolean;
  busy: boolean;
  configured: boolean;
  error: string | null;
  otpRequired?: boolean;
  otpChannel?: OtpVerificationChannel;
  firebaseLinkSent?: boolean;
  otpMode?: OtpFlowMode;
  otpChallenge?: OtpChallengeState | null;
  otpSending?: boolean;
  otpVerifying?: boolean;
  otpError?: string | null;
  signIn: (email: string, password: string) => Promise<User>;
  signUp: (email: string, password: string, displayName?: string) => Promise<User>;
  signInGoogle: () => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  changePassword: (currentPassword: string, nextPassword: string) => Promise<void>;
  deleteAuthUser: () => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
  sendLoginOtp?: () => Promise<void>;
  verifyLoginOtp?: (otp: string) => Promise<void>;
  sendVerificationLink?: () => Promise<void>;
  checkVerificationLink?: () => Promise<void>;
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
  const [otpChannel, setOtpChannel] = useState<OtpVerificationChannel>('code');
  const [firebaseLinkSent, setFirebaseLinkSent] = useState<boolean>(false);
  const [otpMode, setOtpMode] = useState<OtpFlowMode>('signin');
  const [otpChallenge, setOtpChallenge] = useState<OtpChallengeState | null>(null);
  const [otpSending, setOtpSending] = useState<boolean>(false);
  const [otpVerifying, setOtpVerifying] = useState<boolean>(false);
  const [otpError, setOtpError] = useState<string | null>(null);

  const forceFreshOtpForEmailRef = useRef<string | null>(null);
  const authActionInFlightRef = useRef<boolean>(false);

  const resolveEmailVerificationRequirement = useCallback(
    async (
      targetUser: User
    ): Promise<{ needsOtp: boolean; channel: OtpVerificationChannel }> => {
      const health = await otpClient.checkBackendHealth().catch(() => null);
      if (health?.configured && health.universalDelivery !== false) {
        return { needsOtp: true, channel: 'code' };
      }
      if (!targetUser.emailVerified) {
        return { needsOtp: true, channel: 'firebase-link' };
      }
      return { needsOtp: false, channel: 'code' };
    },
    [otpClient]
  );

  const evaluateUserSession = useCallback(
    async (
      nextUser: User | null
    ): Promise<{
      resolvedUser: User | null;
      admin: boolean;
      needsOtp: boolean;
      channel: OtpVerificationChannel;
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
              channel: 'code',
            };
          }
          clearStoredAdminSession();
        }
        return { resolvedUser: null, admin: false, needsOtp: false, channel: 'code' };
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

      if (admin || signInProvider !== 'password') {
        return { resolvedUser: nextUser, admin, needsOtp: false, channel: 'code' };
      }

      const existing = otpClient.readVerifiedSession(
        nextUser.uid,
        otpClient.getSignInKey(nextUser)
      );
      if (forceFreshOtpForEmailRef.current !== normalizedEmail && existing) {
        return { resolvedUser: nextUser, admin: false, needsOtp: false, channel: 'code' };
      }

      const requirement = await resolveEmailVerificationRequirement(nextUser);
      return {
        resolvedUser: nextUser,
        admin: false,
        needsOtp: requirement.needsOtp,
        channel: requirement.channel,
      };
    },
    [otpClient, resolveEmailVerificationRequirement]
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
        void evaluateUserSession(nextUser).then(({ resolvedUser, admin, needsOtp, channel }) => {
          if (!mounted || authActionInFlightRef.current) return;
          if (!resolvedUser) {
            setUser(null);
            setIsAdmin(false);
            setOtpRequired(false);
            setOtpChannel('code');
            setFirebaseLinkSent(false);
            setOtpChallenge(null);
            setOtpError(null);
            setLoading(false);
            return;
          }
          setIsAdmin(admin);
          setOtpChannel(channel);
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
      setFirebaseLinkSent(false);
      setOtpChannel('code');
      setOtpMode('signin');
      setBusy(true);
      authActionInFlightRef.current = true;
      const normalizedEmail = email.trim().toLowerCase();
      forceFreshOtpForEmailRef.current = normalizedEmail;
      otpClient.clearVerifiedSession();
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
            setOtpChannel('code');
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

          const requirement = await resolveEmailVerificationRequirement(signedInUser);
          const otpActive = requirement.needsOtp;
          otpClient.clearVerifiedSession(signedInUser.uid);
          if (!otpActive) {
            forceFreshOtpForEmailRef.current = null;
          }
          setIsAdmin(false);
          setOtpChannel(requirement.channel);
          setOtpRequired(otpActive);
          setUser(signedInUser);
          void recordAuthActivity({
            uid: signedInUser.uid,
            email: signedInUser.email ?? normalizedEmail,
            displayName: signedInUser.displayName,
            authProvider: 'email_otp',
            eventType: otpActive ? 'login_otp_pending' : 'otp_verified',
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
          setOtpChannel('code');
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
    [otpClient, resolveEmailVerificationRequirement]
  );

  const signUp = useCallback(
    async (email: string, password: string, displayName?: string): Promise<User> => {
      setError(null);
      setOtpError(null);
      setOtpChallenge(null);
      setFirebaseLinkSent(false);
      setOtpChannel('code');
      setOtpMode('signup');
      setBusy(true);
      authActionInFlightRef.current = true;
      const normalizedEmail = email.trim().toLowerCase();
      forceFreshOtpForEmailRef.current = normalizedEmail;
      otpClient.clearVerifiedSession();
      clearStoredAdminSession();
      try {
        const created = await signUpWithEmail(email, password, displayName);
        await saveBrowserCredentialHint(
          created.email ?? normalizedEmail,
          password,
          displayName?.trim() || created.displayName
        );
        const requirement = await resolveEmailVerificationRequirement(created);
        const otpActive = requirement.needsOtp;
        otpClient.clearVerifiedSession(created.uid);
        if (!otpActive) {
          forceFreshOtpForEmailRef.current = null;
        }
        setIsAdmin(false);
        setOtpChannel(requirement.channel);
        setOtpRequired(otpActive);
        setUser(created);
        void recordAuthActivity({
          uid: created.uid,
          email: created.email ?? normalizedEmail,
          displayName: displayName?.trim() || created.displayName,
          authProvider: 'email_otp',
          eventType: otpActive ? 'signup_otp_pending' : 'otp_verified',
        }).catch(() => {});
        return created;
      } catch (err) {
        forceFreshOtpForEmailRef.current = null;
        setError(mapAuthErrorMessage(err));
        throw err;
      } finally {
        authActionInFlightRef.current = false;
        setBusy(false);
      }
    },
    [otpClient, resolveEmailVerificationRequirement]
  );

  const signInGoogle = useCallback(async (): Promise<User> => {
    setError(null);
    setOtpError(null);
    setOtpChallenge(null);
    setFirebaseLinkSent(false);
    setOtpChannel('code');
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

  const sendVerificationLink = useCallback(async (): Promise<void> => {
    if (!user || !user.email) {
      setOtpError('No active email account found for verification.');
      return;
    }
    setOtpError(null);
    setOtpSending(true);
    try {
      await sendFirebaseEmailVerification(user);
      setFirebaseLinkSent(true);
    } catch (err) {
      setOtpError(mapAuthErrorMessage(err));
    } finally {
      setOtpSending(false);
    }
  }, [user]);

  const checkVerificationLink = useCallback(async (): Promise<void> => {
    if (!user) {
      setOtpError('No active email session found.');
      return;
    }
    setOtpError(null);
    setOtpVerifying(true);
    try {
      const refreshed = await reloadFirebaseUser(user);
      if (refreshed?.emailVerified) {
        const verifiedAt = new Date().toISOString();
        forceFreshOtpForEmailRef.current = null;
        otpClient.saveVerifiedSession({
          uid: refreshed.uid,
          email: refreshed.email || user.email || '',
          signInKey: otpClient.getSignInKey(refreshed),
          verifiedAt,
          proofToken: `firebase-verified:${verifiedAt}`,
        });
        setOtpRequired(false);
        setOtpChallenge(null);
        setFirebaseLinkSent(false);
        void recordAuthActivity({
          uid: refreshed.uid,
          email: refreshed.email || user.email || '',
          displayName: refreshed.displayName,
          authProvider: 'email_otp',
          eventType: 'otp_verified',
          isAdmin,
          verifiedAt,
        }).catch(() => {});
      } else {
        setOtpError(
          `Your email (${user.email}) is not verified yet. Open the verification email in your inbox, click the link, then tap Check Verification & Continue.`
        );
      }
    } catch (err) {
      setOtpError(mapAuthErrorMessage(err));
    } finally {
      setOtpVerifying(false);
    }
  }, [user, otpClient, isAdmin]);

  const sendLoginOtp = useCallback(async (): Promise<void> => {
    if (!user || !user.email) {
      setOtpError('No active email account found for OTP verification.');
      return;
    }
    setOtpError(null);
    setOtpSending(true);
    try {
      if (otpChannel === 'firebase-link') {
        await sendFirebaseEmailVerification(user);
        setFirebaseLinkSent(true);
        return;
      }
      const idToken = await user.getIdToken(true);
      const nextChallenge = await otpClient.sendOtp(idToken, otpMode);
      setOtpChallenge(nextChallenge);
    } catch (err) {
      const errCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        (errCode === 'RESEND_DOMAIN_REQUIRED' || errCode === 'OTP_EMAIL_NOT_CONFIGURED') &&
        !user.emailVerified
      ) {
        try {
          setOtpChannel('firebase-link');
          await sendFirebaseEmailVerification(user);
          setFirebaseLinkSent(true);
          setOtpError(null);
          return;
        } catch (linkErr) {
          setOtpError(mapAuthErrorMessage(linkErr));
          return;
        }
      }
      setOtpError(
        err instanceof Error ? err.message : 'Unable to send 6-digit OTP email.'
      );
    } finally {
      setOtpSending(false);
    }
  }, [user, otpClient, otpMode, otpChannel]);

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
        forceFreshOtpForEmailRef.current = null;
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
          displayName: user.displayName,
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
    [user, otpChallenge, otpClient, isAdmin]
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
      clearStoredAdminSession();
      forceFreshOtpForEmailRef.current = null;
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
      clearStoredAdminSession();
      forceFreshOtpForEmailRef.current = null;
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
    isAdmin,
    loading,
    busy,
    configured,
    error,
    otpRequired,
    otpChannel,
    firebaseLinkSent,
    otpMode,
    otpChallenge,
    otpSending,
    otpVerifying,
    otpError,
    signIn,
    signUp,
    signInGoogle,
    sendPasswordReset: handlePasswordReset,
    changePassword: handleChangePassword,
    deleteAuthUser: handleDeleteAuthUser,
    signOut,
    clearError,
    sendLoginOtp,
    verifyLoginOtp,
    sendVerificationLink,
    checkVerificationLink,
    clearOtpError,
  };
}
