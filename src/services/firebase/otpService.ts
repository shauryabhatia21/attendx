import type { User } from 'firebase/auth';

export type OtpFlowMode = 'signup' | 'signin' | 'password_reset';

export type OtpEmailProvider = 'gmail-smtp' | 'smtp' | 'brevo' | 'resend' | 'none';

export interface OtpChallengeState {
  challengeToken: string;
  expiresAt: string;
  cooldownSeconds: number;
  maskedEmail: string;
  sentAtMs: number;
  mode: OtpFlowMode;
  provider?: OtpEmailProvider;
}

export interface VerifiedOtpSessionRecord {
  uid: string;
  email: string;
  signInKey: string;
  verifiedAt: string;
  proofToken: string;
}

export interface OtpBackendHealthStatus {
  ok: boolean;
  configured: boolean;
  universalDelivery?: boolean;
  provider: OtpEmailProvider;
  hasSmtp?: boolean;
  hasBrevo?: boolean;
  hasResendKey: boolean;
  hasSigningSecret: boolean;
  hasProjectId: boolean;
  fromEmailConfigured: boolean;
  missing: string[];
}

export interface OtpClientService {
  getSignInKey: (user: User) => string;
  readVerifiedSession: (uid: string, signInKey: string) => VerifiedOtpSessionRecord | null;
  saveVerifiedSession: (record: VerifiedOtpSessionRecord) => void;
  clearVerifiedSession: (uid?: string) => void;
  sendOtp: (idToken: string, mode: OtpFlowMode) => Promise<OtpChallengeState>;
  verifyOtp: (
    idToken: string,
    otp: string,
    challengeToken: string
  ) => Promise<{ verifiedAt: string; proofToken: string; email: string }>;
  checkBackendHealth: () => Promise<OtpBackendHealthStatus>;
  sendPasswordResetOtp?: (email: string) => Promise<OtpChallengeState>;
  confirmPasswordResetOtp?: (params: {
    email: string;
    otp: string;
    newPassword: string;
    challengeToken: string;
  }) => Promise<{ email: string; message: string }>;
}

const OTP_STORAGE_PREFIX = 'attendx_otp_session_v1:';

function buildApiUrl(path: string): string {
  const base = (import.meta.env.VITE_OTP_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

export function getSignInKey(user: User): string {
  return user.metadata?.lastSignInTime?.trim() || 'active-session';
}

export function readVerifiedOtpSession(
  uid: string,
  signInKey: string
): VerifiedOtpSessionRecord | null {
  if (typeof window === 'undefined' || !window.localStorage || !uid || !signInKey) return null;
  try {
    const raw = window.localStorage.getItem(`${OTP_STORAGE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VerifiedOtpSessionRecord>;
    if (
      parsed.uid === uid &&
      parsed.signInKey === signInKey &&
      typeof parsed.proofToken === 'string' &&
      parsed.proofToken.length > 0 &&
      typeof parsed.verifiedAt === 'string'
    ) {
      return parsed as VerifiedOtpSessionRecord;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveVerifiedOtpSession(record: VerifiedOtpSessionRecord): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${OTP_STORAGE_PREFIX}${record.uid}`,
      JSON.stringify(record)
    );
  } catch {
    // Ignore storage quota / privacy mode errors cleanly.
  }
}

export function clearVerifiedOtpSession(uid?: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (uid) {
      window.localStorage.removeItem(`${OTP_STORAGE_PREFIX}${uid}`);
      return;
    }
    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(OTP_STORAGE_PREFIX)) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors cleanly.
  }
}

export async function sendEmailOtpRequest(
  idToken: string,
  mode: OtpFlowMode
): Promise<OtpChallengeState> {
  const response = await fetch(buildApiUrl('/api/otp/send'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ mode }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    code?: string;
    challengeToken?: string;
    expiresAt?: string;
    cooldownSeconds?: number;
    maskedEmail?: string;
    provider?: OtpEmailProvider;
  };

  if (!response.ok || !payload.ok || !payload.challengeToken || !payload.expiresAt) {
    const err = new Error(
      payload.error || `Unable to send OTP verification email (HTTP ${response.status}).`
    ) as Error & { code?: string };
    if (payload.code) err.code = payload.code;
    throw err;
  }

  return {
    challengeToken: payload.challengeToken,
    expiresAt: payload.expiresAt,
    cooldownSeconds: payload.cooldownSeconds ?? 25,
    maskedEmail: payload.maskedEmail ?? '',
    sentAtMs: Date.now(),
    mode,
    provider: payload.provider,
  };
}

