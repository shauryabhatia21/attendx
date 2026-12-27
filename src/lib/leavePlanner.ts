import {
  calculateSafeBunks,
  classesNeededToReachTarget,
  getSubjectTotals,
  normalizeTargetPercentage,
} from './attendanceMath';
import {
  addLocalDays,
  countRemainingClasses,
  countRemainingToday,
  formatLocalDateKey,
  parseLocalDateKey,
} from './timetable';
import type {
  AttendanceRecord,
  DayOfWeek,
  Subject,
  TimetableSlot,
} from '../types/domain';

const MAX_WALK_DAYS = 730;
const MAX_SAFE_LEAVE_SCAN_DAYS = 180;

export interface LeaveSimulationInput {
  fromDate: string;
  toDate: string;
  assumeAttendUntilLeave?: boolean;
  subjects: Subject[];
  slots: TimetableSlot[];
  todayLogs: AttendanceRecord[];
  now?: Date;
  collegeCriteriaPct: number;
  personalGoalPct?: number;
  semesterEndDate?: string;
  workingDays?: readonly DayOfWeek[];
}

export interface SubjectLeaveImpact {
  subject: Subject;
  preLeaveAttended: number;
  preLeaveTotal: number;
  preLeavePct: number | null;
  missedDuringLeave: number;
  postLeaveAttended: number;
  postLeaveTotal: number;
  postLeavePct: number | null;
  safeAfterLeave: boolean;
  classesToRecover: number;
  reachable: boolean;
  recoveryCalendarDays: number | null;
  recoveryClassDays: number | null;
  recoveryDateKey: string | null;
  withinSemester: boolean;
}

export interface LeaveSimulationResult {
  fromDate: string;
  toDate: string;
  leaveCalendarDays: number;
  assumeAttendUntilLeave: boolean;
  preLeaveClassesAttended: number;
  missedDuringLeave: number;
  baselineAttended: number;
  baselineTotal: number;
  baselinePct: number | null;
  postLeaveAttended: number;
  postLeaveTotal: number;
  postLeavePct: number | null;
  collegeCriteriaPct: number;
  personalGoalPct: number;
  safeAfterLeave: boolean;
  classesToRecover: number;
  reachable: boolean;
  recoveryCalendarDays: number | null;
  recoveryClassDays: number | null;
  recoveryDateKey: string | null;
  withinSemester: boolean;
  goalClassesToRecover: number;
  goalRecoveryCalendarDays: number | null;
  goalRecoveryDateKey: string | null;
  maxSafeLeaveDays: number | null;
  subjectImpacts: SubjectLeaveImpact[];
}

function buildWeekdaySlotCounts(
  slots: TimetableSlot[],
  validSubjectIds: ReadonlySet<string>,
  workingDays?: readonly DayOfWeek[],
  subjectId?: string
): number[] {
  const workingSet = workingDays?.length ? new Set<DayOfWeek>(workingDays) : null;
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const slot of slots) {
    if (!slot.active) continue;
    if (workingSet && !workingSet.has(slot.dayOfWeek)) continue;
    if (!validSubjectIds.has(slot.subjectId)) continue;
    if (subjectId && slot.subjectId !== subjectId) continue;
    counts[slot.dayOfWeek] += 1;
  }
  return counts;
}

function countFutureDateRangeSlots(params: {
  startDate: Date;
  endDate: Date;
  countsByDow: number[];
}): number {
  const startUtc = Date.UTC(
    params.startDate.getFullYear(),
    params.startDate.getMonth(),
    params.startDate.getDate()
  );
  const endUtc = Date.UTC(
    params.endDate.getFullYear(),
    params.endDate.getMonth(),
    params.endDate.getDate()
  );
  if (endUtc < startUtc) {
    return 0;
  }

  const totalDays = Math.floor((endUtc - startUtc) / 86_400_000) + 1;
  const fullWeeks = Math.floor(totalDays / 7);
  const extraDays = totalDays % 7;
  const startDow = new Date(startUtc).getUTCDay();

  const occurrences = [
    fullWeeks,
    fullWeeks,
    fullWeeks,
    fullWeeks,
    fullWeeks,
    fullWeeks,
    fullWeeks,
  ];
  for (let offset = 0; offset < extraDays; offset += 1) {
    occurrences[(startDow + offset) % 7] += 1;
  }

  let total = 0;
  for (let dow = 0; dow < 7; dow += 1) {
    total += occurrences[dow] * params.countsByDow[dow];
  }
  return total;
}

