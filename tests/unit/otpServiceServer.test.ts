import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ATTENDX_EMAIL_LOGO_CID,
  getAttendxEmailLogoBuffer,
} from '../../api/_lib/otpEmailLogo';
import {
  OtpHttpError,
  buildOtpEmailHtml,
  buildOtpEmailText,
  getOtpBackendHealth,
  issueAndSendEmailOtp,
  resetOtpRuntimeStateForTests,
  verifyFirebaseIdToken,
  verifySubmittedEmailOtp,
  type OtpEnvConfig,
  type VerifiedFirebaseCaller,
} from '../../api/_lib/otpService';
import {
  hashAdminPassword,
  verifyAdminCredentialsLogin,
  verifyAdminSessionRequest,
  type AdminEnvConfig,
} from '../../api/_lib/adminService';
import {
  fetchFirebaseAdminOverview,
  resetFirebaseAdminCacheForTests,
} from '../../api/_lib/firebaseAdminRest';
import { handlePasswordResetOtpRequest } from '../../api/otp/reset-password';
import { handleAdminDeleteUserRequest } from '../../api/admin/delete-user';
import { handleAiScanTimetableRequest } from '../../api/ai/scan-timetable';

function makeMockReq(
  method: string,
  headers: Record<string, string> = {},
  body?: unknown
): IncomingMessage & { body?: unknown } {
  return {
    method,
    headers,
    body,
    async *[Symbol.asyncIterator]() {},
  } as unknown as IncomingMessage & { body?: unknown };
}

function makeMockRes(): ServerResponse & {
  headersMap: Record<string, string>;
  bodyText: string;
  jsonBody: () => Record<string, unknown>;
} {
  const headersMap: Record<string, string> = {};
  let bodyText = '';
  return {
    statusCode: 200,
    headersMap,
    get bodyText() {
      return bodyText;
    },
    setHeader(k: string, v: string) {
      headersMap[k.toLowerCase()] = String(v);
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk) bodyText += chunk.toString();
      return this;
    },
    jsonBody() {
      return JSON.parse(bodyText || '{}') as Record<string, unknown>;
    },
  } as unknown as ServerResponse & {
    headersMap: Record<string, string>;
    bodyText: string;
    jsonBody: () => Record<string, unknown>;
  };
}

const TEST_ENV: OtpEnvConfig = {
  resendApiKey: 're_test_key_123456',
  resendFromEmail: 'AttendX <noreply@attendx.app>',
  signingSecret: 'super-secret-hmac-key-for-attendx-tests-32bytes',
  firebaseProjectId: 'attendx-14a0c',
  allowEmulatorAuth: true,
  nodeEnv: 'test',
};

const TEST_CALLER: VerifiedFirebaseCaller = {
  uid: 'student_uid_1',
  email: 'shaurya@college.edu',
  name: 'Shaurya Bhatia',
  authTime: 1735300000,
  emailVerifiedInToken: false,
};

