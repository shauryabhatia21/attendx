import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export type OtpMode = 'signup' | 'signin';

export interface OtpEnvConfig {
  resendApiKey?: string;
  resendFromEmail?: string;
  signingSecret?: string;
  firebaseProjectId?: string;
  firebaseAuthEmulatorHost?: string;
  allowEmulatorAuth?: boolean;
  nodeEnv?: string;
}

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string;
  name?: string;
  authTime: number;
  emailVerifiedInToken: boolean;
}

interface ChallengePayload {
  cid: string;
  uid: string;
  email: string;
  authTime: number;
  mode: OtpMode;
  exp: number;
  otpHash: string;
}

export interface SendOtpResult {
  ok: true;
  challengeToken: string;
  expiresAt: string;
  cooldownSeconds: number;
  maskedEmail: string;
  provider: 'resend';
  messageId?: string;
}

export interface VerifyOtpResult {
  ok: true;
  uid: string;
  email: string;
  authTime: number;
  verifiedAt: string;
  proofToken: string;
}

export class OtpHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'OtpHttpError';
    this.status = status;
    this.code = code;
  }
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const OTP_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 25 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;

let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;
const sendCooldownByUid = new Map<string, number>();
const attemptsByChallengeId = new Map<string, { count: number; expiresAtMs: number }>();
const consumedChallenges = new Map<string, number>();

export function resetOtpRuntimeStateForTests(): void {
  cachedCerts = null;
  sendCooldownByUid.clear();
  attemptsByChallengeId.clear();
  consumedChallenges.clear();
}

export function resolveOtpEnv(source: Record<string, string | undefined> = process.env): OtpEnvConfig {
  return {
    resendApiKey: source.RESEND_API_KEY?.trim() || undefined,
    resendFromEmail: source.RESEND_FROM_EMAIL?.trim() || 'AttendX <onboarding@resend.dev>',
    signingSecret: source.OTP_SIGNING_SECRET?.trim() || undefined,
    firebaseProjectId:
      source.FIREBASE_PROJECT_ID?.trim() || source.VITE_FIREBASE_PROJECT_ID?.trim() || undefined,
    firebaseAuthEmulatorHost: source.FIREBASE_AUTH_EMULATOR_HOST?.trim() || undefined,
    allowEmulatorAuth:
      source.ALLOW_FIREBASE_EMULATOR_AUTH === 'true' ||
      source.VITE_USE_FIREBASE_EMULATORS === 'true',
    nodeEnv: source.NODE_ENV?.trim() || undefined,
  };
}

export function getOtpBackendHealth(env: OtpEnvConfig = resolveOtpEnv()) {
  const missing: string[] = [];
  if (!env.resendApiKey) missing.push('RESEND_API_KEY');
  if (!env.signingSecret) missing.push('OTP_SIGNING_SECRET');
  if (!env.firebaseProjectId) missing.push('FIREBASE_PROJECT_ID (or VITE_FIREBASE_PROJECT_ID)');

  return {
    ok: missing.length === 0,
    configured: missing.length === 0,
    provider: 'resend' as const,
    hasResendKey: Boolean(env.resendApiKey),
    hasSigningSecret: Boolean(env.signingSecret),
    hasProjectId: Boolean(env.firebaseProjectId),
    fromEmailConfigured: Boolean(env.resendFromEmail),
    missing,
  };
}

