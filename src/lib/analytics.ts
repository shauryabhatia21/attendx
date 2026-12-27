import {
  calculatePercentage,
  getSubjectTotals,
  normalizeCounts,
  summarizeSubjectAttendance,
} from './attendanceMath';
import {
  addLocalDays,
  computeRemainingCounts,
  formatLocalDateKey,
  parseLocalDateKey,
} from './timetable';
import type {
  AttendanceRecord,
  StudentProfile,
  Subject,
  TimetableSlot,
} from '../types/domain';

export interface WeeklyDayBucket {
  dayLabel: string;
  dateKey: string;
  attended: number;
  absent: number;
  cancelled: number;
  conducted: number;
  percentage: number | null;
}

export interface PeriodAttendancePoint {
  key: string;
  label: string;
  attended: number;
  absent: number;
  cancelled: number;
  conducted: number;
  percentage: number | null;
}

export interface CumulativeTrendPoint {
  dateKey: string;
  label: string;
  attended: number;
  conducted: number;
  percentage: number;
}

export interface SemesterProjectionSummary {
  remainingClasses: number;
  projectedBestPct: number | null;
  projectedCurrentPacePct: number | null;
  projected85Pct: number | null;
  maxSafeAbsencesLeft: number;
}

export interface AnalyticsBundle {
  weeklyDeltaPct: number | null;
  currentWeekDays: WeeklyDayBucket[];
  currentWeekSummary: {
    attended: number;
    absent: number;
    cancelled: number;
    conducted: number;
    percentage: number | null;
  };
  weeklyTrend: PeriodAttendancePoint[];
  monthlySeries: PeriodAttendancePoint[];
  cumulativeTrend: CumulativeTrendPoint[];
  breakdown: {
    attended: number;
    absent: number;
    cancelled: number;
    conducted: number;
  };
  projections: SemesterProjectionSummary;
}

function getMondayOfWeek(date: Date): Date {
  const localMidnight = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    0,
    0,
    0,
    0
  );
  const dow = localMidnight.getDay();
  const offset = dow === 0 ? -6 : 1 - dow;
  return addLocalDays(localMidnight, offset);
}

export function computeWeeklyDelta(params: {
  subjects: Subject[];
  logs: AttendanceRecord[];
  now?: Date;
}): number | null {
  const now = params.now ?? new Date();
  const cutoffKey = formatLocalDateKey(addLocalDays(now, -7));

  let currentAttended = 0;
  let currentTotal = 0;
  for (const sub of params.subjects) {
    const t = getSubjectTotals(sub);
    currentAttended += t.attended;
    currentTotal += t.total;
  }

  if (currentTotal === 0) return null;

  let recentAttended = 0;
  let recentConducted = 0;
  let hasPriorLog = false;

  for (const log of params.logs) {
    if (log.date > cutoffKey) {
      if (log.status === 'attended') {
        recentAttended += 1;
        recentConducted += 1;
      } else if (log.status === 'absent') {
        recentConducted += 1;
      }
    } else if (log.status === 'attended' || log.status === 'absent') {
      hasPriorLog = true;
    }
  }

  const initialTotalSum = params.subjects.reduce((s, sub) => s + sub.initialTotal, 0);
  if (!hasPriorLog && initialTotalSum === 0) {
    return null;
  }

  const prevAttended = Math.max(0, currentAttended - recentAttended);
  const prevTotal = Math.max(prevAttended, currentTotal - recentConducted);
  if (prevTotal === 0 || recentConducted === 0) {
    return null;
  }

  const currentPct = (currentAttended / currentTotal) * 100;
  const prevPct = (prevAttended / prevTotal) * 100;
  return Math.round((currentPct - prevPct) * 10) / 10;
}

