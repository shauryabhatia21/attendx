import { describe, expect, it } from 'vitest';
import {
  addLocalDays,
  buildLocalDateTime,
  computeRemainingCounts,
  countClassesInDayOrWeek,
  countRemainingClasses,
  countRemainingToday,
  estimateTargetReachDate,
  formatCountdownLabel,
  formatLocalDateKey,
  formatLocalHHmm,
  formatTime12h,
  getCurrentAndNextClass,
  getGreetingPrefix,
  getTodaySchedule,
  getWeeklyScheduleByDay,
  parseLocalDateKey,
} from '../../src/lib/timetable';
import type { AttendanceRecord, Subject, TimetableSlot } from '../../src/types/domain';

const SUBJECTS: Subject[] = [
  {
    id: 'math',
    name: 'Mathematics',
    code: 'MA102',
    color: '#D7193F',
    initialAttended: 0,
    initialTotal: 0,
    loggedAttended: 0,
    loggedTotal: 0,
  },
  {
    id: 'cs',
    name: 'Data Structures',
    code: 'CS201',
    color: '#2563EB',
    initialAttended: 0,
    initialTotal: 0,
    loggedAttended: 0,
    loggedTotal: 0,
  },
];

describe('timetable — date, time, greeting, and current/next class helpers', () => {
  it('formats local dates/times without UTC drift and builds greetings', () => {
    const dt = new Date(2026, 2, 15, 9, 5, 0);
    expect(formatLocalDateKey(dt)).toBe('2026-03-15');
    expect(formatLocalHHmm(dt)).toBe('09:05');
    expect(formatTime12h('14:45')).toBe('2:45 PM');
    expect(formatCountdownLabel(10)).toBe('in 10 mins');
    expect(formatCountdownLabel(75)).toBe('in 1h 15m');
    expect(getGreetingPrefix(new Date(2026, 3, 6, 9, 0))).toBe('Good Morning');
    expect(getGreetingPrefix(new Date(2026, 3, 6, 14, 0))).toBe('Good Afternoon');
    expect(getGreetingPrefix(new Date(2026, 3, 6, 19, 0))).toBe('Good Evening');
    expect(() => parseLocalDateKey('2026-02-30')).toThrow();
    expect(buildLocalDateTime('2026-04-06', '09:00').getHours()).toBe(9);
    expect(formatLocalDateKey(addLocalDays(dt, 1))).toBe('2026-03-16');
  });

  it('detects live ongoing class and next class countdown accurately', () => {
    const slots: TimetableSlot[] = [
      { id: 's1', subjectId: 'math', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', room: 'A-101', active: true },
      { id: 's2', subjectId: 'cs', dayOfWeek: 1, startTime: '10:40', endTime: '11:40', room: 'B-201', active: true },
    ];

    // Monday 09:35 -> s1 is current (25m left), s2 is next (in 1h 5m)
    const duringFirst = getCurrentAndNextClass({
      slots,
      subjects: SUBJECTS,
      now: new Date(2026, 3, 6, 9, 35, 0),
      workingDays: [1, 2, 3, 4, 5],
    });
    expect(duringFirst.current?.slot.id).toBe('s1');
    expect(duringFirst.current?.minutesLeft).toBe(25);
    expect(duringFirst.next?.slot.id).toBe('s2');
    expect(duringFirst.next?.countdownLabel).toBe('in 1h 5m');

    // Monday 10:30 -> no current class, s2 is in 10 mins
    const beforeSecond = getCurrentAndNextClass({
      slots,
      subjects: SUBJECTS,
      now: new Date(2026, 3, 6, 10, 30, 0),
      workingDays: [1, 2, 3, 4, 5],
    });
    expect(beforeSecond.current).toBeNull();
    expect(beforeSecond.next?.slot.id).toBe('s2');
    expect(beforeSecond.next?.countdownLabel).toBe('in 10 mins');
  });

  it('groups daily and weekly schedules and counts classes respecting workingDays', () => {
    const slots: TimetableSlot[] = [
      { id: 'mon-1', subjectId: 'math', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', active: true },
      { id: 'mon-2', subjectId: 'cs', dayOfWeek: 1, startTime: '10:30', endTime: '11:30', active: true },
      { id: 'wed-1', subjectId: 'cs', dayOfWeek: 3, startTime: '10:00', endTime: '11:00', active: true },
      { id: 'sat-off', subjectId: 'math', dayOfWeek: 6, startTime: '09:00', endTime: '10:00', active: true },
    ];
    const logs: AttendanceRecord[] = [
      {
        id: '2026-04-06__mon-1',
        subjectId: 'math',
        subjectName: 'Mathematics',
        slotId: 'mon-1',
        date: '2026-04-06',
        startTime: '09:00',
        endTime: '10:00',
        status: 'attended',
      },
    ];

    const monday = new Date(2026, 3, 6, 8, 0, 0);
    const today = getTodaySchedule(slots, SUBJECTS, logs, monday);
    expect(today.map((t) => t.slot.id)).toEqual(['mon-1', 'mon-2']);
    expect(today[0].status).toBe('attended');

    const weekly = getWeeklyScheduleByDay(slots, SUBJECTS);
    expect(weekly[3]).toHaveLength(1);

    // Saturday is excluded when workingDays is Mon-Fri
    const rem = computeRemainingCounts({
      slots,
      now: monday,
      semesterEndDate: '2026-04-13',
      todayLoggedSlotIds: new Set(['mon-1']),
      workingDays: [1, 2, 3, 4, 5],
    });
    expect(rem.remainingToday).toBe(1);
    expect(rem.remainingSemester).toBe(4); // Mon 04-06 (1 left), Wed 04-08 (1), Mon 04-13 (2)

    expect(
      countRemainingToday({ slots, now: new Date(2026, 3, 11, 8, 0), todayLoggedSlotIds: new Set(), workingDays: [1, 2, 3, 4, 5] })
    ).toBe(0);

    expect(
      countRemainingClasses({ slots, now: monday, endDate: '2026-04-05', todayLoggedSlotIds: new Set() })
    ).toBe(0);

    const eta = estimateTargetReachDate({
      slots,
      now: monday,
      classesNeeded: 3,
      todayLoggedSlotIds: new Set(['mon-1']),
      semesterEndDate: '2026-05-01',
      workingDays: [1, 2, 3, 4, 5],
    });
    expect(eta?.dateKey).toBe('2026-04-13');

    const dayWeek = countClassesInDayOrWeek({
      slots,
      subjects: SUBJECTS,
      workingDays: [1, 2, 3, 4, 5],
      now: monday,
    });
    expect(dayWeek.classesPerDay).toBe(2);
    expect(dayWeek.classesPerWeek).toBe(3);
  });
});
