import type {
  AttendanceStatus,
  AvatarStyleId,
  DayOfWeek,
  ProfileUpdateInput,
  SubjectInput,
  TimetableSlotInput,
  UserSettingsInput,
} from '../types/domain';
import { parseLocalDateKey } from './timetable';

const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const AVATAR_STYLE_SET = new Set<AvatarStyleId>([
  'boy-1',
  'boy-2',
  'boy-3',
  'boy-4',
  'girl-1',
  'girl-2',
  'girl-3',
  'girl-4',
]);
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

export interface ValidationResult<T> {
  ok: boolean;
  data?: T;
  errors: Record<string, string>;
}

export function sanitizeText(value: unknown, maxLength = 120): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .replace(CONTROL_CHARS_RE, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function isValidDateKey(value: string): boolean {
  try {
    parseLocalDateKey(value);
    return true;
  } catch {
    return false;
  }
}

export function isValidHHmm(value: string): boolean {
  return TIME_HHMM_RE.test(value.trim());
}

export function isValidAttendanceStatus(value: unknown): value is AttendanceStatus {
  return value === 'attended' || value === 'absent' || value === 'cancelled';
}

export function normalizeWorkingDays(days: unknown): DayOfWeek[] {
  if (!Array.isArray(days)) return [1, 2, 3, 4, 5];
  const unique = new Set<DayOfWeek>();
  for (const d of days) {
    if (typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6) {
      unique.add(d as DayOfWeek);
    }
  }
  return Array.from(unique).sort((a, b) => {
    const order = (val: number) => (val === 0 ? 7 : val);
    return order(a) - order(b);
  });
}

export function validateProfileInput(
  input: ProfileUpdateInput
): ValidationResult<ProfileUpdateInput> {
  const errors: Record<string, string> = {};

  const displayName = sanitizeText(input.displayName, 80);
  if (!displayName) {
    errors.displayName = 'Please enter your full name.';
  }

  const collegeName = sanitizeText(input.collegeName, 120);
  if (!collegeName) {
    errors.collegeName = 'Please enter your college or university name.';
  }

  const course = sanitizeText(input.course, 100);
  if (!course) {
    errors.course = 'Please enter your course or degree.';
  }

  const branch = sanitizeText(input.branch, 100);
  if (!branch) {
    errors.branch = 'Please enter your branch or specialization.';
  }

  const semesterLabel = sanitizeText(input.semesterLabel, 40);
  if (!semesterLabel) {
    errors.semesterLabel = 'Please specify your semester (e.g. Semester 1).';
  }

  const academicSession = sanitizeText(input.academicSession, 30);
  if (!academicSession) {
    errors.academicSession = 'Please enter your academic session (e.g. 2026-2027).';
  }

  const rawTarget = Number(input.targetPercentage);
  if (!Number.isFinite(rawTarget) || rawTarget < 0 || rawTarget > 100) {
    errors.targetPercentage = 'Attendance requirement must be between 0% and 100%.';
  }
  const targetPercentage = Number.isFinite(rawTarget)
    ? Math.min(100, Math.max(0, Math.round(rawTarget * 10) / 10))
    : 75;

  const hasExplicitCriteria = input.collegeCriteriaPercentage !== undefined;
  const rawCriteria = hasExplicitCriteria
    ? Number(input.collegeCriteriaPercentage)
    : targetPercentage;
  if (
    hasExplicitCriteria &&
    (!Number.isFinite(rawCriteria) || rawCriteria < 0 || rawCriteria > 100)
  ) {
    errors.collegeCriteriaPercentage =
      'College attendance criteria must be between 0% and 100%.';
  }
  const collegeCriteriaPercentage = Number.isFinite(rawCriteria)
    ? Math.min(100, Math.max(0, Math.round(rawCriteria * 10) / 10))
    : targetPercentage;

  if (
    !errors.targetPercentage &&
    !errors.collegeCriteriaPercentage &&
    targetPercentage < collegeCriteriaPercentage
  ) {
    errors.targetPercentage =
      'Personal target cannot be lower than your college minimum criteria.';
  }

  const workingDays = normalizeWorkingDays(input.workingDays);
  if (workingDays.length === 0) {
    errors.workingDays = 'Select at least one working day.';
  }

  const semesterStartDate = sanitizeText(input.semesterStartDate, 10);
  const semesterEndDate = sanitizeText(input.semesterEndDate, 10);
  if (!isValidDateKey(semesterStartDate)) {
    errors.semesterStartDate = 'Enter a valid semester start date (YYYY-MM-DD).';
  }
  if (!isValidDateKey(semesterEndDate)) {
    errors.semesterEndDate = 'Enter a valid semester end date (YYYY-MM-DD).';
  }
  if (
    isValidDateKey(semesterStartDate) &&
    isValidDateKey(semesterEndDate) &&
    semesterStartDate > semesterEndDate
  ) {
    errors.semesterEndDate = 'Semester end date must be on or after the start date.';
  }

  const academicYearEndDate = sanitizeText(input.academicYearEndDate ?? '', 10);
  if (academicYearEndDate) {
    if (!isValidDateKey(academicYearEndDate)) {
      errors.academicYearEndDate = 'Enter a valid academic year end date (YYYY-MM-DD).';
    } else if (isValidDateKey(semesterStartDate) && academicYearEndDate < semesterStartDate) {
      errors.academicYearEndDate = 'Academic year end date cannot be before semester start.';
    }
  }

  const rawAvatarColor = sanitizeText(input.avatarColor ?? '', 16);
  const avatarColor = rawAvatarColor && HEX_COLOR_RE.test(rawAvatarColor) ? rawAvatarColor : undefined;
  const rawAvatarStyle = sanitizeText(input.avatarStyle ?? '', 16) as AvatarStyleId;
  const avatarStyle = AVATAR_STYLE_SET.has(rawAvatarStyle) ? rawAvatarStyle : undefined;

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: {},
    data: {
      displayName,
      collegeName,
      course,
      branch,
      semesterLabel,
      academicSession,
      collegeCriteriaPercentage,
      targetPercentage,
      workingDays,
      semesterStartDate,
      semesterEndDate,
      ...(academicYearEndDate ? { academicYearEndDate } : {}),
      ...(avatarColor ? { avatarColor } : {}),
      ...(avatarStyle ? { avatarStyle } : {}),
      ...(typeof input.onboardingCompleted === 'boolean'
        ? { onboardingCompleted: input.onboardingCompleted }
        : {}),
    },
  };
}

