import { describe, expect, it, vi } from 'vitest';
import {
  answerStudentQuestion,
  fetchStudentDatabaseSnapshot,
  getInitialBotGreeting,
  summarizeCountsLine,
  type RawDatabaseExport,
  type StudentDatabaseSnapshot,
} from '../../src/services/chatbot/attendanceAssistant';
import type {
  AttendanceRecord,
  StudentProfile,
  Subject,
  TimetableSlot,
} from '../../src/types/domain';

const FIXED_MONDAY = new Date(2026, 3, 6, 9, 30, 0); // Mon Apr 6, 2026 09:30 AM

function makeProfile(overrides: Partial<StudentProfile> = {}): StudentProfile {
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
    semesterEndDate: '2026-05-15',
    onboardingCompleted: true,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<StudentDatabaseSnapshot> = {}): StudentDatabaseSnapshot {
  const subjects: Subject[] = [
    {
      id: 'sub-ds',
      name: 'Data Structures',
      code: 'CS201',
      faculty: 'Dr. Mehta',
      color: '#D7193F',
      initialAttended: 16,
      initialTotal: 20, // 80.0%, 1 safe bunk at 75%
      loggedAttended: 0,
      loggedTotal: 0,
    },
    {
      id: 'sub-os',
      name: 'Operating Systems',
      code: 'CS301',
      faculty: 'Prof. Iyer',
      color: '#0D9488',
      initialAttended: 10,
      initialTotal: 15, // 66.7%, need 5 to reach 75%
      loggedAttended: 0,
      loggedTotal: 0,
    },
  ];

  const slots: TimetableSlot[] = [
    {
      id: 'slot-1',
      subjectId: 'sub-ds',
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '10:00',
      room: 'B-201',
      faculty: 'Dr. Mehta',
      active: true,
    },
    {
      id: 'slot-2',
      subjectId: 'sub-os',
      dayOfWeek: 1,
      startTime: '10:30',
      endTime: '11:30',
      room: 'C-105',
      faculty: 'Prof. Iyer',
      active: true,
    },
    {
      id: 'slot-3',
      subjectId: 'sub-ds',
      dayOfWeek: 2,
      startTime: '11:00',
      endTime: '12:00',
      room: 'B-201',
      active: true,
    },
    {
      id: 'slot-4',
      subjectId: 'sub-os',
      dayOfWeek: 4,
      startTime: '14:00',
      endTime: '15:00',
      room: 'Lab-2',
      active: true,
    },
  ];

  const logs: AttendanceRecord[] = [
    {
      id: '2026-04-03__slot-4',
      subjectId: 'sub-os',
      subjectName: 'Operating Systems',
      slotId: 'slot-4',
      date: '2026-04-03',
      startTime: '14:00',
      endTime: '15:00',
      status: 'absent',
    },
    {
      id: '2026-04-02__slot-1',
      subjectId: 'sub-ds',
      subjectName: 'Data Structures',
      slotId: 'slot-1',
      date: '2026-04-02',
      startTime: '09:00',
      endTime: '10:00',
      status: 'cancelled',
    },
  ];

  return {
    profile: makeProfile(),
    subjects,
    slots,
    logs,
    source: 'firestore',
    fetchedAt: FIXED_MONDAY,
    counts: {
      subjects: subjects.length,
      slots: slots.length,
      logs: logs.length,
    },
    ...overrides,
  };
}

