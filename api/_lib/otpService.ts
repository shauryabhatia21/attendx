import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import nodemailer from 'nodemailer';
import {
  ATTENDX_EMAIL_LOGO_CID,
  getAttendxEmailLogoBuffer,
} from './otpEmailLogo.js';

export type OtpMode = 'signup' | 'signin' | 'password_reset';
export type OtpEmailProvider = 'gmail-smtp' | 'smtp' | 'brevo' | 'resend' | 'none';

export interface OtpEnvConfig {
  gmailUser?: string;
  gmailAppPassword?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPass?: string;
  smtpFromEmail?: string;
  brevoApiKey?: string;
  brevoSenderEmail?: string;
  brevoSenderName?: string;
  resendApiKey?: string;
  resendFromEmail?: string;
  signingSecret?: string;
  firebaseProjectId?: string;
  firebaseAuthEmulatorHost?: string;
  allowEmulatorAuth?: boolean;
  publicAppUrl?: string;
  nodeEnv?: string;
}

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string;
  name?: string;
  role?: string;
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
  provider: Exclude<OtpEmailProvider, 'none'>;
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
  const gmailUser = source.GMAIL_USER?.trim() || undefined;
  const gmailAppPassword = source.GMAIL_APP_PASSWORD?.replace(/\s+/g, '') || undefined;
  const smtpUser = source.SMTP_USER?.trim() || gmailUser || undefined;
  const smtpPass = source.SMTP_PASS?.trim() || gmailAppPassword || undefined;
  const smtpHost =
    source.SMTP_HOST?.trim() || (gmailUser && gmailAppPassword ? 'smtp.gmail.com' : undefined);
  const parsedPort = Number(source.SMTP_PORT?.trim() || '465');
  const smtpPort = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 465;
  const otpFrom = source.OTP_FROM_EMAIL?.trim() || undefined;

  return {
    gmailUser,
    gmailAppPassword,
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
    smtpFromEmail:
      source.SMTP_FROM_EMAIL?.trim() ||
      otpFrom ||
      (smtpUser ? `AttendX <${smtpUser}>` : undefined),
    brevoApiKey: source.BREVO_API_KEY?.trim() || undefined,
    brevoSenderEmail:
      source.BREVO_SENDER_EMAIL?.trim() || otpFrom || gmailUser || undefined,
    brevoSenderName: source.BREVO_SENDER_NAME?.trim() || 'AttendX',
    resendApiKey: source.RESEND_API_KEY?.trim() || undefined,
    resendFromEmail: source.RESEND_FROM_EMAIL?.trim() || 'AttendX <onboarding@resend.dev>',
    signingSecret: source.OTP_SIGNING_SECRET?.trim() || undefined,
    firebaseProjectId:
      source.FIREBASE_PROJECT_ID?.trim() || source.VITE_FIREBASE_PROJECT_ID?.trim() || undefined,
    firebaseAuthEmulatorHost: source.FIREBASE_AUTH_EMULATOR_HOST?.trim() || undefined,
    allowEmulatorAuth:
      source.ALLOW_FIREBASE_EMULATOR_AUTH === 'true' ||
      source.VITE_USE_FIREBASE_EMULATORS === 'true',
    publicAppUrl: normalizePublicAppUrl(
      source.PUBLIC_APP_URL?.trim() ||
        source.VITE_PUBLIC_APP_URL?.trim() ||
        (source.VERCEL_PROJECT_PRODUCTION_URL?.trim()
          ? `https://${source.VERCEL_PROJECT_PRODUCTION_URL.trim().replace(/^https?:\/\//i, '')}`
          : undefined)
    ),
    nodeEnv: source.NODE_ENV?.trim() || undefined,
  };
}

const DEFAULT_PUBLIC_APP_URL = 'https://attendx-beta-rosy.vercel.app';

function normalizePublicAppUrl(raw?: string): string {
  if (!raw) return DEFAULT_PUBLIC_APP_URL;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) {
    return DEFAULT_PUBLIC_APP_URL;
  }
  return trimmed;
}