export function validateSubjectInput(
  input: SubjectInput
): ValidationResult<{
  name: string;
  code: string;
  color: string;
  faculty: string;
  targetPercentage?: number;
  initialAttended: number;
  initialTotal: number;
}> {
  const errors: Record<string, string> = {};

  const name = sanitizeText(input.name, 80);
  if (!name) {
    errors.name = 'Subject name is required.';
  }

  const code = sanitizeText(input.code, 24);
  const faculty = sanitizeText(input.faculty ?? '', 80);
  const rawColor = sanitizeText(input.color, 16) || '#D7193F';
  const color = HEX_COLOR_RE.test(rawColor) ? rawColor : '';
  if (!color) {
    errors.color = 'Color must be a valid 6-digit hex value (e.g. #D7193F).';
  }

  let targetPercentage: number | undefined;
  if (input.targetPercentage !== undefined && input.targetPercentage !== null) {
    const rawTarget = Number(input.targetPercentage);
    if (!Number.isFinite(rawTarget) || rawTarget < 0 || rawTarget > 100) {
      errors.targetPercentage = 'Custom subject target must be between 0% and 100%.';
    } else {
      targetPercentage = Math.round(rawTarget * 10) / 10;
    }
  }

  const initialAttendedRaw = input.initialAttended ?? 0;
  const initialTotalRaw = input.initialTotal ?? 0;

  if (
    !Number.isInteger(initialAttendedRaw) ||
    initialAttendedRaw < 0 ||
    initialAttendedRaw > 10000
  ) {
    errors.initialAttended = 'Attended classes so far must be a non-negative integer.';
  }

  if (!Number.isInteger(initialTotalRaw) || initialTotalRaw < 0 || initialTotalRaw > 10000) {
    errors.initialTotal = 'Classes held so far must be a non-negative integer.';
  } else if (
    Number.isInteger(initialAttendedRaw) &&
    initialTotalRaw < initialAttendedRaw
  ) {
    errors.initialTotal = 'Classes held so far cannot be less than classes attended.';
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: {},
    data: {
      name,
      code,
      color,
      faculty,
      ...(targetPercentage !== undefined ? { targetPercentage } : {}),
      initialAttended: initialAttendedRaw,
      initialTotal: initialTotalRaw,
    },
  };
}

