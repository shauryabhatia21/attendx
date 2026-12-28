import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';

function ensureTestStorage() {
  if (
    typeof window !== 'undefined' &&
    window.localStorage &&
    typeof window.localStorage.clear === 'function'
  ) {
    return;
  }
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => Array.from(store.keys())[index] ?? null,
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, val) => {
      store.set(key, String(val));
    },
  };
  Object.defineProperty(window, 'localStorage', {
    value: mockStorage,
    configurable: true,
  });
}
import { App } from '../../src/App';
import type { UseAuthState } from '../../src/hooks/useAuth';
import {
  DEFAULT_USER_SETTINGS,
  clearVerifiedOtpSession,
  readVerifiedOtpSession,
  saveVerifiedOtpSession,
  type LoginActivityEvent,
  type OtpBackendHealthStatus,
  type TrackedUserAccount,
} from '../../src/services/firebase';
import type { AttendanceRepo } from '../../src/components/uiTypes';
import type { StudentProfile, Subject, TimetableSlot } from '../../src/types/domain';

function makeAuthUser(uid = 'student_1', email = 'shaurya@bennett.edu'): User {
  return {
    uid,
    email,
    displayName: 'Shaurya Bhatia',
    emailVerified: true,
    isAnonymous: false,
    metadata: {
      lastSignInTime: 'Sun, 27 Dec 2026 16:00:00 GMT',
    } as User['metadata'],
    providerData: [{ providerId: 'password' }] as User['providerData'],
    refreshToken: '',
    tenantId: null,
    delete: vi.fn(async () => undefined),
    getIdToken: vi.fn(async () => 'mock-id-token'),
    getIdTokenResult: vi.fn(async () => ({
      claims: { role: 'student' },
      signInProvider: 'password',
    })) as unknown as User['getIdTokenResult'],
    reload: vi.fn(async () => undefined),
    toJSON: vi.fn(() => ({})),
    phoneNumber: null,
    photoURL: null,
    providerId: 'firebase',
  };
}