function countClassesMissedInLeaveRange(params: {
  fromDate: Date;
  toDate: Date;
  now: Date;
  todayLoggedSlotIds: ReadonlySet<string>;
  slots: TimetableSlot[];
  validSubjectIds: ReadonlySet<string>;
  workingDays?: readonly DayOfWeek[];
  subjectId?: string;
}): number {
  const todayBase = new Date(
    params.now.getFullYear(),
    params.now.getMonth(),
    params.now.getDate(),
    0,
    0,
    0,
    0
  );
  const tomorrowBase = addLocalDays(todayBase, 1);

  if (params.toDate.getTime() < todayBase.getTime()) {
    return 0;
  }

  let total = 0;
  const effectiveStart =
    params.fromDate.getTime() < todayBase.getTime() ? todayBase : params.fromDate;

  if (effectiveStart.getTime() === todayBase.getTime()) {
    total += countRemainingToday({
      slots: params.slots,
      now: params.now,
      todayLoggedSlotIds: params.todayLoggedSlotIds,
      subjectId: params.subjectId,
      validSubjectIds: params.validSubjectIds,
      workingDays: params.workingDays,
    });
  }

  const futureStart =
    effectiveStart.getTime() <= todayBase.getTime() ? tomorrowBase : effectiveStart;
  if (params.toDate.getTime() >= futureStart.getTime()) {
    const countsByDow = buildWeekdaySlotCounts(
      params.slots,
      params.validSubjectIds,
      params.workingDays,
      params.subjectId
    );
    total += countFutureDateRangeSlots({
      startDate: futureStart,
      endDate: params.toDate,
      countsByDow,
    });
  }

  return total;
}

function walkRecoveryDaysAfterLeave(params: {
  toDate: Date;
  classesNeeded: number;
  countsByDow: number[];
  semesterEndDateKey: string;
}): {
  recoveryCalendarDays: number | null;
  recoveryClassDays: number | null;
  recoveryDateKey: string | null;
  withinSemester: boolean;
} {
  if (params.classesNeeded <= 0) {
    return {
      recoveryCalendarDays: 0,
      recoveryClassDays: 0,
      recoveryDateKey: null,
      withinSemester: true,
    };
  }

  const totalWeeklySlots = params.countsByDow.reduce((sum, n) => sum + n, 0);
  if (totalWeeklySlots === 0) {
    return {
      recoveryCalendarDays: null,
      recoveryClassDays: null,
      recoveryDateKey: null,
      withinSemester: false,
    };
  }

  let cumulative = 0;
  let classDays = 0;

  for (let offset = 1; offset <= MAX_WALK_DAYS; offset += 1) {
    const candidate = addLocalDays(params.toDate, offset);
    const daySlots = params.countsByDow[candidate.getDay()];
    if (daySlots > 0) {
      classDays += 1;
      cumulative += daySlots;
      if (cumulative >= params.classesNeeded) {
        const recoveryDateKey = formatLocalDateKey(candidate);
        const withinSemester =
          !params.semesterEndDateKey || recoveryDateKey <= params.semesterEndDateKey;
        return {
          recoveryCalendarDays: offset,
          recoveryClassDays: classDays,
          recoveryDateKey,
          withinSemester,
        };
      }
    }
  }

  return {
    recoveryCalendarDays: null,
    recoveryClassDays: null,
    recoveryDateKey: null,
    withinSemester: false,
  };
}

function computeMaxSafeLeaveDays(params: {
  effectiveStart: Date;
  now: Date;
  baselineAttended: number;
  baselineTotal: number;
  collegeCriteriaPct: number;
  todayLoggedSlotIds: ReadonlySet<string>;
  slots: TimetableSlot[];
  validSubjectIds: ReadonlySet<string>;
  workingDays?: readonly DayOfWeek[];
}): number | null {
  const { safeTarget } = normalizeTargetPercentage(params.collegeCriteriaPct);
  if (safeTarget === 0) {
    return null;
  }

  const safeResult = calculateSafeBunks({
    attended: params.baselineAttended,
    total: params.baselineTotal,
    targetPct: safeTarget,
    remainingToday: 0,
    remainingSemester: 0,
    remainingYear: 0,
  });

  if (params.baselineTotal === 0) {
    return 0;
  }

  const maxSkips = safeResult.maxSafeNow;
  if (!Number.isFinite(maxSkips)) {
    return null;
  }

  const todayBase = new Date(
    params.now.getFullYear(),
    params.now.getMonth(),
    params.now.getDate(),
    0,
    0,
    0,
    0
  );
  const countsByDow = buildWeekdaySlotCounts(
    params.slots,
    params.validSubjectIds,
    params.workingDays
  );
  const totalWeeklySlots = countsByDow.reduce((acc, n) => acc + n, 0);
  if (totalWeeklySlots === 0) {
    return null;
  }

  let skipsUsed = 0;
  let safeDays = 0;
  for (let offset = 0; offset < MAX_SAFE_LEAVE_SCAN_DAYS; offset += 1) {
    const candidate = addLocalDays(params.effectiveStart, offset);
    const dayClasses =
      candidate.getTime() === todayBase.getTime()
        ? countRemainingToday({
            slots: params.slots,
            now: params.now,
            todayLoggedSlotIds: params.todayLoggedSlotIds,
            validSubjectIds: params.validSubjectIds,
            workingDays: params.workingDays,
          })
        : countsByDow[candidate.getDay()];

    if (skipsUsed + dayClasses > maxSkips) {
      break;
    }
    skipsUsed += dayClasses;
    safeDays += 1;
  }

  return safeDays;
}

