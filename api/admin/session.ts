import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyCorsHeaders,
  handleOtpRouteError,
  readJsonBody,
  sendJsonResponse,
} from '../_lib/otpService.js';
import {
  resolveAdminEnv,
  verifyAdminSessionRequest,
} from '../_lib/adminService.js';

export async function handleAdminSessionRequest(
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
      error: 'Use POST to verify an admin session.',
    });
    return;
  }

  const env = resolveAdminEnv(envOverrides ?? process.env);

  try {
    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
    const body = await readJsonBody<{ adminToken?: string }>(req);
    const result = await verifyAdminSessionRequest(
      {
        adminToken: typeof body.adminToken === 'string' ? body.adminToken : undefined,
        authorizationHeader: authHeader,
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
  await handleAdminSessionRequest(req, res);
}
