import type {
  AttendanceRecord,
  DayOfWeek,
  ScheduledClassItem,
  Subject,
  TimetableSlot,
} from '../types/domain';

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const DEFAULT_WORKING_DAYS: readonly DayOfWeek[] = [1, 2, 3, 4, 5];

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatLocalHHmm(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function parseLocalDateKey(dateKey: string): Date {
  const match = DATE_KEY_RE.exec(dateKey.trim());
  if (!match) {
    throw new Error(`Invalid local date key: "${dateKey}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    throw new Error(`Calendar date out of range: "${dateKey}".`);
  }
  return parsed;
}

export function addLocalDays(date: Date, days: number): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
    date.getMilliseconds()
  );
}

export function buildLocalDateTime(dateKey: string, hhmm: string): Date {
  const base = parseLocalDateKey(dateKey);
  const timeMatch = TIME_HHMM_RE.exec(hhmm.trim());
  if (!timeMatch) {
    throw new Error(`Invalid time string: "${hhmm}". Expected HH:mm.`);
  }
  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  return new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, minutes, 0, 0);
}

export function formatTime12h(hhmm: string): string {
  const match = TIME_HHMM_RE.exec(hhmm.trim());
  if (!match) {
    return hhmm;
  }
  const hour24 = Number(match[1]);
  const minute = match[2];
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute} ${period}`;
}

export function formatCountdownLabel(minutes: number): string {
  if (minutes <= 0) return 'now';
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? 'min' : 'mins'}`;
  const hours = Math.floor(minutes / 60);
  const remMins = minutes % 60;
  if (remMins === 0) return `in ${hours}h`;
  return `in ${hours}h ${remMins}m`;
}

export function getGreetingPrefix(now: Date = new Date()): string {
  const h = now.getHours();
  if (h < 12) return 'Good Morning';
  if (h < 17) return 'Good Afternoon';
  return 'Good Evening';
}

function compareSlotsByTime(a: TimetableSlot, b: TimetableSlot): number {
  const startCmp = a.startTime.localeCompare(b.startTime);
  if (startCmp !== 0) return startCmp;
  const endCmp = a.endTime.localeCompare(b.endTime);
  if (endCmp !== 0) return endCmp;
  return a.id.localeCompare(b.id);
}

export function getTodaySchedule(
  slots: TimetableSlot[],
  subjects: Subject[],
  todayLogs: AttendanceRecord[],
  date: Date = new Date()
): ScheduledClassItem[] {
  const targetDow = date.getDay() as DayOfWeek;
  const subjectById = new Map<string, Subject>();
  for (const subject of subjects) {
    subjectById.set(subject.id, subject);
  }

  const logBySlotId = new Map<string, AttendanceRecord>();
  for (const log of todayLogs) {
    logBySlotId.set(log.slotId, log);
  }

  const matchingSlots = slots
    .filter((slot) => slot.active && slot.dayOfWeek === targetDow && subjectById.has(slot.subjectId))
    .sort(compareSlotsByTime);

  const scheduledIds = new Set(matchingSlots.map((slot) => slot.id));
  const regularItems: ScheduledClassItem[] = matchingSlots.map((slot) => {
    const subject = subjectById.get(slot.subjectId)!;
    const log = logBySlotId.get(slot.id) ?? null;
    return {
      slot,
      subject,
      status: log ? log.status : null,
      log,
    };
  });

  // Also display any ad-hoc / extra classes logged for this date that are not part of the weekly template
  const extraItems: ScheduledClassItem[] = todayLogs
    .filter((log) => !scheduledIds.has(log.slotId) && subjectById.has(log.subjectId))
    .map((log) => ({
      slot: {
        id: log.slotId,
        subjectId: log.subjectId,
        dayOfWeek: targetDow,
        startTime: log.startTime,
        endTime: log.endTime,
        ...(log.room ? { room: log.room } : {}),
        ...(log.faculty ? { faculty: log.faculty } : {}),
        active: true,
      },
      subject: subjectById.get(log.subjectId)!,
      status: log.status,
      log,
    }));

  return [...regularItems, ...extraItems].sort((a, b) => compareSlotsByTime(a.slot, b.slot));
}

export interface WeeklyScheduleEntry {
  slot: TimetableSlot;
  subject: Subject;
}

export function getWeeklyScheduleByDay(
  slots: TimetableSlot[],
  subjects: Subject[],
  options: { includeInactive?: boolean } = {}
): Record<DayOfWeek, WeeklyScheduleEntry[]> {
  const includeInactive = options.includeInactive ?? false;
  const subjectById = new Map<string, Subject>();
  for (const subject of subjects) {
    subjectById.set(subject.id, subject);
  }

  const grouped: Record<DayOfWeek, WeeklyScheduleEntry[]> = {
    0: [],
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
    6: [],
  };

  const filtered = slots
    .filter((slot) => (includeInactive || slot.active) && subjectById.has(slot.subjectId))
    .sort(compareSlotsByTime);

  for (const slot of filtered) {
    const subject = subjectById.get(slot.subjectId)!;
    grouped[slot.dayOfWeek].push({ slot, subject });
  }

  return grouped;
}

export interface CurrentAndNextClassInfo {
  current: {
    slot: TimetableSlot;
    subject: Subject;
    minutesLeft: number;
  } | null;
  next: {
    slot: TimetableSlot;
    subject: Subject;
    dateKey: string;
    isToday: boolean;
    dayLabel: string;
    minutesUntil: number;
    countdownLabel: string;
  } | null;
}

export function getCurrentAndNextClass(params: {
  slots: TimetableSlot[];
  subjects: Subject[];
  now?: Date;
  workingDays?: DayOfWeek[];
}): CurrentAndNextClassInfo {
  const now = params.now ?? new Date();
  const workingSet = params.workingDays?.length
    ? new Set<DayOfWeek>(params.workingDays)
    : null;
  const subjectById = new Map<string, Subject>();
  for (const s of params.subjects) subjectById.set(s.id, s);

  const activeSlots = params.slots
    .filter(
      (slot) =>
        slot.active &&
        subjectById.has(slot.subjectId) &&
        (!workingSet || workingSet.has(slot.dayOfWeek))
    )
    .sort(compareSlotsByTime);

  if (activeSlots.length === 0) {
    return { current: null, next: null };
  }

  const todayKey = formatLocalDateKey(now);
  const nowMs = now.getTime();
  const todayDow = now.getDay() as DayOfWeek;

  let current: CurrentAndNextClassInfo['current'] = null;
  for (const slot of activeSlots) {
    if (slot.dayOfWeek !== todayDow) continue;
    const startDt = buildLocalDateTime(todayKey, slot.startTime);
    const endDt = buildLocalDateTime(todayKey, slot.endTime);
    if (nowMs >= startDt.getTime() && nowMs < endDt.getTime()) {
      const minutesLeft = Math.max(1, Math.ceil((endDt.getTime() - nowMs) / 60_000));
      current = { slot, subject: subjectById.get(slot.subjectId)!, minutesLeft };
      break;
    }
  }

  let next: CurrentAndNextClassInfo['next'] = null;
  for (let offset = 0; offset < 7; offset += 1) {
    const candidateDate = addLocalDays(now, offset);
    const dateKey = formatLocalDateKey(candidateDate);
    const dow = candidateDate.getDay() as DayOfWeek;
    const daySlots = activeSlots.filter((s) => s.dayOfWeek === dow);
    for (const slot of daySlots) {
      const startDt = buildLocalDateTime(dateKey, slot.startTime);
      if (startDt.getTime() > nowMs) {
        const minutesUntil = Math.max(1, Math.ceil((startDt.getTime() - nowMs) / 60_000));
        const dayLabel =
          offset === 0
            ? 'Today'
            : offset === 1
              ? 'Tomorrow'
              : candidateDate.toLocaleDateString(undefined, { weekday: 'short' });
        const countdownLabel =
          offset === 0
            ? formatCountdownLabel(minutesUntil)
            : `${dayLabel} ${formatTime12h(slot.startTime)}`;
        next = {
          slot,
          subject: subjectById.get(slot.subjectId)!,
          dateKey,
          isToday: offset === 0,
          dayLabel,
          minutesUntil,
          countdownLabel,
        };
        break;
      }
    }
    if (next) break;
  }

  return { current, next };
}

export interface CountRemainingClassesParams {
  slots: TimetableSlot[];
  now: Date;
  endDate: string;
  todayLoggedSlotIds: ReadonlySet<string>;
  subjectId?: string;
  validSubjectIds?: ReadonlySet<string>;
  workingDays?: readonly DayOfWeek[];
}

export function countRemainingToday(params: {
  slots: TimetableSlot[];
  now: Date;
  todayLoggedSlotIds: ReadonlySet<string>;
  endDate?: string;
  subjectId?: string;
  validSubjectIds?: ReadonlySet<string>;
  workingDays?: readonly DayOfWeek[];
}): number {
  const todayKey = formatLocalDateKey(params.now);
  if (params.endDate && todayKey > params.endDate) {
    return 0;
  }
  const todayDow = params.now.getDay() as DayOfWeek;
  if (params.workingDays?.length && !params.workingDays.includes(todayDow)) {
    return 0;
  }
  const nowHHmm = formatLocalHHmm(params.now);

  let count = 0;
  for (const slot of params.slots) {
    if (!slot.active) continue;
    if (params.validSubjectIds && !params.validSubjectIds.has(slot.subjectId)) continue;
    if (params.subjectId && slot.subjectId !== params.subjectId) continue;
    if (slot.dayOfWeek !== todayDow) continue;
    if (params.todayLoggedSlotIds.has(slot.id)) continue;
    if (slot.endTime > nowHHmm) {
      count += 1;
    }
  }
  return count;
}

export function countRemainingClasses(params: CountRemainingClassesParams): number {
  const todayKey = formatLocalDateKey(params.now);
  if (!DATE_KEY_RE.test(params.endDate) || todayKey > params.endDate) {
    return 0;
  }

  const workingSet = params.workingDays?.length
    ? new Set<DayOfWeek>(params.workingDays)
    : null;

  const activeSlots = params.slots.filter(
    (slot) =>
      slot.active &&
      (!workingSet || workingSet.has(slot.dayOfWeek)) &&
      (!params.validSubjectIds || params.validSubjectIds.has(slot.subjectId)) &&
      (!params.subjectId || slot.subjectId === params.subjectId)
  );
  if (activeSlots.length === 0) {
    return 0;
  }

  let total = countRemainingToday({
    slots: activeSlots,
    now: params.now,
    todayLoggedSlotIds: params.todayLoggedSlotIds,
    endDate: params.endDate,
    workingDays: params.workingDays,
  });

  if (todayKey === params.endDate) {
    return total;
  }

  const endParsed = parseLocalDateKey(params.endDate);
  const tomorrowUtcMs = Date.UTC(
    params.now.getFullYear(),
    params.now.getMonth(),
    params.now.getDate() + 1
  );
  const endUtcMs = Date.UTC(
    endParsed.getFullYear(),
    endParsed.getMonth(),
    endParsed.getDate()
  );
  const futureDays = Math.floor((endUtcMs - tomorrowUtcMs) / 86_400_000) + 1;
  if (futureDays <= 0) {
    return total;
  }

  const fullWeeks = Math.floor(futureDays / 7);
  const extraDays = futureDays % 7;
  const startDow = new Date(tomorrowUtcMs).getUTCDay();

  const weekdayOccurrences = [
    fullWeeks,
    fullWeeks,
    fullWeeks,
    fullWeeks,
    fullWeeks,
    fullWeeks,
    fullWeeks,
  ];
  for (let offset = 0; offset < extraDays; offset += 1) {
    weekdayOccurrences[(startDow + offset) % 7] += 1;
  }

  for (const slot of activeSlots) {
    total += weekdayOccurrences[slot.dayOfWeek];
  }

  return total;
}

export function computeRemainingCounts(params: {
  slots: TimetableSlot[];
  now: Date;
  semesterEndDate: string;
  academicYearEndDate?: string;
  todayLoggedSlotIds: ReadonlySet<string>;
  subjectId?: string;
  validSubjectIds?: ReadonlySet<string>;
  workingDays?: readonly DayOfWeek[];
}): {
  remainingToday: number;
  remainingSemester: number;
  remainingYear: number;
} {
  const remainingToday = countRemainingToday({
    slots: params.slots,
    now: params.now,
    todayLoggedSlotIds: params.todayLoggedSlotIds,
    endDate: params.semesterEndDate,
    subjectId: params.subjectId,
    validSubjectIds: params.validSubjectIds,
    workingDays: params.workingDays,
  });

  const remainingSemester = countRemainingClasses({
    slots: params.slots,
    now: params.now,
    endDate: params.semesterEndDate,
    todayLoggedSlotIds: params.todayLoggedSlotIds,
    subjectId: params.subjectId,
    validSubjectIds: params.validSubjectIds,
    workingDays: params.workingDays,
  });

  const hasYearDate =
    typeof params.academicYearEndDate === 'string' &&
    DATE_KEY_RE.test(params.academicYearEndDate.trim());

  const remainingYear = hasYearDate
    ? countRemainingClasses({
        slots: params.slots,
        now: params.now,
        endDate: params.academicYearEndDate!.trim(),
        todayLoggedSlotIds: params.todayLoggedSlotIds,
        subjectId: params.subjectId,
        validSubjectIds: params.validSubjectIds,
        workingDays: params.workingDays,
      })
    : remainingSemester * 2;

  return {
    remainingToday,
    remainingSemester,
    remainingYear,
  };
}

export interface TargetReachEstimate {
  dateKey: string;
  date: Date;
  withinSemester: boolean;
}

const MAX_REACH_HORIZON_DAYS = 730;

export function estimateTargetReachDate(params: {
  slots: TimetableSlot[];
  now: Date;
  classesNeeded: number;
  todayLoggedSlotIds: ReadonlySet<string>;
  semesterEndDate?: string;
  subjectId?: string;
  validSubjectIds?: ReadonlySet<string>;
  workingDays?: readonly DayOfWeek[];
}): TargetReachEstimate | null {
  if (!Number.isFinite(params.classesNeeded) || params.classesNeeded <= 0) {
    return null;
  }

  const workingSet = params.workingDays?.length
    ? new Set<DayOfWeek>(params.workingDays)
    : null;

  const needed = Math.ceil(params.classesNeeded);
  const activeSlots = params.slots.filter(
    (slot) =>
      slot.active &&
      (!workingSet || workingSet.has(slot.dayOfWeek)) &&
      (!params.validSubjectIds || params.validSubjectIds.has(slot.subjectId)) &&
      (!params.subjectId || slot.subjectId === params.subjectId)
  );
  if (activeSlots.length === 0) {
    return null;
  }

  const semEndTrimmed = params.semesterEndDate?.trim() ?? '';
  const hasValidSemEnd = DATE_KEY_RE.test(semEndTrimmed);
  const todayBase = new Date(
    params.now.getFullYear(),
    params.now.getMonth(),
    params.now.getDate(),
    0,
    0,
    0,
    0
  );

  let cumulative = countRemainingToday({
    slots: activeSlots,
    now: params.now,
    todayLoggedSlotIds: params.todayLoggedSlotIds,
    workingDays: params.workingDays,
  });

  if (cumulative >= needed) {
    const dateKey = formatLocalDateKey(todayBase);
    return {
      dateKey,
      date: todayBase,
      withinSemester: !hasValidSemEnd || dateKey <= semEndTrimmed,
    };
  }

  const countsByDow = [0, 0, 0, 0, 0, 0, 0];
  for (const slot of activeSlots) {
    countsByDow[slot.dayOfWeek] += 1;
  }

  for (let offset = 1; offset <= MAX_REACH_HORIZON_DAYS; offset += 1) {
    const candidate = addLocalDays(todayBase, offset);
    cumulative += countsByDow[candidate.getDay()];
    if (cumulative >= needed) {
      const dateKey = formatLocalDateKey(candidate);
      return {
        dateKey,
        date: candidate,
        withinSemester: !hasValidSemEnd || dateKey <= semEndTrimmed,
      };
    }
  }

  return null;
}

export function countClassesInDayOrWeek(params: {
  slots: TimetableSlot[];
  subjects: Subject[];
  workingDays: readonly DayOfWeek[];
  now?: Date;
  subjectId?: string;
}): { classesPerDay: number; classesPerWeek: number } {
  const now = params.now ?? new Date();
  const validSubjectIds = new Set(params.subjects.map((s) => s.id));
  const workingSet = new Set<DayOfWeek>(
    params.workingDays.length ? params.workingDays : DEFAULT_WORKING_DAYS
  );
  const active = params.slots.filter(
    (s) =>
      s.active &&
      workingSet.has(s.dayOfWeek) &&
      validSubjectIds.has(s.subjectId) &&
      (!params.subjectId || s.subjectId === params.subjectId)
  );

  const classesPerWeek = active.length;
  const todayDow = now.getDay() as DayOfWeek;
  const todayCount = active.filter((s) => s.dayOfWeek === todayDow).length;
  const classesPerDay =
    todayCount > 0
      ? todayCount
      : workingSet.size > 0
        ? Math.max(1, Math.round(classesPerWeek / workingSet.size))
        : classesPerWeek;

  return { classesPerDay, classesPerWeek };
}
