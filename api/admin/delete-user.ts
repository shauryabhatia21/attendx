import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  OtpHttpError,
  applyCorsHeaders,
  handleOtpRouteError,
  readJsonBody,
  sendJsonResponse,
} from '../_lib/otpService.js';
import {
  resolveAdminEnv,
  verifyAdminSessionRequest,
} from '../_lib/adminService.js';
import { deleteFirebaseUserCompletely } from '../_lib/firebaseAdminRest.js';

export async function handleAdminDeleteUserRequest(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
  envOverrides?: Record<string, string | undefined>,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  applyCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST' && req.method !== 'DELETE') {
    sendJsonResponse(res, 405, {
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Use POST or DELETE to remove a user account.',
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

    const body = await readJsonBody<{ uid?: string; email?: string }>(req);
    const uid = typeof body.uid === 'string' ? body.uid.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

    if (!uid) {
      throw new OtpHttpError(400, 'UID_REQUIRED', 'Target user UID is required.');
    }
    if (uid === 'admin_shaurya' || (env.adminEmail && email && email === env.adminEmail)) {
      throw new OtpHttpError(
        400,
        'CANNOT_DELETE_ADMIN',
        'Admin account cannot be deleted from this panel.'
      );
    }

    const result = await deleteFirebaseUserCompletely(uid, rawEnv, fetchFn);
    sendJsonResponse(res, 200, result);
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === 'FIREBASE_ADMIN_NOT_CONFIGURED') {
        handleOtpRouteError(
          res,
          new OtpHttpError(
            503,
            'FIREBASE_ADMIN_NOT_CONFIGURED',
            'Add FIREBASE_SERVICE_ACCOUNT_JSON to Vercel Environment Variables to delete users permanently from Firebase Authentication.'
          )
        );
        return;
      }
      if (error.message === 'CANNOT_DELETE_ADMIN') {
        handleOtpRouteError(
          res,
          new OtpHttpError(
            400,
            'CANNOT_DELETE_ADMIN',
            'Admin account cannot be deleted from this panel.'
          )
        );
        return;
      }
    }
    handleOtpRouteError(res, error);
  }
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  await handleAdminDeleteUserRequest(req, res);
}
