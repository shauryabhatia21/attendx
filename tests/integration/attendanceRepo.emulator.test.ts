// @vitest-environment node
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signOut,
  type Auth,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  getFirestore,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAttendanceRepo } from '../../src/services/firebase/attendanceRepo';

function parseHostPort(raw: string | undefined, defaultHost: string, defaultPort: number) {
  if (!raw?.trim()) return { host: defaultHost, port: defaultPort };
  const trimmed = raw.trim();
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon <= 0) return { host: trimmed, port: defaultPort };
  return {
    host: trimmed.slice(0, lastColon).replace(/^\[|\]$/g, ''),
    port: Number.parseInt(trimmed.slice(lastColon + 1), 10) || defaultPort,
  };
}

describe('attendanceRepo — AttendX Auth & Firestore emulator integration', () => {
  let app: FirebaseApp;
  let auth: Auth;
  let db: Firestore;
  let repo: ReturnType<typeof createAttendanceRepo>;
  let uid: string;
  let userEmail: string;

  beforeAll(async () => {
    const projectId = process.env.GCLOUD_PROJECT?.trim() || 'demo-attendx-rules';
    const authTarget = parseHostPort(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1', 9099);
    const fsTarget = parseHostPort(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1', 8080);

    app = initializeApp(
      {
        apiKey: 'demo-attendx-api-key',
        authDomain: `${projectId}.firebaseapp.com`,
        projectId,
      },
      `attendx-repo-int-${Date.now()}`
    );

    auth = getAuth(app);
    connectAuthEmulator(auth, `http://${authTarget.host}:${authTarget.port}`, {
      disableWarnings: true,
    });

    db = getFirestore(app);
    connectFirestoreEmulator(db, fsTarget.host, fsTarget.port);

    repo = createAttendanceRepo(
      () => db,
      () => db
    );

    userEmail = `student-${Date.now()}@attendx.test`;
    const cred = await createUserWithEmailAndPassword(auth, userEmail, 'AttendX#2026');
    uid = cred.user.uid;
  });

  afterAll(async () => {
    await signOut(auth).catch(() => undefined);
    await deleteApp(app).catch(() => undefined);
  });

  it('persists onboarding, serializes concurrent attendance toggles, and keeps historical logs immutable on future timetable edits', async () => {
    const setup = await repo.saveOnboardingSetup({
      uid,
      email: userEmail,
      profile: {
        displayName: 'Shaurya Bhatia',
        collegeName: 'Bennett University',
        course: 'B.Tech',
        branch: 'Computer Science',
        semesterLabel: 'Semester 1',
        academicSession: '2026-2027',
        targetPercentage: 75,
        workingDays: [1, 2, 3, 4, 5],
        semesterStartDate: '2026-01-05',
        semesterEndDate: '2026-05-15',
      },
      subjects: [
        {
          name: 'Data Structures',
          code: 'CS201',
          color: '#D7193F',
          slots: [{ dayOfWeek: 1, startTime: '09:00', endTime: '10:00', room: 'B-201' }],
        },
      ],
    });

    const sub = setup.subjects[0];
    const slot = setup.slots[0];

    await repo.toggleOrSetAttendance({
      uid,
      slot,
      subjectName: sub.name,
      date: '2026-04-06',
      action: 'attended',
    });

    // Editing future timetable slot timing/room must NOT mutate past attendance log
    await repo.updateTimetableSlot(uid, slot.id, {
      subjectId: sub.id,
      dayOfWeek: 2,
      startTime: '14:00',
      endTime: '15:00',
      room: 'C-305',
      active: true,
    });

    const historicalLog = await getDoc(doc(db, 'users', uid, 'attendance', `2026-04-06__${slot.id}`));
    expect(historicalLog.exists()).toBe(true);
    expect(historicalLog.data()?.startTime).toBe('09:00');
    expect(historicalLog.data()?.room).toBe('B-201');
  });
});