function makeStudentProfile(role: 'student' | 'admin' = 'student'): StudentProfile {
  return {
    uid: 'student_1',
    role,
    displayName: 'Shaurya Bhatia',
    email: 'shaurya@bennett.edu',
    collegeName: 'Bennett University',
    course: 'B.Tech',
    branch: 'Computer Science',
    semesterLabel: 'Semester 2',
    academicSession: '2026-27',
    collegeCriteriaPercentage: 75,
    targetPercentage: 75,
    workingDays: [1, 2, 3, 4, 5],
    semesterStartDate: '2026-01-01',
    semesterEndDate: '2026-06-30',
    onboardingCompleted: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeMinimalRepo(profile: StudentProfile | null): AttendanceRepo {
  const subjects: Subject[] = [
    {
      id: 'sub_math',
      name: 'Mathematics',
      code: 'MAT101',
      color: '#D7193F',
      initialAttended: 8,
      initialTotal: 10,
      loggedAttended: 0,
      loggedTotal: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  const slots: TimetableSlot[] = [
    {
      id: 'slot_mon',
      subjectId: 'sub_math',
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '10:00',
      active: true,
    },
  ];

  return {
    subscribeProfile: vi.fn((_uid, cb) => {
      cb(profile);
      return () => {};
    }),
    subscribeSubjects: vi.fn((_uid, cb) => {
      cb(subjects);
      return () => {};
    }),
    subscribeTimetable: vi.fn((_uid, cb) => {
      cb(slots);
      return () => {};
    }),
    subscribeSettings: vi.fn((_uid, cb) => {
      cb({
        ...DEFAULT_USER_SETTINGS,
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
      return () => {};
    }),
    subscribeSetupDraft: vi.fn((_uid, cb) => {
      cb(null);
      return () => {};
    }),
    saveSetupDraft: vi.fn(async () => undefined),
    clearSetupDraft: vi.fn(async () => undefined),
    subscribeAttendanceLogsByDate: vi.fn((_uid, _date, cb) => {
      cb([]);
      return () => {};
    }),
    subscribeSemesterAttendanceLogs: vi.fn((_uid, _from, cb) => {
      cb([]);
      return () => {};
    }),
    saveOnboardingSetup: vi.fn(async () => ({ subjects: [], slots: [] })),
    toggleOrSetAttendance: vi.fn(async () => ({
      logId: 'l1',
      date: '2026-12-28',
      slotId: 'slot_mon',
      subjectId: 'sub_math',
      prevStatus: null,
      nextStatus: 'attended',
      deltaAttended: 1,
      deltaTotal: 1,
    })),
    addSubject: vi.fn(async () => subjects[0]),
    updateSubject: vi.fn(async () => undefined),
    deleteSubject: vi.fn(async () => 0),
    addTimetableSlot: vi.fn(async () => slots[0]),
    updateTimetableSlot: vi.fn(async () => undefined),
    deleteTimetableSlot: vi.fn(async () => undefined),
    updateProfile: vi.fn(async () => undefined),
    saveUserSettings: vi.fn(async () => undefined),
    fetchAttendanceHistoryPage: vi.fn(async () => ({ records: [], cursor: null, hasMore: false })),
    exportAllUserData: vi.fn(async () => ({ profile, subjects, slots, logs: [], settings: null })),
    resetSemesterData: vi.fn(async () => ({ clearedLogs: 0 })),
    deleteAllUserData: vi.fn(async () => undefined),
  };
}

function makeAuth(overrides: Partial<UseAuthState> = {}): UseAuthState {
  const user = makeAuthUser();
  return {
    user,
    isAdmin: false,
    loading: false,
    busy: false,
    configured: true,
    error: null,
    otpRequired: false,
    otpMode: 'signin',
    otpChallenge: null,
    otpSending: false,
    otpVerifying: false,
    otpError: null,
    signIn: vi.fn(async () => user),
    signUp: vi.fn(async () => user),
    signInGoogle: vi.fn(async () => user),
    sendPasswordReset: vi.fn(async () => undefined),
    sendPasswordResetOtp: vi.fn(async () => ({
      challengeToken: 'v1.reset.sig',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      cooldownSeconds: 25,
      maskedEmail: 'sh*****@bennett.edu',
      sentAtMs: Date.now(),
      mode: 'password_reset' as const,
    })),
    confirmPasswordResetWithOtp: vi.fn(async ({ email }) => ({
      email,
      message: 'Password updated successfully.',
    })),
    changePassword: vi.fn(async () => undefined),
    deleteAuthUser: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    clearError: vi.fn(),
    sendLoginOtp: vi.fn(async () => undefined),
    verifyLoginOtp: vi.fn(async () => undefined),
    clearOtpError: vi.fn(),
    ...overrides,
  };
}

describe('AttendX Email OTP Gate & Admin-Only Backend Dashboard', () => {
  beforeEach(() => {
    ensureTestStorage();
    window.localStorage.clear();
  });

  it('persists verified OTP proof per sign-in key and forces re-verification on new login', () => {
    saveVerifiedOtpSession({
      uid: 'u1',
      email: 'shaurya@bennett.edu',
      signInKey: 'login-ts-1',
      verifiedAt: '2026-12-27T16:00:00.000Z',
      proofToken: 'v1.abc.def',
    });

    expect(readVerifiedOtpSession('u1', 'login-ts-1')?.proofToken).toBe('v1.abc.def');
    expect(readVerifiedOtpSession('u1', 'login-ts-2')).toBeNull();

    clearVerifiedOtpSession('u1');
    expect(readVerifiedOtpSession('u1', 'login-ts-1')).toBeNull();
  });

  it('blocks dashboard access behind 6-digit Email OTP screen, auto-requests code, and submits typed OTP', async () => {
    const user = userEvent.setup();
    const sendLoginOtp = vi.fn(async () => undefined);
    const verifyLoginOtp = vi.fn(async () => undefined);
    const signOut = vi.fn(async () => undefined);

    const authState = makeAuth({
      otpRequired: true,
      otpMode: 'signin',
      otpChallenge: {
        challengeToken: 'v1.challenge.sig',
        expiresAt: new Date(Date.now() + 9 * 60 * 1000).toISOString(),
        cooldownSeconds: 25,
        maskedEmail: 'sh*****@bennett.edu',
        sentAtMs: Date.now(),
        mode: 'signin',
      },
      sendLoginOtp,
      verifyLoginOtp,
      signOut,
    });

    const repo = makeMinimalRepo(makeStudentProfile('student'));
    render(
      <App
        repo={repo}
        authHook={() => authState}
      />
    );

    expect(screen.getByRole('heading', { name: /Verify your email/i })).toBeInTheDocument();
    expect(screen.getByText(/2FA Email OTP/i)).toBeInTheDocument();
    expect(screen.queryByTestId('overall-percentage')).not.toBeInTheDocument();
    expect(repo.subscribeProfile).not.toHaveBeenCalled();
    expect(repo.subscribeSubjects).not.toHaveBeenCalled();
    expect(repo.subscribeTimetable).not.toHaveBeenCalled();

    const firstDigit = screen.getByLabelText('Digit 1 of 6');
    await user.click(firstDigit);
    await user.paste('482915');

    await user.click(screen.getByRole('button', { name: /Verify & Continue/i }));
    await waitFor(() => {
      expect(verifyLoginOtp).toHaveBeenCalledWith('482915');
    });

    await user.click(screen.getByRole('button', { name: /Back to Sign In/i }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('triggers initial OTP email request automatically when OTP challenge is not yet issued', async () => {
    const sendLoginOtp = vi.fn(async () => undefined);
    const authState = makeAuth({
      otpRequired: true,
      otpMode: 'signup',
      otpChallenge: null,
      sendLoginOtp,
    });

    const repo = makeMinimalRepo(null);
    render(
      <App
        repo={repo}
        authHook={() => authState}
      />
    );

    await waitFor(() => {
      expect(sendLoginOtp).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText(/New Account OTP/i)).toBeInTheDocument();
    expect(repo.subscribeProfile).not.toHaveBeenCalled();
  });

  it('hides Backend tab completely from regular students even if initialTab is backend', () => {
    render(
      <App
        repo={makeMinimalRepo(makeStudentProfile('student'))}
        authHook={() => makeAuth({ isAdmin: false })}
        initialTab="backend"
      />
    );

    const desktopNav = screen.getByRole('navigation', { name: /Primary navigation/i });
    const mobileNav = screen.getByRole('navigation', { name: /Mobile navigation/i });

    expect(within(desktopNav).queryByRole('button', { name: 'Backend' })).not.toBeInTheDocument();
    expect(within(mobileNav).queryByRole('button', { name: 'Backend' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /User Emails & Login Activity/i })
    ).not.toBeInTheDocument();
  });

  it('renders Admin-Only Backend Dashboard with tracked users, OTP diagnostics, search, filters, and login history', async () => {
    const user = userEvent.setup();
    const trackedUsers: TrackedUserAccount[] = [
      {
        uid: 'u_admin',
        email: 'shaurya@bennett.edu',
        displayName: 'Shaurya Bhatia',
        authProvider: 'email_otp',
        role: 'admin',
        emailVerified: true,
        otpVerifiedAt: '2026-12-27T16:10:00.000Z',
        lastLoginStatus: 'verified',
        onboardingCompleted: true,
        collegeName: 'Bennett University',
        course: 'B.Tech',
        semesterLabel: 'Sem 2',
        loginCount: 7,
        firstLoginAt: '2026-12-20T09:00:00.000Z',
        lastLoginAt: '2026-12-27T16:10:00.000Z',
        lastPlatform: 'web',
        userAgentSummary: 'Chrome · Windows',
        updatedAt: '2026-12-27T16:10:00.000Z',
      },
      {
        uid: 'u_pending',
        email: 'rohan@college.edu',
        displayName: 'Rohan Mehta',
        authProvider: 'email_otp',
        role: 'student',
        emailVerified: false,
        lastLoginStatus: 'otp_pending',
        onboardingCompleted: false,
        loginCount: 1,
        firstLoginAt: '2026-12-27T15:30:00.000Z',
        lastLoginAt: '2026-12-27T15:30:00.000Z',
        lastPlatform: 'android',
        userAgentSummary: 'Chrome · Android',
        updatedAt: '2026-12-27T15:30:00.000Z',
      },
    ];

    const loginEvents: LoginActivityEvent[] = [
      {
        id: 'evt_1',
        uid: 'u_admin',
        email: 'shaurya@bennett.edu',
        displayName: 'Shaurya Bhatia',
        authProvider: 'email_otp',
        eventType: 'otp_verified',
        platform: 'web',
        userAgentSummary: 'Chrome · Windows',
        createdAt: '2026-12-27T16:10:00.000Z',
      },
      {
        id: 'evt_2',
        uid: 'u_pending',
        email: 'rohan@college.edu',
        displayName: 'Rohan Mehta',
        authProvider: 'email_otp',
        eventType: 'signup_otp_pending',
        platform: 'android',
        userAgentSummary: 'Chrome · Android',
        createdAt: '2026-12-27T15:30:00.000Z',
      },
    ];

    const otpHealth: OtpBackendHealthStatus = {
      ok: true,
      configured: true,
      provider: 'resend',
      hasResendKey: true,
      hasSigningSecret: true,
      hasProjectId: true,
      fromEmailConfigured: true,
      missing: [],
    };

    render(
      <App
        repo={makeMinimalRepo(makeStudentProfile('admin'))}
        authHook={() => makeAuth({ isAdmin: true })}
        checkHealth={async () => ({
          ok: true,
          service: 'attendx',
          version: '1.0.0',
          firestoreReachable: true,
          authReady: true,
          firebaseConfigured: true,
          emulatorMode: false,
          staticHealthOk: true,
          latencyMs: 32,
          timestamp: '2026-12-27T16:15:00.000Z',
          detail: 'Connected to AttendX backend',
        })}
        checkOtpHealth={async () => otpHealth}
        adminTracking={{ users: trackedUsers, events: loginEvents }}
      />
    );

    const desktopNav = screen.getByRole('navigation', { name: /Primary navigation/i });
    const backendBtn = within(desktopNav).getByRole('button', { name: 'Backend' });
    await user.click(backendBtn);

    expect(
      await screen.findByRole('heading', { name: /User Emails & Login Activity/i })
    ).toBeInTheDocument();
    expect(screen.getByText('Configured')).toBeInTheDocument();
    expect(screen.getAllByText('shaurya@bennett.edu').length).toBeGreaterThan(0);
    expect(screen.getAllByText('rohan@college.edu').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Not Registered User').length).toBeGreaterThan(0);
    expect(screen.queryByText('Rohan Mehta')).not.toBeInTheDocument();

    // Filter to OTP Pending accounts
    await user.click(screen.getByRole('button', { name: 'OTP Pending' }));
    expect(screen.queryByText('shaurya@bennett.edu')).not.toBeInTheDocument();
    expect(screen.getAllByText('rohan@college.edu').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Not Registered User').length).toBeGreaterThan(0);

    // Search and switch to Login History feed
    await user.click(screen.getByRole('button', { name: 'All Users' }));
    const searchInput = screen.getByLabelText(/Search tracked users and login history/i);
    await user.type(searchInput, 'shaurya');
    expect(screen.getAllByText('shaurya@bennett.edu').length).toBeGreaterThan(0);
    expect(screen.queryByText('rohan@college.edu')).not.toBeInTheDocument();

    await user.clear(searchInput);
    await user.click(screen.getByRole('button', { name: /Login History/i }));
    expect(screen.getByText('OTP Verified Login')).toBeInTheDocument();
    expect(screen.getByText('Signup · OTP Pending')).toBeInTheDocument();
  });

  it('opens Backend Dashboard with only Backend and Logout when admin has no student profile, and displays Firebase Admin API users', async () => {
    const signOut = vi.fn(async () => undefined);
    const user = userEvent.setup();
    render(
      <App
        repo={makeMinimalRepo(null)}
        authHook={() =>
          makeAuth({
            isAdmin: true,
            user: makeAuthUser('admin_shaurya', 'attendxbyshaurya@gmail.com'),
            signOut,
          })
        }
        checkHealth={async () => ({
          ok: true,
          service: 'attendx',
          version: '1.0.0',
          firestoreReachable: true,
          authReady: true,
          firebaseConfigured: true,
          emulatorMode: false,
          staticHealthOk: true,
          latencyMs: 18,
          timestamp: '2026-12-27T16:15:00.000Z',
          detail: 'Connected to AttendX backend',
        })}
        checkOtpHealth={async () => ({
          ok: true,
          configured: true,
          provider: 'resend',
          hasResendKey: true,
          hasSigningSecret: true,
          hasProjectId: true,
          fromEmailConfigured: true,
          missing: [],
        })}
        checkAdminOverview={async () => ({
          ok: true,
          firebaseAdminConnected: true,
          projectId: 'attendx-14a0c',
          authUserCount: 1,
          firestoreDirectoryCount: 1,
          missing: [],
          users: [
            {
              uid: 'fb_user_1',
              email: 'riya@college.edu',
              displayName: 'Riya Sharma',
              authProvider: 'google',
              role: 'student',
              emailVerified: true,
              lastLoginStatus: 'verified',
              onboardingCompleted: true,
              collegeName: 'Bennett University',
              loginCount: 2,
              firstLoginAt: '2026-12-27T10:00:00.000Z',
              lastLoginAt: '2026-12-27T16:15:00.000Z',
              lastPlatform: 'android',
              updatedAt: '2026-12-27T16:15:00.000Z',
            },
          ],
          events: [],
        })}
      />
    );

    expect(
      await screen.findByRole('heading', { name: /User Emails & Login Activity/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Create Your Profile/i })).not.toBeInTheDocument();
    expect((await screen.findAllByText('riya@college.edu')).length).toBeGreaterThan(0);
    expect(screen.getByText('Connected')).toBeInTheDocument();

    // Only Backend and Logout navigation items should appear in admin-console mode
    const desktopNav = screen.getByRole('navigation', { name: /Primary navigation/i });
    const desktopButtons = within(desktopNav).getAllByRole('button');
    expect(desktopButtons).toHaveLength(1);
    expect(desktopButtons[0]).toHaveTextContent('Backend');

    const mobileNav = screen.getByRole('navigation', { name: /Mobile navigation/i });
    const mobileButtons = within(mobileNav).getAllByRole('button');
    expect(mobileButtons).toHaveLength(2);
    expect(mobileButtons[0]).toHaveTextContent('Backend');
    expect(mobileButtons[1]).toHaveTextContent('Logout');

    expect(screen.queryByRole('button', { name: /Dashboard/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Safe Bunk/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Timetable/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Analytics/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Settings/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask AttendX AI/i })).not.toBeInTheDocument();

    const logoutBtns = screen.getAllByRole('button', { name: /Logout/i });
    await user.click(logoutBtns[0]);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('auto-navigates directly to Backend Dashboard when transitioning from AuthScreen login as admin', async () => {
    const user = userEvent.setup();
    let currentAuth = makeAuth({
      user: null,
      isAdmin: false,
      signIn: vi.fn(async (email) => {
        const adminUser = makeAuthUser('admin_uid', email);
        currentAuth = { ...currentAuth, user: adminUser, isAdmin: true };
        return adminUser;
      }),
    });

    const { rerender } = render(
      <App
        repo={makeMinimalRepo(makeStudentProfile('admin'))}
        authHook={() => currentAuth}
        checkHealth={async () => ({
          ok: true,
          service: 'attendx',
          version: '1.0.0',
          firestoreReachable: true,
          authReady: true,
          firebaseConfigured: true,
          emulatorMode: false,
          staticHealthOk: true,
          latencyMs: 12,
          timestamp: '2026-12-27T16:15:00.000Z',
          detail: 'Connected',
        })}
        checkOtpHealth={async () => ({
          ok: true,
          configured: true,
          provider: 'resend',
          hasResendKey: true,
          hasSigningSecret: true,
          hasProjectId: true,
          fromEmailConfigured: true,
          missing: [],
        })}
        adminTracking={{ users: [], events: [] }}
      />
    );

    await user.type(screen.getByLabelText(/Email Address/i), 'attendxbyshaurya@gmail.com');
    await user.type(screen.getByLabelText('Password', { selector: 'input' }), 'MockAdminPass#99');
    const submitSignInBtn = screen
      .getAllByRole('button', { name: /Sign In/i })
      .find((btn) => btn.getAttribute('type') === 'submit');
    expect(submitSignInBtn).toBeDefined();
    await user.click(submitSignInBtn!);

    rerender(
      <App
        repo={makeMinimalRepo(makeStudentProfile('admin'))}
        authHook={() => currentAuth}
        checkHealth={async () => ({
          ok: true,
          service: 'attendx',
          version: '1.0.0',
          firestoreReachable: true,
          authReady: true,
          firebaseConfigured: true,
          emulatorMode: false,
          staticHealthOk: true,
          latencyMs: 12,
          timestamp: '2026-12-27T16:15:00.000Z',
          detail: 'Connected',
        })}
        checkOtpHealth={async () => ({
          ok: true,
          configured: true,
          provider: 'resend',
          hasResendKey: true,
          hasSigningSecret: true,
          hasProjectId: true,
          fromEmailConfigured: true,
          missing: [],
        })}
        adminTracking={{ users: [], events: [] }}
      />
    );

    expect(
      await screen.findByRole('heading', { name: /User Emails & Login Activity/i })
    ).toBeInTheDocument();
  });

  it('supports Forgot Password via 6-digit Email OTP and password-only Sign In without OTP prompt', async () => {
    const user = userEvent.setup();
    const sendPasswordResetOtp = vi.fn(async () => ({
      challengeToken: 'v1.pwreset.sig',
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      cooldownSeconds: 25,
      maskedEmail: 'sh*****@bennett.edu',
      sentAtMs: Date.now(),
      mode: 'password_reset' as const,
    }));
    const confirmPasswordResetWithOtp = vi.fn(async () => ({
      email: 'shaurya@bennett.edu',
      message: 'Password updated successfully. Sign in with your new password.',
    }));

    const authState = makeAuth({
      user: null,
      sendPasswordResetOtp,
      confirmPasswordResetWithOtp,
    });

    render(<App repo={makeMinimalRepo(null)} authHook={() => authState} />);

    // Sign In should only ask for Email & Password (no login OTP notice)
    expect(screen.queryByText(/OTP verification applies to email sign-in/i)).not.toBeInTheDocument();

    // Open Forgot password? flow
    await user.click(screen.getByRole('button', { name: /Forgot password\?/i }));
    await user.type(screen.getByLabelText(/Email Address/i), 'shaurya@bennett.edu');
    await user.click(screen.getByRole('button', { name: /Send 6-Digit OTP/i }));

    await waitFor(() => {
      expect(sendPasswordResetOtp).toHaveBeenCalledWith('shaurya@bennett.edu');
    });

    const firstDigit = await screen.findByLabelText(/Reset OTP digit 1 of 6/i);
    await user.click(firstDigit);
    await user.paste('742910');

    await user.type(screen.getByLabelText(/^New Password$/i), 'NewStrongPass9');
    await user.type(screen.getByLabelText(/Confirm New Password/i), 'NewStrongPass9');
    await user.click(screen.getByRole('button', { name: /Verify OTP & Update Password/i }));

    await waitFor(() => {
      expect(confirmPasswordResetWithOtp).toHaveBeenCalledWith({
        email: 'shaurya@bennett.edu',
        otp: '742910',
        newPassword: 'NewStrongPass9',
        challengeToken: 'v1.pwreset.sig',
      });
    });

    // Returns cleanly to Sign In tab with confirmation status
    expect(await screen.findByText(/Password updated successfully/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Welcome back/i })).toBeInTheDocument();
  });

  it('allows Admin to delete non-admin users from the Admin Dashboard with confirmation modal while protecting admin accounts', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/admin/delete-user')) {
        return new Response(
          JSON.stringify({
            ok: true,
            uid: 'u_pending',
            deletedAuthUser: true,
            deletedFirestoreDocs: 3,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const trackedUsers: TrackedUserAccount[] = [
        {
          uid: 'u_admin',
          email: 'attendxbyshaurya@gmail.com',
          displayName: 'Shaurya Admin',
          authProvider: 'email_otp',
          role: 'admin',
          emailVerified: true,
          lastLoginStatus: 'verified',
          onboardingCompleted: true,
          loginCount: 5,
          firstLoginAt: '2026-12-20T09:00:00.000Z',
          lastLoginAt: '2026-12-27T16:10:00.000Z',
          lastPlatform: 'web',
          updatedAt: '2026-12-27T16:10:00.000Z',
        },
        {
          uid: 'u_pending',
          email: 'rohan@college.edu',
          displayName: 'Not Registered User',
          authProvider: 'email_otp',
          role: 'student',
          emailVerified: false,
          lastLoginStatus: 'otp_pending',
          onboardingCompleted: false,
          loginCount: 1,
          firstLoginAt: '2026-12-27T15:30:00.000Z',
          lastLoginAt: '2026-12-27T15:30:00.000Z',
          lastPlatform: 'android',
          updatedAt: '2026-12-27T15:30:00.000Z',
        },
      ];

      render(
        <App
          repo={makeMinimalRepo(makeStudentProfile('admin'))}
          authHook={() => makeAuth({ isAdmin: true })}
          initialTab="backend"
          checkHealth={async () => ({
            ok: true,
            service: 'attendx',
            version: '1.0.0',
            firestoreReachable: true,
            authReady: true,
            firebaseConfigured: true,
            emulatorMode: false,
            staticHealthOk: true,
            latencyMs: 12,
            timestamp: '2026-12-27T16:15:00.000Z',
            detail: 'Connected',
          })}
          checkOtpHealth={async () => ({
            ok: true,
            configured: true,
            provider: 'gmail-smtp',
            hasResendKey: false,
            hasSigningSecret: true,
            hasProjectId: true,
            fromEmailConfigured: true,
            missing: [],
          })}
          adminTracking={{ users: trackedUsers, events: [] }}
        />
      );

      expect(
        await screen.findByRole('heading', { name: /User Emails & Login Activity/i })
      ).toBeInTheDocument();

      // Admin row is protected (no delete button); student row has Delete button
      expect(
        screen.queryByRole('button', { name: /Delete user attendxbyshaurya@gmail\.com/i })
      ).not.toBeInTheDocument();
      const deleteBtns = screen.getAllByRole('button', {
        name: /Delete user rohan@college\.edu/i,
      });
      await user.click(deleteBtns[0]);

      const dialog = await screen.findByRole('dialog', { name: /Delete User Account\?/i });
      expect(within(dialog).getByText('rohan@college.edu')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: /Delete User Permanently/i }));

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/admin/delete-user',
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ uid: 'u_pending', email: 'rohan@college.edu' }),
          })
        );
      });

      await waitFor(() => {
        expect(screen.queryByText('rohan@college.edu')).not.toBeInTheDocument();
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
