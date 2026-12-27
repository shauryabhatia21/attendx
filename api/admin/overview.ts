import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  OtpHttpError,
  applyCorsHeaders,
  handleOtpRouteError,
  sendJsonResponse,
} from '../_lib/otpService.js';
import {
  resolveAdminEnv,
  verifyAdminSessionRequest,
} from '../_lib/adminService.js';
import { fetchFirebaseAdminOverview } from '../_lib/firebaseAdminRest.js';

export async function handleAdminOverviewRequest(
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

  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJsonResponse(res, 405, {
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Use GET to read admin overview.',
    });
    return;
  }

  const rawEnv = envOverrides ?? process.env;
  const env = resolveAdminEnv(rawEnv);

  try {
    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
    const bearer = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : undefined;

    const verified = await verifyAdminSessionRequest(
      {
        adminToken: bearer,
        authorizationHeader: authHeader,
      },
      env
    );

    if (!verified.isAdmin) {
      throw new OtpHttpError(403, 'ADMIN_REQUIRED', 'Valid admin authorization is required.');
    }

    const overview = await fetchFirebaseAdminOverview(rawEnv);
    sendJsonResponse(res, 200, overview);
  } catch (error) {
    handleOtpRouteError(res, error);
  }
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  await handleAdminOverviewRequest(req, res);
}
