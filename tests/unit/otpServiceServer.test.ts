import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OtpHttpError,
  getOtpBackendHealth,
  issueAndSendEmailOtp,
  resetOtpRuntimeStateForTests,
  verifyFirebaseIdToken,
  verifySubmittedEmailOtp,
  type OtpEnvConfig,
  type VerifiedFirebaseCaller,
} from '../../api/_lib/otpService';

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
    expect(health.missing).toContain('RESEND_API_KEY');
    expect(health.missing).toContain('OTP_SIGNING_SECRET');

    await expect(issueAndSendEmailOtp(TEST_CALLER, 'signin', {})).rejects.toMatchObject({
      status: 503,
      code: 'OTP_EMAIL_NOT_CONFIGURED',
    });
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
});