export function validateTimetableSlotInput(
  input: TimetableSlotInput
): ValidationResult<Required<TimetableSlotInput>> {
  const errors: Record<string, string> = {};

  const subjectId = sanitizeText(input.subjectId, 80);
  if (!subjectId) {
    errors.subjectId = 'Please choose a subject.';
  }

  const dow = input.dayOfWeek;
  if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
    errors.dayOfWeek = 'Day of week must be between Sunday (0) and Saturday (6).';
  }

  const startTime = sanitizeText(input.startTime, 5);
  const endTime = sanitizeText(input.endTime, 5);
  if (!isValidHHmm(startTime)) {
    errors.startTime = 'Start time must use HH:mm (24-hour) format.';
  }
  if (!isValidHHmm(endTime)) {
    errors.endTime = 'End time must use HH:mm (24-hour) format.';
  }
  if (isValidHHmm(startTime) && isValidHHmm(endTime) && startTime >= endTime) {
    errors.endTime = 'End time must be after start time.';
  }

  const room = sanitizeText(input.room ?? '', 40);
  const faculty = sanitizeText(input.faculty ?? '', 80);
  const active = typeof input.active === 'boolean' ? input.active : true;

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: {},
    data: {
      subjectId,
      dayOfWeek: dow as DayOfWeek,
      startTime,
      endTime,
      room,
      faculty,
      active,
    },
  };
}

export function validateUserSettingsInput(
  input: UserSettingsInput
): ValidationResult<UserSettingsInput> {
  const errors: Record<string, string> = {};

  if (
    !Number.isInteger(input.leadMinutes) ||
    input.leadMinutes < 1 ||
    input.leadMinutes > 60
  ) {
    errors.leadMinutes = 'Reminder lead time must be between 1 and 60 minutes.';
  }

  const theme =
    input.theme === 'light' || input.theme === 'dark' || input.theme === 'system'
      ? input.theme
      : 'system';

  const dailySummaryTime = isValidHHmm(input.dailySummaryTime || '20:00')
    ? (input.dailySummaryTime || '20:00').trim()
    : '20:00';

  if (!isValidHHmm(input.dailySummaryTime || '20:00')) {
    errors.dailySummaryTime = 'Daily summary time must use HH:mm format.';
  }

  let fcmToken: string | null = null;
  if (input.fcmToken !== undefined && input.fcmToken !== null) {
    const cleaned = sanitizeText(input.fcmToken, 512);
    fcmToken = cleaned || null;
  }

  const cleanTimeZone = sanitizeText(input.timeZone ?? '', 64);

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: {},
    data: {
      theme,
      enabled: Boolean(input.enabled),
      leadMinutes: input.leadMinutes,
      classRemindersEnabled: Boolean(input.classRemindersEnabled),
      attendanceAlertsEnabled: Boolean(input.attendanceAlertsEnabled),
      dailySummaryEnabled: Boolean(input.dailySummaryEnabled),
      dailySummaryTime,
      weeklyReportEnabled: Boolean(input.weeklyReportEnabled),
      webEnabled: Boolean(input.webEnabled),
      mobileLocalEnabled: Boolean(input.mobileLocalEnabled),
      pushEnabled: Boolean(input.pushEnabled),
      fcmToken,
      ...(cleanTimeZone ? { timeZone: cleanTimeZone } : {}),
    },
  };
}
