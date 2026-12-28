import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser,
  getRedirectResult,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updatePassword,
  updateProfile,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import { logger } from '../../lib/logger';
import { TimeoutError, withTimeout } from '../../lib/timeout';
import { sanitizeText } from '../../lib/validation';
import { getFirebaseAuth, requireFirebaseAuth } from './config';

const AUTH_TIMEOUT_MS = 10_000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function mapAuthErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) {
    return 'Authentication timed out. Please check your connection and try again.';
  }

  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = String((error as { code: unknown }).code);
    switch (code) {
      case 'auth/invalid-email':
        return 'Please enter a valid email address.';
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'Incorrect email or password. Please try again.';
      case 'auth/email-already-in-use':
        return 'An account with this email already exists. Try signing in instead.';
      case 'auth/weak-password':
        return 'Password must be at least 6 characters long.';
      case 'auth/requires-recent-login':
        return 'Please sign out and sign back in recently before changing sensitive account settings.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a moment and try again.';
      case 'auth/operation-not-allowed':
        return 'Google sign-in is disabled in Firebase Console. Enable Google under Authentication -> Sign-in method.';
      case 'auth/account-exists-with-different-credential':
        return 'An account with this email already exists using Email & Password. Please sign in with your password instead.';
      case 'auth/web-storage-unsupported':
        return 'Browser cookies/storage are disabled, which blocks Google sign-in. Enable storage or sign in with Email & Password.';
      case 'auth/popup-closed-by-user':
        return 'Google sign-in popup was closed before completing.';
      case 'auth/popup-blocked':
        return 'Pop-up was blocked by your browser. Please allow pop-ups and try again.';
      case 'auth/network-request-failed':
        return 'Network error. Please check your internet connection.';
      case 'auth/unauthorized-domain': {
        const host =
          typeof window !== 'undefined' && window.location?.hostname
            ? window.location.hostname
            : 'this domain';
        if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
          return `Google sign-in is blocked on local IP "${host}". Open localhost or https://attendx-beta-rosy.vercel.app/, or add "${host}" in Firebase Console -> Authentication -> Settings -> Authorized domains.`;
        }
        return `Google sign-in requires "${host}" to be listed in Firebase Console -> Authentication -> Settings -> Authorized domains.`;
      }
      default:
        break;
    }
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return 'Authentication failed. Please try again.';
}

function normalizeEmail(email: string): string {
  const cleaned = sanitizeText(email, 160).toLowerCase();
  if (!cleaned || !EMAIL_RE.test(cleaned)) {
    throw new Error('Please enter a valid email address.');
  }
  return cleaned;
}

export async function signUpWithEmail(
  email: string,
  password: string,
  displayName?: string
): Promise<User> {
  const cleanEmail = normalizeEmail(email);
  if (typeof password !== 'string' || password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  const cleanName = displayName ? sanitizeText(displayName, 80) : '';

  const auth = requireFirebaseAuth();
  try {
    const credential = await withTimeout(
      createUserWithEmailAndPassword(auth, cleanEmail, password),
      AUTH_TIMEOUT_MS,
      'Email sign-up'
    );

    if (cleanName) {
      await withTimeout(
        updateProfile(credential.user, { displayName: cleanName }),
        AUTH_TIMEOUT_MS,
        'Update auth profile'
      );
    }

    logger.info('auth.signup.success', { uid: credential.user.uid });
    return credential.user;
  } catch (error) {
    logger.warn('auth.signup.failed', { error });
    throw new Error(mapAuthErrorMessage(error));
  }
}

export async function updateAuthDisplayName(
  user: User,
  displayName: string
): Promise<void> {
  const cleanName = sanitizeText(displayName, 80);
  if (!cleanName || typeof updateProfile !== 'function') return;
  try {
    await withTimeout(
      updateProfile(user, { displayName: cleanName }),
      AUTH_TIMEOUT_MS,
      'Update auth display name'
    );
  } catch (error) {
    logger.warn('auth.display_name.update_failed', { error });
  }
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const cleanEmail = normalizeEmail(email);
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Please enter your password.');
  }

  const auth = requireFirebaseAuth();
  try {
    const credential = await withTimeout(
      signInWithEmailAndPassword(auth, cleanEmail, password),
      AUTH_TIMEOUT_MS,
      'Email sign-in'
    );
    logger.info('auth.signin.success', { uid: credential.user.uid });
    return credential.user;
  } catch (error) {
    logger.warn('auth.signin.failed', { error });
    throw new Error(mapAuthErrorMessage(error));
  }
}

const GOOGLE_POPUP_TIMEOUT_MS = 120_000;
const GOOGLE_REDIRECT_PENDING_KEY = 'attendx_google_redirect_pending_v1';

export class GoogleRedirectStartedError extends Error {
  constructor() {
    super('Redirecting to Google Sign-In...');
    this.name = 'GoogleRedirectStartedError';
  }
}

function setGoogleRedirectPending(pending: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (pending) {
      window.sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, String(Date.now()));
    } else {
      window.sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted webviews.
  }
}

function consumeGoogleRedirectPending(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY);
    window.sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    if (!raw) return false;
    const timestamp = Number(raw);
    return Number.isFinite(timestamp) && Date.now() - timestamp < 5 * 60_000;
  } catch {
    return false;
  }
}

function shouldFallbackToRedirect(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = String((error as { code: unknown }).code);
    return (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    );
  }
  return false;
}