export function computeAnalyticsBundle(params: {
  profile: StudentProfile;
  subjects: Subject[];
  slots: TimetableSlot[];
  logs: AttendanceRecord[];
  todayLogs: AttendanceRecord[];
  now?: Date;
}): AnalyticsBundle {
  const now = params.now ?? new Date();
  const { subjects, slots, logs, todayLogs, profile } = params;

  let initialAttended = 0;
  let initialTotal = 0;
  for (const sub of subjects) {
    const norm = normalizeCounts(sub.initialAttended, sub.initialTotal);
    initialAttended += norm.attended;
    initialTotal += norm.total;
  }

  let logAttended = 0;
  let logAbsent = 0;
  let logCancelled = 0;

  const byDate = new Map<string, { attended: number; absent: number; cancelled: number }>();

  for (const log of logs) {
    const bucket = byDate.get(log.date) ?? { attended: 0, absent: 0, cancelled: 0 };
    if (log.status === 'attended') {
      bucket.attended += 1;
      logAttended += 1;
    } else if (log.status === 'absent') {
      bucket.absent += 1;
      logAbsent += 1;
    } else if (log.status === 'cancelled') {
      bucket.cancelled += 1;
      logCancelled += 1;
    }
    byDate.set(log.date, bucket);
  }

  // Fallback to subject aggregate if logs list is empty/partial while counters exist
  const subjectTotals = subjects.reduce(
    (acc, s) => {
      const t = getSubjectTotals(s);
      return { attended: acc.attended + t.attended, total: acc.total + t.total };
    },
    { attended: 0, total: 0 }
  );

  const totalAttended = Math.max(initialAttended + logAttended, subjectTotals.attended);
  const totalConducted = Math.max(
    initialTotal + logAttended + logAbsent,
    subjectTotals.total
  );
  const totalAbsent = Math.max(0, totalConducted - totalAttended);

  // 1. Current week Mon..Sun buckets
  const weekStart = getMondayOfWeek(now);
  const currentWeekDays: WeeklyDayBucket[] = [];
  let cwAttended = 0;
  let cwAbsent = 0;
  let cwCancelled = 0;

  for (let i = 0; i < 7; i += 1) {
    const day = addLocalDays(weekStart, i);
    const dateKey = formatLocalDateKey(day);
    const counts = byDate.get(dateKey) ?? { attended: 0, absent: 0, cancelled: 0 };
    const conducted = counts.attended + counts.absent;
    cwAttended += counts.attended;
    cwAbsent += counts.absent;
    cwCancelled += counts.cancelled;
    currentWeekDays.push({
      dayLabel: day.toLocaleDateString(undefined, { weekday: 'short' }),
      dateKey,
      attended: counts.attended,
      absent: counts.absent,
      cancelled: counts.cancelled,
      conducted,
      percentage: conducted > 0 ? Math.round((counts.attended / conducted) * 1000) / 10 : null,
    });
  }
  const cwConducted = cwAttended + cwAbsent;

  // 2. Last 8 weeks series
  const weeklyTrend: PeriodAttendancePoint[] = [];
  for (let w = 7; w >= 0; w -= 1) {
    const start = addLocalDays(weekStart, -w * 7);
    let att = 0;
    let abs = 0;
    let can = 0;
    for (let d = 0; d < 7; d += 1) {
      const key = formatLocalDateKey(addLocalDays(start, d));
      const b = byDate.get(key);
      if (b) {
        att += b.attended;
        abs += b.absent;
        can += b.cancelled;
      }
    }
    const conducted = att + abs;
    if (conducted > 0 || can > 0 || w === 0) {
      weeklyTrend.push({
        key: formatLocalDateKey(start),
        label: start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        attended: att,
        absent: abs,
        cancelled: can,
        conducted,
        percentage: conducted > 0 ? Math.round((att / conducted) * 1000) / 10 : null,
      });
    }
  }

  // 3. Monthly breakdown
  const monthBuckets = new Map<string, { attended: number; absent: number; cancelled: number }>();
  for (const [dateKey, counts] of byDate.entries()) {
    const monthKey = dateKey.slice(0, 7);
    const existing = monthBuckets.get(monthKey) ?? {
      attended: 0,
      absent: 0,
      cancelled: 0,
    };
    existing.attended += counts.attended;
    existing.absent += counts.absent;
    existing.cancelled += counts.cancelled;
    monthBuckets.set(monthKey, existing);
  }
  const monthlySeries: PeriodAttendancePoint[] = Array.from(monthBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([monthKey, counts]) => {
      const [y, m] = monthKey.split('-').map(Number);
      const dt = new Date(y, (m || 1) - 1, 1);
      const conducted = counts.attended + counts.absent;
      return {
        key: monthKey,
        label: dt.toLocaleDateString(undefined, { month: 'short', year: '2-digit' }),
        attended: counts.attended,
        absent: counts.absent,
        cancelled: counts.cancelled,
        conducted,
        percentage: conducted > 0 ? Math.round((counts.attended / conducted) * 1000) / 10 : null,
      };
    });

  // 4. Cumulative trend line over logged dates
  const cumulativeTrend: CumulativeTrendPoint[] = [];
  const sortedDates = Array.from(byDate.keys()).sort((a, b) => a.localeCompare(b));
  let cumAtt = initialAttended;
  let cumCond = initialTotal;

  for (const dateKey of sortedDates) {
    const b = byDate.get(dateKey)!;
    cumAtt += b.attended;
    cumCond += b.attended + b.absent;
    if (cumCond > 0) {
      let label = dateKey;
      try {
        label = parseLocalDateKey(dateKey).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
        });
      } catch {
        // fallback to raw dateKey
      }
      cumulativeTrend.push({
        dateKey,
        label,
        attended: cumAtt,
        conducted: cumCond,
        percentage: Math.round((cumAtt / cumCond) * 1000) / 10,
      });
    }
  }

  // 5. Semester Projections
  const validSubjectIds = new Set(subjects.map((s) => s.id));
  const todayLoggedSlotIds = new Set(todayLogs.map((l) => l.slotId));
  const remaining = computeRemainingCounts({
    slots,
    now,
    semesterEndDate: profile.semesterEndDate,
    academicYearEndDate: profile.academicYearEndDate,
    todayLoggedSlotIds,
    validSubjectIds,
    workingDays: profile.workingDays,
  });

  const remSem = remaining.remainingSemester;
  const projectedBestPct = calculatePercentage(
    totalAttended + remSem,
    totalConducted + remSem
  );
  const currentRate = totalConducted > 0 ? totalAttended / totalConducted : 1;
  const paceExtraAttended = Math.round(remSem * currentRate);
  const projectedCurrentPacePct = calculatePercentage(
    totalAttended + paceExtraAttended,
    totalConducted + remSem
  );
  const extra85Attended = Math.round(remSem * 0.85);
  const projected85Pct = calculatePercentage(
    totalAttended + extra85Attended,
    totalConducted + remSem
  );

  const summaryRef = summarizeSubjectAttendance({
    subject: {
      id: 'overall',
      name: 'Overall',
      code: '',
      color: '#D7193F',
      initialAttended: totalAttended,
      initialTotal: totalConducted,
      loggedAttended: 0,
      loggedTotal: 0,
    },
    targetPct: profile.targetPercentage,
    remainingToday: remaining.remainingToday,
    remainingSemester: remSem,
    remainingYear: remaining.remainingYear,
  });

  return {
    weeklyDeltaPct: computeWeeklyDelta({ subjects, logs, now }),
    currentWeekDays,
    currentWeekSummary: {
      attended: cwAttended,
      absent: cwAbsent,
      cancelled: cwCancelled,
      conducted: cwConducted,
      percentage:
        cwConducted > 0 ? Math.round((cwAttended / cwConducted) * 1000) / 10 : null,
    },
    weeklyTrend,
    monthlySeries,
    cumulativeTrend: cumulativeTrend.slice(-24),
    breakdown: {
      attended: totalAttended,
      absent: totalAbsent,
      cancelled: logCancelled,
      conducted: totalConducted,
    },
    projections: {
      remainingClasses: remSem,
      projectedBestPct,
      projectedCurrentPacePct,
      projected85Pct,
      maxSafeAbsencesLeft: summaryRef.semesterBunkBudget,
    },
  };
}
