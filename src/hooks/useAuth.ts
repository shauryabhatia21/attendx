import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  changeUserPassword,
  defaultOtpClientService,
  deleteCurrentAuthUser,
  isEmulatorEnabled,
  isFirebaseConfigured,
  mapAuthErrorMessage,
  recordAuthActivity,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeAuthState,
  type OtpChallengeState,
  type OtpClientService,
  type OtpFlowMode,
} from '../services/firebase';

export interface UseAuthState {
  user: User | null;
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
  changePassword: (currentPassword: string, nextPassword: string) => Promise<void>;
  deleteAuthUser: () => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
  sendLoginOtp?: () => Promise<void>;
  verifyLoginOtp?: (otp: string) => Promise<void>;
  clearOtpError?: () => void;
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

  const forceFreshOtpForEmailRef = useRef<string | null>(null);

  const evaluateUserSession = useCallback(
    async (nextUser: User | null): Promise<{ admin: boolean; needsOtp: boolean }> => {
      if (!nextUser) {
        return { admin: false, needsOtp: false };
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

      if (signInProvider !== 'password') {
        return { admin, needsOtp: false };
      }

      const normalizedEmail = (nextUser.email ?? '').trim().toLowerCase();
      const existing = otpClient.readVerifiedSession(
        nextUser.uid,
        otpClient.getSignInKey(nextUser)
      );
      if (forceFreshOtpForEmailRef.current !== normalizedEmail && existing) {
        return { admin, needsOtp: false };
      }

      const health = await otpClient.checkBackendHealth().catch(() => null);
      return { admin, needsOtp: Boolean(health?.configured) };
    },
    [otpClient]
  );

  useEffect(() => {
    let mounted = true;
    const unsubscribe = subscribeAuthState(
      (nextUser) => {
        if (!nextUser) {
          if (!mounted) return;
          setUser(null);
          setIsAdmin(false);
          setOtpRequired(false);
          setOtpChallenge(null);
          setOtpError(null);
          setLoading(false);
          return;
        }

        void evaluateUserSession(nextUser).then(({ admin, needsOtp }) => {
          if (!mounted) return;
          setIsAdmin(admin);
          setOtpRequired(needsOtp);
          setUser(nextUser);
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
      const normalizedEmail = email.trim().toLowerCase();
      forceFreshOtpForEmailRef.current = normalizedEmail;
      otpClient.clearVerifiedSession();
      try {
        const [signedIn, health] = await Promise.all([
          signInWithEmail(email, password),
          otpClient.checkBackendHealth().catch(() => null),
        ]);
        const otpActive = Boolean(health?.configured);
        otpClient.clearVerifiedSession(signedIn.uid);
        if (!otpActive) {
          forceFreshOtpForEmailRef.current = null;
        }
        setOtpRequired(otpActive);
        setUser(signedIn);
        void recordAuthActivity({
          uid: signedIn.uid,
          email: signedIn.email ?? normalizedEmail,
          displayName: signedIn.displayName,
          authProvider: 'email_otp',
          eventType: otpActive ? 'login_otp_pending' : 'otp_verified',
        }).catch(() => {});
        return signedIn;
      } catch (err) {
        forceFreshOtpForEmailRef.current = null;
        setError(mapAuthErrorMessage(err));
        throw err;
      } finally {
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
      const normalizedEmail = email.trim().toLowerCase();
      forceFreshOtpForEmailRef.current = normalizedEmail;
      otpClient.clearVerifiedSession();
      try {
        const [created, health] = await Promise.all([
          signUpWithEmail(email, password, displayName),
          otpClient.checkBackendHealth().catch(() => null),
        ]);
        const otpActive = Boolean(health?.configured);
        otpClient.clearVerifiedSession(created.uid);
        if (!otpActive) {
          forceFreshOtpForEmailRef.current = null;
        }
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
    setBusy(true);
    try {
      const signedIn = await signInWithGoogle();
      setOtpRequired(false);
      setUser(signedIn);
      let adminFlag = false;
      if (typeof signedIn.getIdTokenResult === 'function') {
        const tokenRes = await signedIn.getIdTokenResult().catch(() => null);
        adminFlag = tokenRes?.claims?.role === 'admin';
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
      setError(mapAuthErrorMessage(err));
      throw err;
    } finally {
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
      forceFreshOtpForEmailRef.current = null;
      setOtpRequired(false);
      setOtpChallenge(null);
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
    clearOtpError,
  };
}
