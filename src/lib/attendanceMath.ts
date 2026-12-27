import type {
  AttendanceMetrics,
  BunkScenarioInput,
  BunkScenarioResult,
  ClassesNeededResult,
  OverallAttendanceSummary,
  SafeBunkCalculationInput,
  SafeBunkResult,
  Subject,
  SubjectAttendanceSummary,
} from '../types/domain';

export interface NormalizedAttendanceInputs {
  safeTarget: number;
  T10: number;
  attended: number;
  total: number;
}

export function normalizeTargetPercentage(rawTarget: number): {
  safeTarget: number;
  T10: number;
} {
  const safeTarget = Number.isFinite(rawTarget)
    ? Math.min(100, Math.max(0, Math.round(rawTarget * 10) / 10))
    : 75;
  const T10 = Math.round(safeTarget * 10);
  return { safeTarget, T10 };
}

export function normalizeCounts(
  rawAttended: number,
  rawTotal: number
): { attended: number; total: number } {
  const attended = Number.isFinite(rawAttended) ? Math.max(0, Math.floor(rawAttended)) : 0;
  const total = Number.isFinite(rawTotal)
    ? Math.max(attended, Math.floor(rawTotal))
    : attended;
  return { attended, total };
}

export function normalizeRemainingCount(rawRemaining: number): number {
  return Number.isFinite(rawRemaining) ? Math.max(0, Math.floor(rawRemaining)) : 0;
}

export function normalizeAttendanceInputs(
  rawAttended: number,
  rawTotal: number,
  rawTarget: number
): NormalizedAttendanceInputs {
  const { safeTarget, T10 } = normalizeTargetPercentage(rawTarget);
  const { attended, total } = normalizeCounts(rawAttended, rawTotal);
  return { safeTarget, T10, attended, total };
}

export function getSubjectTotals(
  subject: Pick<Subject, 'initialAttended' | 'initialTotal' | 'loggedAttended' | 'loggedTotal'>
): { attended: number; total: number } {
  const rawAttended = (subject.initialAttended || 0) + (subject.loggedAttended || 0);
  const rawTotal = (subject.initialTotal || 0) + (subject.loggedTotal || 0);
  return normalizeCounts(rawAttended, rawTotal);
}

export function calculatePercentage(rawAttended: number, rawTotal: number): number | null {
  const { attended, total } = normalizeCounts(rawAttended, rawTotal);
  if (total === 0) {
    return null;
  }
  return (attended / total) * 100;
}

export function classesNeededToReachTarget(
  rawAttended: number,
  rawTotal: number,
  rawTargetPct: number
): ClassesNeededResult {
  const { T10, attended, total } = normalizeAttendanceInputs(
    rawAttended,
    rawTotal,
    rawTargetPct
  );

  if (T10 === 0) {
    return { needed: 0, reachable: true };
  }

  if (total === 0) {
    return { needed: 1, reachable: true };
  }

  if (1000 * attended >= T10 * total) {
    return { needed: 0, reachable: true };
  }

  if (T10 === 1000) {
    return { needed: Number.POSITIVE_INFINITY, reachable: false };
  }

  const numerator = T10 * total - 1000 * attended;
  const denominator = 1000 - T10;
  const needed = Math.floor((numerator + denominator - 1) / denominator);
  return { needed, reachable: true };
}

export function calculateSafeBunks(input: SafeBunkCalculationInput): SafeBunkResult {
  const { T10, attended, total } = normalizeAttendanceInputs(
    input.attended,
    input.total,
    input.targetPct
  );
  const remainingToday = normalizeRemainingCount(input.remainingToday);
  const remainingSemester = normalizeRemainingCount(input.remainingSemester);
  const remainingYear = normalizeRemainingCount(input.remainingYear);

  // Integer-scaled equivalent of max(0, floor((attended / target) - total))
  let maxSafeNow: number;
  if (T10 === 0) {
    maxSafeNow = Number.POSITIVE_INFINITY;
  } else if (total === 0 || 1000 * attended < T10 * total) {
    maxSafeNow = 0;
  } else {
    maxSafeNow = Math.floor((1000 * attended - T10 * total) / T10);
  }

  const safeToday =
    maxSafeNow === Number.POSITIVE_INFINITY
      ? remainingToday
      : Math.min(maxSafeNow, remainingToday);

  const safeSemesterNow =
    maxSafeNow === Number.POSITIVE_INFINITY
      ? remainingSemester
      : Math.min(maxSafeNow, remainingSemester);

  const semesterBunkBudget = Math.min(
    remainingSemester,
    Math.max(
      0,
      Math.floor((1000 * (attended + remainingSemester) - T10 * (total + remainingSemester)) / 1000)
    )
  );

  const yearBunkBudget = Math.min(
    remainingYear,
    Math.max(
      0,
      Math.floor((1000 * (attended + remainingYear) - T10 * (total + remainingYear)) / 1000)
    )
  );

  return {
    maxSafeNow,
    safeToday,
    safeSemesterNow,
    semesterBunkBudget,
    yearBunkBudget,
  };
}

