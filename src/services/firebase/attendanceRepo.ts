import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { logger } from '../../lib/logger';
import { withTimeout } from '../../lib/timeout';
import { DEFAULT_WORKING_DAYS } from '../../lib/timetable';
import {
  isValidAttendanceStatus,
  isValidDateKey,
  isValidHHmm,
  normalizeWorkingDays,
  sanitizeText,
  validateProfileInput,
  validateSubjectInput,
  validateTimetableSlotInput,
  validateUserSettingsInput,
} from '../../lib/validation';
import type {
  AttendanceRecord,
  AttendanceStatus,
  AvatarStyleId,
  DayOfWeek,
  ProfileUpdateInput,
  SetupDraftData,
  StudentProfile,
  Subject,
  SubjectInput,
  ThemeMode,
  TimetableSlot,
  TimetableSlotInput,
  UserSettings,
  UserSettingsInput,
} from '../../types/domain';
import { getFirebaseAuth, getFirebaseDb, requireFirebaseDb } from './config';

const REPO_TIMEOUT_MS = 8_000;
const MAX_BATCH_OPS = 450;
const LOCAL_SETUP_DRAFT_PREFIX = 'attendx_setup_draft_v2:';

function parseSetupDraftJson(raw: unknown): SetupDraftData | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SetupDraftData>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      (parsed.stage !== 'count' && parsed.stage !== 'subjects' && parsed.stage !== 'day') ||
      !Array.isArray(parsed.subjects) ||
      !Array.isArray(parsed.slots)
    ) {
      return null;
    }
    return {
      stage: parsed.stage,
      subjectCount: Math.max(1, Math.min(15, Math.floor(Number(parsed.subjectCount || parsed.subjects.length || 1)))),
      activeDayIndex: Math.max(0, Math.min(6, Math.floor(Number(parsed.activeDayIndex ?? 0)))),
      completedDays: Array.isArray(parsed.completedDays) ? parsed.completedDays : [],
      holidayDays: Array.isArray(parsed.holidayDays) ? parsed.holidayDays : [],
      subjects: parsed.subjects,
      slots: parsed.slots,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

function readLocalSetupDraft(uid: string): SetupDraftData | null {
  if (import.meta.env.MODE === 'test' || typeof window === 'undefined' || !uid) return null;
  try {
    return parseSetupDraftJson(window.localStorage.getItem(`${LOCAL_SETUP_DRAFT_PREFIX}${uid}`));
  } catch {
    return null;
  }
}

function writeLocalSetupDraft(uid: string, draft: SetupDraftData): void {
  if (import.meta.env.MODE === 'test' || typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${LOCAL_SETUP_DRAFT_PREFIX}${uid}`, JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

function clearLocalSetupDraft(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${LOCAL_SETUP_DRAFT_PREFIX}${uid}`);
  } catch {
    // Ignore storage errors cleanly.
  }
}

function resolveLocalTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === 'string' && tz.trim() ? tz.trim() : 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
}

function isPermissionDeniedError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    if (String((error as { code: unknown }).code) === 'permission-denied') {
      return true;
    }
  }
  return error instanceof Error && /permission[-_ ]denied|insufficient permissions/i.test(error.message);
}

export const DEFAULT_USER_SETTINGS: UserSettingsInput = {
  theme: 'light',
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
  timeZone: resolveLocalTimeZone(),
};

export interface OnboardingSubjectDraft extends SubjectInput {
  slots: Array<Omit<TimetableSlotInput, 'subjectId'>>;
}

export interface OnboardingSetupInput {
  uid: string;
  email: string;
  profile: ProfileUpdateInput;
  subjects: OnboardingSubjectDraft[];
  settings?: UserSettingsInput;
}

export interface OnboardingSetupResult {
  subjects: Subject[];
  slots: TimetableSlot[];
}

export interface ToggleAttendanceInput {
  uid: string;
  slot: Pick<TimetableSlot, 'id' | 'subjectId' | 'startTime' | 'endTime' | 'room' | 'faculty'>;
  subjectName: string;
  date: string;
  action: AttendanceStatus | null | 'toggle';
}

export interface ToggleAttendanceResult {
  logId: string;
  date: string;
  slotId: string;
  subjectId: string;
  prevStatus: AttendanceStatus | null;
  nextStatus: AttendanceStatus | null;
  deltaAttended: number;
  deltaTotal: number;
}

export interface AttendanceHistoryFilter {
  uid: string;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  subjectId?: string;
  status?: AttendanceStatus;
  fromDate?: string;
  toDate?: string;
}

