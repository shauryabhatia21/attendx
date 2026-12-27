import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyCorsHeaders,
  handleOtpRouteError,
  readJsonBody,
  resolveOtpEnv,
  sendJsonResponse,
  verifyFirebaseIdToken,
  verifySubmittedEmailOtp,
} from '../_lib/otpService.js';

export async function handleOtpVerifyRequest(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
  envOverrides?: Record<string, string | undefined>
): Promise<void> {
  applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJsonResponse(res, 405, {
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Use POST to verify an Email OTP.',
    });
    return;
  }

  const env = resolveOtpEnv(envOverrides ?? process.env);

  try {
    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
    const caller = await verifyFirebaseIdToken(authHeader, env);
    const body = await readJsonBody<{ otp?: string; challengeToken?: string }>(req);
    const result = verifySubmittedEmailOtp(
      caller,
      {
        otp: typeof body.otp === 'string' ? body.otp : '',
        challengeToken: typeof body.challengeToken === 'string' ? body.challengeToken : '',
      },
      env
    );
    sendJsonResponse(res, 200, result);
  } catch (error) {
    handleOtpRouteError(res, error);
  }
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  await handleOtpVerifyRequest(req, res);
}