export async function consumeGoogleRedirectResult(): Promise<User | null> {
  const auth = getFirebaseAuth();
  if (!auth) return null;
  const wasPending = consumeGoogleRedirectPending();
  try {
    const result = await withTimeout(
      getRedirectResult(auth),
      AUTH_TIMEOUT_MS,
      'Google redirect completion'
    );
    if (result?.user) {
      logger.info('auth.google.redirect_success', { uid: result.user.uid });
      return result.user;
    }
    if (wasPending && !auth.currentUser) {
      logger.warn('auth.google.redirect_empty');
      throw new Error(
        'Google sign-in redirect did not complete (browser may have blocked cross-site cookies). Please allow pop-ups or sign in with Email & Password.'
      );
    }
    return null;
  } catch (error) {
    logger.warn('auth.google.redirect_failed', { error });
    if (
      error instanceof Error &&
      error.message.includes('Google sign-in redirect did not complete')
    ) {
      throw error;
    }
    throw new Error(mapAuthErrorMessage(error));
  }
}

export async function signInWithGoogle(): Promise<User> {
  const auth = requireFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  // Try popup first across browser and standalone PWA tabs because cross-origin
  // signInWithRedirect frequently drops sessions under third-party storage partitioning.
  try {
    const credential = await withTimeout(
      signInWithPopup(auth, provider),
      GOOGLE_POPUP_TIMEOUT_MS,
      'Google sign-in'
    );
    setGoogleRedirectPending(false);
    logger.info('auth.google.success', { uid: credential.user.uid });
    return credential.user;
  } catch (error) {
    if (shouldFallbackToRedirect(error)) {
      logger.info('auth.google.redirect_fallback');
      setGoogleRedirectPending(true);
      try {
        await signInWithRedirect(auth, provider);
      } catch (redirectError) {
        setGoogleRedirectPending(false);
        logger.warn('auth.google.redirect_start_failed', { error: redirectError });
        throw new Error(mapAuthErrorMessage(redirectError));
      }
      throw new GoogleRedirectStartedError();
    }
    logger.warn('auth.google.failed', { error });
    throw new Error(mapAuthErrorMessage(error));
  }
}

export async function sendFirebaseEmailVerification(targetUser?: User | null): Promise<void> {
  const auth = requireFirebaseAuth();
  const activeUser = targetUser ?? auth.currentUser;
  if (!activeUser || !activeUser.email) {
    throw new Error('No email account found to verify.');
  }
  try {
    await withTimeout(
      sendEmailVerification(activeUser),
      AUTH_TIMEOUT_MS,
      'Send email verification'
    );
    logger.info('auth.email_verification.sent', { uid: activeUser.uid });
  } catch (error) {
    logger.warn('auth.email_verification.failed', { error });
    throw new Error(mapAuthErrorMessage(error));
  }
}

export async function reloadFirebaseUser(targetUser?: User | null): Promise<User | null> {
  const auth = getFirebaseAuth();
  const activeUser = targetUser ?? auth?.currentUser ?? null;
  if (!activeUser) return null;
  if (typeof activeUser.reload === 'function') {
    await withTimeout(activeUser.reload(), AUTH_TIMEOUT_MS, 'Refresh verification status');
  }
  return activeUser;
}

export async function sendPasswordReset(email: string): Promise<void> {
  const cleanEmail = normalizeEmail(email);
  const auth = requireFirebaseAuth();
  try {
    await withTimeout(sendPasswordResetEmail(auth, cleanEmail), AUTH_TIMEOUT_MS, 'Password reset');
    logger.info('auth.password_reset.sent');
  } catch (error) {
    logger.warn('auth.password_reset.failed', { error });
    throw new Error(mapAuthErrorMessage(error));
  }
}

export async function changeUserPassword(
  currentPassword: string,
  nextPassword: string
): Promise<void> {
  const auth = requireFirebaseAuth();
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('No email-authenticated user session found.');
  }
  if (typeof nextPassword !== 'string' || nextPassword.length < 6) {
    throw new Error('New password must be at least 6 characters long.');
  }

  try {
    const cred = EmailAuthProvider.credential(user.email, currentPassword);
    await withTimeout(
      reauthenticateWithCredential(user, cred),
      AUTH_TIMEOUT_MS,
      'Reauthenticate user'
    );
    await withTimeout(updatePassword(user, nextPassword), AUTH_TIMEOUT_MS, 'Update password');
    logger.info('auth.password.updated', { uid: user.uid });
  } catch (error) {
    logger.warn('auth.password.update_failed', { error });
    throw new Error(mapAuthErrorMessage(error));
  }
}

export async function deleteCurrentAuthUser(): Promise<void> {
  const auth = requireFirebaseAuth();
  const user = auth.currentUser;
  if (!user) return;
  try {
    await withTimeout(deleteUser(user), AUTH_TIMEOUT_MS, 'Delete account');
    logger.info('auth.user.deleted');
  } catch (error) {
    logger.warn('auth.user.delete_failed', { error });
    throw new Error(mapAuthErrorMessage(error));
  }
}

export async function signOutUser(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) {
    return;
  }
  try {
    await withTimeout(signOut(auth), AUTH_TIMEOUT_MS, 'Sign out');
    logger.info('auth.signout.success');
  } catch (error) {
    logger.error('auth.signout.failed', { error });
    throw new Error(mapAuthErrorMessage(error));
  }
}

export function subscribeAuthState(
  onChange: (user: User | null) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const auth = getFirebaseAuth();
  if (!auth) {
    onChange(null);
    return () => {};
  }

  return onAuthStateChanged(
    auth,
    (user) => {
      onChange(user);
    },
    (error) => {
      logger.error('auth.state_listener.error', { error });
      onError?.(error);
    }
  );
}