export interface AttendanceHistoryPage {
  items: AttendanceRecord[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

function firstValidationError(errors: Record<string, string>, fallback: string): string {
  const first = Object.values(errors)[0];
  return first || fallback;
}

function statusContribution(status: AttendanceStatus | null): {
  attended: number;
  total: number;
} {
  if (status === 'attended') {
    return { attended: 1, total: 1 };
  }
  if (status === 'absent') {
    return { attended: 0, total: 1 };
  }
  return { attended: 0, total: 0 };
}

function mapSubjectDoc(id: string, data: DocumentData): Subject {
  const rawTarget = data.targetPercentage;
  const targetPercentage =
    typeof rawTarget === 'number' && Number.isFinite(rawTarget) && rawTarget >= 0 && rawTarget <= 100
      ? rawTarget
      : undefined;

  return {
    id,
    name: String(data.name ?? ''),
    code: String(data.code ?? ''),
    color: String(data.color ?? '#D7193F'),
    ...(typeof data.faculty === 'string' && data.faculty ? { faculty: data.faculty } : {}),
    ...(targetPercentage !== undefined ? { targetPercentage } : {}),
    initialAttended: Number(data.initialAttended ?? 0),
    initialTotal: Number(data.initialTotal ?? 0),
    loggedAttended: Number(data.loggedAttended ?? 0),
    loggedTotal: Number(data.loggedTotal ?? 0),
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

function mapTimetableDoc(id: string, data: DocumentData): TimetableSlot {
  return {
    id,
    subjectId: String(data.subjectId ?? ''),
    dayOfWeek: Number(data.dayOfWeek ?? 1) as DayOfWeek,
    startTime: String(data.startTime ?? '09:00'),
    endTime: String(data.endTime ?? '10:00'),
    ...(typeof data.room === 'string' && data.room.length > 0 ? { room: data.room } : {}),
    ...(typeof data.faculty === 'string' && data.faculty.length > 0
      ? { faculty: data.faculty }
      : {}),
    active: Boolean(data.active ?? true),
  };
}

function mapAttendanceDoc(id: string, data: DocumentData): AttendanceRecord {
  const rawStatus = data.status === 'missed' ? 'absent' : data.status;
  return {
    id,
    subjectId: String(data.subjectId ?? ''),
    subjectName: String(data.subjectName ?? ''),
    slotId: String(data.slotId ?? ''),
    date: String(data.date ?? ''),
    startTime: String(data.startTime ?? ''),
    endTime: String(data.endTime ?? ''),
    ...(typeof data.room === 'string' && data.room ? { room: data.room } : {}),
    ...(typeof data.faculty === 'string' && data.faculty ? { faculty: data.faculty } : {}),
    status: (isValidAttendanceStatus(rawStatus) ? rawStatus : 'attended') as AttendanceStatus,
    updatedAt: data.updatedAt,
  };
}

function mapSettingsDoc(data: DocumentData | undefined): UserSettings {
  if (!data) {
    return { ...DEFAULT_USER_SETTINGS };
  }
  const theme: ThemeMode =
    data.theme === 'light' || data.theme === 'dark' || data.theme === 'system'
      ? data.theme
      : 'system';

  return {
    theme,
    enabled: Boolean(data.enabled ?? true),
    leadMinutes: Number(data.leadMinutes ?? 10),
    classRemindersEnabled: Boolean(data.classRemindersEnabled ?? true),
    attendanceAlertsEnabled: Boolean(data.attendanceAlertsEnabled ?? true),
    dailySummaryEnabled: Boolean(data.dailySummaryEnabled ?? true),
    dailySummaryTime:
      typeof data.dailySummaryTime === 'string' && isValidHHmm(data.dailySummaryTime)
        ? data.dailySummaryTime
        : '20:00',
    weeklyReportEnabled: Boolean(data.weeklyReportEnabled ?? true),
    webEnabled: Boolean(data.webEnabled ?? true),
    mobileLocalEnabled: Boolean(data.mobileLocalEnabled ?? true),
    pushEnabled: Boolean(data.pushEnabled ?? false),
    fcmToken: typeof data.fcmToken === 'string' ? data.fcmToken : null,
    timeZone:
      typeof data.timeZone === 'string' && data.timeZone.trim()
        ? data.timeZone.trim()
        : resolveLocalTimeZone(),
    updatedAt: data.updatedAt,
  };
}

export function createAttendanceRepo(
  resolveDb: () => Firestore = requireFirebaseDb,
  resolveOptionalDb: () => Firestore | null = getFirebaseDb
) {
  const slotQueues = new Map<string, Promise<void>>();

  function subscribeProfile(
    uid: string,
    onData: (profile: StudentProfile | null) => void,
    onError?: (error: Error) => void
  ): Unsubscribe {
    const db = resolveOptionalDb();
    if (!uid || !db) {
      onData(null);
      return () => {};
    }

    const ref = doc(db, 'users', uid, 'profile', 'default');
    return onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          onData(null);
          return;
        }
        const data = snap.data();
        const workingDays = normalizeWorkingDays(data.workingDays);
        onData({
          uid: String(data.uid ?? uid),
          role: data.role === 'admin' ? 'admin' : 'student',
          displayName: String(data.displayName ?? ''),
          email: String(data.email ?? ''),
          collegeName: String(data.collegeName ?? ''),
          course: String(data.course ?? ''),
          branch: String(data.branch ?? ''),
          semesterLabel: String(data.semesterLabel ?? ''),
          academicSession: String(data.academicSession ?? ''),
          collegeCriteriaPercentage: Number(
            data.collegeCriteriaPercentage ?? data.targetPercentage ?? 75
          ),
          targetPercentage: Number(data.targetPercentage ?? 75),
          workingDays:
            workingDays.length > 0 ? workingDays : [...DEFAULT_WORKING_DAYS],
          semesterStartDate: String(data.semesterStartDate ?? ''),
          semesterEndDate: String(data.semesterEndDate ?? ''),
          ...(typeof data.academicYearEndDate === 'string' && data.academicYearEndDate
            ? { academicYearEndDate: data.academicYearEndDate }
            : {}),
          ...(typeof data.avatarColor === 'string' && data.avatarColor
            ? { avatarColor: data.avatarColor }
            : {}),
          ...(typeof data.avatarStyle === 'string' && data.avatarStyle
            ? { avatarStyle: data.avatarStyle as AvatarStyleId }
            : {}),
          onboardingCompleted: Boolean(data.onboardingCompleted),
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
        });
      },
      (error) => {
        logger.error('repo.subscribeProfile.error', { uid, error });
        onError?.(error);
      }
    );
  }

  function subscribeSubjects(
    uid: string,
    onData: (subjects: Subject[]) => void,
    onError?: (error: Error) => void
  ): Unsubscribe {
    const db = resolveOptionalDb();
    if (!uid || !db) {
      onData([]);
      return () => {};
    }

    const q = query(collection(db, 'users', uid, 'subjects'), orderBy('name', 'asc'));
    return onSnapshot(
      q,
      (snap) => {
        onData(snap.docs.map((d) => mapSubjectDoc(d.id, d.data())));
      },
      (error) => {
        logger.error('repo.subscribeSubjects.error', { uid, error });
        onError?.(error);
      }
    );
  }

  function subscribeTimetable(
    uid: string,
    onData: (slots: TimetableSlot[]) => void,
    onError?: (error: Error) => void
  ): Unsubscribe {
    const db = resolveOptionalDb();
    if (!uid || !db) {
      onData([]);
      return () => {};
    }

    const col = collection(db, 'users', uid, 'timetable');
    return onSnapshot(
      col,
      (snap) => {
        const list = snap.docs
          .map((d) => mapTimetableDoc(d.id, d.data()))
          .sort((a, b) => {
            if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
            const startCmp = a.startTime.localeCompare(b.startTime);
            if (startCmp !== 0) return startCmp;
            return a.id.localeCompare(b.id);
          });
        onData(list);
      },
      (error) => {
        logger.error('repo.subscribeTimetable.error', { uid, error });
        onError?.(error);
      }
    );
  }

  function subscribeAttendanceLogsByDate(
    uid: string,
    dateKey: string,
    onData: (logs: AttendanceRecord[]) => void,
    onError?: (error: Error) => void
  ): Unsubscribe {
    const db = resolveOptionalDb();
    if (!uid || !db || !isValidDateKey(dateKey)) {
      onData([]);
      return () => {};
    }

    const q = query(
      collection(db, 'users', uid, 'attendance'),
      where('date', '==', dateKey)
    );
    return onSnapshot(
      q,
      (snap) => {
        const logs = snap.docs
          .map((d) => mapAttendanceDoc(d.id, d.data()))
          .sort((a, b) => a.startTime.localeCompare(b.startTime));
        onData(logs);
      },
      (error) => {
        logger.error('repo.subscribeAttendanceByDate.error', { uid, dateKey, error });
        onError?.(error);
      }
    );
  }

  function subscribeSemesterAttendanceLogs(
    uid: string,
    fromDate: string | undefined,
    onData: (logs: AttendanceRecord[]) => void,
    onError?: (error: Error) => void
  ): Unsubscribe {
    const db = resolveOptionalDb();
    if (!uid || !db) {
      onData([]);
      return () => {};
    }

    const constraints: QueryConstraint[] = [];
    if (fromDate && isValidDateKey(fromDate)) {
      constraints.push(where('date', '>=', fromDate));
    }
    constraints.push(orderBy('date', 'desc'), orderBy('startTime', 'desc'), limit(400));

    const q = query(collection(db, 'users', uid, 'attendance'), ...constraints);
    return onSnapshot(
      q,
      (snap) => {
        onData(snap.docs.map((d) => mapAttendanceDoc(d.id, d.data())));
      },
      (error) => {
        logger.error('repo.subscribeSemesterAttendance.error', { uid, error });
        onError?.(error);
      }
    );
  }

  function subscribeSettings(
    uid: string,
    onData: (settings: UserSettings) => void,
    onError?: (error: Error) => void
  ): Unsubscribe {
    const db = resolveOptionalDb();
    if (!uid || !db) {
      onData({ ...DEFAULT_USER_SETTINGS });
      return () => {};
    }

    const ref = doc(db, 'users', uid, 'settings', 'default');
    return onSnapshot(
      ref,
      (snap) => {
        onData(mapSettingsDoc(snap.exists() ? snap.data() : undefined));
      },
      (error) => {
        logger.error('repo.subscribeSettings.error', { uid, error });
        onError?.(error);
      }
    );
  }

  async function saveOnboardingSetup(
    input: OnboardingSetupInput
  ): Promise<OnboardingSetupResult> {
    if (!input.uid) {
      throw new Error('User ID is required to save onboarding.');
    }

    const profileCheck = validateProfileInput({
      ...input.profile,
      onboardingCompleted: true,
    });
    if (!profileCheck.ok || !profileCheck.data) {
      throw new Error(firstValidationError(profileCheck.errors, 'Invalid profile details.'));
    }

    const settingsCheck = validateUserSettingsInput(
      input.settings ?? DEFAULT_USER_SETTINGS
    );
    if (!settingsCheck.ok || !settingsCheck.data) {
      throw new Error(
        firstValidationError(settingsCheck.errors, 'Invalid settings preferences.')
      );
    }

    const db = resolveDb();
    const profileRef = doc(db, 'users', input.uid, 'profile', 'default');
    const subjectsCol = collection(db, 'users', input.uid, 'subjects');
    const timetableCol = collection(db, 'users', input.uid, 'timetable');
    const settingsRef = doc(db, 'users', input.uid, 'settings', 'default');

    const [existingProfileSnap, existingSettingsSnap] = await withTimeout(
      Promise.all([getDoc(profileRef), getDoc(settingsRef)]),
      REPO_TIMEOUT_MS,
      'Check student profile'
    );

    const cleanProfile = profileCheck.data;
    const cleanSettings = {
      ...settingsCheck.data,
      timeZone: settingsCheck.data.timeZone || resolveLocalTimeZone(),
    };

    const preparedSubjects: Array<{
      subRef: ReturnType<typeof doc>;
      subject: Subject;
      cleanSub: NonNullable<ReturnType<typeof validateSubjectInput>['data']>;
      cleanSlots: Array<Required<TimetableSlotInput>>;
    }> = [];

    for (const draft of input.subjects) {
      const subjectCheck = validateSubjectInput(draft);
      if (!subjectCheck.ok || !subjectCheck.data) {
        throw new Error(
          firstValidationError(subjectCheck.errors, `Invalid subject "${draft.name}".`)
        );
      }
      const cleanSub = subjectCheck.data;
      const subRef = doc(subjectsCol);

      const cleanSlots: Array<Required<TimetableSlotInput>> = [];
      for (const slotDraft of draft.slots) {
        const slotCheck = validateTimetableSlotInput({
          ...slotDraft,
          subjectId: subRef.id,
        });
        if (!slotCheck.ok || !slotCheck.data) {
          throw new Error(
            firstValidationError(
              slotCheck.errors,
              `Invalid timetable slot for "${cleanSub.name}".`
            )
          );
        }
        cleanSlots.push(slotCheck.data);
      }

      preparedSubjects.push({
        subRef,
        cleanSub,
        cleanSlots,
        subject: {
          id: subRef.id,
          name: cleanSub.name,
          code: cleanSub.code,
          color: cleanSub.color,
          ...(cleanSub.faculty ? { faculty: cleanSub.faculty } : {}),
          ...(cleanSub.targetPercentage !== undefined
            ? { targetPercentage: cleanSub.targetPercentage }
            : {}),
          initialAttended: cleanSub.initialAttended,
          initialTotal: cleanSub.initialTotal,
          loggedAttended: 0,
          loggedTotal: 0,
        },
      });
    }

    const commitSetup = async (includeExtendedSchema: boolean): Promise<OnboardingSetupResult> => {
      const batch = writeBatch(db);
      const profilePayloadBase = {
        displayName: cleanProfile.displayName,
        collegeName: cleanProfile.collegeName,
        course: cleanProfile.course,
        branch: cleanProfile.branch,
        semesterLabel: cleanProfile.semesterLabel,
        academicSession: cleanProfile.academicSession,
        collegeCriteriaPercentage:
          cleanProfile.collegeCriteriaPercentage ?? cleanProfile.targetPercentage,
        targetPercentage: cleanProfile.targetPercentage,
        workingDays: cleanProfile.workingDays,
        semesterStartDate: cleanProfile.semesterStartDate,
        semesterEndDate: cleanProfile.semesterEndDate,
        onboardingCompleted: true,
        updatedAt: serverTimestamp(),
      };

      if (existingProfileSnap.exists()) {
        batch.update(profileRef, {
          ...profilePayloadBase,
          academicYearEndDate: cleanProfile.academicYearEndDate
            ? cleanProfile.academicYearEndDate
            : deleteField(),
          avatarColor: cleanProfile.avatarColor ? cleanProfile.avatarColor : deleteField(),
          ...(includeExtendedSchema && cleanProfile.avatarStyle
            ? { avatarStyle: cleanProfile.avatarStyle }
            : {}),
        });
      } else {
        batch.set(profileRef, {
          uid: input.uid,
          role: 'student',
          email: sanitizeText(input.email, 160),
          ...profilePayloadBase,
          ...(cleanProfile.academicYearEndDate
            ? { academicYearEndDate: cleanProfile.academicYearEndDate }
            : {}),
          ...(cleanProfile.avatarColor ? { avatarColor: cleanProfile.avatarColor } : {}),
          ...(includeExtendedSchema && cleanProfile.avatarStyle
            ? { avatarStyle: cleanProfile.avatarStyle }
            : {}),
          createdAt: serverTimestamp(),
        });
      }

      const settingsPayload = existingSettingsSnap.exists()
        ? {
            ...existingSettingsSnap.data(),
            theme: cleanSettings.theme,
            ...(includeExtendedSchema
              ? { timeZone: existingSettingsSnap.data().timeZone || cleanSettings.timeZone }
              : {}),
            updatedAt: serverTimestamp(),
          }
        : {
            theme: cleanSettings.theme,
            enabled: cleanSettings.enabled,
            leadMinutes: cleanSettings.leadMinutes,
            classRemindersEnabled: cleanSettings.classRemindersEnabled,
            attendanceAlertsEnabled: cleanSettings.attendanceAlertsEnabled,
            dailySummaryEnabled: cleanSettings.dailySummaryEnabled,
            dailySummaryTime: cleanSettings.dailySummaryTime,
            weeklyReportEnabled: cleanSettings.weeklyReportEnabled,
            webEnabled: cleanSettings.webEnabled,
            mobileLocalEnabled: cleanSettings.mobileLocalEnabled,
            pushEnabled: cleanSettings.pushEnabled,
            fcmToken: cleanSettings.fcmToken ?? null,
            ...(includeExtendedSchema && cleanSettings.timeZone
              ? { timeZone: cleanSettings.timeZone }
              : {}),
            updatedAt: serverTimestamp(),
          };
      batch.set(settingsRef, settingsPayload);

      const createdSubjects: Subject[] = [];
      const createdSlots: TimetableSlot[] = [];

      for (const item of preparedSubjects) {
        const { subRef, cleanSub, cleanSlots } = item;
        const includeTarget = includeExtendedSchema && cleanSub.targetPercentage !== undefined;
        batch.set(subRef, {
          name: cleanSub.name,
          code: cleanSub.code,
          color: cleanSub.color,
          ...(cleanSub.faculty ? { faculty: cleanSub.faculty } : {}),
          ...(includeTarget ? { targetPercentage: cleanSub.targetPercentage } : {}),
          initialAttended: cleanSub.initialAttended,
          initialTotal: cleanSub.initialTotal,
          loggedAttended: 0,
          loggedTotal: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdSubjects.push(
          includeTarget
            ? item.subject
            : (() => {
                const rest = { ...item.subject };
                delete rest.targetPercentage;
                return rest;
              })()
        );

        for (const cleanSlot of cleanSlots) {
          const slotRef = doc(timetableCol);
          batch.set(slotRef, {
            subjectId: subRef.id,
            dayOfWeek: cleanSlot.dayOfWeek,
            startTime: cleanSlot.startTime,
            endTime: cleanSlot.endTime,
            ...(cleanSlot.room ? { room: cleanSlot.room } : {}),
            ...(cleanSlot.faculty ? { faculty: cleanSlot.faculty } : {}),
            active: cleanSlot.active,
          });

          createdSlots.push({
            id: slotRef.id,
            subjectId: subRef.id,
            dayOfWeek: cleanSlot.dayOfWeek,
            startTime: cleanSlot.startTime,
            endTime: cleanSlot.endTime,
            ...(cleanSlot.room ? { room: cleanSlot.room } : {}),
            ...(cleanSlot.faculty ? { faculty: cleanSlot.faculty } : {}),
            active: cleanSlot.active,
          });
        }
      }

      await withTimeout(batch.commit(), REPO_TIMEOUT_MS * 2, 'Save onboarding setup');
      return { subjects: createdSubjects, slots: createdSlots };
    };

    try {
      const res = await commitSetup(true);
      if (input.subjects.length > 0) {
        await clearSetupDraft(input.uid).catch(() => {});
      }
      logger.info('repo.onboarding.saved', {
        uid: input.uid,
        subjectCount: res.subjects.length,
        slotCount: res.slots.length,
      });
      return res;
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        const res = await commitSetup(false);
        if (input.subjects.length > 0) {
          await clearSetupDraft(input.uid).catch(() => {});
        }
        logger.info('repo.onboarding.saved_core_schema', {
          uid: input.uid,
          subjectCount: res.subjects.length,
          slotCount: res.slots.length,
        });
        return res;
      }
      throw err;
    }
  }

  async function updateProfile(
    uid: string,
    input: ProfileUpdateInput
  ): Promise<void> {
    if (!uid) throw new Error('User ID is required.');
    const validation = validateProfileInput(input);
    if (!validation.ok || !validation.data) {
      throw new Error(firstValidationError(validation.errors, 'Invalid profile data.'));
    }

    const db = resolveDb();
    const clean = validation.data;
    const profileRef = doc(db, 'users', uid, 'profile', 'default');

    const basePayload = {
      displayName: clean.displayName,
      collegeName: clean.collegeName,
      course: clean.course,
      branch: clean.branch,
      semesterLabel: clean.semesterLabel,
      academicSession: clean.academicSession,
      collegeCriteriaPercentage: clean.collegeCriteriaPercentage ?? clean.targetPercentage,
      targetPercentage: clean.targetPercentage,
      workingDays: clean.workingDays,
      semesterStartDate: clean.semesterStartDate,
      semesterEndDate: clean.semesterEndDate,
      academicYearEndDate: clean.academicYearEndDate
        ? clean.academicYearEndDate
        : deleteField(),
      avatarColor: clean.avatarColor ? clean.avatarColor : deleteField(),
      ...(typeof clean.onboardingCompleted === 'boolean'
        ? { onboardingCompleted: clean.onboardingCompleted }
        : {}),
      updatedAt: serverTimestamp(),
    };

    try {
      await withTimeout(
        updateDoc(profileRef, {
          ...basePayload,
          ...(clean.avatarStyle ? { avatarStyle: clean.avatarStyle } : {}),
        }),
        REPO_TIMEOUT_MS,
        'Update profile'
      );
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'not-found') {
        const authEmail = getFirebaseAuth()?.currentUser?.email ?? '';
        await withTimeout(
          setDoc(profileRef, {
            uid,
            role: 'student',
            email: sanitizeText(authEmail, 160),
            displayName: clean.displayName,
            collegeName: clean.collegeName,
            course: clean.course,
            branch: clean.branch,
            semesterLabel: clean.semesterLabel,
            academicSession: clean.academicSession,
            collegeCriteriaPercentage:
              clean.collegeCriteriaPercentage ?? clean.targetPercentage,
            targetPercentage: clean.targetPercentage,
            workingDays: clean.workingDays,
            semesterStartDate: clean.semesterStartDate,
            semesterEndDate: clean.semesterEndDate,
            ...(clean.academicYearEndDate
              ? { academicYearEndDate: clean.academicYearEndDate }
              : {}),
            ...(clean.avatarColor ? { avatarColor: clean.avatarColor } : {}),
            ...(clean.avatarStyle ? { avatarStyle: clean.avatarStyle } : {}),
            onboardingCompleted: Boolean(clean.onboardingCompleted ?? true),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
          REPO_TIMEOUT_MS,
          'Create profile fallback'
        );
      } else if (clean.avatarStyle && isPermissionDeniedError(err)) {
        // Fallback when live Firestore rules lag behind client schema extensions
        await withTimeout(
          updateDoc(profileRef, basePayload),
          REPO_TIMEOUT_MS,
          'Update profile'
        );
      } else {
        throw err;
      }
    }

    logger.info('repo.profile.updated', { uid });
  }

  async function addSubject(uid: string, input: SubjectInput): Promise<Subject> {
    if (!uid) throw new Error('User ID is required.');
    const validation = validateSubjectInput(input);
    if (!validation.ok || !validation.data) {
      throw new Error(firstValidationError(validation.errors, 'Invalid subject data.'));
    }

    const db = resolveDb();
    const clean = validation.data;
    const ref = doc(collection(db, 'users', uid, 'subjects'));

    const baseSubjectDoc = {
      name: clean.name,
      code: clean.code,
      color: clean.color,
      ...(clean.faculty ? { faculty: clean.faculty } : {}),
      initialAttended: clean.initialAttended,
      initialTotal: clean.initialTotal,
      loggedAttended: 0,
      loggedTotal: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    let includedCustomTarget = clean.targetPercentage !== undefined;
    try {
      await withTimeout(
        setDoc(ref, {
          ...baseSubjectDoc,
          ...(clean.targetPercentage !== undefined
            ? { targetPercentage: clean.targetPercentage }
            : {}),
        }),
        REPO_TIMEOUT_MS,
        'Add subject'
      );
    } catch (err) {
      if (includedCustomTarget && isPermissionDeniedError(err)) {
        includedCustomTarget = false;
        await withTimeout(setDoc(ref, baseSubjectDoc), REPO_TIMEOUT_MS, 'Add subject');
      } else {
        throw err;
      }
    }

    logger.info('repo.subject.added', { uid, subjectId: ref.id });

    return {
      id: ref.id,
      name: clean.name,
      code: clean.code,
      color: clean.color,
      ...(clean.faculty ? { faculty: clean.faculty } : {}),
      ...(includedCustomTarget && clean.targetPercentage !== undefined
        ? { targetPercentage: clean.targetPercentage }
        : {}),
      initialAttended: clean.initialAttended,
      initialTotal: clean.initialTotal,
      loggedAttended: 0,
      loggedTotal: 0,
    };
  }

  async function updateSubject(
    uid: string,
    subjectId: string,
    input: SubjectInput
  ): Promise<void> {
    if (!uid || !subjectId) throw new Error('User ID and subject ID are required.');
    const validation = validateSubjectInput(input);
    if (!validation.ok || !validation.data) {
      throw new Error(firstValidationError(validation.errors, 'Invalid subject data.'));
    }

    const db = resolveDb();
    const clean = validation.data;
    const ref = doc(db, 'users', uid, 'subjects', subjectId);

    const baseUpdate = {
      name: clean.name,
      code: clean.code,
      color: clean.color,
      faculty: clean.faculty ? clean.faculty : deleteField(),
      initialAttended: clean.initialAttended,
      initialTotal: clean.initialTotal,
      updatedAt: serverTimestamp(),
    };

    try {
      await withTimeout(
        updateDoc(ref, {
          ...baseUpdate,
          targetPercentage:
            clean.targetPercentage !== undefined ? clean.targetPercentage : deleteField(),
        }),
        REPO_TIMEOUT_MS,
        'Update subject'
      );
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        await withTimeout(updateDoc(ref, baseUpdate), REPO_TIMEOUT_MS, 'Update subject');
      } else {
        throw err;
      }
    }

    logger.info('repo.subject.updated', { uid, subjectId });
  }

  async function deleteSubject(uid: string, subjectId: string): Promise<number> {
    if (!uid || !subjectId) throw new Error('User ID and subject ID are required.');

    const db = resolveDb();
    const slotsQuery = query(
      collection(db, 'users', uid, 'timetable'),
      where('subjectId', '==', subjectId)
    );
    const slotSnap = await withTimeout(
      getDocs(slotsQuery),
      REPO_TIMEOUT_MS,
      'Fetch dependent timetable slots'
    );

    const subjectRef = doc(db, 'users', uid, 'subjects', subjectId);
    const allRefs = [subjectRef, ...slotSnap.docs.map((d) => d.ref)];

    for (let i = 0; i < allRefs.length; i += MAX_BATCH_OPS) {
      const batch = writeBatch(db);
      for (const ref of allRefs.slice(i, i + MAX_BATCH_OPS)) {
        batch.delete(ref);
      }
      await withTimeout(batch.commit(), REPO_TIMEOUT_MS, 'Delete subject and timetable slots');
    }

    logger.info('repo.subject.deleted', {
      uid,
      subjectId,
      deletedSlots: slotSnap.size,
    });

    return slotSnap.size;
  }

  async function addTimetableSlot(
    uid: string,
    input: TimetableSlotInput
  ): Promise<TimetableSlot> {
    if (!uid) throw new Error('User ID is required.');
    const validation = validateTimetableSlotInput(input);
    if (!validation.ok || !validation.data) {
      throw new Error(
        firstValidationError(validation.errors, 'Invalid timetable slot.')
      );
    }

    const db = resolveDb();
    const clean = validation.data;
    const ref = doc(collection(db, 'users', uid, 'timetable'));

    await withTimeout(
      setDoc(ref, {
        subjectId: clean.subjectId,
        dayOfWeek: clean.dayOfWeek,
        startTime: clean.startTime,
        endTime: clean.endTime,
        ...(clean.room ? { room: clean.room } : {}),
        ...(clean.faculty ? { faculty: clean.faculty } : {}),
        active: clean.active,
      }),
      REPO_TIMEOUT_MS,
      'Add timetable slot'
    );

    logger.info('repo.timetable.added', { uid, slotId: ref.id });

    return {
      id: ref.id,
      subjectId: clean.subjectId,
      dayOfWeek: clean.dayOfWeek,
      startTime: clean.startTime,
      endTime: clean.endTime,
      ...(clean.room ? { room: clean.room } : {}),
      ...(clean.faculty ? { faculty: clean.faculty } : {}),
      active: clean.active,
    };
  }

  async function updateTimetableSlot(
    uid: string,
    slotId: string,
    input: TimetableSlotInput
  ): Promise<void> {
    if (!uid || !slotId) throw new Error('User ID and slot ID are required.');
    const validation = validateTimetableSlotInput(input);
    if (!validation.ok || !validation.data) {
      throw new Error(
        firstValidationError(validation.errors, 'Invalid timetable slot.')
      );
    }

    const db = resolveDb();
    const clean = validation.data;
    const ref = doc(db, 'users', uid, 'timetable', slotId);

    // Note: intentionally never touches historical `attendance` documents so past attendance remains immutable.
    await withTimeout(
      updateDoc(ref, {
        subjectId: clean.subjectId,
        dayOfWeek: clean.dayOfWeek,
        startTime: clean.startTime,
        endTime: clean.endTime,
        room: clean.room ? clean.room : deleteField(),
        faculty: clean.faculty ? clean.faculty : deleteField(),
        active: clean.active,
      }),
      REPO_TIMEOUT_MS,
      'Update timetable slot'
    );

    logger.info('repo.timetable.updated', { uid, slotId });
  }

  async function deleteTimetableSlot(uid: string, slotId: string): Promise<void> {
    if (!uid || !slotId) throw new Error('User ID and slot ID are required.');

    const db = resolveDb();
    await withTimeout(
      deleteDoc(doc(db, 'users', uid, 'timetable', slotId)),
      REPO_TIMEOUT_MS,
      'Delete timetable slot'
    );

    logger.info('repo.timetable.deleted', { uid, slotId });
  }

  function toggleOrSetAttendance(
    input: ToggleAttendanceInput
  ): Promise<ToggleAttendanceResult> {
    const { uid, slot, date, action } = input;
    if (!uid) return Promise.reject(new Error('User ID is required.'));
    if (!slot.id || !slot.subjectId) {
      return Promise.reject(new Error('Timetable slot and subject ID are required.'));
    }
    if (!isValidDateKey(date)) {
      return Promise.reject(new Error(`Invalid attendance date: "${date}".`));
    }
    if (!isValidHHmm(slot.startTime) || !isValidHHmm(slot.endTime) || slot.startTime >= slot.endTime) {
      return Promise.reject(new Error('Invalid class timing for attendance record.'));
    }
    if (action !== 'toggle' && action !== null && !isValidAttendanceStatus(action)) {
      return Promise.reject(new Error('Invalid attendance status.'));
    }

    const cleanSubjectName = sanitizeText(input.subjectName, 80) || 'Class';
    const cleanRoom = slot.room ? sanitizeText(slot.room, 40) : '';
    const cleanFaculty = slot.faculty ? sanitizeText(slot.faculty, 80) : '';
    const logId = `${date}__${slot.id}`;
    const queueKey = `${uid}__${logId}`;

    const executeTransaction = async (): Promise<ToggleAttendanceResult> => {
      const db = resolveDb();
      const logRef = doc(db, 'users', uid, 'attendance', logId);
      const subjectRef = doc(db, 'users', uid, 'subjects', slot.subjectId);

      const txResult = await withTimeout(
        runTransaction(db, async (tx) => {
          const [logSnap, subjectSnap] = await Promise.all([
            tx.get(logRef),
            tx.get(subjectRef),
          ]);

          if (!subjectSnap.exists()) {
            throw new Error('Subject no longer exists.');
          }

          const rawPrev = logSnap.exists()
            ? logSnap.data().status === 'missed'
              ? 'absent'
              : logSnap.data().status
            : null;
          const prevStatus: AttendanceStatus | null = isValidAttendanceStatus(rawPrev)
            ? rawPrev
            : null;

          const nextStatus: AttendanceStatus | null =
            action === 'toggle'
              ? prevStatus === 'attended'
                ? null
                : 'attended'
              : action;

          const prevContrib = statusContribution(prevStatus);
          const nextContrib = statusContribution(nextStatus);
          const deltaAttended = nextContrib.attended - prevContrib.attended;
          const deltaTotal = nextContrib.total - prevContrib.total;

          if (nextStatus === null) {
            if (logSnap.exists()) {
              tx.delete(logRef);
            }
          } else {
            tx.set(logRef, {
              subjectId: slot.subjectId,
              subjectName: cleanSubjectName,
              slotId: slot.id,
              date,
              startTime: slot.startTime,
              endTime: slot.endTime,
              ...(cleanRoom ? { room: cleanRoom } : {}),
              ...(cleanFaculty ? { faculty: cleanFaculty } : {}),
              status: nextStatus,
              updatedAt: serverTimestamp(),
            });
          }

          if (deltaAttended !== 0 || deltaTotal !== 0) {
            const subjectData = subjectSnap.data();
            const currentLoggedAttended = Math.max(
              0,
              Math.floor(Number(subjectData.loggedAttended ?? 0))
            );
            const currentLoggedTotal = Math.max(
              currentLoggedAttended,
              Math.floor(Number(subjectData.loggedTotal ?? 0))
            );
            const nextLoggedAttended = Math.max(0, currentLoggedAttended + deltaAttended);
            const nextLoggedTotal = Math.max(
              nextLoggedAttended,
              currentLoggedTotal + deltaTotal
            );

            tx.update(subjectRef, {
              loggedAttended: nextLoggedAttended,
              loggedTotal: nextLoggedTotal,
              updatedAt: serverTimestamp(),
            });
          }

          return {
            logId,
            date,
            slotId: slot.id,
            subjectId: slot.subjectId,
            prevStatus,
            nextStatus,
            deltaAttended,
            deltaTotal,
          };
        }),
        REPO_TIMEOUT_MS,
        'Update attendance'
      );

      logger.info('repo.attendance.updated', {
        uid,
        logId,
        prevStatus: txResult.prevStatus,
        nextStatus: txResult.nextStatus,
      });

      return txResult;
    };

    const previous = slotQueues.get(queueKey) ?? Promise.resolve();
    const currentTask = previous.then(() => executeTransaction());
    const queueTail = currentTask
      .then(
        () => undefined,
        () => undefined
      )
      .finally(() => {
        if (slotQueues.get(queueKey) === queueTail) {
          slotQueues.delete(queueKey);
        }
      });

    slotQueues.set(queueKey, queueTail);
    return currentTask;
  }

  async function fetchAttendanceHistoryPage(
    filter: AttendanceHistoryFilter
  ): Promise<AttendanceHistoryPage> {
    if (!filter.uid) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    const db = resolveDb();
    const safePageSize = Math.min(50, Math.max(1, Math.floor(filter.pageSize ?? 20)));
    const constraints: QueryConstraint[] = [];

    if (filter.subjectId) {
      constraints.push(where('subjectId', '==', sanitizeText(filter.subjectId, 80)));
    }
    if (filter.status && isValidAttendanceStatus(filter.status)) {
      constraints.push(where('status', '==', filter.status));
    }
    if (filter.fromDate && isValidDateKey(filter.fromDate)) {
      constraints.push(where('date', '>=', filter.fromDate));
    }
    if (filter.toDate && isValidDateKey(filter.toDate)) {
      constraints.push(where('date', '<=', filter.toDate));
    }

    constraints.push(orderBy('date', 'desc'), orderBy('startTime', 'desc'));

    if (filter.cursor) {
      constraints.push(startAfter(filter.cursor));
    }

    constraints.push(limit(safePageSize + 1));

    const q = query(collection(db, 'users', filter.uid, 'attendance'), ...constraints);
    const snap = await withTimeout(
      getDocs(q),
      REPO_TIMEOUT_MS,
      'Fetch attendance history'
    );

    const hasMore = snap.docs.length > safePageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, safePageSize) : snap.docs;
    const items = pageDocs.map((d) => mapAttendanceDoc(d.id, d.data()));
    const nextCursor = hasMore ? pageDocs[pageDocs.length - 1] ?? null : null;

    return { items, nextCursor, hasMore };
  }

  async function saveUserSettings(
    uid: string,
    input: UserSettingsInput
  ): Promise<void> {
    if (!uid) throw new Error('User ID is required.');
    const validation = validateUserSettingsInput(input);
    if (!validation.ok || !validation.data) {
      throw new Error(
        firstValidationError(validation.errors, 'Invalid settings preferences.')
      );
    }

    const db = resolveDb();
    const clean = validation.data;
    const ref = doc(db, 'users', uid, 'settings', 'default');

    const baseSettings = {
      ...clean,
      fcmToken: clean.fcmToken ?? null,
      updatedAt: serverTimestamp(),
    };
    delete (baseSettings as { timeZone?: string }).timeZone;
    const timeZone = clean.timeZone || resolveLocalTimeZone();

    try {
      await withTimeout(
        setDoc(ref, {
          ...baseSettings,
          timeZone,
        }),
        REPO_TIMEOUT_MS,
        'Save settings'
      );
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        await withTimeout(setDoc(ref, baseSettings), REPO_TIMEOUT_MS, 'Save settings');
      } else {
        throw err;
      }
    }

    logger.info('repo.settings.saved', { uid, theme: clean.theme, leadMinutes: clean.leadMinutes });
  }

  async function resetSemesterData(uid: string): Promise<{ clearedLogs: number }> {
    if (!uid) throw new Error('User ID is required.');

    const db = resolveDb();
    const [subjectsSnap, logsSnap] = await withTimeout(
      Promise.all([
        getDocs(collection(db, 'users', uid, 'subjects')),
        getDocs(collection(db, 'users', uid, 'attendance')),
      ]),
      REPO_TIMEOUT_MS,
      'Load semester records for reset'
    );

    type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;
    const ops: BatchOp[] = [];

    for (const subDoc of subjectsSnap.docs) {
      ops.push((batch) => {
        batch.update(subDoc.ref, {
          loggedAttended: 0,
          loggedTotal: 0,
          updatedAt: serverTimestamp(),
        });
      });
    }

    for (const logDoc of logsSnap.docs) {
      ops.push((batch) => {
        batch.delete(logDoc.ref);
      });
    }

    for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
      const batch = writeBatch(db);
      for (const apply of ops.slice(i, i + MAX_BATCH_OPS)) {
        apply(batch);
      }
      await withTimeout(batch.commit(), REPO_TIMEOUT_MS, 'Reset semester attendance');
    }

    logger.info('repo.semester.reset', { uid, clearedLogs: logsSnap.size });
    return { clearedLogs: logsSnap.size };
  }