function resolveSenderConfig(env: OtpEnvConfig): {
  provider: OtpEmailProvider;
  hasSender: boolean;
  universalDelivery: boolean;
  fromEmailConfigured: boolean;
} {
  const smtpHost = env.smtpHost || (env.gmailUser && env.gmailAppPassword ? 'smtp.gmail.com' : undefined);
  const smtpUser = env.smtpUser || env.gmailUser;
  const smtpPass = env.smtpPass || env.gmailAppPassword;
  const hasSmtp = Boolean(smtpHost && smtpUser && smtpPass);
  if (hasSmtp) {
    return {
      provider: smtpHost === 'smtp.gmail.com' ? 'gmail-smtp' : 'smtp',
      hasSender: true,
      universalDelivery: true,
      fromEmailConfigured: Boolean(env.smtpFromEmail || smtpUser),
    };
  }

  const hasBrevo = Boolean(env.brevoApiKey && env.brevoSenderEmail);
  if (hasBrevo) {
    return {
      provider: 'brevo',
      hasSender: true,
      universalDelivery: true,
      fromEmailConfigured: true,
    };
  }

  if (env.resendApiKey) {
    const fromAddr = env.resendFromEmail || 'AttendX <onboarding@resend.dev>';
    const isSandbox = /@resend\.dev\b/i.test(fromAddr);
    return {
      provider: 'resend',
      hasSender: true,
      universalDelivery: !isSandbox,
      fromEmailConfigured: Boolean(env.resendFromEmail),
    };
  }

  return {
    provider: 'none',
    hasSender: false,
    universalDelivery: false,
    fromEmailConfigured: false,
  };
}

export function getOtpBackendHealth(env: OtpEnvConfig = resolveOtpEnv()) {
  const sender = resolveSenderConfig(env);
  const missing: string[] = [];
  if (!sender.hasSender) {
    missing.push('GMAIL_USER + GMAIL_APP_PASSWORD (or BREVO_API_KEY + BREVO_SENDER_EMAIL)');
  }
  if (!env.signingSecret) missing.push('OTP_SIGNING_SECRET');
  if (!env.firebaseProjectId) missing.push('FIREBASE_PROJECT_ID (or VITE_FIREBASE_PROJECT_ID)');

  return {
    ok: missing.length === 0,
    configured: missing.length === 0,
    universalDelivery: sender.universalDelivery,
    provider: sender.provider,
    hasSmtp: sender.provider === 'gmail-smtp' || sender.provider === 'smtp',
    hasBrevo: sender.provider === 'brevo',
    hasResendKey: Boolean(env.resendApiKey),
    hasSigningSecret: Boolean(env.signingSecret),
    hasProjectId: Boolean(env.firebaseProjectId),
    fromEmailConfigured: sender.fromEmailConfigured,
    missing,
  };
}

