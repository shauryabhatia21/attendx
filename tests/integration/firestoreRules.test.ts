// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, afterEach, beforeAll, describe, it } from 'vitest';

const PROJECT_ID = 'demo-attendx-rules';

function parseEmulatorHost(): { host: string; port: number } {
  const raw = process.env.FIRESTORE_EMULATOR_HOST?.trim();
  if (!raw) return { host: '127.0.0.1', port: 8080 };
  const lastColon = raw.lastIndexOf(':');
  if (lastColon <= 0) return { host: raw, port: 8080 };
  return {
    host: raw.slice(0, lastColon).replace(/^\[|\]$/g, ''),
    port: Number.parseInt(raw.slice(lastColon + 1), 10) || 8080,
  };
}

function validProfile(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    uid,
    role: 'student',
    displayName: 'Shaurya Bhatia',
    email: `${uid}@attendx.edu`,
    collegeName: 'Bennett University',
    course: 'B.Tech',
    branch: 'Computer Science',
    semesterLabel: 'Semester 1',
    academicSession: '2026-2027',
    targetPercentage: 75,
    workingDays: [1, 2, 3, 4, 5],
    semesterStartDate: '2026-01-05',
    semesterEndDate: '2026-05-15',
    onboardingCompleted: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function validSubject(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Data Structures',
    code: 'CS201',
    color: '#D7193F',
    initialAttended: 0,
    initialTotal: 0,
    loggedAttended: 0,
    loggedTotal: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function validTimetableSlot(subjectId = 'sub-1', overrides: Record<string, unknown> = {}) {
  return {
    subjectId,
    dayOfWeek: 1,
    startTime: '09:00',
    endTime: '10:00',
    room: 'B-201',
    active: true,
    ...overrides,
  };
}

function validAttendance(
  subjectId = 'sub-1',
  slotId = 'slot-1',
  overrides: Record<string, unknown> = {}
) {
  return {
    subjectId,
    subjectName: 'Data Structures',
    slotId,
    date: '2026-04-06',
    startTime: '09:00',
    endTime: '10:00',
    status: 'attended',
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function validSettings(overrides: Record<string, unknown> = {}) {
  return {
    theme: 'system',
    enabled: true,
    leadMinutes: 10,
    classRemindersEnabled: true,
    attendanceAlertsEnabled: true,
    dailySummaryEnabled: true,
    dailySummaryTime: '20:00',
    weeklyReportEnabled: true,
    webEnabled: true,
    mobileLocalEnabled: true,
    pushEnabled: false,
    fcmToken: null,
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function asDb(context: ReturnType<RulesTestEnvironment['authenticatedContext']>): Firestore {
  return context.firestore() as unknown as Firestore;
}

describe('firestore.rules — AttendX security, isolation, RBAC, and validation', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const { host, port } = parseEmulatorHost();
    const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules, host, port },
    });
  });

  afterEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  async function seedAlice() {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = asDb(ctx);
      await setDoc(doc(db, 'users', 'alice', 'profile', 'default'), validProfile('alice'));
      await setDoc(doc(db, 'users', 'alice', 'subjects', 'sub-1'), validSubject());
      await setDoc(doc(db, 'users', 'alice', 'timetable', 'slot-1'), validTimetableSlot('sub-1'));
      await setDoc(
        doc(db, 'users', 'alice', 'attendance', '2026-04-06__slot-1'),
        validAttendance('sub-1', 'slot-1')
      );
      await setDoc(doc(db, 'users', 'alice', 'settings', 'default'), validSettings());
    });
  }

  it('denies unauthenticated access and enforces cross-user isolation', async () => {
    await seedAlice();
    const unauthDb = asDb(testEnv.unauthenticatedContext());
    const bobDb = asDb(testEnv.authenticatedContext('bob'));

    await assertFails(getDoc(doc(unauthDb, 'users', 'alice', 'profile', 'default')));
    await assertFails(getDoc(doc(bobDb, 'users', 'alice', 'profile', 'default')));
    await assertFails(updateDoc(doc(bobDb, 'users', 'alice', 'profile', 'default'), { displayName: 'Hack' }));
    await assertFails(deleteDoc(doc(bobDb, 'users', 'alice', 'subjects', 'sub-1')));
    await assertFails(
      setDoc(doc(bobDb, 'users', 'alice', 'attendance', '2026-04-07__slot-1'), validAttendance())
    );
  });

  it('prevents privilege escalation and enforces strict schema validation', async () => {
    const aliceDb = asDb(testEnv.authenticatedContext('alice'));

    await assertFails(
      setDoc(doc(aliceDb, 'users', 'alice', 'profile', 'default'), validProfile('alice', { role: 'admin' }))
    );

    await assertSucceeds(
      setDoc(
        doc(aliceDb, 'users', 'alice', 'profile', 'default'),
        validProfile('alice', { avatarStyle: 'girl-2' })
      )
    );
    await assertSucceeds(
      setDoc(
        doc(aliceDb, 'users', 'alice', 'subjects', 'sub-1'),
        validSubject({ targetPercentage: 80 })
      )
    );
    await assertSucceeds(
      setDoc(doc(aliceDb, 'users', 'alice', 'timetable', 'slot-1'), validTimetableSlot('sub-1'))
    );
    await assertSucceeds(
      setDoc(
        doc(aliceDb, 'users', 'alice', 'attendance', '2026-04-06__slot-1'),
        validAttendance('sub-1', 'slot-1')
      )
    );
    await assertSucceeds(
      setDoc(
        doc(aliceDb, 'users', 'alice', 'settings', 'default'),
        validSettings({ timeZone: 'Asia/Kolkata' })
      )
    );

    // Rejects invalid status, invalid theme, invalid avatarStyle, out-of-range subject target, extra fields, and role escalation
    await assertFails(
      updateDoc(doc(aliceDb, 'users', 'alice', 'profile', 'default'), {
        avatarStyle: 'invalid-bot',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(
        doc(aliceDb, 'users', 'alice', 'subjects', 'sub-bad'),
        validSubject({ targetPercentage: 120 })
      )
    );
    await assertFails(
      updateDoc(doc(aliceDb, 'users', 'alice', 'profile', 'default'), {
        role: 'admin',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(
        doc(aliceDb, 'users', 'alice', 'attendance', '2026-04-06__bad'),
        validAttendance('sub-1', 'slot-1', { status: 'excused' })
      )
    );
    await assertFails(
      setDoc(doc(aliceDb, 'users', 'alice', 'settings', 'default'), validSettings({ theme: 'neon' }))
    );
  });
});
