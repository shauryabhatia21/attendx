import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  changeUserPassword,
  deleteCurrentAuthUser,
  isEmulatorEnabled,
  isFirebaseConfigured,
  mapAuthErrorMessage,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeAuthState,
} from '../services/firebase';

export interface UseAuthState {
  user: User | null;
  isAdmin: boolean;
  loading: boolean;
  busy: boolean;
  configured: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<User>;
  signUp: (email: string, password: string, displayName?: string) => Promise<User>;
  signInGoogle: () => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  changePassword: (currentPassword: string, nextPassword: string) => Promise<void>;
  deleteAuthUser: () => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

export function useAuth(): UseAuthState {
  const configured = isFirebaseConfigured() || isEmulatorEnabled();
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(configured);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!user || typeof user.getIdTokenResult !== 'function') {
      setIsAdmin(false);
      return;
    }

    void user
      .getIdTokenResult()
      .then((res) => {
        if (active) {
          setIsAdmin(res.claims?.role === 'admin');
        }
      })
      .catch(() => {
        if (active) setIsAdmin(false);
      });

    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    const unsubscribe = subscribeAuthState(
      (nextUser) => {
        setUser(nextUser);
        setLoading(false);
      },
      (err) => {
        setError(mapAuthErrorMessage(err));
        setLoading(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<User> => {
    setError(null);
    setBusy(true);
    try {
      const signedIn = await signInWithEmail(email, password);
      setUser(signedIn);
      return signedIn;
    } catch (err) {
      setError(mapAuthErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, displayName?: string): Promise<User> => {
      setError(null);
      setBusy(true);
      try {
        const created = await signUpWithEmail(email, password, displayName);
        setUser(created);
        return created;
      } catch (err) {
        setError(mapAuthErrorMessage(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const signInGoogle = useCallback(async (): Promise<User> => {
    setError(null);
    setBusy(true);
    try {
      const signedIn = await signInWithGoogle();
      setUser(signedIn);
      return signedIn;
    } catch (err) {
      setError(mapAuthErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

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
      await deleteCurrentAuthUser();
      setUser(null);
    } catch (err) {
      setError(mapAuthErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      await signOutUser();
      setUser(null);
    } catch (err) {
      setError(mapAuthErrorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    user,
    isAdmin,
    loading,
    busy,
    configured,
    error,
    signIn,
    signUp,
    signInGoogle,
    sendPasswordReset: handlePasswordReset,
    changePassword: handleChangePassword,
    deleteAuthUser: handleDeleteAuthUser,
    signOut,
    clearError,
  };
}