  async function exportAllUserData(uid: string): Promise<{
    exportedAt: string;
    profile: DocumentData | null;
    subjects: Array<DocumentData & { id: string }>;
    timetable: Array<DocumentData & { id: string }>;
    attendance: Array<DocumentData & { id: string }>;
  }> {
    if (!uid) throw new Error('User ID is required.');
    const db = resolveDb();
    const [profileSnap, subjectsSnap, timetableSnap, attendanceSnap] = await withTimeout(
      Promise.all([
        getDoc(doc(db, 'users', uid, 'profile', 'default')),
        getDocs(collection(db, 'users', uid, 'subjects')),
        getDocs(collection(db, 'users', uid, 'timetable')),
        getDocs(
          query(collection(db, 'users', uid, 'attendance'), orderBy('date', 'desc'))
        ),
      ]),
      REPO_TIMEOUT_MS,
      'Export attendance data'
    );

    return {
      exportedAt: new Date().toISOString(),
      profile: profileSnap.exists() ? profileSnap.data() : null,
      subjects: subjectsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      timetable: timetableSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      attendance: attendanceSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    };
  }

  async function deleteAllUserData(uid: string): Promise<void> {
    if (!uid) throw new Error('User ID is required.');
    const db = resolveDb();
    const [subjectsSnap, timetableSnap, attendanceSnap] = await withTimeout(
      Promise.all([
        getDocs(collection(db, 'users', uid, 'subjects')),
        getDocs(collection(db, 'users', uid, 'timetable')),
        getDocs(collection(db, 'users', uid, 'attendance')),
      ]),
      REPO_TIMEOUT_MS,
      'Fetch user records for deletion'
    );

    const refs = [
      doc(db, 'users', uid, 'profile', 'default'),
      doc(db, 'users', uid, 'settings', 'default'),
      ...subjectsSnap.docs.map((d) => d.ref),
      ...timetableSnap.docs.map((d) => d.ref),
      ...attendanceSnap.docs.map((d) => d.ref),
    ];

    for (let i = 0; i < refs.length; i += MAX_BATCH_OPS) {
      const batch = writeBatch(db);
      for (const ref of refs.slice(i, i + MAX_BATCH_OPS)) {
        batch.delete(ref);
      }
      await withTimeout(batch.commit(), REPO_TIMEOUT_MS, 'Delete user workspace data');
    }

    clearLocalSetupDraft(uid);
    logger.info('repo.account.data_deleted', { uid });
    await deleteDoc(doc(db, 'users', uid, 'setupDraft', 'default')).catch(() => {});
  }