describe('fetchStudentDatabaseSnapshot', () => {
  it('fetches, validates, and normalizes raw Firestore collections', async () => {
    const rawExport: RawDatabaseExport = {
      exportedAt: '2026-04-06T04:00:00.000Z',
      profile: {
        uid: 'user-1',
        displayName: 'Shaurya Bhatia',
        collegeName: 'Bennett University',
        targetPercentage: 75,
        workingDays: [1, 2, 3, 4, 5],
        semesterStartDate: '2026-01-05',
        semesterEndDate: '2026-05-15',
      },
      subjects: [
        {
          id: 'sub-ds',
          name: 'Data Structures',
          code: 'CS201',
          initialAttended: 10,
          initialTotal: 5, // normalized up to >= initialAttended
          loggedAttended: -2, // normalized to 0
          loggedTotal: 1,
        },
      ],
      timetable: [
        {
          id: 'slot-1',
          subjectId: 'sub-ds',
          dayOfWeek: 1,
          startTime: '09:00',
          endTime: '10:00',
          room: ' B-201 ',
        },
        {
          id: 'slot-orphan',
          subjectId: '', // filtered out
          dayOfWeek: 1,
          startTime: '12:00',
          endTime: '13:00',
        },
      ],
      attendance: [
        {
          id: 'log-1',
          subjectId: 'sub-ds',
          subjectName: 'Data Structures',
          slotId: 'slot-1',
          date: '2026-04-03',
          startTime: '09:00',
          endTime: '10:00',
          status: 'attended',
        },
        {
          id: 'log-unknown-status',
          subjectId: 'sub-ds',
          subjectName: 'Data Structures',
          slotId: 'slot-1',
          date: '2026-04-01',
          startTime: '09:00',
          endTime: '10:00',
          status: 'unexpected',
        },
        {
          id: 'log-bad-date',
          subjectId: 'sub-ds',
          date: 'invalid-date',
          status: 'absent',
        },
      ],
    };

    const fetchDatabase = vi.fn(async () => rawExport);
    const snap = await fetchStudentDatabaseSnapshot({
      uid: 'user-1',
      fetchDatabase,
      fallback: { profile: null, subjects: [], slots: [], logs: [] },
      now: FIXED_MONDAY,
    });

    expect(fetchDatabase).toHaveBeenCalledWith('user-1');
    expect(snap.source).toBe('firestore');
    expect(snap.profile?.displayName).toBe('Shaurya Bhatia');
    expect(snap.subjects[0].initialTotal).toBe(10);
    expect(snap.subjects[0].loggedAttended).toBe(0);
    expect(snap.slots).toHaveLength(1);
    expect(snap.slots[0].room).toBe('B-201');
    expect(snap.logs).toHaveLength(2);
    expect(snap.logs[1].status).toBe('cancelled');
    expect(summarizeCountsLine(snap)).toBe('Live • 1 subject • 1 class • 2 records');
  });

  it('falls back to live session state when Firestore read fails', async () => {
    const fallbackSnap = makeSnapshot();
    const fetchDatabase = vi.fn(async () => {
      throw new Error('Network offline');
    });

    const snap = await fetchStudentDatabaseSnapshot({
      uid: 'user-1',
      fetchDatabase,
      fallback: {
        profile: fallbackSnap.profile,
        subjects: fallbackSnap.subjects,
        slots: fallbackSnap.slots,
        logs: fallbackSnap.logs,
      },
      now: FIXED_MONDAY,
    });

    expect(snap.source).toBe('session');
    expect(snap.subjects).toHaveLength(2);
    expect(summarizeCountsLine(snap)).toContain('Saved');
  });
});