function assertOtpEnvConfigured(env: OtpEnvConfig): asserts env is OtpEnvConfig & {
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

export function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export function fromBase64Url(input: string): Buffer {
  return Buffer.from(input, 'base64url');
}

export function hmacSign(secret: string, data: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

export function safeEqualStrings(a: string, b: string): boolean {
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
    role: typeof payload.role === 'string' ? payload.role.trim() : undefined,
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

function escapeEmailHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getOtpEmailCopy(mode: OtpMode) {
  if (mode === 'password_reset') {
    return {
      badgeLabel: 'PASSWORD RESET',
      headline: 'Reset your password',
      actionSummary: 'reset your AttendX password',
      leadText:
        'Use the 6-digit OTP below in AttendX to reset your account password.',
      securityNote:
        'Did not request a password reset? You can ignore this email — your password stays unchanged.',
    };
  }
  if (mode === 'signup') {
    return {
      badgeLabel: 'EMAIL OTP',
      headline: 'Verify your email',
      actionSummary: 'verify your AttendX account',
      leadText:
        'Use the 6-digit OTP below in AttendX to verify your email and finish signing up.',
      securityNote:
        'Enter this code directly inside AttendX. If you did not request it, you can ignore this email.',
    };
  }
  return {
    badgeLabel: 'EMAIL OTP',
    headline: 'Your verification code',
    actionSummary: 'complete your AttendX sign-in',
    leadText:
      'Use the 6-digit OTP below inside AttendX to confirm your request.',
    securityNote:
      'Enter this code directly inside AttendX. If you did not request it, you can ignore this email.',
  };
}

export function buildOtpEmailText(params: {
  otp: string;
  recipientName?: string;
  mode: OtpMode;
  expiresMinutes: number;
  appUrl?: string;
}): string {
  const name = params.recipientName?.trim() || 'Student';
  const copy = getOtpEmailCopy(params.mode);

  return [
    'AttendX — Track. Plan. Stay Safe.',
    '',
    `Hi ${name},`,
    '',
    copy.leadText,
    '',
    `OTP Code: ${params.otp}`,
    `Valid for: ${params.expiresMinutes} minutes (one-time use)`,
    '',
    copy.securityNote,
    '',
    '—',
    'AttendX · Track. Plan. Stay Safe.',
    'Designed & Created by Shaurya Bhatia',
  ].join('\n');
}

export function buildOtpEmailHtml(params: {
  otp: string;
  recipientName?: string;
  mode: OtpMode;
  expiresMinutes: number;
  appUrl?: string;
  logoSrc?: string;
}): string {
  const safeName = escapeEmailHtml(params.recipientName?.trim() || 'Student');
  const safeOtp = escapeEmailHtml(params.otp.trim());
  const appUrl = normalizePublicAppUrl(params.appUrl);
  const safeLogoUrl = escapeEmailHtml(
    params.logoSrc?.trim() || `${appUrl}/icons/attendx-email-logo.png`
  );
  const copy = getOtpEmailCopy(params.mode);

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1.0" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>${safeOtp} — AttendX OTP</title>
    <style>
      @media only screen and (max-width: 480px) {
        .ax-pad { padding-left: 18px !important; padding-right: 18px !important; }
        .ax-otp-text { font-size: 30px !important; letter-spacing: 0.2em !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:#F7F3EB;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171717;-webkit-font-smoothing:antialiased;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F7F3EB;">
      <tr>
        <td align="center" style="padding:28px 14px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#FFFFFF;border-radius:24px;border:1px solid #EAE2D3;overflow:hidden;box-shadow:0 10px 28px rgba(44,34,24,0.08);">
            <!-- AttendX Light Theme Crimson Top Accent -->
            <tr>
              <td height="5" style="height:5px;line-height:5px;font-size:0;background-color:#D7193F;">&nbsp;</td>
            </tr>

            <!-- Header: Uncropped Emblem + Brand Name + Mode Pill -->
            <tr>
              <td class="ax-pad" style="padding:24px 28px 20px 28px;border-bottom:1px solid #EFE9DC;background-color:#FFFFFF;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td width="46" valign="middle" style="width:46px;min-width:46px;padding-right:12px;">
                      <img src="${safeLogoUrl}" width="46" height="46" alt="AttendX Logo" style="display:block;width:46px;height:46px;min-width:46px;max-width:46px;border:0;outline:none;text-decoration:none;" />
                    </td>
                    <td valign="middle" style="text-align:left;">
                      <div style="font-family:'Manrope','Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:20px;font-weight:800;line-height:1.15;letter-spacing:-0.02em;color:#171717;">AttendX</div>
                      <div style="font-size:12px;font-weight:500;line-height:1.3;color:#68635B;">Track. Plan. Stay Safe.</div>
                    </td>
                    <td valign="middle" align="right" style="text-align:right;white-space:nowrap;">
                      <span style="display:inline-block;padding:5px 11px;border-radius:999px;background-color:#FDF1F3;border:1px solid #F2C3CE;color:#D7193F;font-size:10px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;">${copy.badgeLabel}</span>
                    </td>
                  </tr>
                </table>

                <h1 style="margin:22px 0 8px 0;font-family:'Manrope','Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:23px;font-weight:800;line-height:1.25;letter-spacing:-0.02em;color:#171717;">${copy.headline}</h1>
                <p style="margin:0;font-size:14.5px;line-height:1.6;color:#68635B;">Hi <strong style="color:#171717;font-weight:700;">${safeName}</strong>, ${copy.leadText}</p>
              </td>
            </tr>

            <!-- OTP Only Focus Panel (Zero Buttons / Zero Links) -->
            <tr>
              <td class="ax-pad" style="padding:24px 28px 20px 28px;background-color:#FFFFFF;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F7F3EB;border:1px solid #EAE2D3;border-radius:20px;">
                  <tr>
                    <td align="center" style="padding:22px 16px;">
                      <div style="font-size:11px;font-weight:700;letter-spacing:0.09em;text-transform:uppercase;color:#68635B;margin-bottom:14px;">6-Digit Verification OTP</div>
                      <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;background-color:#FFFFFF;border:1.5px solid #EFAFC0;border-radius:14px;">
                        <tr>
                          <td align="center" style="padding:14px 26px;">
                            <span class="ax-otp-text" style="font-family:'Manrope','SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:34px;font-weight:800;letter-spacing:0.24em;line-height:1.15;color:#D7193F;font-variant-numeric:tabular-nums;">${safeOtp}</span>
                          </td>
                        </tr>
                      </table>
                      <p style="margin:14px 0 0 0;font-size:12.5px;line-height:1.5;color:#68635B;">Expires in <strong style="color:#171717;font-weight:700;">${params.expiresMinutes} minutes</strong> &middot; One-time use only</p>
                    </td>
                  </tr>
                </table>

                <p style="margin:18px 0 0 0;font-size:13px;line-height:1.55;color:#68635B;text-align:center;">${copy.securityNote}</p>
              </td>
            </tr>

            <!-- Light Cream Brand Footer -->
            <tr>
              <td class="ax-pad" style="padding:16px 28px 20px 28px;background-color:#FAF7F1;border-top:1px solid #EFE9DC;text-align:center;">
                <div style="font-family:'Manrope','Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12.5px;font-weight:800;color:#171717;">AttendX &middot; Track. Plan. Stay Safe.</div>
                <div style="margin-top:4px;font-size:11.5px;color:#68635B;">Designed &amp; Created by <strong style="color:#171717;font-weight:700;">Shaurya Bhatia</strong></div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`.trim();
}

export interface SmtpAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  cid: string;
  contentDisposition: 'inline' | 'attachment';
}

export interface SmtpMailPayload {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  replyTo?: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  attachments?: SmtpAttachment[];
}

export interface SendOtpDependencies {
  fetchImpl?: typeof fetch;
  sendSmtpMail?: (mail: SmtpMailPayload) => Promise<{ messageId?: string }>;
  nowMs?: () => number;
  randomOtp?: () => string;
}

function extractEmailParts(raw: string): { email: string; name: string } {
  const match = raw.match(/^(.*?)<([^<>]+)>\s*$/);
  if (match) {
    return {
      name: match[1].replace(/["']/g, '').trim() || 'AttendX',
      email: match[2].trim(),
    };
  }
  return { name: 'AttendX', email: raw.trim() };
}

async function defaultSendSmtpMail(mail: SmtpMailPayload): Promise<{ messageId?: string }> {
  const transporter = nodemailer.createTransport({
    host: mail.host,
    port: mail.port,
    secure: mail.secure,
    auth: {
      user: mail.user,
      pass: mail.pass,
    },
  });
  const info = await transporter.sendMail({
    from: mail.from,
    ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
    to: mail.to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    ...(mail.headers ? { headers: mail.headers } : {}),
    ...(mail.attachments ? { attachments: mail.attachments } : {}),
  });
  return { messageId: typeof info.messageId === 'string' ? info.messageId : undefined };
}

async function deliverOtpEmail(params: {
  toEmail: string;
  recipientName?: string;
  subject: string;
  html: string;
  smtpHtml?: string;
  text: string;
  challengeId?: string;
  env: OtpEnvConfig;
  deps: SendOtpDependencies;
}): Promise<{ provider: Exclude<OtpEmailProvider, 'none'>; messageId?: string }> {
  const { toEmail, recipientName, subject, html, smtpHtml, text, challengeId, env, deps } = params;
  const sender = resolveSenderConfig(env);

  if (sender.provider === 'gmail-smtp' || sender.provider === 'smtp') {
    const smtpHost =
      env.smtpHost || (env.gmailUser && env.gmailAppPassword ? 'smtp.gmail.com' : '');
    const smtpUser = env.smtpUser || env.gmailUser || '';
    const smtpPass =
      env.smtpPass ||
      (env.gmailAppPassword ? env.gmailAppPassword.replace(/\s+/g, '') : '');
    const port = env.smtpPort ?? 465;
    const from = env.smtpFromEmail || `AttendX <${smtpUser}>`;
    const replyTo = extractEmailParts(from).email || smtpUser;
    const sendSmtp = deps.sendSmtpMail ?? defaultSendSmtpMail;
    try {
      const info = await sendSmtp({
        host: smtpHost,
        port,
        secure: port === 465,
        user: smtpUser,
        pass: smtpPass,
        from,
        replyTo,
        to: toEmail,
        subject,
        html: smtpHtml ?? html,
        text,
        headers: {
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'All',
          ...(challengeId ? { 'X-Entity-Ref-ID': challengeId } : {}),
        },
        attachments: [
          {
            filename: 'attendx-logo.png',
            content: getAttendxEmailLogoBuffer(),
            contentType: 'image/png',
            cid: ATTENDX_EMAIL_LOGO_CID,
            contentDisposition: 'inline',
          },
        ],
      });
      return { provider: sender.provider, messageId: info.messageId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP delivery failed';
      throw new OtpHttpError(502, 'SMTP_DELIVERY_FAILED', `Unable to send OTP via SMTP: ${msg}`);
    }
  }

  if (sender.provider === 'brevo' && env.brevoApiKey && env.brevoSenderEmail) {
    const fetchFn = deps.fetchImpl ?? fetch;
    const parsedSender = extractEmailParts(env.brevoSenderEmail);
    const brevoResponse = await fetchFn('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.brevoApiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          name: env.brevoSenderName || parsedSender.name,
          email: parsedSender.email,
        },
        to: [
          {
            email: toEmail,
            ...(recipientName ? { name: recipientName } : {}),
          },
        ],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });
    const brevoBody = (await brevoResponse.json().catch(() => ({}))) as {
      messageId?: string;
      message?: string;
    };
    if (!brevoResponse.ok) {
      const rawMsg = brevoBody.message || `Brevo failed with status ${brevoResponse.status}`;
      throw new OtpHttpError(
        brevoResponse.status === 401 || brevoResponse.status === 403 ? 502 : 400,
        'EMAIL_DELIVERY_FAILED',
        `Unable to send OTP email via Brevo: ${rawMsg}`
      );
    }
    return { provider: 'brevo', messageId: brevoBody.messageId };
  }

  const fetchFn = deps.fetchImpl ?? fetch;
  const resendResponse = await fetchFn('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.resendFromEmail || 'AttendX <onboarding@resend.dev>',
      to: [toEmail],
      subject,
      html,
      text,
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
        ? `${rawMsg} Configure free Gmail SMTP (GMAIL_USER + GMAIL_APP_PASSWORD) or Brevo (BREVO_API_KEY + BREVO_SENDER_EMAIL) to deliver 6-digit OTPs to every student email.`
        : `Unable to send OTP email: ${rawMsg}`
    );
  }
  return { provider: 'resend', messageId: resendBody.id };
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

  const expiresMinutes = Math.round(OTP_TTL_MS / 60000);
  const delivery = await deliverOtpEmail({
    toEmail: caller.email,
    recipientName: caller.name,
    subject: `${otp} is your AttendX verification code`,
    challengeId: cid,
    html: buildOtpEmailHtml({
      otp,
      recipientName: caller.name,
      mode,
      expiresMinutes,
      appUrl: env.publicAppUrl,
    }),
    smtpHtml: buildOtpEmailHtml({
      otp,
      recipientName: caller.name,
      mode,
      expiresMinutes,
      appUrl: env.publicAppUrl,
      logoSrc: `cid:${ATTENDX_EMAIL_LOGO_CID}`,
    }),
    text: buildOtpEmailText({
      otp,
      recipientName: caller.name,
      mode,
      expiresMinutes,
      appUrl: env.publicAppUrl,
    }),
    env,
    deps,
  });

  sendCooldownByUid.set(caller.uid, nowMs + RESEND_COOLDOWN_MS);

  return {
    ok: true,
    challengeToken,
    expiresAt: new Date(exp).toISOString(),
    cooldownSeconds: Math.round(RESEND_COOLDOWN_MS / 1000),
    maskedEmail: maskEmailAddress(caller.email),
    provider: delivery.provider,
    messageId: delivery.messageId,
  };
}

export async function issueAndSendPasswordResetOtp(
  target: { uid: string; email: string; displayName?: string },
  env: OtpEnvConfig = resolveOtpEnv(),
  deps: SendOtpDependencies = {}
): Promise<SendOtpResult> {
  assertOtpEnvConfigured(env);

  const normalizedEmail = target.email.trim().toLowerCase();
  const nowMs = (deps.nowMs ?? Date.now)();
  pruneTransientMaps(nowMs);

  const cooldownKey = `pwreset:${normalizedEmail}`;
  const cooldownUntil = sendCooldownByUid.get(cooldownKey) ?? 0;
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
    `pwreset:${cid}:${target.uid}:${normalizedEmail}:${exp}:${otp}`
  );
  const payload: ChallengePayload = {
    cid,
    uid: target.uid,
    email: normalizedEmail,
    authTime: 0,
    mode: 'password_reset',
    exp,
    otpHash,
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const sigB64 = hmacSign(env.signingSecret, `pwrch:${payloadB64}`);
  const challengeToken = `v1.${payloadB64}.${sigB64}`;

  const expiresMinutes = Math.round(OTP_TTL_MS / 60000);
  const delivery = await deliverOtpEmail({
    toEmail: normalizedEmail,
    recipientName: target.displayName,
    subject: `${otp} is your AttendX password reset code`,
    challengeId: cid,
    html: buildOtpEmailHtml({
      otp,
      recipientName: target.displayName,
      mode: 'password_reset',
      expiresMinutes,
      appUrl: env.publicAppUrl,
    }),
    smtpHtml: buildOtpEmailHtml({
      otp,
      recipientName: target.displayName,
      mode: 'password_reset',
      expiresMinutes,
      appUrl: env.publicAppUrl,
      logoSrc: `cid:${ATTENDX_EMAIL_LOGO_CID}`,
    }),
    text: buildOtpEmailText({
      otp,
      recipientName: target.displayName,
      mode: 'password_reset',
      expiresMinutes,
      appUrl: env.publicAppUrl,
    }),
    env,
    deps,
  });

  sendCooldownByUid.set(cooldownKey, nowMs + RESEND_COOLDOWN_MS);

  return {
    ok: true,
    challengeToken,
    expiresAt: new Date(exp).toISOString(),
    cooldownSeconds: Math.round(RESEND_COOLDOWN_MS / 1000),
    maskedEmail: maskEmailAddress(normalizedEmail),
    provider: delivery.provider,
    messageId: delivery.messageId,
  };
}

export function verifyPasswordResetOtpChallenge(
  input: { email: string; otp: string; challengeToken: string },
  env: OtpEnvConfig = resolveOtpEnv(),
  nowMs: number = Date.now()
): { cid: string; uid: string; email: string } {
  if (!env.signingSecret) {
    throw new OtpHttpError(
      503,
      'OTP_EMAIL_NOT_CONFIGURED',
      'OTP_SIGNING_SECRET is missing on the server.'
    );
  }

  pruneTransientMaps(nowMs);

  const normalizedEmail = input.email.trim().toLowerCase();
  const submittedOtp = input.otp.trim();
  if (!/^\d{6}$/.test(submittedOtp)) {
    throw new OtpHttpError(400, 'INVALID_OTP_FORMAT', 'Please enter a valid 6-digit OTP code.');
  }

  const parts = input.challengeToken.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    throw new OtpHttpError(400, 'INVALID_CHALLENGE', 'Invalid password reset OTP token.');
  }

  const [, payloadB64, sigB64] = parts;
  const expectedSig = hmacSign(env.signingSecret, `pwrch:${payloadB64}`);
  if (!safeEqualStrings(sigB64, expectedSig)) {
    throw new OtpHttpError(400, 'INVALID_CHALLENGE', 'OTP challenge signature verification failed.');
  }

  let payload: ChallengePayload;
  try {
    payload = JSON.parse(fromBase64Url(payloadB64).toString('utf8')) as ChallengePayload;
  } catch {
    throw new OtpHttpError(400, 'INVALID_CHALLENGE', 'Corrupted OTP challenge payload.');
  }

  if (payload.mode !== 'password_reset' || payload.email !== normalizedEmail || !payload.uid) {
    throw new OtpHttpError(
      403,
      'CHALLENGE_ACCOUNT_MISMATCH',
      'This OTP code does not match the entered email address. Request a new code.'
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
    `pwreset:${payload.cid}:${payload.uid}:${normalizedEmail}:${payload.exp}:${submittedOtp}`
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

  return {
    cid: payload.cid,
    uid: payload.uid,
    email: normalizedEmail,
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