  function subscribeSetupDraft(
    uid: string,
    onData: (draft: SetupDraftData | null) => void,
    onError?: (error: Error) => void
  ): Unsubscribe {
    const localDraft = readLocalSetupDraft(uid);
    onData(localDraft);

    const db = resolveOptionalDb();
    if (!uid || !db) {
      return () => {};
    }

    const ref = doc(db, 'users', uid, 'setupDraft', 'default');
    return onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          onData(readLocalSetupDraft(uid));
          return;
        }
        const parsed = parseSetupDraftJson(snap.data().draftJson);
        if (parsed) {
          const currentLocal = readLocalSetupDraft(uid);
          const pickLocal =
            currentLocal?.updatedAt &&
            parsed.updatedAt &&
            currentLocal.updatedAt > parsed.updatedAt;
          const resolved = pickLocal ? currentLocal : parsed;
          writeLocalSetupDraft(uid, resolved);
          onData(resolved);
        }
      },
      (error) => {
        if (isPermissionDeniedError(error)) {
          onData(readLocalSetupDraft(uid));
          return;
        }
        logger.error('repo.subscribeSetupDraft.error', { uid, error });
        onError?.(error);
      }
    );
  }

  async function saveSetupDraft(uid: string, draft: SetupDraftData): Promise<void> {
    if (!uid) return;
    const stamped: SetupDraftData = {
      ...draft,
      updatedAt: draft.updatedAt || new Date().toISOString(),
    };
    writeLocalSetupDraft(uid, stamped);

    const db = resolveOptionalDb();
    if (!db) return;

    const draftJson = JSON.stringify(stamped);
    if (draftJson.length > 32_768) {
      return;
    }

    try {
      await withTimeout(
        setDoc(doc(db, 'users', uid, 'setupDraft', 'default'), {
          draftJson,
          updatedAt: serverTimestamp(),
        }),
        REPO_TIMEOUT_MS,
        'Save setup draft'
      );
      logger.info('repo.setupDraft.saved', { uid, stage: stamped.stage });
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        logger.warn('repo.setupDraft.local_fallback', { uid });
        return;
      }
      throw err;
    }
  }

  async function clearSetupDraft(uid: string): Promise<void> {
    if (!uid) return;
    clearLocalSetupDraft(uid);
    const db = resolveOptionalDb();
    if (!db) return;

    try {
      await withTimeout(
        deleteDoc(doc(db, 'users', uid, 'setupDraft', 'default')),
        REPO_TIMEOUT_MS,
        'Clear setup draft'
      );
    } catch (err) {
      if (!isPermissionDeniedError(err)) {
        logger.warn('repo.setupDraft.clear_failed', { uid, error: err });
      }
    }
  }

  return {
    subscribeProfile,
    subscribeSubjects,
    subscribeTimetable,
    subscribeAttendanceLogsByDate,
    subscribeSemesterAttendanceLogs,
    subscribeSettings,
    subscribeSetupDraft,
    saveSetupDraft,
    clearSetupDraft,
    saveOnboardingSetup,
    updateProfile,
    addSubject,
    updateSubject,
    deleteSubject,
    addTimetableSlot,
    updateTimetableSlot,
    deleteTimetableSlot,
    toggleOrSetAttendance,
    fetchAttendanceHistoryPage,
    saveUserSettings,
    resetSemesterData,
    exportAllUserData,
    deleteAllUserData,
  };
}