function assertOtpEnvConfigured(env: OtpEnvConfig): asserts env is OtpEnvConfig & {
  resendApiKey: string;
  resendFromEmail: string;
  signingSecret: string;
  firebaseProjectId: string;
} {
  const status = getOtpBackendHealth(env);
  if (!status.configured) {
    throw new OtpHttpError(
      503,
      'OTP_EMAIL_NOT_CONFIGURED',
      `Email OTP backend is missing server configuration: ${status.missing.join(', ')}.`
    );
  }
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function fromBase64Url(input: string): Buffer {
  return Buffer.from(input, 'base64url');
}

function hmacSign(secret: string, data: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function maskEmailAddress(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return email;
  if (local.length <= 2) {
    return `${local[0] ?? '*'}***@${domain}`;
  }
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(5, Math.max(2, local.length - 2)))}@${domain}`;
}

async function fetchGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && cachedCerts.expiresAtMs > now) {
    return cachedCerts.certs;
  }

  const response = await fetch(GOOGLE_CERTS_URL);
  if (!response.ok) {
    throw new OtpHttpError(502, 'AUTH_CERTS_UNAVAILABLE', 'Unable to fetch Firebase public keys.');
  }
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await response.json()) as Record<string, string>;
  cachedCerts = {
    certs,
    expiresAtMs: now + Math.max(60, maxAgeSeconds) * 1000,
  };
  return certs;
}

export async function verifyFirebaseIdToken(
  authorizationHeader: string | undefined,
  env: OtpEnvConfig = resolveOtpEnv()
): Promise<VerifiedFirebaseCaller> {
  if (!authorizationHeader?.startsWith('Bearer ')) {
    throw new OtpHttpError(401, 'UNAUTHORIZED', 'Missing Firebase authentication bearer token.');
  }
  const token = authorizationHeader.slice('Bearer '.length).trim();
  const segments = token.split('.');
  if (segments.length !== 3) {
    throw new OtpHttpError(401, 'INVALID_TOKEN', 'Malformed Firebase authentication token.');
  }

  const projectId = env.firebaseProjectId;
  if (!projectId) {
    throw new OtpHttpError(503, 'OTP_EMAIL_NOT_CONFIGURED', 'Missing FIREBASE_PROJECT_ID on server.');
  }

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(fromBase64Url(segments[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    payload = JSON.parse(fromBase64Url(segments[1]).toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new OtpHttpError(401, 'INVALID_TOKEN', 'Unable to decode authentication token.');
  }

  const isEmulatorToken =
    header.alg === 'none' &&
    env.nodeEnv !== 'production' &&
    Boolean(env.firebaseAuthEmulatorHost || env.allowEmulatorAuth);

  if (!isEmulatorToken) {
    if (header.alg !== 'RS256' || !header.kid) {
      throw new OtpHttpError(401, 'INVALID_TOKEN', 'Unsupported Firebase token signature.');
    }
    const certs = await fetchGoogleSecureTokenCerts();
    const cert = certs[header.kid];
    if (!cert) {
      cachedCerts = null;
      const refreshed = await fetchGoogleSecureTokenCerts();
      if (!refreshed[header.kid]) {
        throw new OtpHttpError(401, 'INVALID_TOKEN', 'Unrecognized Firebase signing key.');
      }
      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(`${segments[0]}.${segments[1]}`);
      verifier.end();
      if (!verifier.verify(refreshed[header.kid], fromBase64Url(segments[2]))) {
        throw new OtpHttpError(401, 'INVALID_TOKEN', 'Firebase token signature check failed.');
      }
    } else {
      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(`${segments[0]}.${segments[1]}`);
      verifier.end();
      if (!verifier.verify(cert, fromBase64Url(segments[2]))) {
        throw new OtpHttpError(401, 'INVALID_TOKEN', 'Firebase token signature check failed.');
      }
    }
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = Number(payload.exp ?? 0);
  const iat = Number(payload.iat ?? 0);
  const aud = String(payload.aud ?? '');
  const iss = String(payload.iss ?? '');
  const expectedIss = `https://securetoken.google.com/${projectId}`;

  if (aud !== projectId || iss !== expectedIss) {
    throw new OtpHttpError(401, 'INVALID_TOKEN', 'Firebase token project mismatch.');
  }
  if (!Number.isFinite(exp) || exp <= nowSec - 5 || !Number.isFinite(iat) || iat > nowSec + 300) {
    throw new OtpHttpError(401, 'TOKEN_EXPIRED', 'Firebase authentication session has expired.');
  }

  const uid = typeof payload.sub === 'string' && payload.sub.trim() ? payload.sub.trim() : '';
  const email =
    typeof payload.email === 'string' && payload.email.includes('@')
      ? payload.email.trim().toLowerCase()
      : '';
  if (!uid || !email) {
    throw new OtpHttpError(400, 'EMAIL_REQUIRED', 'Authenticated account does not include an email.');
  }

  return {
    uid,
    email,
    name: typeof payload.name === 'string' ? payload.name.trim() : undefined,
    authTime: Number(payload.auth_time ?? iat ?? nowSec),
    emailVerifiedInToken: Boolean(payload.email_verified),
  };
}

