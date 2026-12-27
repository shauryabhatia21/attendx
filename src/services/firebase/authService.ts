import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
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
      case 'auth/popup-closed-by-user':
        return 'Google sign-in popup was closed before completing.';
      case 'auth/popup-blocked':
        return 'Pop-up was blocked by your browser. Please allow pop-ups and try again.';
      case 'auth/network-request-failed':
        return 'Network error. Please check your internet connection.';
      case 'auth/unauthorized-domain':
        return 'Google sign-in is not yet authorized on this web address. Use Email Sign In, or add this domain in Authentication settings.';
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

export async function signInWithGoogle(): Promise<User> {
  const auth = requireFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const credential = await withTimeout(
      signInWithPopup(auth, provider),
      AUTH_TIMEOUT_MS * 3,
      'Google sign-in'
    );
    logger.info('auth.google.success', { uid: credential.user.uid });
    return credential.user;
  } catch (error) {
    logger.warn('auth.google.failed', { error });
    throw new Error(mapAuthErrorMessage(error));
  }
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
