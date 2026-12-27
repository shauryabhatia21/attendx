import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyCorsHeaders,
  handleOtpRouteError,
  readJsonBody,
  sendJsonResponse,
} from '../_lib/otpService.js';
import {
  resolveAdminEnv,
  verifyAdminCredentialsLogin,
} from '../_lib/adminService.js';

export async function handleAdminLoginRequest(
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
      error: 'Use POST for admin verification.',
    });
    return;
  }

  const env = resolveAdminEnv(envOverrides ?? process.env);

  try {
    const body = await readJsonBody<{ email?: string; password?: string }>(req);
    const result = verifyAdminCredentialsLogin(
      typeof body.email === 'string' ? body.email : '',
      typeof body.password === 'string' ? body.password : '',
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
  await handleAdminLoginRequest(req, res);
}