function pruneTransientMaps(nowMs: number): void {
  for (const [key, until] of sendCooldownByUid.entries()) {
    if (until <= nowMs) sendCooldownByUid.delete(key);
  }
  for (const [cid, entry] of attemptsByChallengeId.entries()) {
    if (entry.expiresAtMs <= nowMs) attemptsByChallengeId.delete(cid);
  }
  for (const [cid, expMs] of consumedChallenges.entries()) {
    if (expMs <= nowMs) consumedChallenges.delete(cid);
  }
}

function buildOtpEmailHtml(params: {
  otp: string;
  recipientName?: string;
  mode: OtpMode;
  expiresMinutes: number;
}): string {
  const safeName = (params.recipientName || 'Student')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const actionLabel =
    params.mode === 'signup' ? 'verify your new AttendX account' : 'complete your AttendX sign-in';

  return `
<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#F7F3EB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:20px;border:1px solid rgba(23,23,23,0.08);overflow:hidden;">
      <tr>
        <td style="padding:28px 28px 18px 28px;border-bottom:1px solid rgba(23,23,23,0.06);">
          <div style="display:inline-block;padding:6px 12px;border-radius:999px;background:#FDECEF;color:#D7193F;font-size:12px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">AttendX Security</div>
          <h1 style="margin:14px 0 6px 0;font-size:22px;line-height:1.25;color:#171717;">Your 6-digit verification code</h1>
          <p style="margin:0;font-size:14px;line-height:1.55;color:#77736D;">Hi ${safeName}, enter the code below to ${actionLabel}.</p>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;text-align:center;">
          <div style="display:inline-block;padding:16px 28px;border-radius:16px;background:#F7F3EB;border:1px solid rgba(215,25,63,0.22);font-size:34px;font-weight:800;letter-spacing:0.32em;color:#D7193F;font-variant-numeric:tabular-nums;">${params.otp}</div>
          <p style="margin:18px 0 0 0;font-size:13px;color:#77736D;">This code expires in <strong>${params.expiresMinutes} minutes</strong>. Never share this code with anyone.</p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px 24px 28px;background:#FAF7F1;border-top:1px solid rgba(23,23,23,0.06);font-size:12px;color:#77736D;">
          AttendX · Track. Plan. Stay Safe.<br/>
          Designed &amp; Created by Shaurya Bhatia
        </td>
      </tr>
    </table>
  </body>
</html>`.trim();
}

export interface SendOtpDependencies {
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  randomOtp?: () => string;
}

