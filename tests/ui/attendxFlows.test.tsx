import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { User } from 'firebase/auth';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App';
import { AVATAR_COLORS, getAttendanceBarFill, type AttendanceRepo } from '../../src/components/uiTypes';
import type { UseAuthState } from '../../src/hooks/useAuth';
import { __resetPwaInstallForTest } from '../../src/hooks/usePwaInstall';
import { DEFAULT_USER_SETTINGS } from '../../src/services/firebase/attendanceRepo';
import type { DetailedHealthCheckResult } from '../../src/services/firebase/healthService';
import type {
  AttendanceRecord,
  SetupDraftData,
  StudentProfile,
  Subject,
  TimetableSlot,
  UserSettings,
} from '../../src/types/domain';

function makeAuthState(overrides: Partial<UseAuthState> = {}): UseAuthState {
  const mockUser = {
    uid: 'user-1',
    email: 'shaurya@attendx.edu',
    displayName: 'Shaurya Bhatia',
  } as unknown as User;

  return {
    user: mockUser,
    isAdmin: false,
    loading: false,
    busy: false,
    configured: true,
    error: null,
    signIn: vi.fn(async () => mockUser),
    signUp: vi.fn(async () => mockUser),
    signInGoogle: vi.fn(async () => mockUser),
    sendPasswordReset: vi.fn(async () => undefined),
    changePassword: vi.fn(async () => undefined),
    deleteAuthUser: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    clearError: vi.fn(),
    ...overrides,
  };
}

interface MockRepoSeed {
  profile?: StudentProfile | null;
  subjects?: Subject[];
  slots?: TimetableSlot[];
  logsByDate?: Record<string, AttendanceRecord[]>;
  historyLogs?: AttendanceRecord[];
  settings?: UserSettings;
  setupDraft?: SetupDraftData | null;
}

function createMockRepo(seed: MockRepoSeed = {}) {
  let profile: StudentProfile | null = seed.profile ?? null;
  let subjects: Subject[] = [...(seed.subjects ?? [])];
  let slots: TimetableSlot[] = [...(seed.slots ?? [])];
  const logsByDate = new Map<string, AttendanceRecord[]>(
    Object.entries(seed.logsByDate ?? {})
  );
  const historyLogs: AttendanceRecord[] = [...(seed.historyLogs ?? [])];
  let settings: UserSettings = { ...(seed.settings ?? DEFAULT_USER_SETTINGS) };
  let setupDraft: SetupDraftData | null = seed.setupDraft ?? null;

  const profileSubs = new Set<(p: StudentProfile | null) => void>();
  const subjectSubs = new Set<(s: Subject[]) => void>();
  const slotSubs = new Set<(s: TimetableSlot[]) => void>();
  const settingsSubs = new Set<(s: UserSettings) => void>();
  const draftSubs = new Set<(d: SetupDraftData | null) => void>();
  const semesterLogSubs = new Set<(l: AttendanceRecord[]) => void>();
  const logSubs = new Map<string, Set<(l: AttendanceRecord[]) => void>>();

  const emitDraft = () => {
    for (const cb of draftSubs) cb(setupDraft);
  };

  const emitProfile = () => {
    for (const cb of profileSubs) cb(profile);
  };
  const emitSubjects = () => {
    for (const cb of subjectSubs) cb([...subjects]);
  };
  const emitSlots = () => {
    for (const cb of slotSubs) cb([...slots]);
  };
  const emitSettings = () => {
    for (const cb of settingsSubs) cb({ ...settings });
  };
  const emitLogs = (dateKey: string) => {
    const subs = logSubs.get(dateKey);
    if (subs) {
      const rows = [...(logsByDate.get(dateKey) ?? [])];
      for (const cb of subs) cb(rows);
    }
    const allLogs = Array.from(logsByDate.values()).flat();
    for (const cb of semesterLogSubs) cb(allLogs);
  };

  const toggleOrSetAttendance = vi.fn<AttendanceRepo['toggleOrSetAttendance']>(
    async ({ slot, subjectName, date, action }) => {
      const existingList = [...(logsByDate.get(date) ?? [])];
      const idx = existingList.findIndex((l) => l.slotId === slot.id);
      const prevStatus = idx >= 0 ? existingList[idx].status : null;
      const nextStatus =
        action === 'toggle' ? (prevStatus === 'attended' ? null : 'attended') : action;

      if (nextStatus === null) {
        if (idx >= 0) existingList.splice(idx, 1);
      } else {
        const entry: AttendanceRecord = {
          id: `${date}__${slot.id}`,
          subjectId: slot.subjectId,
          subjectName,
          slotId: slot.id,
          date,
          startTime: slot.startTime,
          endTime: slot.endTime,
          status: nextStatus,
        };
        if (idx >= 0) existingList[idx] = entry;
        else existingList.push(entry);
      }
      logsByDate.set(date, existingList);

      const prevAtt = prevStatus === 'attended' ? 1 : 0;
      const prevTot = prevStatus === 'attended' || prevStatus === 'absent' ? 1 : 0;
      const nextAtt = nextStatus === 'attended' ? 1 : 0;
      const nextTot = nextStatus === 'attended' || nextStatus === 'absent' ? 1 : 0;
      const deltaAttended = nextAtt - prevAtt;
      const deltaTotal = nextTot - prevTot;

      subjects = subjects.map((s) =>
        s.id === slot.subjectId
          ? {
              ...s,
              loggedAttended: Math.max(0, s.loggedAttended + deltaAttended),
              loggedTotal: Math.max(0, s.loggedTotal + deltaTotal),
            }
          : s
      );

      emitSubjects();
      emitLogs(date);

      return {
        logId: `${date}__${slot.id}`,
        date,
        slotId: slot.id,
        subjectId: slot.subjectId,
        prevStatus,
        nextStatus,
        deltaAttended,
        deltaTotal,
      };
    }
  );

  const saveOnboardingSetup = vi.fn<AttendanceRepo['saveOnboardingSetup']>(async (input) => {
    profile = {
      uid: input.uid,
      role: 'student',
      displayName: input.profile.displayName.trim(),
      email: input.email,
      collegeName: input.profile.collegeName.trim(),
      course: input.profile.course.trim(),
      branch: input.profile.branch.trim(),
      semesterLabel: input.profile.semesterLabel.trim(),
      academicSession: input.profile.academicSession.trim(),
      collegeCriteriaPercentage: input.profile.targetPercentage,
      targetPercentage: input.profile.targetPercentage,
      workingDays: input.profile.workingDays,
      semesterStartDate: input.profile.semesterStartDate,
      semesterEndDate: input.profile.semesterEndDate,
      onboardingCompleted: true,
    };

    const createdSubjects: Subject[] = [];
    const createdSlots: TimetableSlot[] = [];

    input.subjects.forEach((draft, sIdx) => {
      const subId = `sub_${sIdx + 1}`;
      createdSubjects.push({
        id: subId,
        name: draft.name.trim(),
        code: draft.code.trim(),
        color: draft.color,
        ...(draft.faculty ? { faculty: draft.faculty } : {}),
        initialAttended: draft.initialAttended ?? 0,
        initialTotal: draft.initialTotal ?? 0,
        loggedAttended: 0,
        loggedTotal: 0,
      });
      draft.slots.forEach((sl, slIdx) => {
        createdSlots.push({
          id: `slot_${sIdx + 1}_${slIdx + 1}`,
          subjectId: subId,
          dayOfWeek: sl.dayOfWeek,
          startTime: sl.startTime,
          endTime: sl.endTime,
          ...(sl.room ? { room: sl.room } : {}),
          ...(sl.faculty ? { faculty: sl.faculty } : {}),
          active: sl.active ?? true,
        });
      });
    });

    subjects = createdSubjects;
    slots = createdSlots;
    if (input.subjects.length > 0) {
      setupDraft = null;
      emitDraft();
    }
    emitProfile();
    emitSubjects();
    emitSlots();
    emitSettings();

    return { subjects: createdSubjects, slots: createdSlots };
  });

  const fetchAttendanceHistoryPage = vi.fn<AttendanceRepo['fetchAttendanceHistoryPage']>(
    async (filter) => {
      const pageSize = filter.pageSize ?? 20;
      let filtered = [...historyLogs];
      if (filter.subjectId) {
        filtered = filtered.filter((l) => l.subjectId === filter.subjectId);
      }
      if (filter.status) {
        filtered = filtered.filter((l) => l.status === filter.status);
      }
      filtered.sort((a, b) => b.date.localeCompare(a.date));

      const startIndex = filter.cursor
        ? Number((filter.cursor as unknown as { offsetIndex: number }).offsetIndex)
        : 0;
      const items = filtered.slice(startIndex, startIndex + pageSize);
      const hasMore = startIndex + pageSize < filtered.length;
      const nextCursor = hasMore
        ? ({ offsetIndex: startIndex + pageSize } as unknown as QueryDocumentSnapshot<DocumentData>)
        : null;

      return { items, nextCursor, hasMore };
    }
  );

  const repo: AttendanceRepo = {
    subscribeProfile: (_uid, onData) => {
      profileSubs.add(onData);
      onData(profile);
      return () => {
        profileSubs.delete(onData);
      };
    },
    subscribeSubjects: (_uid, onData) => {
      subjectSubs.add(onData);
      onData([...subjects]);
      return () => {
        subjectSubs.delete(onData);
      };
    },
    subscribeTimetable: (_uid, onData) => {
      slotSubs.add(onData);
      onData([...slots]);
      return () => {
        slotSubs.delete(onData);
      };
    },
    subscribeAttendanceLogsByDate: (_uid, dateKey, onData) => {
      if (!logSubs.has(dateKey)) logSubs.set(dateKey, new Set());
      logSubs.get(dateKey)!.add(onData);
      onData([...(logsByDate.get(dateKey) ?? [])]);
      return () => {
        logSubs.get(dateKey)?.delete(onData);
      };
    },
    subscribeSemesterAttendanceLogs: (_uid, _fromDate, onData) => {
      semesterLogSubs.add(onData);
      onData(Array.from(logsByDate.values()).flat());
      return () => {
        semesterLogSubs.delete(onData);
      };
    },
    subscribeSettings: (_uid, onData) => {
      settingsSubs.add(onData);
      onData({ ...settings });
      return () => {
        settingsSubs.delete(onData);
      };
    },
    subscribeSetupDraft: (_uid, onData) => {
      draftSubs.add(onData);
      onData(setupDraft);
      return () => {
        draftSubs.delete(onData);
      };
    },
    saveSetupDraft: vi.fn(async (_uid, nextDraft) => {
      setupDraft = nextDraft;
      emitDraft();
    }),
    clearSetupDraft: vi.fn(async () => {
      setupDraft = null;
      emitDraft();
    }),
    saveOnboardingSetup,
    updateProfile: vi.fn(async (_uid, input) => {
      if (profile) {
        profile = { ...profile, ...input };
        emitProfile();
      }
    }),
    addSubject: vi.fn(async (_uid, input) => {
      const sub: Subject = {
        id: `sub_${subjects.length + 1}`,
        name: input.name,
        code: input.code,
        color: input.color,
        initialAttended: input.initialAttended ?? 0,
        initialTotal: input.initialTotal ?? 0,
        loggedAttended: 0,
        loggedTotal: 0,
      };
      subjects = [...subjects, sub];
      emitSubjects();
      return sub;
    }),
    updateSubject: vi.fn(async () => undefined),
    deleteSubject: vi.fn(async () => 0),
    addTimetableSlot: vi.fn(async (_uid, input) => {
      const slot: TimetableSlot = {
        id: `slot_${slots.length + 1}`,
        subjectId: input.subjectId,
        dayOfWeek: input.dayOfWeek,
        startTime: input.startTime,
        endTime: input.endTime,
        ...(input.room ? { room: input.room } : {}),
        active: input.active ?? true,
      };
      slots = [...slots, slot];
      emitSlots();
      return slot;
    }),
    updateTimetableSlot: vi.fn(async () => undefined),
    deleteTimetableSlot: vi.fn(async () => undefined),
    toggleOrSetAttendance,
    fetchAttendanceHistoryPage,
    saveUserSettings: vi.fn(async (_uid, input) => {
      settings = { ...input };
      emitSettings();
    }),
    resetSemesterData: vi.fn(async () => ({ clearedLogs: 0 })),
    exportAllUserData: vi.fn(async () => ({
      exportedAt: new Date().toISOString(),
      profile,
      subjects,
      timetable: slots,
      attendance: historyLogs,
    })),
    deleteAllUserData: vi.fn(async () => undefined),
  };

  return {
    repo,
    spies: {
      saveOnboardingSetup,
      toggleOrSetAttendance,
      fetchAttendanceHistoryPage,
    },
  };
}