export function computeAttendanceMetrics(input: SafeBunkCalculationInput): AttendanceMetrics {
  const { safeTarget, T10, attended, total } = normalizeAttendanceInputs(
    input.attended,
    input.total,
    input.targetPct
  );
  const missed = Math.max(0, total - attended);
  const percentage = total === 0 ? null : (attended / total) * 100;
  const meetsTarget = total === 0 ? T10 === 0 : 1000 * attended >= T10 * total;
  const { needed: classesNeeded, reachable } = classesNeededToReachTarget(
    attended,
    total,
    safeTarget
  );
  const safeBunks = calculateSafeBunks({
    attended,
    total,
    targetPct: safeTarget,
    remainingToday: input.remainingToday,
    remainingSemester: input.remainingSemester,
    remainingYear: input.remainingYear,
  });

  return {
    attended,
    total,
    missed,
    targetPct: safeTarget,
    percentage,
    meetsTarget,
    classesNeeded,
    reachable,
    ...safeBunks,
  };
}

export function summarizeSubjectAttendance(params: {
  subject: Subject;
  targetPct: number;
  remainingToday: number;
  remainingSemester: number;
  remainingYear: number;
}): SubjectAttendanceSummary {
  const { attended, total } = getSubjectTotals(params.subject);
  const remainingToday = normalizeRemainingCount(params.remainingToday);
  const remainingSemester = normalizeRemainingCount(params.remainingSemester);
  const remainingYear = normalizeRemainingCount(params.remainingYear);

  const metrics = computeAttendanceMetrics({
    attended,
    total,
    targetPct: params.targetPct,
    remainingToday,
    remainingSemester,
    remainingYear,
  });

  return {
    subject: params.subject,
    remainingToday,
    remainingSemester,
    remainingYear,
    ...metrics,
  };
}

export function summarizeOverallAttendance(params: {
  subjects: Subject[];
  targetPct: number;
  remainingToday: number;
  remainingSemester: number;
  remainingYear: number;
}): OverallAttendanceSummary {
  let totalAttended = 0;
  let totalClasses = 0;
  for (const subject of params.subjects) {
    const counts = getSubjectTotals(subject);
    totalAttended += counts.attended;
    totalClasses += counts.total;
  }

  const remainingToday = normalizeRemainingCount(params.remainingToday);
  const remainingSemester = normalizeRemainingCount(params.remainingSemester);
  const remainingYear = normalizeRemainingCount(params.remainingYear);

  const metrics = computeAttendanceMetrics({
    attended: totalAttended,
    total: totalClasses,
    targetPct: params.targetPct,
    remainingToday,
    remainingSemester,
    remainingYear,
  });

  return {
    remainingToday,
    remainingSemester,
    remainingYear,
    ...metrics,
  };
}

export function simulateBunkScenario(input: BunkScenarioInput): BunkScenarioResult {
  const { safeTarget, T10, attended, total } = normalizeAttendanceInputs(
    input.attended,
    input.total,
    input.targetPct
  );
  const deltaConducted = Math.max(0, Math.floor(input.deltaConducted));
  const deltaAttended = Math.min(deltaConducted, Math.max(0, Math.floor(input.deltaAttended)));

  const beforePct = total === 0 ? null : (attended / total) * 100;
  const afterAttended = attended + deltaAttended;
  const afterTotal = total + deltaConducted;
  const afterPct = afterTotal === 0 ? null : (afterAttended / afterTotal) * 100;
  const deltaPct = beforePct !== null && afterPct !== null ? afterPct - beforePct : null;

  const meetsTargetAfter = afterTotal === 0 ? T10 === 0 : 1000 * afterAttended >= T10 * afterTotal;
  const safe = calculateSafeBunks({
    attended: afterAttended,
    total: afterTotal,
    targetPct: safeTarget,
    remainingToday: 0,
    remainingSemester: 0,
    remainingYear: 0,
  });
  const need = classesNeededToReachTarget(afterAttended, afterTotal, safeTarget);

  return {
    beforePct,
    afterPct,
    deltaPct,
    afterAttended,
    afterTotal,
    meetsTargetAfter,
    safeBunksAfter: safe.maxSafeNow,
    classesNeededAfter: need.needed,
    reachableAfter: need.reachable,
  };
}