export function simulateLeaveImpact(input: LeaveSimulationInput): LeaveSimulationResult {
  const fromParsed = parseLocalDateKey(input.fromDate);
  const toParsed = parseLocalDateKey(input.toDate);
  if (fromParsed.getTime() > toParsed.getTime()) {
    throw new Error('Leave end date must be on or after the start date.');
  }

  const now = input.now ?? new Date();
  const assumeAttendUntilLeave = input.assumeAttendUntilLeave ?? true;
  const { safeTarget: collegeCriteriaPct } = normalizeTargetPercentage(
    input.collegeCriteriaPct
  );
  const rawPersonalGoal = input.personalGoalPct ?? collegeCriteriaPct;
  const { safeTarget: normalizedGoal } = normalizeTargetPercentage(rawPersonalGoal);
  const personalGoalPct = Math.max(collegeCriteriaPct, normalizedGoal);
  const semEndKey = input.semesterEndDate?.trim() ?? '';

  const validSubjectIds = new Set(input.subjects.map((subject) => subject.id));
  const todayLoggedSlotIds = new Set(input.todayLogs.map((log) => log.slotId));

  const todayBase = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0
  );
  const todayKey = formatLocalDateKey(todayBase);
  const effectiveStart = fromParsed.getTime() < todayBase.getTime() ? todayBase : fromParsed;
  const dayBeforeLeaveKey =
    fromParsed.getTime() > todayBase.getTime()
      ? formatLocalDateKey(addLocalDays(fromParsed, -1))
      : '';

  const leaveCalendarDays =
    Math.floor(
      (Date.UTC(toParsed.getFullYear(), toParsed.getMonth(), toParsed.getDate()) -
        Date.UTC(fromParsed.getFullYear(), fromParsed.getMonth(), fromParsed.getDate())) /
        86_400_000
    ) + 1;

  let baselineAttended = 0;
  let baselineTotal = 0;
  let preLeaveClassesAttended = 0;
  let missedDuringLeave = 0;

  const subjectImpacts: SubjectLeaveImpact[] = input.subjects.map((subject) => {
    const counts = getSubjectTotals(subject);
    const preClasses =
      assumeAttendUntilLeave && dayBeforeLeaveKey && dayBeforeLeaveKey >= todayKey
        ? countRemainingClasses({
            slots: input.slots,
            now,
            endDate: dayBeforeLeaveKey,
            todayLoggedSlotIds,
            subjectId: subject.id,
            validSubjectIds,
            workingDays: input.workingDays,
          })
        : 0;

    const preLeaveAttended = counts.attended + preClasses;
    const preLeaveTotal = counts.total + preClasses;
    const preLeavePct =
      preLeaveTotal === 0 ? null : (preLeaveAttended / preLeaveTotal) * 100;

    const missed = countClassesMissedInLeaveRange({
      fromDate: fromParsed,
      toDate: toParsed,
      now,
      todayLoggedSlotIds,
      slots: input.slots,
      validSubjectIds,
      workingDays: input.workingDays,
      subjectId: subject.id,
    });

    const postLeaveAttended = preLeaveAttended;
    const postLeaveTotal = preLeaveTotal + missed;
    const postLeavePct =
      postLeaveTotal === 0 ? null : (postLeaveAttended / postLeaveTotal) * 100;

    const recoveryNeed = classesNeededToReachTarget(
      postLeaveAttended,
      postLeaveTotal,
      collegeCriteriaPct
    );
    const safeAfterLeave = recoveryNeed.needed === 0 && recoveryNeed.reachable;
    const countsByDow = buildWeekdaySlotCounts(
      input.slots,
      validSubjectIds,
      input.workingDays,
      subject.id
    );
    const recovery = recoveryNeed.reachable
      ? walkRecoveryDaysAfterLeave({
          toDate: toParsed,
          classesNeeded: recoveryNeed.needed,
          countsByDow,
          semesterEndDateKey: semEndKey,
        })
      : {
          recoveryCalendarDays: null,
          recoveryClassDays: null,
          recoveryDateKey: null,
          withinSemester: false,
        };

    baselineAttended += preLeaveAttended;
    baselineTotal += preLeaveTotal;
    preLeaveClassesAttended += preClasses;
    missedDuringLeave += missed;

    return {
      subject,
      preLeaveAttended,
      preLeaveTotal,
      preLeavePct,
      missedDuringLeave: missed,
      postLeaveAttended,
      postLeaveTotal,
      postLeavePct,
      safeAfterLeave,
      classesToRecover: recoveryNeed.needed,
      reachable: recoveryNeed.reachable,
      recoveryCalendarDays: recovery.recoveryCalendarDays,
      recoveryClassDays: recovery.recoveryClassDays,
      recoveryDateKey: recovery.recoveryDateKey,
      withinSemester: recovery.withinSemester,
    };
  });

  const baselinePct =
    baselineTotal === 0 ? null : (baselineAttended / baselineTotal) * 100;
  const postLeaveAttended = baselineAttended;
  const postLeaveTotal = baselineTotal + missedDuringLeave;
  const postLeavePct =
    postLeaveTotal === 0 ? null : (postLeaveAttended / postLeaveTotal) * 100;

  const overallCountsByDow = buildWeekdaySlotCounts(
    input.slots,
    validSubjectIds,
    input.workingDays
  );
  const overallRecoveryNeed = classesNeededToReachTarget(
    postLeaveAttended,
    postLeaveTotal,
    collegeCriteriaPct
  );
  const overallRecovery = overallRecoveryNeed.reachable
    ? walkRecoveryDaysAfterLeave({
        toDate: toParsed,
        classesNeeded: overallRecoveryNeed.needed,
        countsByDow: overallCountsByDow,
        semesterEndDateKey: semEndKey,
      })
    : {
        recoveryCalendarDays: null,
        recoveryClassDays: null,
        recoveryDateKey: null,
        withinSemester: false,
      };

  const goalRecoveryNeed = classesNeededToReachTarget(
    postLeaveAttended,
    postLeaveTotal,
    personalGoalPct
  );
  const goalRecovery = goalRecoveryNeed.reachable
    ? walkRecoveryDaysAfterLeave({
        toDate: toParsed,
        classesNeeded: goalRecoveryNeed.needed,
        countsByDow: overallCountsByDow,
        semesterEndDateKey: semEndKey,
      })
    : {
        recoveryCalendarDays: null,
        recoveryClassDays: null,
        recoveryDateKey: null,
        withinSemester: false,
      };

  const maxSafeLeaveDays = computeMaxSafeLeaveDays({
    effectiveStart,
    now,
    baselineAttended,
    baselineTotal,
    collegeCriteriaPct,
    todayLoggedSlotIds,
    slots: input.slots,
    validSubjectIds,
    workingDays: input.workingDays,
  });

  subjectImpacts.sort((a, b) => {
    if (a.safeAfterLeave !== b.safeAfterLeave) {
      return a.safeAfterLeave ? 1 : -1;
    }
    return b.classesToRecover - a.classesToRecover;
  });

  return {
    fromDate: input.fromDate,
    toDate: input.toDate,
    leaveCalendarDays,
    assumeAttendUntilLeave,
    preLeaveClassesAttended,
    missedDuringLeave,
    baselineAttended,
    baselineTotal,
    baselinePct,
    postLeaveAttended,
    postLeaveTotal,
    postLeavePct,
    collegeCriteriaPct,
    personalGoalPct,
    safeAfterLeave: overallRecoveryNeed.needed === 0 && overallRecoveryNeed.reachable,
    classesToRecover: overallRecoveryNeed.needed,
    reachable: overallRecoveryNeed.reachable,
    recoveryCalendarDays: overallRecovery.recoveryCalendarDays,
    recoveryClassDays: overallRecovery.recoveryClassDays,
    recoveryDateKey: overallRecovery.recoveryDateKey,
    withinSemester: overallRecovery.withinSemester,
    goalClassesToRecover: goalRecoveryNeed.needed,
    goalRecoveryCalendarDays: goalRecovery.recoveryCalendarDays,
    goalRecoveryDateKey: goalRecovery.recoveryDateKey,
    maxSafeLeaveDays,
    subjectImpacts,
  };
}
