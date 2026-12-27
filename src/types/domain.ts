export type UserRole = 'student' | 'admin';

export type ThemeMode = 'light' | 'dark' | 'system';

export type AttendanceStatus = 'attended' | 'absent' | 'cancelled';

export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type AvatarStyleId =
  | 'boy-1'
  | 'boy-2'
  | 'boy-3'
  | 'boy-4'
  | 'girl-1'
  | 'girl-2'
  | 'girl-3'
  | 'girl-4';

export type GuidedSetupStage = 'count' | 'subjects' | 'day';

export interface DraftSubjectItem {
  tempId: string;
  name: string;
  code: string;
  faculty: string;
  color: string;
  initialAttended: string;
  initialTotal: string;
}

export interface DraftSlotItem {
  tempId: string;
  subjectTempId: string;
  dayOfWeek: DayOfWeek;
  startTime: string;
  endTime: string;
  room: string;
  faculty: string;
}

export interface SetupDraftData {
  stage: GuidedSetupStage;
  subjectCount: number;
  activeDayIndex: number;
  completedDays: DayOfWeek[];
  holidayDays: DayOfWeek[];
  subjects: DraftSubjectItem[];
  slots: DraftSlotItem[];
  updatedAt: string;
}

export interface StudentProfile {
  uid: string;
  role: UserRole;
  displayName: string;
  email: string;
  collegeName: string;
  course: string;
  branch: string;
  semesterLabel: string;
  academicSession: string;
  collegeCriteriaPercentage: number;
  targetPercentage: number;
  workingDays: DayOfWeek[];
  semesterStartDate: string;
  semesterEndDate: string;
  academicYearEndDate?: string;
  avatarColor?: string;
  avatarStyle?: AvatarStyleId;
  onboardingCompleted: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProfileUpdateInput {
  displayName: string;
  collegeName: string;
  course: string;
  branch: string;
  semesterLabel: string;
  academicSession: string;
  collegeCriteriaPercentage?: number;
  targetPercentage: number;
  workingDays: DayOfWeek[];
  semesterStartDate: string;
  semesterEndDate: string;
  academicYearEndDate?: string;
  avatarColor?: string;
  avatarStyle?: AvatarStyleId;
  onboardingCompleted?: boolean;
}

export interface Subject {
  id: string;
  name: string;
  code: string;
  color: string;
  faculty?: string;
  targetPercentage?: number;
  initialAttended: number;
  initialTotal: number;
  loggedAttended: number;
  loggedTotal: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SubjectInput {
  name: string;
  code: string;
  color: string;
  faculty?: string;
  targetPercentage?: number;
  initialAttended?: number;
  initialTotal?: number;
}

export interface TimetableSlot {
  id: string;
  subjectId: string;
  dayOfWeek: DayOfWeek;
  startTime: string;
  endTime: string;
  room?: string;
  faculty?: string;
  active: boolean;
}

export interface TimetableSlotInput {
  subjectId: string;
  dayOfWeek: DayOfWeek;
  startTime: string;
  endTime: string;
  room?: string;
  faculty?: string;
  active?: boolean;
}

export interface AttendanceRecord {
  id: string;
  subjectId: string;
  subjectName: string;
  slotId: string;
  date: string;
  startTime: string;
  endTime: string;
  room?: string;
  faculty?: string;
  status: AttendanceStatus;
  updatedAt?: unknown;
}

export interface UserSettings {
  theme: ThemeMode;
  enabled: boolean;
  leadMinutes: number;
  classRemindersEnabled: boolean;
  attendanceAlertsEnabled: boolean;
  dailySummaryEnabled: boolean;
  dailySummaryTime: string;
  weeklyReportEnabled: boolean;
  webEnabled: boolean;
  mobileLocalEnabled: boolean;
  pushEnabled: boolean;
  fcmToken?: string | null;
  timeZone?: string;
  updatedAt?: unknown;
}

export type UserSettingsInput = Omit<UserSettings, 'updatedAt'>;

export interface ScheduledClassItem {
  slot: TimetableSlot;
  subject: Subject;
  status: AttendanceStatus | null;
  log: AttendanceRecord | null;
}

export interface ClassesNeededResult {
  needed: number;
  reachable: boolean;
}

export interface SafeBunkCalculationInput {
  attended: number;
  total: number;
  targetPct: number;
  remainingToday: number;
  remainingSemester: number;
  remainingYear: number;
}

export interface SafeBunkResult {
  maxSafeNow: number;
  safeToday: number;
  safeSemesterNow: number;
  semesterBunkBudget: number;
  yearBunkBudget: number;
}

export interface AttendanceMetrics extends SafeBunkResult {
  attended: number;
  total: number;
  missed: number;
  targetPct: number;
  percentage: number | null;
  meetsTarget: boolean;
  classesNeeded: number;
  reachable: boolean;
}

export interface SubjectAttendanceSummary extends AttendanceMetrics {
  subject: Subject;
  remainingToday: number;
  remainingSemester: number;
  remainingYear: number;
}

export interface OverallAttendanceSummary extends AttendanceMetrics {
  remainingToday: number;
  remainingSemester: number;
  remainingYear: number;
}

export interface BunkScenarioInput {
  attended: number;
  total: number;
  targetPct: number;
  deltaAttended: number;
  deltaConducted: number;
}

export interface BunkScenarioResult {
  beforePct: number | null;
  afterPct: number | null;
  deltaPct: number | null;
  afterAttended: number;
  afterTotal: number;
  meetsTargetAfter: boolean;
  safeBunksAfter: number;
  classesNeededAfter: number;
  reachableAfter: boolean;
}

export interface ScheduledReminder {
  id: number;
  tag: string;
  kind: 'pre_class' | 'daily_summary' | 'weekly_report' | 'alert';
  title: string;
  body: string;
  triggerAt: Date;
  dateKey: string;
  slotId: string;
  subjectId: string;
  subjectName: string;
  startTime: string;
  room?: string;
}

export interface HealthCheckResult {
  ok: boolean;
  service: string;
  version: string;
  firestoreReachable?: boolean;
  authReady?: boolean;
  timestamp: string;
  detail?: string;
}