export async function verifyEmailOtpRequest(
  idToken: string,
  otp: string,
  challengeToken: string
): Promise<{ verifiedAt: string; proofToken: string; email: string }> {
  const response = await fetch(buildApiUrl('/api/otp/verify'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ otp, challengeToken }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    verifiedAt?: string;
    proofToken?: string;
    email?: string;
  };

  if (!response.ok || !payload.ok || !payload.proofToken || !payload.verifiedAt) {
    throw new Error(payload.error || `OTP verification failed (HTTP ${response.status}).`);
  }

  return {
    verifiedAt: payload.verifiedAt,
    proofToken: payload.proofToken,
    email: payload.email ?? '',
  };
}

export async function checkOtpBackendHealth(): Promise<OtpBackendHealthStatus> {
  try {
    const response = await fetch(buildApiUrl('/api/otp/send'), {
      method: 'GET',
      cache: 'no-store',
    });
    const payload = (await response.json().catch(() => null)) as OtpBackendHealthStatus | null;
    if (!response.ok || !payload) {
      return {
        ok: false,
        configured: false,
        universalDelivery: false,
        provider: 'none',
        hasSmtp: false,
        hasBrevo: false,
        hasResendKey: false,
        hasSigningSecret: false,
        hasProjectId: false,
        fromEmailConfigured: false,
        missing: ['OTP endpoint unreachable'],
      };
    }
    return payload;
  } catch {
    return {
      ok: false,
      configured: false,
      universalDelivery: false,
      provider: 'none',
      hasSmtp: false,
      hasBrevo: false,
      hasResendKey: false,
      hasSigningSecret: false,
      hasProjectId: false,
      fromEmailConfigured: false,
      missing: ['OTP endpoint unreachable'],
    };
  }
}

export async function sendPasswordResetOtpRequest(
  email: string
): Promise<OtpChallengeState> {
  const response = await fetch(buildApiUrl('/api/otp/reset-password'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'send', email: email.trim().toLowerCase() }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    code?: string;
    challengeToken?: string;
    expiresAt?: string;
    cooldownSeconds?: number;
    maskedEmail?: string;
    provider?: OtpEmailProvider;
  };

  if (!response.ok || !payload.ok || !payload.challengeToken || !payload.expiresAt) {
    const err = new Error(
      payload.error || `Unable to send password reset OTP (HTTP ${response.status}).`
    ) as Error & { code?: string };
    if (payload.code) err.code = payload.code;
    throw err;
  }

  return {
    challengeToken: payload.challengeToken,
    expiresAt: payload.expiresAt,
    cooldownSeconds: payload.cooldownSeconds ?? 25,
    maskedEmail: payload.maskedEmail ?? '',
    sentAtMs: Date.now(),
    mode: 'password_reset',
    provider: payload.provider,
  };
}

export async function confirmPasswordResetOtpRequest(params: {
  email: string;
  otp: string;
  newPassword: string;
  challengeToken: string;
}): Promise<{ email: string; message: string }> {
  const response = await fetch(buildApiUrl('/api/otp/reset-password'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'confirm',
      email: params.email.trim().toLowerCase(),
      otp: params.otp.trim(),
      newPassword: params.newPassword,
      challengeToken: params.challengeToken,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    code?: string;
    email?: string;
    message?: string;
  };

  if (!response.ok || !payload.ok) {
    const err = new Error(
      payload.error || `Password reset OTP verification failed (HTTP ${response.status}).`
    ) as Error & { code?: string };
    if (payload.code) err.code = payload.code;
    throw err;
  }

  return {
    email: payload.email ?? params.email.trim().toLowerCase(),
    message: payload.message ?? 'Password updated successfully. You can now sign in.',
  };
}

export const defaultOtpClientService: OtpClientService = {
  getSignInKey,
  readVerifiedSession: readVerifiedOtpSession,
  saveVerifiedSession: saveVerifiedOtpSession,
  clearVerifiedSession: clearVerifiedOtpSession,
  sendOtp: sendEmailOtpRequest,
  verifyOtp: verifyEmailOtpRequest,
  checkBackendHealth: checkOtpBackendHealth,
  sendPasswordResetOtp: sendPasswordResetOtpRequest,
  confirmPasswordResetOtp: confirmPasswordResetOtpRequest,
};