function makeCompleteProfile(overrides: Partial<StudentProfile> = {}): StudentProfile {
  return {
    uid: 'user-1',
    role: 'student',
    displayName: 'Shaurya Bhatia',
    email: 'shaurya@attendx.edu',
    collegeName: 'Bennett University',
    course: 'B.Tech',
    branch: 'Computer Science',
    semesterLabel: 'Semester 1',
    academicSession: '2026-2027',
    collegeCriteriaPercentage: 75,
    targetPercentage: 75,
    workingDays: [1, 2, 3, 4, 5],
    semesterStartDate: '2026-01-05',
    semesterEndDate: '2026-04-20',
    onboardingCompleted: true,
    ...overrides,
  };
}

describe('AttendX UI Acceptance & Flow Suite', () => {
  const storageMap = new Map<string, string>();
  const memoryStorage: Storage = {
    get length() {
      return storageMap.size;
    },
    clear: () => storageMap.clear(),
    getItem: (key: string) => storageMap.get(key) ?? null,
    key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
    removeItem: (key: string) => {
      storageMap.delete(key);
    },
    setItem: (key: string, value: string) => {
      storageMap.set(key, String(value));
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    storageMap.clear();
    __resetPwaInstallForTest();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      writable: true,
      value: memoryStorage,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: memoryStorage,
    });
    document.documentElement.classList.remove('dark');
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('renders AttendX official branding, tagline, attribution, and theme toggle on Auth screen defaulting to Light theme', () => {
    const { repo } = createMockRepo();
    const unconfiguredAuth = makeAuthState({ user: null, configured: false });

    render(<App repo={repo} authHook={() => unconfiguredAuth} />);

    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(screen.getAllByText('AttendX').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Track\. Plan\. Stay Safe\./i).length).toBeGreaterThanOrEqual(1);
    expect(document.body.textContent).toContain('Shaurya Bhatia');
    expect(screen.getByRole('alert')).toHaveTextContent(/Sign-In Unavailable/i);

    // Ensure Sign In / Create Account card follows headline and precedes feature details on mobile
    const heroHeading = screen.getByRole('heading', { name: /Your College Attendance,/i });
    const authHeading = screen.getByRole('heading', { name: /Welcome back/i });
    const detailsText = screen.getByText(/Track Attendance/i);
    expect(
      heroHeading.compareDocumentPosition(authHeading) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      authHeading.compareDocumentPosition(detailsText) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    // Toggle Password visibility
    const pwdInput = screen.getByLabelText(/^Password$/i);
    expect(pwdInput).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: /Show password/i }));
    expect(pwdInput).toHaveAttribute('type', 'text');

    // Toggle Dark Mode from header pill
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('attendx_theme')).toBe('dark');
  });

  it('completes guided Onboarding (Profile -> Subject Count -> Subjects -> Locked Day-by-Day Timetable with Holiday option) and restores into Dashboard', async () => {
    const user = userEvent.setup();
    const { repo, spies } = createMockRepo({ profile: null });

    render(
      <App
        repo={repo}
        authHook={() => makeAuthState()}
        clock={() => new Date(2026, 3, 6, 8, 0, 0)}
      />
    );

    // Step 1: Profile
    expect(screen.getByRole('heading', { name: /Create Your Profile/i })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/College Name/i), 'Bennett University');
    await user.type(screen.getByLabelText(/^Course/i), 'B.Tech');
    await user.type(screen.getByLabelText(/^Branch/i), 'Computer Science');
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    // Step 2A: Subject Count prompt first
    expect(screen.getByRole('heading', { name: /How many subjects do you have/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '1', exact: true }));
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    // Step 2B: Subject Names for chosen count (1)
    expect(screen.getByText(/Your Semester Subjects \(1\)/i)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Subject Name/i), 'Data Structures');
    await user.type(screen.getByLabelText(/Code \(Optional\)/i), 'CS201');
    const att = screen.getByLabelText(/Attended so far/i);
    const tot = screen.getByLabelText(/Classes held so far/i);
    await user.clear(att);
    await user.type(att, '39');
    await user.clear(tot);
    await user.type(tot, '50');
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    // Step 2C: Day-by-Day Locked Tabs (Mon -> Sun) with Holiday toggle
    expect(screen.getByRole('heading', { name: /Monday Schedule/i })).toBeInTheDocument();
    const dayStepper = screen.getByTestId('guided-day-stepper');
    expect(within(dayStepper).getByRole('button', { name: /Tuesday/i })).toBeDisabled();

    await user.type(screen.getByLabelText(/^Room$/i), 'B-201');
    await user.click(screen.getByRole('button', { name: /Next: Tue/i }));

    expect(screen.getByRole('heading', { name: /Tuesday Schedule/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Copy Mon Classes/i }));
    await user.click(screen.getByRole('button', { name: /Next: Wed/i }));

    // Wednesday marked as Holiday directly
    expect(screen.getByRole('heading', { name: /Wednesday Schedule/i })).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: /Holiday — No classes on Wednesday/i }));
    await user.click(screen.getByRole('button', { name: /Next: Thu/i }));

    await user.click(screen.getByRole('button', { name: /Next: Fri/i }));
    await user.click(screen.getByRole('button', { name: /Next: Sat/i }));
    // Sat & Sun pre-marked as Holiday from Mon-Fri profile
    await user.click(screen.getByRole('button', { name: /Next: Sun/i }));
    await user.click(screen.getByRole('button', { name: /Launch AttendX/i }));

    await waitFor(() => {
      expect(spies.saveOnboardingSetup).toHaveBeenCalledTimes(1);
    });

    expect(await screen.findByText('Overall Attendance')).toBeInTheDocument();
    expect(screen.getByTestId('overall-percentage')).toHaveTextContent('78%');
  });

  it('supports optimistic 1-tap attendance marking, rollback on failure, Undo, and Subject Details modal', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 10, 30, 0);
    const subjects: Subject[] = [
      {
        id: 'sub-1',
        name: 'Data Structures',
        code: 'CS201',
        color: '#D7193F',
        initialAttended: 14,
        initialTotal: 20, // 70%
        loggedAttended: 0,
        loggedTotal: 0,
      },
    ];
    const slots: TimetableSlot[] = [
      {
        id: 'slot-1',
        subjectId: 'sub-1',
        dayOfWeek: 1,
        startTime: '10:40',
        endTime: '11:40',
        room: 'B-201',
        active: true,
      },
    ];

    const { repo, spies } = createMockRepo({
      profile: makeCompleteProfile(),
      subjects,
      slots,
    });

    let resolvePending!: () => void;
    spies.toggleOrSetAttendance.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePending = () =>
            resolve({
              logId: '2026-04-06__slot-1',
              date: '2026-04-06',
              slotId: 'slot-1',
              subjectId: 'sub-1',
              prevStatus: null,
              nextStatus: 'attended',
              deltaAttended: 1,
              deltaTotal: 1,
            });
        })
    );

    render(
      <App
        repo={repo}
        authHook={() => makeAuthState()}
        clock={() => fixedMonday}
      />
    );

    expect(screen.getByTestId('overall-percentage')).toHaveTextContent('70%');
    expect(screen.getAllByText(/in 10 mins/i).length).toBeGreaterThanOrEqual(1);

    const presentBtn = screen.getByRole('button', {
      name: /Mark Data Structures attended/i,
    });
    await user.click(presentBtn);

    // Optimistic update before promise resolves: 15/21 = 71.4% -> 71%
    expect(screen.getByTestId('overall-percentage')).toHaveTextContent('71%');
    await act(async () => {
      resolvePending();
    });

    // Undo button restores previous state
    const undoBtn = screen.getByRole('button', { name: /^Undo$/i });
    await waitFor(() => expect(undoBtn).toBeEnabled());
    await user.click(undoBtn);
    await waitFor(() => {
      expect(screen.getByTestId('overall-percentage')).toHaveTextContent('70%');
    });

    // Click Subject Card -> opens Subject Details modal
    await user.click(screen.getByTestId('subject-card-sub-1'));
    const modal = await screen.findByRole('dialog', {
      name: /Subject Details for Data Structures/i,
    });
    expect(within(modal).getByText(/Recovery Plan/i)).toBeInTheDocument();
    expect(within(modal).getByText(/Projected:/i)).toBeInTheDocument();
  });

  it('simulates Bunk Calculator scenarios in Analytics, paginates History, and switches Themes in Settings', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 9, 30, 0);
    const subjects: Subject[] = [
      {
        id: 'sub-ds',
        name: 'Data Structures',
        code: 'CS201',
        color: '#D7193F',
        initialAttended: 39,
        initialTotal: 50,
        loggedAttended: 0,
        loggedTotal: 0,
      },
    ];
    const historyLogs: AttendanceRecord[] = Array.from({ length: 24 }, (_, i) => {
      const day = String(24 - i).padStart(2, '0');
      return {
        id: `2026-03-${day}__slot-1`,
        subjectId: 'sub-ds',
        subjectName: 'Data Structures',
        slotId: 'slot-1',
        date: `2026-03-${day}`,
        startTime: '09:00',
        endTime: '10:00',
        status: i % 4 === 0 ? 'absent' : 'attended',
      };
    });

    const mockCheckHealth = vi.fn(
      async (): Promise<DetailedHealthCheckResult> => ({
        ok: true,
        service: 'attendx',
        version: '1.0.0',
        firestoreReachable: true,
        authReady: true,
        firebaseConfigured: true,
        emulatorMode: false,
        staticHealthOk: true,
        latencyMs: 14,
        timestamp: '2026-04-06T09:30:00.000Z',
        detail: 'Connected (14ms)',
      })
    );

    const { repo } = createMockRepo({
      profile: makeCompleteProfile(),
      subjects,
      slots: [
        { id: 'slot-1', subjectId: 'sub-ds', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', active: true },
      ],
      historyLogs,
    });

    render(
      <App
        repo={repo}
        authHook={() => makeAuthState()}
        clock={() => fixedMonday}
        checkHealth={mockCheckHealth}
      />
    );

    // 1. Navigate to Analytics & test Bunk Calculator presets
    const nav = screen.getByRole('navigation', { name: /Primary navigation/i });
    await user.click(within(nav).getByRole('button', { name: /Analytics/i }));

    expect(await screen.findByText(/Bunk Calculator/i, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: /Safe Bunk Class Counter/i })
    ).not.toBeInTheDocument();
    const weeklyChartHeading = screen.getByRole('heading', { name: /Weekly Attendance/i });
    const analyticsSimRegion = screen.getByRole('region', { name: /Bunk Calculator/i });
    expect(
      weeklyChartHeading.compareDocumentPosition(analyticsSimRegion) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.getByTestId('bunk-calc-after-pct')).toHaveTextContent('76.5%'); // Miss 1: 39/51

    expect(screen.getByTestId('bunk-calc-presets').className).toContain('grid-cols-4');
    expect(screen.queryByRole('button', { name: /Miss 5/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Miss 2 classes/i }));
    expect(screen.getByTestId('bunk-calc-after-pct')).toHaveTextContent('75.0%'); // 39/52

    await user.click(screen.getByRole('button', { name: /Attend Next 5/i }));
    expect(screen.getByTestId('bunk-calc-after-pct')).toHaveTextContent('80.0%'); // 44/55

    // 2. Open Full History Modal & paginate
    await user.click(screen.getByRole('button', { name: /View Full History/i }));
    expect(
      await screen.findByRole('dialog', { name: /Attendance History/i }, { timeout: 4000 })
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByTestId(/^history-row-/)).toHaveLength(20);
    });
    await user.click(screen.getByRole('button', { name: /Load more/i }));
    await waitFor(() => {
      expect(screen.getAllByTestId(/^history-row-/)).toHaveLength(24);
    });
    await user.click(screen.getByRole('button', { name: /Close attendance history/i }));

    // 3. Settings -> Theme, About AttendX, Diagnostics
    await user.click(within(nav).getByRole('button', { name: /Settings/i }));
    expect(await screen.findByText(/Appearance/i)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await user.click(screen.getByRole('button', { name: /About AttendX/i }));
    const about = await screen.findByRole('dialog', { name: /About AttendX/i });
    expect(within(about).getByText(/Track\. Plan\. Stay Safe\./i)).toBeInTheDocument();
    expect(within(about).getByText(/Shaurya Bhatia/i)).toBeInTheDocument();
    await user.click(within(about).getByRole('button', { name: /Done/i }));

    // Student accounts must not see admin-only status or test triggers
    expect(screen.queryByText(/App Status/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send Test Reminder/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Active queue/i)).not.toBeInTheDocument();
    expect(mockCheckHealth).not.toHaveBeenCalled();
  }, 25000);

  it('reveals admin-only App Status and debug controls exclusively to admins', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 9, 30, 0);
    const mockCheckHealth = vi.fn(
      async (): Promise<DetailedHealthCheckResult> => ({
        ok: true,
        service: 'attendx',
        version: '1.0.0',
        firestoreReachable: true,
        authReady: true,
        firebaseConfigured: true,
        emulatorMode: false,
        staticHealthOk: true,
        latencyMs: 14,
        timestamp: '2026-04-06T09:30:00.000Z',
        detail: 'Connected (14ms)',
      })
    );

    const { repo } = createMockRepo({
      profile: makeCompleteProfile({ role: 'admin' }),
      subjects: [],
      slots: [],
    });

    render(
      <App
        repo={repo}
        authHook={() => makeAuthState({ isAdmin: true })}
        clock={() => fixedMonday}
        checkHealth={mockCheckHealth}
      />
    );

    const nav = screen.getByRole('navigation', { name: /Primary navigation/i });
    await user.click(within(nav).getByRole('button', { name: /Settings/i }));

    expect(await screen.findByText(/App Status/i)).toBeInTheDocument();
    expect(screen.getByText(/Admin Only/i)).toBeInTheDocument();
    expect(await screen.findByText(/Connected \(14ms\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send Test Reminder/i })).toBeInTheDocument();
    expect(screen.getByText(/Active queue/i)).toBeInTheDocument();
    expect(mockCheckHealth).toHaveBeenCalledTimes(1);
  });

  it('rolls back optimistic attendance change and shows error toast when Firebase write fails, and renders Timetable Next/Current badges', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 9, 30, 0); // Mon 09:30 (during 09-10 slot)
    const subjects: Subject[] = [
      {
        id: 'sub-1',
        name: 'Mathematics',
        code: 'MA101',
        color: '#D7193F',
        initialAttended: 10,
        initialTotal: 12,
        loggedAttended: 0,
        loggedTotal: 0,
      },
    ];
    const slots: TimetableSlot[] = [
      {
        id: 'slot-live',
        subjectId: 'sub-1',
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:00',
        room: 'A-101',
        faculty: 'Dr. Mehta',
        active: true,
      },
      {
        id: 'slot-next',
        subjectId: 'sub-1',
        dayOfWeek: 1,
        startTime: '10:30',
        endTime: '11:30',
        room: 'A-102',
        active: true,
      },
    ];

    const { repo, spies } = createMockRepo({
      profile: makeCompleteProfile(),
      subjects,
      slots,
    });
    spies.toggleOrSetAttendance.mockRejectedValueOnce(new Error('Offline write rejected'));

    render(
      <App
        repo={repo}
        authHook={() => makeAuthState()}
        clock={() => fixedMonday}
      />
    );

    expect(screen.getByTestId('overall-percentage')).toHaveTextContent('83%'); // 10/12
    const presentBtn = screen.getAllByRole('button', { name: /Mark Mathematics attended/i })[0];
    await user.click(presentBtn);

    await waitFor(() => {
      expect(screen.getByText(/Offline write rejected/i)).toBeInTheDocument();
    });
    expect(screen.getByTestId('overall-percentage')).toHaveTextContent('83%');

    // Navigate to Timetable tab and verify Current Class & Next badges + faculty display
    const nav = screen.getByRole('navigation', { name: /Primary navigation/i });
    await user.click(within(nav).getByRole('button', { name: /Timetable/i }));

    expect(await screen.findByText(/Current Class/i, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/Next • in 1h/i)).toBeInTheDocument();
    expect(screen.getByText(/Dr\. Mehta/i)).toBeInTheDocument();
  });

  it('supports Mark All Present and subject safety filter on Dashboard', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 9, 30, 0);
    const subjects: Subject[] = [
      {
        id: 'sub-safe',
        name: 'Operating Systems',
        code: 'CS301',
        color: '#0D9488',
        initialAttended: 18,
        initialTotal: 20, // 90%
        loggedAttended: 0,
        loggedTotal: 0,
      },
      {
        id: 'sub-risk',
        name: 'Algorithms',
        code: 'CS302',
        color: '#D7193F',
        initialAttended: 5,
        initialTotal: 10, // 50%
        loggedAttended: 0,
        loggedTotal: 0,
      },
    ];
    const slots: TimetableSlot[] = [
      {
        id: 'slot-1',
        subjectId: 'sub-safe',
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:00',
        active: true,
      },
      {
        id: 'slot-2',
        subjectId: 'sub-risk',
        dayOfWeek: 1,
        startTime: '10:00',
        endTime: '11:00',
        active: true,
      },
    ];

    const { repo } = createMockRepo({
      profile: makeCompleteProfile(),
      subjects,
      slots,
    });

    render(<App repo={repo} authHook={() => makeAuthState()} clock={() => fixedMonday} />);

    // Filter subject cards by At Risk
    await user.click(screen.getByRole('button', { name: /At Risk \(1\)/i }));
    expect(screen.getByTestId('subject-card-sub-risk')).toBeInTheDocument();
    expect(screen.queryByTestId('subject-card-sub-safe')).not.toBeInTheDocument();

    // Mark All Present marks both slots
    await user.click(screen.getByRole('button', { name: /Mark All Present/i }));
    await waitFor(() => {
      expect(screen.getByText('2/2 marked')).toBeInTheDocument();
    });
  });

  it('opens AttendX AI Assistant with Helvetica Neue container, queries Firestore via exportAllUserData, and closes via Escape', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 9, 30, 0);
    const subjects: Subject[] = [
      {
        id: 'sub-ds',
        name: 'Data Structures',
        code: 'CS201',
        faculty: 'Dr. Mehta',
        color: '#D7193F',
        initialAttended: 16,
        initialTotal: 20, // 80.0%, 1 safe bunk
        loggedAttended: 0,
        loggedTotal: 0,
      },
    ];
    const slots: TimetableSlot[] = [
      {
        id: 'slot-ds-mon',
        subjectId: 'sub-ds',
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:00',
        room: 'B-201',
        faculty: 'Dr. Mehta',
        active: true,
      },
    ];
    const historyLogs: AttendanceRecord[] = [
      {
        id: '2026-04-03__slot-ds-mon',
        subjectId: 'sub-ds',
        subjectName: 'Data Structures',
        slotId: 'slot-ds-mon',
        date: '2026-04-03',
        startTime: '09:00',
        endTime: '10:00',
        status: 'attended',
      },
    ];

    const { repo } = createMockRepo({
      profile: makeCompleteProfile(),
      subjects,
      slots,
      historyLogs,
    });

    render(<App repo={repo} authHook={() => makeAuthState()} clock={() => fixedMonday} />);

    // Open chatbot via cute floating right-side AI companion button and verify visible text input
    await user.click(screen.getByRole('button', { name: /Ask AttendX AI/i }));

    const dialog = await screen.findByRole('dialog', { name: /AttendX AI Assistant/i });
    expect(dialog).toHaveClass('attendx-chatbot');
    expect(await within(dialog).findByTestId('chat-msg-assistant')).toBeInTheDocument();
    expect(repo.exportAllUserData).toHaveBeenCalledWith('user-1');

    // Ask a question and verify live DB fetch + calculated answer
    const input = within(dialog).getByLabelText(/Ask AttendX AI/i);
    expect(input).toBeVisible();
    await user.type(input, 'How many classes can I bunk in Data Structures?');
    await user.click(within(dialog).getByRole('button', { name: /Send message/i }));

    await waitFor(() => {
      const botMessages = within(dialog).getAllByTestId('chat-msg-assistant');
      expect(botMessages.length).toBe(2);
      expect(botMessages[1]).toHaveTextContent(/80\.0%/);
      expect(botMessages[1]).toHaveTextContent(/Safe Bunks/i);
    });
    expect(repo.exportAllUserData).toHaveBeenCalledTimes(2);

    // Close via Escape
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /AttendX AI Assistant/i })).not.toBeInTheDocument();
    });
  });

  it('supports 1-tap Onboarding presets, Smart Timetable Import, and Multi-Day slot creation in TimetableView', async () => {
    const user = userEvent.setup();
    const { repo, spies } = createMockRepo({ profile: null });

    render(
      <App
        repo={repo}
        authHook={() => makeAuthState()}
        clock={() => new Date(2026, 3, 6, 8, 0, 0)}
      />
    );

    // Step 1: 1-tap presets instead of typing Course/Branch manually
    await user.type(screen.getByLabelText(/College Name/i), 'Bennett University');
    await user.click(screen.getByRole('button', { name: 'B.Tech' }));
    await user.click(screen.getByRole('button', { name: 'Computer Science' }));
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    // Step 2: Upload Timetable Photo / Quick Text Import modal from Subject Count tab
    await user.click(screen.getByRole('button', { name: /Upload Timetable Photo/i }));
    const importDialog = await screen.findByRole('dialog', { name: /Import Timetable with AI/i });
    await user.click(within(importDialog).getByRole('button', { name: /Text \/ Share Code/i }));
    const textArea = within(importDialog).getByLabelText(/Paste schedule lines/i);
    await user.type(textArea, 'Mon, Wed 09:00-10:00 Algorithms (A-204)');
    await user.click(within(importDialog).getByRole('button', { name: /Extract Classes/i }));
    await user.click(within(importDialog).getByRole('button', { name: /Fill Subjects & Timetable/i }));

    // Auto-advanced to Day-by-Day review with Algorithms populated on Mon
    expect(await screen.findByDisplayValue('A-204')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Next: Tue/i }));
    await user.click(screen.getByRole('button', { name: /Next: Wed/i }));
    await user.click(screen.getByRole('button', { name: /Next: Thu/i }));
    await user.click(screen.getByRole('button', { name: /Next: Fri/i }));
    await user.click(screen.getByRole('button', { name: /Next: Sat/i }));
    await user.click(screen.getByRole('button', { name: /Next: Sun/i }));
    await user.click(screen.getByRole('button', { name: /Launch AttendX/i }));
    await waitFor(() => {
      expect(spies.saveOnboardingSetup).toHaveBeenCalledTimes(1);
    });

    // Open Timetable tab and add a multi-day slot (Mon + Fri in 1 save)
    const nav = await screen.findByRole('navigation', { name: /Primary navigation/i });
    await user.click(within(nav).getByRole('button', { name: /Timetable/i }));
    await user.click(await screen.findByRole('button', { name: /Add Slot/i }));

    const slotDialog = await screen.findByRole('dialog', { name: /Add Class Slot/i });
    await user.click(within(slotDialog).getByRole('button', { name: 'Fri' }));
    await user.click(within(slotDialog).getByRole('button', { name: '10–11 AM' }));
    await user.type(within(slotDialog).getByLabelText(/Classroom/i), 'C-301');
    await user.click(within(slotDialog).getByRole('button', { name: /Save Slot/i }));

    await waitFor(() => {
      expect(repo.addTimetableSlot).toHaveBeenCalledTimes(2);
    });
  });

  it('supports one-tap class tick mark on Dashboard and direct X-out-of-Y Safe Bunk check and save in Safe Bunk tab', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 9, 30, 0);
    const subjects: Subject[] = [
      {
        id: 'sub-phy',
        name: 'Physics',
        code: 'PH101',
        color: '#D7193F',
        initialAttended: 0,
        initialTotal: 0,
        loggedAttended: 0,
        loggedTotal: 0,
      },
    ];
    const slots: TimetableSlot[] = [
      {
        id: 'slot-phy',
        subjectId: 'sub-phy',
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:00',
        active: true,
      },
    ];

    const { repo } = createMockRepo({
      profile: makeCompleteProfile(),
      subjects,
      slots,
    });

    render(<App repo={repo} authHook={() => makeAuthState()} clock={() => fixedMonday} />);

    // 1. Verify "Hi, <firstName>" in top banner without truncate clipping, no date/time clutter in banner, and bare Day/Date row on Dashboard
    const topBanner = screen.getByRole('banner');
    const mobileGreetingHeading = within(topBanner).getByRole('heading', { name: 'Hi, Shaurya' });
    expect(mobileGreetingHeading).toBeInTheDocument();
    expect(mobileGreetingHeading).not.toHaveClass('truncate');
    expect(mobileGreetingHeading).toHaveClass('whitespace-nowrap');
    expect(mobileGreetingHeading.className).toContain('text-[18px]');
    expect(within(topBanner).queryByText(/2026|09:30|AM|PM/i)).not.toBeInTheDocument();
    const dateRow = screen.getByTestId('dashboard-date-row');
    expect(dateRow).toHaveTextContent(/Mon/i);
    expect(dateRow.textContent).not.toMatch(/Good Morning|09:30|Target/i);

    await user.click(screen.getByRole('button', { name: /Mark Physics attended/i }));
    await waitFor(() => {
      expect(screen.getByTestId('overall-percentage')).toHaveTextContent('100%');
    });

    // 2. Verify Safe Bunk sits right after Home/Dashboard, then switch to Safe Bunk tab
    const nav = screen.getByRole('navigation', { name: /Primary navigation/i });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((btn) => btn.textContent?.trim())
    ).toEqual(['Dashboard', 'Safe Bunk', 'Timetable', 'Analytics', 'Settings']);
    const mobileNav = screen.getByRole('navigation', { name: /Mobile navigation/i });
    expect(
      within(mobileNav)
        .getAllByRole('button')
        .map((btn) => btn.textContent?.trim())
    ).toEqual(['Home', 'Safe Bunk', 'Timetable', 'Analytics']);

    // Open top-right Avatar menu -> verify 8 character avatars (4 boys, 4 girls), no visible SB or character names -> open Settings
    const avatarTrigger = screen.getByRole('button', {
      name: /Account and avatar menu for Shaurya Bhatia/i,
    });
    expect(within(avatarTrigger).queryByText('SB')).not.toBeInTheDocument();
    await user.click(avatarTrigger);

    const avatarMenu = await screen.findByRole('menu', {
      name: /Profile avatar and settings menu/i,
    });
    const avatarGroup = within(avatarMenu).getByRole('group', {
      name: /Avatar style options/i,
    });
    expect(within(avatarGroup).getAllByRole('button')).toHaveLength(8);
    expect(avatarGroup.textContent?.trim()).toBe('');

    await user.click(within(avatarGroup).getByRole('button', { name: 'Girl avatar 1' }));
    expect(localStorage.getItem('attendx_avatar_style_user-1')).toBe('girl-1');
    await waitFor(() => {
      expect(repo.updateProfile).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ avatarStyle: 'girl-1' })
      );
    });

    const targetAvatarColor = AVATAR_COLORS[4];
    await user.click(
      within(avatarMenu).getByRole('button', {
        name: new RegExp(`Avatar color ${targetAvatarColor}`, 'i'),
      })
    );
    await waitFor(() => {
      expect(repo.updateProfile).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ avatarColor: targetAvatarColor })
      );
    });

    await user.click(within(avatarMenu).getByRole('menuitem', { name: /Settings/i }));
    expect(await screen.findByText(/Appearance/i)).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /Safe Bunk/i }));

    await user.selectOptions(await screen.findByLabelText(/Scope/i), 'sub-phy');
    const counterRegion = screen.getByRole('region', { name: /Safe Bunk Class Counter/i });
    const simulatorRegion = screen.getByRole('region', { name: /Bunk Calculator/i });
    expect(
      counterRegion.compareDocumentPosition(simulatorRegion) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    const attendedInput = screen.getByLabelText(/Classes Taken \(Attended\)/i);
    const totalInput = screen.getByLabelText(/Out of Total Conducted/i);

    await user.clear(attendedInput);
    await user.type(attendedInput, '18');
    await user.clear(totalInput);
    await user.type(totalInput, '20');

    expect(screen.getByTestId('bunk-calc-custom-summary')).toHaveTextContent('90.0%');
    expect(screen.getByTestId('bunk-calc-safe-leaves')).toHaveTextContent('4 safe bunks left');

    // 3. Save entered count directly to Physics (1 logged attended -> 17 initialAttended, 19 initialTotal)
    await user.click(screen.getByRole('button', { name: /Save to Physics/i }));
    await waitFor(() => {
      expect(repo.updateSubject).toHaveBeenCalledWith(
        'user-1',
        'sub-phy',
        expect.objectContaining({
          initialAttended: 17,
          initialTotal: 19,
        })
      );
    });
  });

  it('supports Express Onboarding, Dont Miss Today alert, Extra Class logging, Subject +1 adjust, Batchmate Share & Holiday Planner, and AI confirm actions', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 9, 30, 0);

    // 1. Require Profile + Subject Count + Subject Names first before "Do it later" appears on Timetable
    const expressMock = createMockRepo({ profile: null });
    const { unmount } = render(
      <App repo={expressMock.repo} authHook={() => makeAuthState()} clock={() => fixedMonday} />
    );
    expect(screen.queryByRole('button', { name: /Go to App|Do it later/i })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/College Name/i), 'Bennett University');
    await user.type(screen.getByLabelText(/^Course/i), 'B.Tech');
    await user.type(screen.getByLabelText(/^Branch/i), 'Computer Science');
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    expect(screen.queryByRole('button', { name: /Do it later/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '1', exact: true }));
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    expect(screen.queryByRole('button', { name: /Do it later/i })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/Subject Name/i), 'Algorithms');
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    await user.click(await screen.findByRole('button', { name: /Do it later/i }));
    await waitFor(() => {
      expect(expressMock.spies.saveOnboardingSetup).toHaveBeenCalledWith(
        expect.objectContaining({
          subjects: [],
          profile: expect.objectContaining({ collegeName: 'Bennett University' }),
        })
      );
    });
    unmount();

    // 2. Dashboard: Dont Miss Today alert, +1 Present in Subject Details, + Extra Class
    const subjects: Subject[] = [
      {
        id: 'sub-os',
        name: 'Operating Systems',
        code: 'CS301',
        color: '#D7193F',
        initialAttended: 6,
        initialTotal: 10, // 60% (< 75%)
        loggedAttended: 0,
        loggedTotal: 0,
      },
    ];
    const slots: TimetableSlot[] = [
      {
        id: 'slot-os-mon',
        subjectId: 'sub-os',
        dayOfWeek: 1,
        startTime: '10:30',
        endTime: '11:30',
        active: true,
      },
    ];
    const { repo } = createMockRepo({
      profile: makeCompleteProfile(),
      subjects,
      slots,
    });

    render(<App repo={repo} authHook={() => makeAuthState()} clock={() => fixedMonday} />);

    // Smart alert highlights OS at 60%
    expect(screen.getByTestId('dont-miss-today-alert')).toHaveTextContent(/Operating Systems \(60%/i);

    // Quick +1 Present inside Subject Details modal
    await user.click(screen.getByTestId('subject-card-sub-os'));
    const subModal = await screen.findByRole('dialog', {
      name: /Subject Details for Operating Systems/i,
    });
    await user.click(within(subModal).getByRole('button', { name: /1 Present/i }));
    await waitFor(() => {
      expect(repo.updateSubject).toHaveBeenCalledWith(
        'user-1',
        'sub-os',
        expect.objectContaining({ initialAttended: 7, initialTotal: 11 })
      );
    });
    await user.click(within(subModal).getByRole('button', { name: /Close subject details/i }));

    // Log + Extra Class on Dashboard
    await user.click(screen.getByRole('button', { name: /Extra Class/i }));
    const extraDialog = await screen.findByRole('dialog', { name: /Log Extra Class/i });
    await user.type(within(extraDialog).getByLabelText(/Room/i), 'Lab-4');
    await user.click(within(extraDialog).getByRole('button', { name: /Save Extra Class/i }));
    expect(await screen.findByText('Extra')).toBeInTheDocument();

    // 3. Timetable Share Code, top-right Scan Photo placement, 7-day non-overflowing day tabs, & Planned Holiday range
    const nav = screen.getByRole('navigation', { name: /Primary navigation/i });
    await user.click(within(nav).getByRole('button', { name: /Timetable/i }));

    const headerRow = await screen.findByTestId('timetable-header-row');
    expect(within(headerRow).getByRole('heading', { name: /Weekly Timetable/i })).toBeInTheDocument();
    expect(within(headerRow).getByRole('button', { name: /Scan Photo \(AI\)/i })).toBeInTheDocument();

    const dayTabs = await screen.findByTestId('timetable-day-tabs');
    expect(dayTabs).toHaveClass('grid-cols-7');
    expect(dayTabs).not.toHaveClass('overflow-x-auto');
    expect(within(dayTabs).getAllByRole('button')).toHaveLength(7);

    await user.click(await screen.findByRole('button', { name: /^Share$/i }));
    const shareDialog = await screen.findByRole('dialog', {
      name: /Share Timetable with Classmates/i,
    });
    expect(
      (within(shareDialog).getByLabelText(/Timetable share code/i) as HTMLTextAreaElement).value
    ).toMatch(/^ATTENDX-TT:/);
    await user.click(within(shareDialog).getByRole('button', { name: /^Close$/i }));

    await user.click(screen.getByRole('button', { name: /Plan Holiday/i }));
    const holidayDialog = await screen.findByRole('dialog', {
      name: /Plan College Holiday or Break/i,
    });
    expect(within(holidayDialog).getByText(/scheduled class\(es\) in this range/i)).toBeInTheDocument();
    await user.click(within(holidayDialog).getByRole('button', { name: /Cancel/i }));

    // 4. AI Chatbot Actionable Command confirmation via Floating AI Companion Orb (top header AI button removed)
    const headerBanner = screen.getByRole('banner');
    expect(within(headerBanner).queryByRole('button', { name: /Ask AI/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Ask AttendX AI/i }));
    const chatDialog = await screen.findByRole('dialog', { name: /AttendX AI Assistant/i });
    await user.type(
      within(chatDialog).getByLabelText(/Ask AttendX AI/i),
      'Add subject Computer Graphics (CS402)'
    );
    await user.click(within(chatDialog).getByRole('button', { name: /Send message/i }));

    const confirmBtn = await within(chatDialog).findByRole('button', {
      name: /Confirm: Add "Computer Graphics"/i,
    });
    await user.click(confirmBtn);
    await waitFor(() => {
      expect(repo.addSubject).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ name: 'Computer Graphics', code: 'CS402' })
      );
    });
  });

  it('supports top-bar Download PWA shortcut button with native prompt and manual fallback guide', async () => {
    const user = userEvent.setup();
    const { repo } = createMockRepo();
    const signedOutAuth = makeAuthState({ user: null, configured: true });

    const { unmount } = render(<App repo={repo} authHook={() => signedOutAuth} />);

    // Direct-action install modal when beforeinstallprompt has not fired (no tutorial text)
    const authDownloadBtn = screen.getByRole('button', { name: /^Download$/i });
    expect(authDownloadBtn).toBeInTheDocument();
    expect(authDownloadBtn.textContent).not.toMatch(/Apple/i);

    await user.click(authDownloadBtn);
    const installDialog = await screen.findByRole('dialog', { name: /Install AttendX/i });
    expect(installDialog.textContent).not.toMatch(/Tap your browser/i);
    await user.click(within(installDialog).getByRole('button', { name: /Install Shortcut/i }));
    expect(screen.queryByRole('dialog', { name: /Install AttendX/i })).not.toBeInTheDocument();

    unmount();

    // Signed-in top bar triggers captured beforeinstallprompt and hides button after accept
    const { repo: authedRepo } = createMockRepo({
      profile: makeCompleteProfile(),
      subjects: [
        {
          id: 'sub-math',
          name: 'Mathematics',
          code: 'MA101',
          color: '#D7193F',
          initialAttended: 8,
          initialTotal: 10,
          loggedAttended: 0,
          loggedTotal: 0,
        },
      ],
      slots: [],
    });

    const promptSpy = vi.fn(async () => undefined);
    const installEvent = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
      platforms: string[];
    };
    installEvent.platforms = ['web'];
    installEvent.prompt = promptSpy;
    installEvent.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });

    render(<App repo={authedRepo} authHook={() => makeAuthState()} />);
    act(() => {
      window.dispatchEvent(installEvent);
    });

    const appDownloadBtn = await screen.findByRole('button', { name: /^Download$/i });
    expect(within(screen.getByRole('banner')).getByRole('button', { name: /^Download$/i })).toBe(
      appDownloadBtn
    );
    expect(appDownloadBtn.textContent).toBe('Download');
    expect(within(appDownloadBtn).getByText('Download')).not.toHaveClass('hidden');
    await user.click(appDownloadBtn);

    await waitFor(() => {
      expect(promptSpy).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name: /^Download$/i })).not.toBeInTheDocument();
    });
  });

  it('assigns semantic progress bar fills across empty, safe, warning, and critical thresholds', () => {
    expect(getAttendanceBarFill(false, null, 75)).toBe('var(--border-strong)');
    expect(getAttendanceBarFill(true, 75, 75)).toContain('var(--status-safe)');
    expect(getAttendanceBarFill(true, 70, 75)).toBe('var(--status-warn)');
    expect(getAttendanceBarFill(true, 60, 75)).toContain('var(--status-risk)');
    expect(getAttendanceBarFill(true, 60, 75, '180deg')).toContain('180deg');
  });

  it('supports per-subject custom attendance targets and Catch Up Past Days bulk fill', async () => {
    const user = userEvent.setup();
    // Wednesday April 8, 2026 -> Catch Up defaults to Apr 5..Apr 7 (Mon Apr 6 & Tue Apr 7 are working days)
    const fixedWednesday = new Date(2026, 3, 8, 10, 0, 0);
    const { repo, spies } = createMockRepo({
      profile: makeCompleteProfile(),
      subjects: [
        {
          id: 'sub-lab',
          name: 'Physics Lab',
          code: 'PH102',
          color: '#0F766E',
          targetPercentage: 85,
          initialAttended: 8,
          initialTotal: 10, // 80%: meets 75% global, needs 4 classes for 85% custom goal
          loggedAttended: 0,
          loggedTotal: 0,
        },
      ],
      slots: [
        {
          id: 'slot-mon',
          subjectId: 'sub-lab',
          dayOfWeek: 1,
          startTime: '09:00',
          endTime: '10:00',
          active: true,
        },
        {
          id: 'slot-tue',
          subjectId: 'sub-lab',
          dayOfWeek: 2,
          startTime: '11:00',
          endTime: '12:00',
          active: true,
        },
      ],
    });

    render(<App repo={repo} authHook={() => makeAuthState()} clock={() => fixedWednesday} />);

    // Custom target badge & recovery math (8/10 vs 85% => need 4 classes)
    const labCard = screen.getByTestId('subject-card-sub-lab');
    expect(within(labCard).getByText(/Goal 85%/i)).toBeInTheDocument();
    expect(within(labCard).getByText(/Need 4 classes/i)).toBeInTheDocument();

    // Open Catch Up Past Days -> preview shows Mon Apr 6 + Tue Apr 7 = 2 classes -> Apply Present
    await user.click(screen.getByRole('button', { name: /Catch Up/i }));
    const catchUpDialog = await screen.findByRole('dialog', { name: /Catch Up Past Days/i });
    expect(
      within(catchUpDialog).getByText(/2 class\(es\) will be updated in this range/i)
    ).toBeInTheDocument();

    await user.click(within(catchUpDialog).getByRole('button', { name: /Apply to Days/i }));
    await waitFor(() => {
      expect(spies.toggleOrSetAttendance).toHaveBeenCalledTimes(2);
    });
    expect(spies.toggleOrSetAttendance).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-04-06', slot: expect.objectContaining({ id: 'slot-mon' }), action: 'attended' })
    );
    expect(spies.toggleOrSetAttendance).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-04-07', slot: expect.objectContaining({ id: 'slot-tue' }), action: 'attended' })
    );
  });

  it('supports deferred Timetable setup inside Timetable tab, saves Do-It-Later progress silently without exposing incomplete subjects, and unlocks once all 7 days finish', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 9, 30, 0);
    const { repo, spies } = createMockRepo({ profile: null });

    render(<App repo={repo} authHook={() => makeAuthState()} clock={() => fixedMonday} />);

    // Complete Profile -> Subject Count -> Subject Names before "Do it later" is offered
    await user.type(screen.getByLabelText(/College Name/i), 'Bennett University');
    await user.type(screen.getByLabelText(/^Course/i), 'B.Tech');
    await user.type(screen.getByLabelText(/^Branch/i), 'Computer Science');
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    expect(await screen.findByRole('heading', { name: /How many subjects do you have/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Do it later/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '2', exact: true }));
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    expect(screen.getByText(/Your Semester Subjects \(2\)/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Do it later/i })).not.toBeInTheDocument();
    const nameInputs = screen.getAllByLabelText(/Subject Name/i);
    await user.type(nameInputs[0], 'Physics');
    await user.type(nameInputs[1], 'Chemistry');
    await user.click(screen.getByRole('button', { name: /^Continue$/i }));

    // Save mid-way after entering subject names using "Do it later" on Monday Schedule
    expect(screen.getByRole('heading', { name: /Monday Schedule/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Do it later/i }));
    await waitFor(() => {
      expect(repo.saveSetupDraft).toHaveBeenCalled();
    });

    // Incomplete draft must stay hidden on Home Dashboard ("Timetable setup in progress", 0/0, no Physics card)
    expect(await screen.findByText(/Timetable setup in progress/i)).toBeInTheDocument();
    expect(screen.queryByTestId('subject-card-sub_1')).not.toBeInTheDocument();
    expect(screen.queryByText('Physics')).not.toBeInTheDocument();

    // Open Timetable tab -> resumes directly on Monday Schedule with Physics & Chemistry preserved!
    const nav = screen.getByRole('navigation', { name: /Primary navigation/i });
    await user.click(within(nav).getByRole('button', { name: /Timetable/i }));
    expect(await screen.findByRole('heading', { name: /Monday Schedule/i })).toBeInTheDocument();
    const dayStepper = screen.getByTestId('guided-day-stepper');
    expect(within(dayStepper).getByRole('button', { name: /Tuesday/i })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /Next: Tue/i }));
    expect(screen.getByRole('heading', { name: /Tuesday Schedule/i })).toBeInTheDocument();

    // Finish Tue..Sun
    await user.click(screen.getByRole('button', { name: /Next: Wed/i }));
    await user.click(screen.getByRole('button', { name: /Next: Thu/i }));
    await user.click(screen.getByRole('button', { name: /Next: Fri/i }));
    await user.click(screen.getByRole('button', { name: /Next: Sat/i }));
    await user.click(screen.getByRole('button', { name: /Next: Sun/i }));
    await user.click(screen.getByRole('button', { name: /Save Timetable/i }));

    await waitFor(() => {
      expect(spies.saveOnboardingSetup).toHaveBeenLastCalledWith(
        expect.objectContaining({
          subjects: expect.arrayContaining([
            expect.objectContaining({ name: 'Physics' }),
            expect.objectContaining({ name: 'Chemistry' }),
          ]),
        })
      );
    });
    expect(await screen.findByRole('heading', { name: /Weekly Timetable/i })).toBeInTheDocument();
  });

  it('redirects returning registered users directly to the app without re-asking onboarding, and saves all Settings updates to database', async () => {
    const user = userEvent.setup();
    const fixedMonday = new Date(2026, 3, 6, 9, 30, 0);
    const { repo } = createMockRepo({
      profile: makeCompleteProfile({
        onboardingCompleted: false, // Simulate legacy user with subjects already saved
        avatarStyle: 'boy-2',
      }),
      subjects: [
        {
          id: 'sub-1',
          name: 'Algorithms',
          code: 'CS302',
          color: '#D7193F',
          initialAttended: 9,
          initialTotal: 10,
          loggedAttended: 0,
          loggedTotal: 0,
        },
      ],
      slots: [],
    });

    render(<App repo={repo} authHook={() => makeAuthState()} clock={() => fixedMonday} />);

    // Must land straight inside Dashboard (NEVER show Create Your Profile) & self-heal flag
    expect(await screen.findByText('Overall Attendance')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Create Your Profile/i })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(repo.updateProfile).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ onboardingCompleted: true })
      );
    });

    // Settings edits persist immediately to DB and preserve avatarStyle
    const nav = screen.getByRole('navigation', { name: /Primary navigation/i });
    await user.click(within(nav).getByRole('button', { name: /Settings/i }));

    const leadInput = await screen.findByLabelText(/Lead Time \(Min\)/i);
    await user.clear(leadInput);
    await user.type(leadInput, '15');
    fireEvent.blur(leadInput);

    await waitFor(() => {
      expect(repo.saveUserSettings).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ leadMinutes: 15 })
      );
    });

    await user.click(screen.getByRole('button', { name: /Profile & Attendance Target/i }));
    const profileDialog = await screen.findByRole('dialog');
    await user.click(within(profileDialog).getByRole('button', { name: /Save/i }));
    await waitFor(() => {
      expect(repo.updateProfile).toHaveBeenLastCalledWith(
        'user-1',
        expect.objectContaining({ avatarStyle: 'boy-2', onboardingCompleted: true })
      );
    });
  });
});
