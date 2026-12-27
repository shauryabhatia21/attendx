import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyCorsHeaders,
  getOtpBackendHealth,
  handleOtpRouteError,
  issueAndSendEmailOtp,
  readJsonBody,
  resolveOtpEnv,
  sendJsonResponse,
  verifyFirebaseIdToken,
  type OtpMode,
} from '../_lib/otpService.js';

export async function handleOtpSendRequest(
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

  const env = resolveOtpEnv(envOverrides ?? process.env);

  if (req.method === 'GET') {
    sendJsonResponse(res, 200, getOtpBackendHealth(env));
    return;
  }

  if (req.method !== 'POST') {
    sendJsonResponse(res, 405, {
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Use POST to request an Email OTP.',
    });
    return;
  }

  try {
    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
    const caller = await verifyFirebaseIdToken(authHeader, env);
    const body = await readJsonBody<{ mode?: string }>(req);
    const mode: OtpMode = body.mode === 'signup' ? 'signup' : 'signin';
    const result = await issueAndSendEmailOtp(caller, mode, env);
    sendJsonResponse(res, 200, result);
  } catch (error) {
    handleOtpRouteError(res, error);
  }
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  await handleOtpSendRequest(req, res);
}
