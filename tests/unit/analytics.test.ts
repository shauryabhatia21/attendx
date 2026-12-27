import { describe, expect, it } from 'vitest';
import { computeAnalyticsBundle, computeWeeklyDelta } from '../../src/lib/analytics';
import type { AttendanceRecord, StudentProfile, Subject, TimetableSlot } from '../../src/types/domain';

const PROFILE: StudentProfile = {
  uid: 'u-1',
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
};

const SUBJECTS: Subject[] = [
  {
    id: 'sub-1',
    name: 'Data Structures',
    code: 'CS201',
    color: '#D7193F',
    initialAttended: 0,
    initialTotal: 0,
    loggedAttended: 4,
    loggedTotal: 5,
  },
];

const SLOTS: TimetableSlot[] = [
  { id: 'slot-1', subjectId: 'sub-1', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', active: true },
  { id: 'slot-2', subjectId: 'sub-1', dayOfWeek: 3, startTime: '09:00', endTime: '10:00', active: true },
  { id: 'slot-3', subjectId: 'sub-1', dayOfWeek: 5, startTime: '09:00', endTime: '10:00', active: true },
];

describe('analytics — real attendance computation', () => {
  const now = new Date(2026, 3, 8, 12, 0, 0); // Wednesday 2026-04-08

  const logs: AttendanceRecord[] = [
    // Prior week (<= 2026-04-01): 2 attended, 1 absent = 66.7%
    { id: '1', subjectId: 'sub-1', subjectName: 'Data Structures', slotId: 'slot-1', date: '2026-03-30', startTime: '09:00', endTime: '10:00', status: 'attended' },
    { id: '2', subjectId: 'sub-1', subjectName: 'Data Structures', slotId: 'slot-2', date: '2026-04-01', startTime: '09:00', endTime: '10:00', status: 'attended' },
    { id: '3', subjectId: 'sub-1', subjectName: 'Data Structures', slotId: 'slot-3', date: '2026-03-27', startTime: '09:00', endTime: '10:00', status: 'absent' },
    // Current week (> 2026-04-01): +2 attended -> overall 4/5 = 80.0%, delta = +13.3%
    { id: '4', subjectId: 'sub-1', subjectName: 'Data Structures', slotId: 'slot-1', date: '2026-04-06', startTime: '09:00', endTime: '10:00', status: 'attended' },
    { id: '5', subjectId: 'sub-1', subjectName: 'Data Structures', slotId: 'slot-2', date: '2026-04-08', startTime: '09:00', endTime: '10:00', status: 'attended' },
    // Cancelled record should not inflate conducted total
    { id: '6', subjectId: 'sub-1', subjectName: 'Data Structures', slotId: 'slot-3', date: '2026-04-03', startTime: '09:00', endTime: '10:00', status: 'cancelled' },
  ];

  it('computes accurate weekly delta from real attendance history', () => {
    const delta = computeWeeklyDelta({ subjects: SUBJECTS, logs, now });
    expect(delta).toBe(13.3);
  });

  it('builds weekly, monthly, cumulative trend, breakdown, and semester projections', () => {
    const bundle = computeAnalyticsBundle({
      profile: PROFILE,
      subjects: SUBJECTS,
      slots: SLOTS,
      logs,
      todayLogs: [logs[4]],
      now,
    });

    expect(bundle.breakdown).toEqual({
      attended: 4,
      absent: 1,
      cancelled: 1,
      conducted: 5,
    });
    expect(bundle.currentWeekSummary).toEqual({
      attended: 2,
      absent: 0,
      cancelled: 0,
      conducted: 2,
      percentage: 100,
    });
    expect(bundle.monthlySeries.map((m) => m.key)).toEqual(['2026-03', '2026-04']);
    expect(bundle.cumulativeTrend.length).toBeGreaterThanOrEqual(4);
    expect(bundle.projections.remainingClasses).toBeGreaterThan(0);
    expect(bundle.projections.projectedBestPct).toBeGreaterThan(80);
  });
});
