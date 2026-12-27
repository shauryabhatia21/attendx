import { describe, expect, it } from 'vitest';
import {
  isValidAttendanceStatus,
  isValidDateKey,
  isValidHHmm,
  sanitizeText,
  validateProfileInput,
  validateSubjectInput,
  validateTimetableSlotInput,
  validateUserSettingsInput,
} from '../../src/lib/validation';

describe('validation — sanitization and primitives', () => {
  it('sanitizes angle brackets, control chars, whitespace, and checks date/time/status', () => {
    expect(sanitizeText('  <script>alert(1)</script>  ')).toBe('scriptalert(1)/script');
    expect(sanitizeText('Hello\u0000World<>')).toBe('HelloWorld');
    expect(isValidDateKey('2026-01-15')).toBe(true);
    expect(isValidDateKey('2026-02-30')).toBe(false);
    expect(isValidHHmm('09:00')).toBe(true);
    expect(isValidHHmm('24:00')).toBe(false);
    expect(isValidAttendanceStatus('attended')).toBe(true);
    expect(isValidAttendanceStatus('absent')).toBe(true);
    expect(isValidAttendanceStatus('cancelled')).toBe(true);
    expect(isValidAttendanceStatus('excused')).toBe(false);
  });
});

describe('validation — validateProfileInput', () => {
  const validProfile = {
    displayName: '  Shaurya Bhatia  ',
    collegeName: 'Bennett University',
    course: 'B.Tech',
    branch: 'Computer Science',
    semesterLabel: 'Semester 1',
    academicSession: '2026-2027',
    targetPercentage: 75,
    workingDays: [1, 2, 3, 4, 5] as Array<0 | 1 | 2 | 3 | 4 | 5 | 6>,
    semesterStartDate: '2026-01-05',
    semesterEndDate: '2026-05-15',
    onboardingCompleted: true,
  };

  it('accepts valid profile data and enforces required AttendX fields', () => {
    const res = validateProfileInput({
      ...validProfile,
      avatarStyle: 'girl-2',
    });
    expect(res.ok).toBe(true);
    expect(res.data?.collegeName).toBe('Bennett University');
    expect(res.data?.branch).toBe('Computer Science');
    expect(res.data?.workingDays).toEqual([1, 2, 3, 4, 5]);
    expect(res.data?.avatarStyle).toBe('girl-2');

    const missing = validateProfileInput({
      ...validProfile,
      collegeName: '',
      branch: '',
      academicSession: '',
      workingDays: [],
      targetPercentage: 105,
    });
    expect(missing.ok).toBe(false);
    expect(missing.errors.collegeName).toBeDefined();
    expect(missing.errors.branch).toBeDefined();
    expect(missing.errors.academicSession).toBeDefined();
    expect(missing.errors.workingDays).toBeDefined();
    expect(missing.errors.targetPercentage).toBeDefined();
  });
});

describe('validation — subjects, slots, and user settings', () => {
  it('validates subject and timetable slot inputs including optional faculty', () => {
    const subOk = validateSubjectInput({
      name: 'Programming',
      code: 'CS101',
      faculty: 'Dr. Rao',
      color: '#D7193F',
      targetPercentage: 80,
    });
    expect(subOk.ok).toBe(true);
    expect(subOk.data?.faculty).toBe('Dr. Rao');
    expect(subOk.data?.targetPercentage).toBe(80);

    const subBadTarget = validateSubjectInput({
      name: 'Programming',
      code: 'CS101',
      color: '#D7193F',
      targetPercentage: 110,
    });
    expect(subBadTarget.ok).toBe(false);
    expect(subBadTarget.errors.targetPercentage).toBeDefined();

    const subBad = validateSubjectInput({
      name: '',
      code: 'X',
      color: 'red',
      initialAttended: 10,
      initialTotal: 5,
    });
    expect(subBad.ok).toBe(false);

    const slotOk = validateTimetableSlotInput({
      subjectId: 'sub-1',
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '10:00',
      room: 'B-201',
      faculty: 'Dr. Rao',
    });
    expect(slotOk.ok).toBe(true);
    expect(slotOk.data?.faculty).toBe('Dr. Rao');

    const slotBad = validateTimetableSlotInput({
      subjectId: '',
      dayOfWeek: 7 as unknown as 0,
      startTime: '10:00',
      endTime: '09:00',
    });
    expect(slotBad.ok).toBe(false);
  });

  it('validates user settings including theme, summary time, and leadMinutes', () => {
    const ok = validateUserSettingsInput({
      theme: 'dark',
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
      timeZone: 'Asia/Kolkata',
    });
    expect(ok.ok).toBe(true);
    expect(ok.data?.timeZone).toBe('Asia/Kolkata');

    const bad = validateUserSettingsInput({
      theme: 'dark',
      enabled: true,
      leadMinutes: 0,
      classRemindersEnabled: true,
      attendanceAlertsEnabled: true,
      dailySummaryEnabled: true,
      dailySummaryTime: '25:00',
      weeklyReportEnabled: true,
      webEnabled: true,
      mobileLocalEnabled: true,
      pushEnabled: false,
      fcmToken: null,
    });
    expect(bad.ok).toBe(false);
    expect(bad.errors.leadMinutes).toBeDefined();
    expect(bad.errors.dailySummaryTime).toBeDefined();
  });
});
