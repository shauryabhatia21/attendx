import crypto from 'node:crypto';
import {
  OtpHttpError,
  fromBase64Url,
  hmacSign,
  resolveOtpEnv,
  safeEqualStrings,
  toBase64Url,
  verifyFirebaseIdToken,
  type OtpEnvConfig,
} from './otpService.js';

export interface AdminEnvConfig extends OtpEnvConfig {
  adminEmail?: string;
  adminPasswordHash?: string;
}

interface AdminTokenPayload {
  sub: string;
  email: string;
  role: 'admin';
  exp: number;
}

export interface AdminLoginResult {
  ok: true;
  isAdmin: true;
  email: string;
  displayName: string;
  uid: string;
  adminToken: string;
  expiresAt: string;
}

export interface AdminSessionResult {
  ok: true;
  isAdmin: boolean;
  needsPasswordCheck?: boolean;
  email?: string;
  displayName?: string;
  adminToken?: string;
}

const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export function resolveAdminEnv(
  source: Record<string, string | undefined> = process.env
): AdminEnvConfig {
  return {
    ...resolveOtpEnv(source),
    adminEmail: source.ADMIN_EMAIL?.trim().toLowerCase() || undefined,
    adminPasswordHash: source.ADMIN_PASSWORD_HASH?.trim() || undefined,
  };
}

export function hashAdminPassword(password: string, saltHex?: string): string {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyScryptPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt' || !parts[1] || !parts[2]) {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function issueAdminToken(
  email: string,
  signingSecret: string,
  nowMs: number = Date.now()
): { adminToken: string; expiresAt: string } {
  const exp = nowMs + ADMIN_TOKEN_TTL_MS;
  const payload: AdminTokenPayload = {
    sub: 'attendx_admin',
    email: email.trim().toLowerCase(),
    role: 'admin',
    exp,
  };
  const body = toBase64Url(JSON.stringify(payload));
  const sig = hmacSign(signingSecret, `adm:${body}`);
  return {
    adminToken: `v1.${body}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifyAdminToken(
  token: string | undefined,
  env: AdminEnvConfig = resolveAdminEnv(),
  nowMs: number = Date.now()
): AdminTokenPayload | null {
  if (!token || !env.signingSecret) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const [, body, sig] = parts;
  const expectedSig = hmacSign(env.signingSecret, `adm:${body}`);
  if (!safeEqualStrings(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(fromBase64Url(body).toString('utf8')) as AdminTokenPayload;
    if (
      parsed.role !== 'admin' ||
      !parsed.email ||
      !Number.isFinite(parsed.exp) ||
      nowMs > parsed.exp
    ) {
      return null;
    }
    if (env.adminEmail && parsed.email.toLowerCase() !== env.adminEmail) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function verifyAdminCredentialsLogin(
  emailInput: string,
  passwordInput: string,
  env: AdminEnvConfig = resolveAdminEnv(),
  nowMs: number = Date.now()
): AdminLoginResult {
  if (!env.adminEmail || !env.adminPasswordHash || !env.signingSecret) {
    throw new OtpHttpError(
      503,
      'ADMIN_NOT_CONFIGURED',
      'Admin login credentials are not configured on the server.'
    );
  }

  const normalizedEmail = emailInput.trim().toLowerCase();
  if (!normalizedEmail || !passwordInput) {
    throw new OtpHttpError(400, 'INVALID_CREDENTIALS', 'Email and password are required.');
  }

  const emailMatches = safeEqualStrings(normalizedEmail, env.adminEmail);
  const passwordMatches = verifyScryptPassword(passwordInput, env.adminPasswordHash);
  if (!emailMatches || !passwordMatches) {
    throw new OtpHttpError(401, 'INVALID_ADMIN_CREDENTIALS', 'Invalid admin credentials.');
  }

  const { adminToken, expiresAt } = issueAdminToken(env.adminEmail, env.signingSecret, nowMs);
  return {
    ok: true,
    isAdmin: true,
    email: env.adminEmail,
    displayName: 'Shaurya Bhatia (Admin)',
    uid: 'admin_shaurya',
    adminToken,
    expiresAt,
  };
}

export async function verifyAdminSessionRequest(
  params: { adminToken?: string; authorizationHeader?: string },
  env: AdminEnvConfig = resolveAdminEnv(),
  nowMs: number = Date.now()
): Promise<AdminSessionResult> {
  const verifiedAdminToken = verifyAdminToken(params.adminToken, env, nowMs);
  if (verifiedAdminToken) {
    return {
      ok: true,
      isAdmin: true,
      email: verifiedAdminToken.email,
      displayName: 'Shaurya Bhatia (Admin)',
      adminToken: params.adminToken,
    };
  }

  if (params.authorizationHeader && env.firebaseProjectId) {
    try {
      const caller = await verifyFirebaseIdToken(params.authorizationHeader, env);
      const isClaimAdmin = caller.role === 'admin';
      const isAdminEmail = Boolean(env.adminEmail) && caller.email === env.adminEmail;
      const isVerifiedAdminEmail = isAdminEmail && caller.emailVerifiedInToken;

      if (isClaimAdmin || isVerifiedAdminEmail) {
        const minted = env.signingSecret
          ? issueAdminToken(caller.email, env.signingSecret, nowMs).adminToken
          : undefined;
        return {
          ok: true,
          isAdmin: true,
          email: caller.email,
          displayName: caller.name || 'Shaurya Bhatia (Admin)',
          ...(minted ? { adminToken: minted } : {}),
        };
      }

      if (isAdminEmail) {
        return {
          ok: true,
          isAdmin: false,
          needsPasswordCheck: true,
        };
      }
    } catch {
      return { ok: true, isAdmin: false };
    }
  }

  return { ok: true, isAdmin: false };
}