export async function issueAndSendEmailOtp(
  caller: VerifiedFirebaseCaller,
  mode: OtpMode,
  env: OtpEnvConfig = resolveOtpEnv(),
  deps: SendOtpDependencies = {}
): Promise<SendOtpResult> {
  assertOtpEnvConfigured(env);

  const nowMs = (deps.nowMs ?? Date.now)();
  pruneTransientMaps(nowMs);

  const cooldownUntil = sendCooldownByUid.get(caller.uid) ?? 0;
  if (cooldownUntil > nowMs) {
    const remainingSec = Math.max(1, Math.ceil((cooldownUntil - nowMs) / 1000));
    throw new OtpHttpError(
      429,
      'OTP_COOLDOWN',
      `Please wait ${remainingSec}s before requesting another OTP code.`
    );
  }

  const otp = deps.randomOtp
    ? deps.randomOtp()
    : String(crypto.randomInt(100000, 1000000));
  if (!/^\d{6}$/.test(otp)) {
    throw new OtpHttpError(500, 'OTP_GENERATION_FAILED', 'Generated OTP code was invalid.');
  }

  const cid = crypto.randomUUID();
  const exp = nowMs + OTP_TTL_MS;
  const otpHash = hmacSign(
    env.signingSecret,
    `otp:${cid}:${caller.uid}:${caller.email}:${caller.authTime}:${exp}:${otp}`
  );
  const payload: ChallengePayload = {
    cid,
    uid: caller.uid,
    email: caller.email,
    authTime: caller.authTime,
    mode,
    exp,
    otpHash,
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const sigB64 = hmacSign(env.signingSecret, `ch:${payloadB64}`);
  const challengeToken = `v1.${payloadB64}.${sigB64}`;

  const fetchFn = deps.fetchImpl ?? fetch;
  const resendResponse = await fetchFn('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.resendFromEmail,
      to: [caller.email],
      subject: `${otp} is your AttendX verification code`,
      html: buildOtpEmailHtml({
        otp,
        recipientName: caller.name,
        mode,
        expiresMinutes: Math.round(OTP_TTL_MS / 60000),
      }),
      text: `Your AttendX 6-digit verification code is ${otp}. It expires in ${Math.round(
        OTP_TTL_MS / 60000
      )} minutes.`,
    }),
  });

  const resendBody = (await resendResponse.json().catch(() => ({}))) as {
    id?: string;
    message?: string;
    error?: { message?: string };
  };

  if (!resendResponse.ok) {
    const rawMsg =
      resendBody.message ||
      resendBody.error?.message ||
      `Resend failed with status ${resendResponse.status}`;
    const isSandboxRestriction =
      rawMsg.toLowerCase().includes('only send testing emails') ||
      rawMsg.toLowerCase().includes('verify a domain');
    throw new OtpHttpError(
      resendResponse.status === 401 || resendResponse.status === 403 ? 502 : 400,
      isSandboxRestriction ? 'RESEND_DOMAIN_REQUIRED' : 'EMAIL_DELIVERY_FAILED',
      isSandboxRestriction
        ? `${rawMsg} Verify your domain in Resend and set RESEND_FROM_EMAIL to send OTPs to all student emails.`
        : `Unable to send OTP email: ${rawMsg}`
    );
  }

  sendCooldownByUid.set(caller.uid, nowMs + RESEND_COOLDOWN_MS);

  return {
    ok: true,
    challengeToken,
    expiresAt: new Date(exp).toISOString(),
    cooldownSeconds: Math.round(RESEND_COOLDOWN_MS / 1000),
    maskedEmail: maskEmailAddress(caller.email),
    provider: 'resend',
    messageId: resendBody.id,
  };
}

