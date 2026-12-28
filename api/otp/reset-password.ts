import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  OtpHttpError,
  applyCorsHeaders,
  getOtpBackendHealth,
  handleOtpRouteError,
  issueAndSendPasswordResetOtp,
  readJsonBody,
  resolveOtpEnv,
  sendJsonResponse,
  verifyPasswordResetOtpChallenge,
  type SendOtpDependencies,
} from '../_lib/otpService.js';
import {
  lookupFirebaseAuthUserByEmail,
  resolveServiceAccountCredentials,
  updateFirebaseUserPasswordByAdmin,
} from '../_lib/firebaseAdminRest.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ResetPasswordRouteDeps extends SendOtpDependencies {
  fetchFn?: typeof fetch;
}

export async function handlePasswordResetOtpRequest(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
  envOverrides?: Record<string, string | undefined>,
  deps: ResetPasswordRouteDeps = {}
): Promise<void> {
  applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const rawEnv = envOverrides ?? process.env;
  const otpEnv = resolveOtpEnv(rawEnv);

  if (req.method === 'GET') {
    const emailHealth = getOtpBackendHealth(otpEnv);
    const hasServiceAccount = Boolean(
      resolveServiceAccountCredentials(rawEnv, otpEnv.firebaseProjectId)
    );
    const missing = [...emailHealth.missing];
    if (!hasServiceAccount) missing.push('FIREBASE_SERVICE_ACCOUNT_JSON');

    sendJsonResponse(res, 200, {
      ...emailHealth,
      ok: emailHealth.configured && hasServiceAccount,
      configured: emailHealth.configured && hasServiceAccount,
      hasServiceAccount,
      missing,
    });
    return;
  }

  if (req.method !== 'POST') {
    sendJsonResponse(res, 405, {
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Use POST to send or confirm a password reset OTP.',
    });
    return;
  }

  try {
    const body = await readJsonBody<{
      action?: string;
      email?: string;
      otp?: string;
      newPassword?: string;
      challengeToken?: string;
    }>(req);

    const action = body.action === 'confirm' ? 'confirm' : 'send';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || !EMAIL_RE.test(email)) {
      throw new OtpHttpError(400, 'INVALID_EMAIL', 'Please enter a valid email address.');
    }

    const creds = resolveServiceAccountCredentials(rawEnv, otpEnv.firebaseProjectId);
    if (!creds || !creds.projectId) {
      throw new OtpHttpError(
        503,
        'FIREBASE_ADMIN_NOT_CONFIGURED',
        'Password reset OTP requires FIREBASE_SERVICE_ACCOUNT_JSON configured on the server.'
      );
    }

    const fetchFn = deps.fetchFn ?? deps.fetchImpl ?? fetch;

    if (action === 'send') {
      const userRecord = await lookupFirebaseAuthUserByEmail(email, rawEnv, fetchFn);
      if (!userRecord) {
        throw new OtpHttpError(
          404,
          'ACCOUNT_NOT_FOUND',
          'No AttendX account exists with this email address.'
        );
      }

      const issued = await issueAndSendPasswordResetOtp(
        {
          uid: userRecord.uid,
          email: userRecord.email,
          displayName: userRecord.displayName,
        },
        otpEnv,
        deps
      );
      sendJsonResponse(res, 200, issued);
      return;
    }

    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (newPassword.length < 6 || newPassword.length > 128) {
      throw new OtpHttpError(
        400,
        'WEAK_PASSWORD',
        'New password must be between 6 and 128 characters long.'
      );
    }

    const verified = verifyPasswordResetOtpChallenge(
      {
        email,
        otp: typeof body.otp === 'string' ? body.otp : '',
        challengeToken:
          typeof body.challengeToken === 'string' ? body.challengeToken : '',
      },
      otpEnv,
      deps.nowMs?.()
    );

    await updateFirebaseUserPasswordByAdmin(verified.uid, newPassword, rawEnv, fetchFn);

    sendJsonResponse(res, 200, {
      ok: true,
      email: verified.email,
      message: 'Password updated successfully. You can now sign in with your new password.',
    });
  } catch (error) {
    handleOtpRouteError(res, error);
  }
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  await handlePasswordResetOtpRequest(req, res);
}