describe('answerStudentQuestion', () => {
  it('computes initial greeting & overall status below target accurately', () => {
    const snap = makeSnapshot();
    const reply = getInitialBotGreeting(snap, FIXED_MONDAY);

    // Overall: 26/35 = 74.3%, needs 1 class to reach 75%, next class Operating Systems
    expect(reply.text).toContain('74.3%');
    expect(reply.text).toContain('26/35');
    expect(reply.text).toContain('1');
    expect(reply.text).toContain('Operating Systems');
    expect(reply.metrics.find((m) => m.label === 'Overall')?.value).toBe('74.3%');
  });

  it('handles setup-pending profile cleanly', () => {
    const snap = makeSnapshot({ profile: null });
    const reply = answerStudentQuestion({
      question: 'overall attendance',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(reply.text).toContain("hasn't finished onboarding");
    expect(reply.metrics[0].value).toBe('Setup pending');
  });

  it('resolves subjects by name, code, acronym, and pronoun follow-up ("it")', () => {
    const snap = makeSnapshot();

    const byCode = answerStudentQuestion({
      question: 'Show CS201 status',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(byCode.text).toContain('Data Structures');
    expect(byCode.text).toContain('80.0%');
    expect(byCode.matchedSubjectId).toBe('sub-ds');

    const byAcronym = answerStudentQuestion({
      question: 'How is OS right now?',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(byAcronym.text).toContain('Operating Systems');
    expect(byAcronym.text).toContain('66.7%');
    expect(byAcronym.matchedSubjectId).toBe('sub-os');

    const followUp = answerStudentQuestion({
      question: 'Who teaches it and which room?',
      snapshot: snap,
      now: FIXED_MONDAY,
      lastSubjectId: byAcronym.matchedSubjectId,
    });
    expect(followUp.text).toContain('Prof. Iyer');
    expect(followUp.text).toContain('C-105');
  });

  it('simulates missing N classes, attending N classes, and skipping tomorrow', () => {
    const snap = makeSnapshot();

    const missTwo = answerStudentQuestion({
      question: 'What if I miss 2 classes in Data Structures?',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    // 16/20 -> 16/22 = 72.7%, needs 2 classes to recover to 75%
    expect(missTwo.text).toContain('72.7%');
    expect(missTwo.text).toContain('16/22');
    expect(missTwo.text).toContain('2');

    const attendFiveHinglish = answerStudentQuestion({
      question: 'Agar Operating Systems mein attend next 5 classes lagau?',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    // 10/15 -> 15/20 = 75.0%
    expect(attendFiveHinglish.text).toContain('75.0%');
    expect(attendFiveHinglish.text).toContain('Safe!');

    const missTomorrow = answerStudentQuestion({
      question: 'Can I miss tomorrow?',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    // Tomorrow (Tue 2026-04-07) has 1 class (sub-ds 11:00) -> 26/36 = 72.2%
    expect(missTomorrow.text).toContain('2026-04-07');
    expect(missTomorrow.text).toContain('72.2%');
    expect(missTomorrow.metrics.find((m) => m.label === 'Tomorrow Skipped')?.value).toBe('1 cls');
  });

  it('calculates custom target recovery % and safe bunk counts accurately', () => {
    const snap = makeSnapshot();

    const reach85 = answerStudentQuestion({
      question: 'How many classes needed to reach 85% in Data Structures?',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    // (16+7)/(20+7) = 23/27 = 85.19%
    expect(reach85.text).toContain('85%');
    expect(reach85.text).toContain('7');
    expect(reach85.metrics.find((m) => m.label === 'Need @ 85%')?.value).toBe('7 cls');

    const safeBunksDs = answerStudentQuestion({
      question: 'How many safe bunks in Data Structures?',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(safeBunksDs.metrics.find((m) => m.label === 'Safe Bunks')?.value).toBe('1');
  });

  it('answers live/next class, tomorrow/day timetable, weekly/monthly analytics, absent history, rankings, and profile', () => {
    const snap = makeSnapshot();

    const nextClass = answerStudentQuestion({
      question: 'What is my next class right now?',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(nextClass.text).toContain('Live Right Now');
    expect(nextClass.text).toContain('Data Structures');
    expect(nextClass.text).toContain('Next Scheduled Class');
    expect(nextClass.text).toContain('Operating Systems');

    const sundayTimetable = answerStudentQuestion({
      question: 'Show Sunday timetable',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(sundayTimetable.text).toContain('No classes scheduled');
    expect(sundayTimetable.text).toContain('holiday');

    const analyticsReply = answerStudentQuestion({
      question: 'Show weekly and monthly projections',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(analyticsReply.text).toContain('This Week');
    expect(analyticsReply.text).toContain('Semester Projections');

    const absentLogs = answerStudentQuestion({
      question: 'Show my absent history logs',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(absentLogs.text).toContain('2026-04-03');
    expect(absentLogs.text).toContain('ABSENT');

    const lowestRisk = answerStudentQuestion({
      question: 'Which subject is at risk or lowest?',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(lowestRisk.text).toContain('Operating Systems');
    expect(lowestRisk.metrics.find((m) => m.label === 'At Risk')?.value).toBe('1');

    const profileReply = answerStudentQuestion({
      question: 'Show my college profile and working days',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(profileReply.text).toContain('Bennett University');
    expect(profileReply.text).toContain('B.Tech');
  });

  it('proposes actionable confirm payloads for mark_day, mark_subject, and add_subject commands', () => {
    const snap = makeSnapshot();

    const markAll = answerStudentQuestion({
      question: 'Mark all classes present today',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(markAll.action?.type).toBe('mark_day');
    if (markAll.action?.type === 'mark_day') {
      expect(markAll.action.status).toBe('attended');
      expect(markAll.action.items).toHaveLength(2);
    }

    const markOne = answerStudentQuestion({
      question: 'Mark Operating Systems absent today',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(markOne.action?.type).toBe('mark_subject');
    if (markOne.action?.type === 'mark_subject') {
      expect(markOne.action.subjectId).toBe('sub-os');
      expect(markOne.action.status).toBe('absent');
    }

    const addSub = answerStudentQuestion({
      question: 'Add subject Computer Graphics [CS402]',
      snapshot: snap,
      now: FIXED_MONDAY,
    });
    expect(addSub.action).toMatchObject({
      type: 'add_subject',
      name: 'Computer Graphics',
      code: 'CS402',
    });
  });
});