function makeUnsignedJwt(payload: Record<string, unknown>, alg = 'none'): string {
  const header = Buffer.from(JSON.stringify({ alg, typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.`;
}

describe('Email OTP server service (Resend + HMAC)', () => {
  beforeEach(() => {
    resetOtpRuntimeStateForTests();
  });

  it('reports missing environment configuration honestly without fake OTP fallback', async () => {
    const health = getOtpBackendHealth({});
    expect(health.configured).toBe(false);
    expect(health.universalDelivery).toBe(false);
    expect(health.missing.join(' ')).toMatch(/GMAIL_USER|BREVO_API_KEY/i);
    expect(health.missing).toContain('OTP_SIGNING_SECRET');

    await expect(issueAndSendEmailOtp(TEST_CALLER, 'signin', {})).rejects.toMatchObject({
      status: 503,
      code: 'OTP_EMAIL_NOT_CONFIGURED',
    });
  });

  it('delivers 6-digit OTP to any email via free Gmail SMTP and Brevo API ahead of Resend sandbox', async () => {
    const gmailEnv: OtpEnvConfig = {
      ...TEST_ENV,
      resendFromEmail: 'AttendX <onboarding@resend.dev>',
      gmailUser: 'attendx.sender@gmail.com',
      gmailAppPassword: 'abcd efgh ijkl mnop',
    };
    const gmailHealth = getOtpBackendHealth(gmailEnv);
    expect(gmailHealth.configured).toBe(true);
    expect(gmailHealth.universalDelivery).toBe(true);
    expect(gmailHealth.provider).toBe('gmail-smtp');

    const sendSmtpSpy = vi.fn(async () => ({ messageId: 'smtp_msg_1' }));
    const gmailIssued = await issueAndSendEmailOtp(TEST_CALLER, 'signup', gmailEnv, {
      sendSmtpMail: sendSmtpSpy,
      nowMs: () => 1_700_000_000_000,
      randomOtp: () => '739104',
    });
    expect(gmailIssued.provider).toBe('gmail-smtp');
    expect(gmailIssued.messageId).toBe('smtp_msg_1');
    expect(sendSmtpSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        port: 465,
        user: 'attendx.sender@gmail.com',
        pass: 'abcdefghijklmnop',
        replyTo: 'attendx.sender@gmail.com',
        to: 'shaurya@college.edu',
        headers: expect.objectContaining({
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'All',
        }),
        attachments: [
          expect.objectContaining({
            filename: 'attendx-logo.png',
            contentType: 'image/png',
            cid: ATTENDX_EMAIL_LOGO_CID,
            contentDisposition: 'inline',
          }),
        ],
      })
    );
    const smtpSentPayload = (sendSmtpSpy.mock.calls[0] as unknown[] | undefined)?.[0] as
      | { html?: string }
      | undefined;
    expect(smtpSentPayload?.html).toContain(`cid:${ATTENDX_EMAIL_LOGO_CID}`);
    expect(smtpSentPayload?.html).not.toContain('attendx-beta-rosy.vercel.app');

    const brevoEnv: OtpEnvConfig = {
      signingSecret: TEST_ENV.signingSecret,
      firebaseProjectId: TEST_ENV.firebaseProjectId,
      brevoApiKey: 'xkeysib-free-test',
      brevoSenderEmail: 'attendx@gmail.com',
    };
    expect(getOtpBackendHealth(brevoEnv)).toMatchObject({
      configured: true,
      universalDelivery: true,
      provider: 'brevo',
    });

    const brevoFetchSpy = vi.fn(async () => {
      return new Response(JSON.stringify({ messageId: '<brevo-1>' }), { status: 201 });
    });
    const brevoIssued = await issueAndSendEmailOtp(
      { ...TEST_CALLER, uid: 'student_uid_2', email: 'friend@bennett.edu.in' },
      'signin',
      brevoEnv,
      {
        fetchImpl: brevoFetchSpy as unknown as typeof fetch,
        nowMs: () => 1_700_000_000_000,
        randomOtp: () => '551920',
      }
    );
    expect(brevoIssued.provider).toBe('brevo');
    expect(brevoIssued.messageId).toBe('<brevo-1>');
  });

  it('issues a 6-digit OTP via Resend API and verifies valid submission', async () => {
    const fetchSpy = vi.fn(async () => {
      return new Response(JSON.stringify({ id: 'email_resend_123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const issued = await issueAndSendEmailOtp(TEST_CALLER, 'signup', TEST_ENV, {
      fetchImpl: fetchSpy as unknown as typeof fetch,
      nowMs: () => 1_700_000_000_000,
      randomOtp: () => '482915',
    });

    expect(issued.ok).toBe(true);
    expect(issued.provider).toBe('resend');
    expect(issued.messageId).toBe('email_resend_123');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const sentBody = JSON.parse(String(init.body)) as {
      to: string[];
      subject: string;
      html: string;
      text: string;
    };
    expect(sentBody.to).toEqual(['shaurya@college.edu']);
    expect(sentBody.subject).toContain('482915');
    expect(sentBody.html).toContain('482915');
    expect(sentBody.text).toContain('482915');
    expect(issued.challengeToken).not.toContain('482915');

    const verified = verifySubmittedEmailOtp(
      TEST_CALLER,
      { otp: '482915', challengeToken: issued.challengeToken },
      TEST_ENV,
      1_700_000_010_000
    );

    expect(verified.ok).toBe(true);
    expect(verified.uid).toBe(TEST_CALLER.uid);
    expect(verified.email).toBe(TEST_CALLER.email);
    expect(verified.proofToken.startsWith('v1.')).toBe(true);

    // Replaying the same consumed challenge must fail.
    expect(() =>
      verifySubmittedEmailOtp(
        TEST_CALLER,
        { otp: '482915', challengeToken: issued.challengeToken },
        TEST_ENV,
        1_700_000_015_000
      )
    ).toThrowError(OtpHttpError);
  });

  it('rejects wrong codes, locks after 5 attempts, checks expiry, cooldown, and account binding', async () => {
    const fetchSpy = vi.fn(async () => {
      return new Response(JSON.stringify({ id: 'email_resend_456' }), { status: 200 });
    });

    const issued = await issueAndSendEmailOtp(TEST_CALLER, 'signin', TEST_ENV, {
      fetchImpl: fetchSpy as unknown as typeof fetch,
      nowMs: () => 1_700_000_000_000,
      randomOtp: () => '903112',
    });

    // Cooldown enforced immediately after sending
    await expect(
      issueAndSendEmailOtp(TEST_CALLER, 'signin', TEST_ENV, {
        fetchImpl: fetchSpy as unknown as typeof fetch,
        nowMs: () => 1_700_000_005_000,
      })
    ).rejects.toMatchObject({ status: 429, code: 'OTP_COOLDOWN' });

    // Different account cannot use this challenge
    expect(() =>
      verifySubmittedEmailOtp(
        { ...TEST_CALLER, uid: 'other_user' },
        { otp: '903112', challengeToken: issued.challengeToken },
        TEST_ENV,
        1_700_000_010_000
      )
    ).toThrowError(/does not match/i);

    // Expired challenge fails
    expect(() =>
      verifySubmittedEmailOtp(
        TEST_CALLER,
        { otp: '903112', challengeToken: issued.challengeToken },
        TEST_ENV,
        1_700_000_000_000 + 11 * 60 * 1000
      )
    ).toThrowError(/expired/i);

    // 5 failed attempts lock challenge
    for (let i = 0; i < 5; i += 1) {
      expect(() =>
        verifySubmittedEmailOtp(
          TEST_CALLER,
          { otp: '000000', challengeToken: issued.challengeToken },
          TEST_ENV,
          1_700_000_010_000
        )
      ).toThrowError(/Incorrect 6-digit OTP/i);
    }

    expect(() =>
      verifySubmittedEmailOtp(
        TEST_CALLER,
        { otp: '903112', challengeToken: issued.challengeToken },
        TEST_ENV,
        1_700_000_012_000
      )
    ).toThrowError(/Too many/i);
  });

  it('surfaces Resend domain sandbox restrictions cleanly', async () => {
    const fetchSpy = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          message: 'You can only send testing emails to your own email address (owner@gmail.com).',
        }),
        { status: 403 }
      );
    });

    await expect(
      issueAndSendEmailOtp(TEST_CALLER, 'signup', TEST_ENV, {
        fetchImpl: fetchSpy as unknown as typeof fetch,
      })
    ).rejects.toMatchObject({
      code: 'RESEND_DOMAIN_REQUIRED',
    });
  });

  it('validates emulator tokens in dev/emulator mode and blocks unsigned tokens in production', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const emulatorJwt = makeUnsignedJwt({
      aud: 'attendx-14a0c',
      iss: 'https://securetoken.google.com/attendx-14a0c',
      sub: 'emu_uid_1',
      email: 'Student@BennetT.edu',
      auth_time: nowSec - 10,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });

    const caller = await verifyFirebaseIdToken(`Bearer ${emulatorJwt}`, TEST_ENV);
    expect(caller.uid).toBe('emu_uid_1');
    expect(caller.email).toBe('student@bennett.edu');

    await expect(
      verifyFirebaseIdToken(`Bearer ${emulatorJwt}`, {
        ...TEST_ENV,
        nodeEnv: 'production',
        allowEmulatorAuth: false,
      })
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_TOKEN' });
  });

  it('verifies admin login credentials via scrypt hash, issues HMAC admin session, and blocks unverified self-signup spoofing', async () => {
    const adminEnv: AdminEnvConfig = {
      ...TEST_ENV,
      adminEmail: 'attendxbyshaurya@gmail.com',
      adminPasswordHash: hashAdminPassword('SampleAdminPass#1', '0123456789abcdef0123456789abcdef'),
    };

    const loggedIn = verifyAdminCredentialsLogin(
      'AttendXByShaurya@gmail.com ',
      'SampleAdminPass#1',
      adminEnv,
      1_700_000_000_000
    );
    expect(loggedIn.isAdmin).toBe(true);
    expect(loggedIn.email).toBe('attendxbyshaurya@gmail.com');
    expect(loggedIn.adminToken.startsWith('v1.')).toBe(true);

    expect(() =>
      verifyAdminCredentialsLogin('attendxbyshaurya@gmail.com', 'wrongpass', adminEnv)
    ).toThrowError(/Invalid admin credentials/i);

    const sessionValid = await verifyAdminSessionRequest(
      { adminToken: loggedIn.adminToken },
      adminEnv,
      1_700_000_100_000
    );
    expect(sessionValid.isAdmin).toBe(true);

    const expired = await verifyAdminSessionRequest(
      { adminToken: loggedIn.adminToken },
      adminEnv,
      1_700_000_000_000 + 13 * 60 * 60 * 1000
    );
    expect(expired.isAdmin).toBe(false);

    const nowSec = Math.floor(Date.now() / 1000);
    const unverifiedSelfSignupJwt = makeUnsignedJwt({
      aud: 'attendx-14a0c',
      iss: 'https://securetoken.google.com/attendx-14a0c',
      sub: 'spoof_uid',
      email: 'attendxbyshaurya@gmail.com',
      email_verified: false,
      auth_time: nowSec - 10,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });
    const unverifiedRes = await verifyAdminSessionRequest(
      { authorizationHeader: `Bearer ${unverifiedSelfSignupJwt}` },
      adminEnv
    );
    expect(unverifiedRes.isAdmin).toBe(false);
    expect(unverifiedRes.needsPasswordCheck).toBe(true);
  });

  it('reports missing service account cleanly and merges Auth + Firestore REST users when connected', async () => {
    resetFirebaseAdminCacheForTests();

    const unconfigured = await fetchFirebaseAdminOverview({
      FIREBASE_PROJECT_ID: 'attendx-14a0c',
      OTP_SIGNING_SECRET: TEST_ENV.signingSecret,
    });
    expect(unconfigured.firebaseAdminConnected).toBe(false);
    expect(unconfigured.missing).toContain('FIREBASE_SERVICE_ACCOUNT_JSON');
    expect(unconfigured.users).toEqual([]);

    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'goog-access-token', expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url.includes('/accounts:batchGet')) {
        return new Response(
          JSON.stringify({
            users: [
              {
                localId: 'uid_student_1',
                email: 'student1@college.edu',
                displayName: 'Student One',
                emailVerified: true,
                createdAt: '1735300000000',
                lastLoginAt: '1735305000000',
                providerUserInfo: [{ providerId: 'google.com' }],
              },
              {
                localId: 'uid_admin_1',
                email: 'attendxbyshaurya@gmail.com',
                displayName: 'Shaurya Admin',
                emailVerified: false,
                createdAt: '1735300000000',
                lastLoginAt: '1735306000000',
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/accounts:update')) {
        const parsed = JSON.parse(String(init?.body || '{}')) as { localId?: string };
        expect(parsed.localId).toBe('uid_admin_1');
        return new Response(JSON.stringify({ localId: 'uid_admin_1' }), { status: 200 });
      }
      if (url.includes('/documents/accountDirectory')) {
        return new Response(
          JSON.stringify({
            documents: [
              {
                name: 'projects/attendx-14a0c/databases/(default)/documents/accountDirectory/uid_student_1',
                fields: {
                  email: { stringValue: 'student1@college.edu' },
                  displayName: { stringValue: 'Student One' },
                  authProvider: { stringValue: 'google' },
                  role: { stringValue: 'student' },
                  emailVerified: { booleanValue: true },
                  lastLoginStatus: { stringValue: 'verified' },
                  onboardingCompleted: { booleanValue: true },
                  collegeName: { stringValue: 'Bennett University' },
                  loginCount: { integerValue: '4' },
                  firstLoginAt: { stringValue: '2026-12-27T10:00:00.000Z' },
                  lastLoginAt: { stringValue: '2026-12-27T12:00:00.000Z' },
                  lastPlatform: { stringValue: 'android' },
                  updatedAt: { stringValue: '2026-12-27T12:00:00.000Z' },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/documents/loginEvents')) {
        return new Response(
          JSON.stringify({
            documents: [
              {
                name: 'projects/attendx-14a0c/databases/(default)/documents/loginEvents/evt_1',
                fields: {
                  uid: { stringValue: 'uid_student_1' },
                  email: { stringValue: 'student1@college.edu' },
                  displayName: { stringValue: 'Student One' },
                  authProvider: { stringValue: 'google' },
                  eventType: { stringValue: 'google_login' },
                  platform: { stringValue: 'android' },
                  createdAt: { stringValue: '2026-12-27T12:00:00.000Z' },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const connected = await fetchFirebaseAdminOverview(
      {
        FIREBASE_PROJECT_ID: 'attendx-14a0c',
        OTP_SIGNING_SECRET: TEST_ENV.signingSecret,
        ADMIN_EMAIL: 'attendxbyshaurya@gmail.com',
        FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
          project_id: 'attendx-14a0c',
          client_email: 'firebase-adminsdk@attendx-14a0c.iam.gserviceaccount.com',
          private_key: privateKey,
        }),
      },
      mockFetch as unknown as typeof fetch
    );

    expect(connected.firebaseAdminConnected).toBe(true);
    expect(connected.authUserCount).toBe(2);
    expect(connected.firestoreDirectoryCount).toBe(1);
    expect(connected.users).toHaveLength(2);
    const mergedStudent = connected.users.find((u) => u.uid === 'uid_student_1');
    const mergedAdmin = connected.users.find((u) => u.uid === 'uid_admin_1');
    expect(mergedStudent?.collegeName).toBe('Bennett University');
    expect(mergedStudent?.loginCount).toBe(4);
    expect(mergedAdmin?.role).toBe('admin');
    expect(connected.events).toHaveLength(1);
  });

  it('sends 6-digit password reset OTP via Gmail SMTP and updates Firebase password after OTP confirmation', async () => {
    resetFirebaseAdminCacheForTests();
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const resetEnv: Record<string, string> = {
      FIREBASE_PROJECT_ID: 'attendx-14a0c',
      OTP_SIGNING_SECRET: TEST_ENV.signingSecret,
      GMAIL_USER: 'attendx.sender@gmail.com',
      GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: 'attendx-14a0c',
        client_email: 'firebase-adminsdk@attendx-14a0c.iam.gserviceaccount.com',
        private_key: privateKey,
      }),
    };

    const updatedPayloads: Array<Record<string, unknown>> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'admin-access-tok', expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url.includes('/accounts:lookup')) {
        return new Response(
          JSON.stringify({
            users: [
              {
                localId: 'uid_reset_1',
                email: 'rohan@bennett.edu',
                displayName: 'Rohan',
                emailVerified: true,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/accounts:update')) {
        updatedPayloads.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ localId: 'uid_reset_1' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const sendSmtpSpy = vi.fn(async () => ({ messageId: 'reset-msg-1' }));

    const sendRes = makeMockRes();
    await handlePasswordResetOtpRequest(
      makeMockReq('POST', {}, { action: 'send', email: 'rohan@bennett.edu' }),
      sendRes,
      resetEnv,
      {
        fetchFn: mockFetch as unknown as typeof fetch,
        sendSmtpMail: sendSmtpSpy,
        nowMs: () => 1_700_000_000_000,
        randomOtp: () => '314159',
      }
    );

    expect(sendRes.statusCode).toBe(200);
    const sendJson = sendRes.jsonBody();
    expect(sendJson.ok).toBe(true);
    expect(sendJson.provider).toBe('gmail-smtp');
    expect(sendSmtpSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'rohan@bennett.edu',
        subject: expect.stringContaining('314159'),
      })
    );

    // Wrong OTP must be rejected before password changes
    const wrongRes = makeMockRes();
    await handlePasswordResetOtpRequest(
      makeMockReq('POST', {}, {
        action: 'confirm',
        email: 'rohan@bennett.edu',
        otp: '000000',
        newPassword: 'NewPass123!',
        challengeToken: sendJson.challengeToken,
      }),
      wrongRes,
      resetEnv,
      {
        fetchFn: mockFetch as unknown as typeof fetch,
        nowMs: () => 1_700_000_010_000,
      }
    );
    expect(wrongRes.statusCode).toBe(400);
    expect(updatedPayloads).toHaveLength(0);

    // Valid OTP updates Firebase Auth password immediately
    const okRes = makeMockRes();
    await handlePasswordResetOtpRequest(
      makeMockReq('POST', {}, {
        action: 'confirm',
        email: 'rohan@bennett.edu',
        otp: '314159',
        newPassword: 'NewPass123!',
        challengeToken: sendJson.challengeToken,
      }),
      okRes,
      resetEnv,
      {
        fetchFn: mockFetch as unknown as typeof fetch,
        nowMs: () => 1_700_000_020_000,
      }
    );
    expect(okRes.statusCode).toBe(200);
    expect(okRes.jsonBody().ok).toBe(true);
    expect(updatedPayloads).toEqual([
      expect.objectContaining({
        localId: 'uid_reset_1',
        password: 'NewPass123!',
        emailVerified: true,
      }),
    ]);
  });

  it('requires Admin authorization to delete users, protects admin account, and wipes Firebase Auth + Firestore records', async () => {
    resetFirebaseAdminCacheForTests();
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const adminEnvConfig: AdminEnvConfig = {
      ...TEST_ENV,
      adminEmail: 'attendxbyshaurya@gmail.com',
      adminPasswordHash: hashAdminPassword('SampleAdminPass#1', '0123456789abcdef0123456789abcdef'),
    };
    const loggedIn = verifyAdminCredentialsLogin(
      'attendxbyshaurya@gmail.com',
      'SampleAdminPass#1',
      adminEnvConfig
    );

    const serverEnv: Record<string, string> = {
      FIREBASE_PROJECT_ID: 'attendx-14a0c',
      OTP_SIGNING_SECRET: TEST_ENV.signingSecret,
      ADMIN_EMAIL: 'attendxbyshaurya@gmail.com',
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: 'attendx-14a0c',
        client_email: 'firebase-adminsdk@attendx-14a0c.iam.gserviceaccount.com',
        private_key: privateKey,
      }),
    };

    const deletedPaths: string[] = [];
    const deletedAuthUids: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'admin-access-tok', expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url.includes('/accounts:lookup')) {
        return new Response(
          JSON.stringify({
            users: [{ localId: 'u_victim', email: 'victim@college.edu' }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/accounts:delete')) {
        const body = JSON.parse(String(init?.body || '{}')) as { localId: string };
        deletedAuthUids.push(body.localId);
        return new Response('{}', { status: 200 });
      }
      if (init?.method === 'DELETE') {
        deletedPaths.push(url);
        return new Response('{}', { status: 200 });
      }
      if (url.includes('/documents/users/u_victim/subjects')) {
        return new Response(
          JSON.stringify({
            documents: [
              {
                name: 'projects/attendx-14a0c/databases/(default)/documents/users/u_victim/subjects/sub1',
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes(':runQuery')) {
        return new Response(
          JSON.stringify([
            {
              document: {
                name: 'projects/attendx-14a0c/databases/(default)/documents/loginEvents/evt_victim',
              },
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    });

    // Rejects unauthorized requests
    const unauthRes = makeMockRes();
    await handleAdminDeleteUserRequest(
      makeMockReq('POST', {}, { uid: 'u_victim', email: 'victim@college.edu' }),
      unauthRes,
      serverEnv,
      mockFetch as unknown as typeof fetch
    );
    expect(unauthRes.statusCode).toBe(403);

    // Blocks deleting admin account
    const protectRes = makeMockRes();
    await handleAdminDeleteUserRequest(
      makeMockReq(
        'POST',
        { authorization: `Bearer ${loggedIn.adminToken}` },
        { uid: 'uid_admin', email: 'attendxbyshaurya@gmail.com' }
      ),
      protectRes,
      serverEnv,
      mockFetch as unknown as typeof fetch
    );
    expect(protectRes.statusCode).toBe(400);

    // Succeeds for student account and deletes Auth + Firestore docs
    const okRes = makeMockRes();
    await handleAdminDeleteUserRequest(
      makeMockReq(
        'POST',
        { authorization: `Bearer ${loggedIn.adminToken}` },
        { uid: 'u_victim', email: 'victim@college.edu' }
      ),
      okRes,
      serverEnv,
      mockFetch as unknown as typeof fetch
    );
    expect(okRes.statusCode).toBe(200);
    expect(okRes.jsonBody()).toMatchObject({ ok: true, uid: 'u_victim', deletedAuthUser: true });
    expect(deletedAuthUids).toEqual(['u_victim']);
    expect(deletedPaths.some((p) => p.includes('/accountDirectory/u_victim'))).toBe(true);
    expect(deletedPaths.some((p) => p.includes('/users/u_victim/subjects/sub1'))).toBe(true);
    expect(deletedPaths.some((p) => p.includes('/loginEvents/evt_victim'))).toBe(true);
  });
});

describe('AI timetable scan endpoint', () => {
  it('reports unconfigured GET health and 503 POST error when GEMINI_API_KEY is missing', async () => {
    const getRes = makeMockRes();
    await handleAiScanTimetableRequest(makeMockReq('GET'), getRes, {});
    expect(getRes.statusCode).toBe(200);
    expect(getRes.jsonBody()).toMatchObject({
      ok: false,
      configured: false,
      hasGeminiKey: false,
      missing: ['GEMINI_API_KEY'],
    });

    const postRes = makeMockRes();
    await handleAiScanTimetableRequest(
      makeMockReq('POST', {}, { base64Data: 'AAAA', mimeType: 'image/png' }),
      postRes,
      {}
    );
    expect(postRes.statusCode).toBe(503);
    expect(postRes.jsonBody()).toMatchObject({
      ok: false,
      code: 'AI_PHOTO_NOT_CONFIGURED',
    });
  });

  it('fails over 503 high demand / 404 models to fast gemini-3.5-flash-lite and disables thinking on 2.5-flash', async () => {
    const requestedModels: string[] = [];
    let sawThinkingDisabled = false;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const match = /\/models\/([^:]+):generateContent/.exec(url);
      const model = match?.[1] ?? '';
      requestedModels.push(model);

      if (model === 'gemini-2.5-flash') {
        const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
          generationConfig?: { thinkingConfig?: { thinkingBudget?: number } };
        };
        sawThinkingDisabled =
          parsedBody.generationConfig?.thinkingConfig?.thinkingBudget === 0;
        return new Response(
          JSON.stringify({
            error: {
              message:
                'This model is currently experiencing high demand. Spikes in demand are usually temporary.',
            },
          }),
          { status: 503 }
        );
      }

      if (model === 'gemini-2.5-flash-lite') {
        return new Response(
          JSON.stringify({ error: { message: 'Model not found' } }),
          { status: 404 }
        );
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      subjects: [{ name: 'Operating Systems', code: 'CS301' }],
                      slots: [
                        {
                          subjectName: 'Operating Systems',
                          code: 'CS301',
                          dayOfWeek: 2,
                          startTime: '10:00',
                          endTime: '11:00',
                          room: 'C-104',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    });

    const res = makeMockRes();
    await handleAiScanTimetableRequest(
      makeMockReq(
        'POST',
        {},
        { base64Data: 'data:image/jpeg;base64,iVBORw0KGgo=', mimeType: 'image/jpg' }
      ),
      res,
      { GEMINI_API_KEY: 'test-gemini-key' },
      { fetchFn: mockFetch as unknown as typeof fetch }
    );

    expect(res.statusCode).toBe(200);
    expect(sawThinkingDisabled).toBe(true);
    expect(requestedModels).toEqual([
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);
    expect(res.jsonBody()).toMatchObject({
      ok: true,
      model: 'gemini-3.5-flash-lite',
    });
  });
});

describe('AttendX themed OTP email renderer', () => {
  it('renders Light-theme AttendX layout with unclipped logo, OTP-only card, zero buttons/links, and XSS escaping', () => {
    const signupHtml = buildOtpEmailHtml({
      otp: '739104',
      recipientName: 'Shaurya <script>alert(1)</script>',
      mode: 'signup',
      expiresMinutes: 10,
      appUrl: 'https://attendx-beta-rosy.vercel.app/',
    });

    expect(signupHtml).toContain('#F7F3EB');
    expect(signupHtml).toContain('#FFFFFF');
    expect(signupHtml).toContain('#D7193F');
    expect(signupHtml).toContain('https://attendx-beta-rosy.vercel.app/icons/attendx-email-logo.png');
    expect(signupHtml).not.toContain('border-radius:12px');
    expect(signupHtml).not.toContain('<a ');
    expect(signupHtml).not.toContain('display:none');
    expect(signupHtml).not.toContain('&#847;');
    expect(signupHtml).toContain('739104');
    expect(signupHtml).toContain('Track. Plan. Stay Safe.');
    expect(signupHtml).toContain('Shaurya Bhatia');
    expect(signupHtml).not.toContain('<script>alert(1)</script>');
    expect(signupHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    const diskPng = fs.readFileSync(
      path.join(process.cwd(), 'public/icons/attendx-email-logo.png')
    );
    expect(getAttendxEmailLogoBuffer().equals(diskPng)).toBe(true);

    const resetHtml = buildOtpEmailHtml({
      otp: '314159',
      recipientName: 'Rohan',
      mode: 'password_reset',
      expiresMinutes: 10,
    });
    expect(resetHtml).toContain('PASSWORD RESET');
    expect(resetHtml).toContain('Reset your password');
    expect(resetHtml).toContain('314159');
    expect(resetHtml).not.toContain('<a ');

    const resetText = buildOtpEmailText({
      otp: '314159',
      recipientName: 'Rohan',
      mode: 'password_reset',
      expiresMinutes: 10,
    });
    expect(resetText).toContain('AttendX — Track. Plan. Stay Safe.');
    expect(resetText).toContain('314159');
    expect(resetText).not.toContain('https://');
    expect(resetText).toContain('Designed & Created by Shaurya Bhatia');
  });
});
