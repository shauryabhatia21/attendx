import { describe, expect, it } from 'vitest';
import { simulateLeaveImpact } from '../../src/lib/leavePlanner';
import type { AttendanceRecord, Subject, TimetableSlot } from '../../src/types/domain';

const SUBJECTS: Subject[] = [
  {
    id: 'os',
    name: 'Operating Systems',
    code: 'CS302',
    color: '#D7193F',
    initialAttended: 15,
    initialTotal: 20,
    loggedAttended: 0,
    loggedTotal: 0,
  },
];

const SLOTS: TimetableSlot[] = [
  { id: 'mon-os', subjectId: 'os', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', active: true },
  { id: 'wed-os', subjectId: 'os', dayOfWeek: 3, startTime: '09:00', endTime: '10:00', active: true },
  { id: 'fri-os', subjectId: 'os', dayOfWeek: 5, startTime: '09:00', endTime: '10:00', active: true },
];

describe('leavePlanner — simulateLeaveImpact', () => {
  it('calculates exact missed classes and recovery dates when leave drops below criteria', () => {
    const now = new Date(2026, 3, 6, 8, 0, 0);
    const sim = simulateLeaveImpact({
      fromDate: '2026-04-06',
      toDate: '2026-04-08',
      assumeAttendUntilLeave: false,
      subjects: SUBJECTS,
      slots: SLOTS,
      todayLogs: [],
      now,
      collegeCriteriaPct: 75,
      semesterEndDate: '2026-05-15',
      workingDays: [1, 2, 3, 4, 5],
    });

    expect(sim.leaveCalendarDays).toBe(3);
    expect(sim.missedDuringLeave).toBe(2);
    expect(sim.postLeaveTotal).toBe(22);
    expect(sim.safeAfterLeave).toBe(false);
    expect(sim.classesToRecover).toBe(6);
    expect(sim.recoveryCalendarDays).toBe(14);
    expect(sim.recoveryDateKey).toBe('2026-04-22');
  });

  it('excludes already logged today slots and rejects inverted date ranges', () => {
    const now = new Date(2026, 3, 6, 9, 30, 0);
    const todayLogs: AttendanceRecord[] = [
      {
        id: '2026-04-06__mon-os',
        subjectId: 'os',
        subjectName: 'Operating Systems',
        slotId: 'mon-os',
        date: '2026-04-06',
        startTime: '09:00',
        endTime: '10:00',
        status: 'attended',
      },
    ];
    const sim = simulateLeaveImpact({
      fromDate: '2026-04-06',
      toDate: '2026-04-06',
      assumeAttendUntilLeave: false,
      subjects: SUBJECTS,
      slots: SLOTS,
      todayLogs,
      now,
      collegeCriteriaPct: 75,
    });
    expect(sim.missedDuringLeave).toBe(0);

    expect(() =>
      simulateLeaveImpact({
        fromDate: '2026-04-15',
        toDate: '2026-04-10',
        subjects: SUBJECTS,
        slots: SLOTS,
        todayLogs: [],
        collegeCriteriaPct: 75,
      })
    ).toThrow(/on or after/i);
  });
});