const defaultRepo = createAttendanceRepo();

export const subscribeProfile = defaultRepo.subscribeProfile;
export const subscribeSubjects = defaultRepo.subscribeSubjects;
export const subscribeTimetable = defaultRepo.subscribeTimetable;
export const subscribeAttendanceLogsByDate = defaultRepo.subscribeAttendanceLogsByDate;
export const subscribeSemesterAttendanceLogs = defaultRepo.subscribeSemesterAttendanceLogs;
export const subscribeSettings = defaultRepo.subscribeSettings;
export const subscribeSetupDraft = defaultRepo.subscribeSetupDraft;
export const saveSetupDraft = defaultRepo.saveSetupDraft;
export const clearSetupDraft = defaultRepo.clearSetupDraft;
export const saveOnboardingSetup = defaultRepo.saveOnboardingSetup;
export const updateProfile = defaultRepo.updateProfile;
export const addSubject = defaultRepo.addSubject;
export const updateSubject = defaultRepo.updateSubject;
export const deleteSubject = defaultRepo.deleteSubject;
export const addTimetableSlot = defaultRepo.addTimetableSlot;
export const updateTimetableSlot = defaultRepo.updateTimetableSlot;
export const deleteTimetableSlot = defaultRepo.deleteTimetableSlot;
export const toggleOrSetAttendance = defaultRepo.toggleOrSetAttendance;
export const fetchAttendanceHistoryPage = defaultRepo.fetchAttendanceHistoryPage;
export const saveUserSettings = defaultRepo.saveUserSettings;
export const resetSemesterData = defaultRepo.resetSemesterData;
export const exportAllUserData = defaultRepo.exportAllUserData;
export const deleteAllUserData = defaultRepo.deleteAllUserData;