export function verifySubmittedEmailOtp(
  caller: VerifiedFirebaseCaller,
  input: { otp: string; challengeToken: string },
  env: OtpEnvConfig = resolveOtpEnv(),
  nowMs: number = Date.now()
): VerifyOtpResult {
  if (!env.signingSecret) {
    throw new OtpHttpError(
      503,
      'OTP_EMAIL_NOT_CONFIGURED',
      'OTP_SIGNING_SECRET is missing on the server.'
    );
  }

  pruneTransientMaps(nowMs);

  const submittedOtp = input.otp.trim();
  if (!/^\d{6}$/.test(submittedOtp)) {
    throw new OtpHttpError(400, 'INVALID_OTP_FORMAT', 'Please enter a valid 6-digit OTP code.');
  }

  const parts = input.challengeToken.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    throw new OtpHttpError(400, 'INVALID_CHALLENGE', 'Invalid OTP challenge token.');
  }

  const [, payloadB64, sigB64] = parts;
  const expectedSig = hmacSign(env.signingSecret, `ch:${payloadB64}`);
  if (!safeEqualStrings(sigB64, expectedSig)) {
    throw new OtpHttpError(400, 'INVALID_CHALLENGE', 'OTP challenge signature verification failed.');
  }

  let payload: ChallengePayload;
  try {
    payload = JSON.parse(fromBase64Url(payloadB64).toString('utf8')) as ChallengePayload;
  } catch {
    throw new OtpHttpError(400, 'INVALID_CHALLENGE', 'Corrupted OTP challenge payload.');
  }

  if (payload.uid !== caller.uid || payload.email !== caller.email || payload.authTime !== caller.authTime) {
    throw new OtpHttpError(
      403,
      'CHALLENGE_ACCOUNT_MISMATCH',
      'This OTP code does not match your active login session. Request a new code.'
    );
  }

  if (consumedChallenges.has(payload.cid)) {
    throw new OtpHttpError(
      400,
      'OTP_ALREADY_USED',
      'This OTP code has already been used. Please request a fresh code.'
    );
  }

  if (nowMs > payload.exp) {
    throw new OtpHttpError(
      400,
      'OTP_EXPIRED',
      'This OTP code has expired. Tap Resend OTP to get a new 6-digit code.'
    );
  }

  const attemptEntry = attemptsByChallengeId.get(payload.cid) ?? {
    count: 0,
    expiresAtMs: payload.exp,
  };
  if (attemptEntry.count >= MAX_VERIFY_ATTEMPTS) {
    throw new OtpHttpError(
      429,
      'TOO_MANY_ATTEMPTS',
      'Too many incorrect OTP attempts. Please request a new code.'
    );
  }

  const expectedOtpHash = hmacSign(
    env.signingSecret,
    `otp:${payload.cid}:${caller.uid}:${caller.email}:${caller.authTime}:${payload.exp}:${submittedOtp}`
  );
  if (!safeEqualStrings(expectedOtpHash, payload.otpHash)) {
    attemptEntry.count += 1;
    attemptsByChallengeId.set(payload.cid, attemptEntry);
    const left = Math.max(0, MAX_VERIFY_ATTEMPTS - attemptEntry.count);
    throw new OtpHttpError(
      400,
      'OTP_INCORRECT',
      left > 0
        ? `Incorrect 6-digit OTP (${left} attempt${left === 1 ? '' : 's'} remaining).`
        : 'Incorrect 6-digit OTP. Too many attempts — please request a new code.'
    );
  }

  consumedChallenges.set(payload.cid, payload.exp);
  attemptsByChallengeId.delete(payload.cid);

  const verifiedAt = new Date(nowMs).toISOString();
  const proofBody = toBase64Url(
    JSON.stringify({
      uid: caller.uid,
      email: caller.email,
      authTime: caller.authTime,
      verifiedAt,
    })
  );
  const proofSig = hmacSign(env.signingSecret, `proof:${proofBody}`);

  return {
    ok: true,
    uid: caller.uid,
    email: caller.email,
    authTime: caller.authTime,
    verifiedAt,
    proofToken: `v1.${proofBody}.${proofSig}`,
  };
}

export function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}

export async function readJsonBody<T extends Record<string, unknown>>(
  req: IncomingMessage & { body?: unknown }
): Promise<T> {
  if (req.body && typeof req.body === 'object') {
    return req.body as T;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body) as T;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

export function sendJsonResponse(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export function handleOtpRouteError(res: ServerResponse, error: unknown): void {
  if (error instanceof OtpHttpError) {
    sendJsonResponse(res, error.status, {
      ok: false,
      code: error.code,
      error: error.message,
    });
    return;
  }
  if (error instanceof SyntaxError) {
    sendJsonResponse(res, 400, {
      ok: false,
      code: 'INVALID_JSON',
      error: 'Request body must be valid JSON.',
    });
    return;
  }
  sendJsonResponse(res, 500, {
    ok: false,
    code: 'INTERNAL_ERROR',
    error: error instanceof Error ? error.message : 'Unexpected OTP service error.',
  });
}
