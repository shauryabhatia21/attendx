import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CalendarDays,
  CalendarRange,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import { computeAnalyticsBundle } from '../lib/analytics';
import {
  summarizeOverallAttendance,
  summarizeSubjectAttendance,
} from '../lib/attendanceMath';
import {
  addLocalDays,
  computeRemainingCounts,
  estimateTargetReachDate,
  formatLocalDateKey,
  formatTime12h,
  getCurrentAndNextClass,
  getTodaySchedule,
  parseLocalDateKey,
} from '../lib/timetable';
import type {
  AttendanceRecord,
  AttendanceStatus,
  StudentProfile,
  Subject,
  SubjectInput,
  TimetableSlot,
} from '../types/domain';
import { EmptyState } from './EmptyState';
import { RollingNumber } from './RollingNumber';
import { SkeletonCard } from './SkeletonCard';
import { SubjectDetailsModal } from './SubjectDetailsModal';
import { SwipeableAttendanceRow } from './SwipeableAttendanceRow';
import { getAttendanceBarFill, type OptimisticToggleHandler } from './uiTypes';
import {
  shouldSnapNumberImmediately,
  triggerCelebrationBurst,
  useAnimatedNumber,
} from '../hooks/useMotionPack';

interface DashboardViewProps {
  profile: StudentProfile;
  subjects: Subject[];
  slots: TimetableSlot[];
  semesterLogs: AttendanceRecord[];
  todayLogs: AttendanceRecord[];
  selectedDateLogs: AttendanceRecord[];
  selectedDateKey: string;
  onSelectDateKey: (dateKey: string) => void;
  onToggleAttendance: OptimisticToggleHandler;
  onUndoLastAttendance?: () => Promise<void>;
  canUndo?: boolean;
  onOpenTimetable: () => void;
  onOpenAnalytics: () => void;
  onOpenBunkCalc?: () => void;
  onOpenHistory: () => void;
  onUpdateSubject?: (subjectId: string, input: SubjectInput) => Promise<void>;
  onMarkDateRange?: (
    fromDate: string,
    toDate: string,
    status: AttendanceStatus,
    onlyUnlogged?: boolean
  ) => Promise<number>;
  setupDraftSummary?: {
    subjectCount: number;
    completedDaysCount: number;
  } | null;
  isDateSynced?: boolean;
  loading?: boolean;
  clock?: () => Date;
}

function formatPct(pct: number | null): string {
  if (pct === null) return '—';
  return `${Math.round(pct)}%`;
}

function formatPrecisePct(pct: number | null): string {
  if (pct === null) return '—';
  return `${pct.toFixed(1)}%`;
}

export function DashboardView({
  profile,
  subjects,
  slots,
  semesterLogs,
  todayLogs,
  selectedDateLogs,
  selectedDateKey,
  onSelectDateKey,
  onToggleAttendance,
  onUndoLastAttendance,
  canUndo = false,
  onOpenTimetable,
  onOpenAnalytics,
  onOpenBunkCalc,
  onOpenHistory,
  onUpdateSubject,
  onMarkDateRange,
  setupDraftSummary = null,
  isDateSynced = false,
  loading = false,
  clock = () => new Date(),
}: DashboardViewProps) {
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [holidayBusy, setHolidayBusy] = useState(false);
  const [markAllBusy, setMarkAllBusy] = useState(false);
  const [subjectFilter, setSubjectFilter] = useState<'all' | 'safe' | 'risk'>('all');

  // Bulk past-days Catch Up modal state
  const [catchUpOpen, setCatchUpOpen] = useState(false);
  const [catchUpFrom, setCatchUpFrom] = useState('');
  const [catchUpTo, setCatchUpTo] = useState('');
  const [catchUpStatus, setCatchUpStatus] = useState<AttendanceStatus>('attended');
  const [catchUpOnlyUnlogged, setCatchUpOnlyUnlogged] = useState(true);
  const [catchUpBusy, setCatchUpBusy] = useState(false);
  const [catchUpError, setCatchUpError] = useState<string | null>(null);

  // Extra Class Today modal state
  const [extraModalOpen, setExtraModalOpen] = useState(false);
  const [extraSubjectId, setExtraSubjectId] = useState('');
  const [extraStart, setExtraStart] = useState('16:00');
  const [extraEnd, setExtraEnd] = useState('17:00');
  const [extraRoom, setExtraRoom] = useState('');
  const [extraStatus, setExtraStatus] = useState<AttendanceStatus>('attended');
  const [extraError, setExtraError] = useState<string | null>(null);
  const [extraBusy, setExtraBusy] = useState(false);

  const now = clock();
  const formattedDayDate = now.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const todayKey = formatLocalDateKey(now);
  const yesterdayKey = formatLocalDateKey(addLocalDays(now, -1));

  const selectedDate = useMemo(() => {
    try {
      return parseLocalDateKey(selectedDateKey);
    } catch {
      return now;
    }
  }, [selectedDateKey, now]);

  const validSubjectIds = useMemo(
    () => new Set(subjects.map((subject) => subject.id)),
    [subjects]
  );

  const todayLoggedSlotIds = useMemo(
    () => new Set(todayLogs.map((log) => log.slotId)),
    [todayLogs]
  );

  const overallRemaining = useMemo(
    () =>
      computeRemainingCounts({
        slots,
        now,
        semesterEndDate: profile.semesterEndDate,
        academicYearEndDate: profile.academicYearEndDate,
        todayLoggedSlotIds,
        validSubjectIds,
        workingDays: profile.workingDays,
      }),
    [
      slots,
      now,
      profile.semesterEndDate,
      profile.academicYearEndDate,
      todayLoggedSlotIds,
      validSubjectIds,
      profile.workingDays,
    ]
  );

  const targetPct = profile.targetPercentage;

  const overall = useMemo(
    () =>
      summarizeOverallAttendance({
        subjects,
        targetPct,
        remainingToday: overallRemaining.remainingToday,
        remainingSemester: overallRemaining.remainingSemester,
        remainingYear: overallRemaining.remainingYear,
      }),
    [subjects, targetPct, overallRemaining]
  );

  const pctValue = overall.percentage ?? 0;
  const animatedAttended = useAnimatedNumber(overall.attended, 460, 0);
  const animatedTotal = useAnimatedNumber(overall.total, 460, 0);
  const [ringReady, setRingReady] = useState(() => shouldSnapNumberImmediately());

  useEffect(() => {
    if (ringReady) return;
    const id = window.requestAnimationFrame(() => setRingReady(true));
    return () => window.cancelAnimationFrame(id);
  }, [ringReady]);

  const overallReach = useMemo(
    () =>
      estimateTargetReachDate({
        slots,
        now,
        classesNeeded: overall.classesNeeded,
        todayLoggedSlotIds,
        semesterEndDate: profile.semesterEndDate,
        validSubjectIds,
        workingDays: profile.workingDays,
      }),
    [
      slots,
      now,
      overall.classesNeeded,
      todayLoggedSlotIds,
      profile.semesterEndDate,
      validSubjectIds,
      profile.workingDays,
    ]
  );

  const analytics = useMemo(
    () =>
      computeAnalyticsBundle({
        profile,
        subjects,
        slots,
        logs: semesterLogs,
        todayLogs,
        now,
      }),
    [profile, subjects, slots, semesterLogs, todayLogs, now]
  );

  const classTiming = useMemo(
    () =>
      getCurrentAndNextClass({
        slots,
        subjects,
        now,
        workingDays: profile.workingDays,
      }),
    [slots, subjects, now, profile.workingDays]
  );

  const scheduleItems = useMemo(
    () => getTodaySchedule(slots, subjects, selectedDateLogs, selectedDate),
    [slots, subjects, selectedDateLogs, selectedDate]
  );

  const subjectSummaries = useMemo(() => {
    return subjects.map((subject) => {
      const remaining = computeRemainingCounts({
        slots,
        now,
        semesterEndDate: profile.semesterEndDate,
        academicYearEndDate: profile.academicYearEndDate,
        todayLoggedSlotIds,
        subjectId: subject.id,
        validSubjectIds,
        workingDays: profile.workingDays,
      });
      return summarizeSubjectAttendance({
        subject,
        targetPct: subject.targetPercentage ?? targetPct,
        remainingToday: remaining.remainingToday,
        remainingSemester: remaining.remainingSemester,
        remainingYear: remaining.remainingYear,
      });
    });
  }, [
    subjects,
    slots,
    now,
    profile.semesterEndDate,
    profile.academicYearEndDate,
    targetPct,
    todayLoggedSlotIds,
    validSubjectIds,
    profile.workingDays,
  ]);

  const filteredSubjects = useMemo(() => {
    if (subjectFilter === 'safe') {
      return subjectSummaries.filter((s) => s.total === 0 || s.meetsTarget);
    }
    if (subjectFilter === 'risk') {
      return subjectSummaries.filter((s) => s.total > 0 && !s.meetsTarget);
    }
    return subjectSummaries;
  }, [subjectSummaries, subjectFilter]);

  const urgentTodayItems = useMemo(() => {
    const todayItems = getTodaySchedule(slots, subjects, todayLogs, now);
    const summaryById = new Map(subjectSummaries.map((s) => [s.subject.id, s]));
    return todayItems
      .filter((item) => {
        if (item.status !== null) return false;
        const sum = summaryById.get(item.subject.id);
        return Boolean(sum && sum.total > 0 && (!sum.meetsTarget || sum.maxSafeNow === 0));
      })
      .map((item) => ({
        item,
        summary: summaryById.get(item.subject.id)!,
      }));
  }, [slots, subjects, todayLogs, now, subjectSummaries]);

  function openExtraClassModal() {
    setExtraSubjectId(subjects[0]?.id ?? '');
    setExtraStart('16:00');
    setExtraEnd('17:00');
    setExtraRoom('');
    setExtraStatus('attended');
    setExtraError(null);
    setExtraModalOpen(true);
  }

  function openCatchUpModal() {
    setCatchUpFrom(formatLocalDateKey(addLocalDays(now, -3)));
    setCatchUpTo(formatLocalDateKey(addLocalDays(now, -1)));
    setCatchUpStatus('attended');
    setCatchUpOnlyUnlogged(true);
    setCatchUpError(null);
    setCatchUpOpen(true);
  }

  const catchUpPreviewCount = useMemo(() => {
    if (!catchUpOpen || !catchUpFrom || !catchUpTo || catchUpFrom > catchUpTo) return 0;
    try {
      const workingSet = new Set(profile.workingDays);
      let cur = parseLocalDateKey(catchUpFrom);
      const end = parseLocalDateKey(catchUpTo);
      let total = 0;
      let guard = 0;
      while (cur <= end && guard < 62) {
        if (workingSet.has(cur.getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6)) {
          const dKey = formatLocalDateKey(cur);
          const dayLogs = semesterLogs.filter((l) => l.date === dKey);
          const dayItems = getTodaySchedule(slots, subjects, dayLogs, cur);
          total += catchUpOnlyUnlogged
            ? dayItems.filter((item) => item.status === null).length
            : dayItems.filter((item) => item.status !== catchUpStatus).length;
        }
        cur = addLocalDays(cur, 1);
        guard += 1;
      }
      return total;
    } catch {
      return 0;
    }
  }, [
    catchUpOpen,
    catchUpFrom,
    catchUpTo,
    catchUpOnlyUnlogged,
    catchUpStatus,
    profile.workingDays,
    semesterLogs,
    slots,
    subjects,
  ]);

  async function handleConfirmCatchUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onMarkDateRange) return;
    if (!catchUpFrom || !catchUpTo || catchUpFrom > catchUpTo) {
      setCatchUpError('End date must be on or after start date.');
      return;
    }
    setCatchUpError(null);
    setCatchUpBusy(true);
    try {
      await onMarkDateRange(catchUpFrom, catchUpTo, catchUpStatus, catchUpOnlyUnlogged);
      setCatchUpOpen(false);
    } catch (err) {
      setCatchUpError(err instanceof Error ? err.message : 'Unable to mark range.');
    } finally {
      setCatchUpBusy(false);
    }
  }

  async function handleSaveExtraClass(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const subject = subjects.find((s) => s.id === extraSubjectId);
    if (!subject) {
      setExtraError('Please choose a subject.');
      return;
    }
    if (!extraStart || !extraEnd || extraStart >= extraEnd) {
      setExtraError('End time must be after start time.');
      return;
    }
    setExtraError(null);
    setExtraBusy(true);
    try {
      const adHocSlotId = `extra_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      await onToggleAttendance(
        {
          id: adHocSlotId,
          subjectId: subject.id,
          startTime: extraStart,
          endTime: extraEnd,
          ...(extraRoom.trim() ? { room: extraRoom.trim() } : {}),
        },
        subject.name,
        selectedDateKey,
        extraStatus,
        null
      );
      setExtraModalOpen(false);
    } catch (err) {
      setExtraError(err instanceof Error ? err.message : 'Unable to save extra class.');
    } finally {
      setExtraBusy(false);
    }
  }

  const isViewingToday = selectedDateKey === todayKey;
  const isViewingYesterday = selectedDateKey === yesterdayKey;
  const markedCount = scheduleItems.filter((item) => item.status !== null).length;
  const hasUnmarked = markedCount < scheduleItems.length;
  const isBulkBusy = holidayBusy || markAllBusy;

  const heroStatusAnchorRef = useRef<HTMLSpanElement | null>(null);
  const prevMilestoneRef = useRef<{ meets: boolean; allDone: boolean } | null>(null);

  useEffect(() => {
    if (loading) return;
    const curAllDone = scheduleItems.length > 0 && markedCount === scheduleItems.length;
    const prev = prevMilestoneRef.current;
    if (prev) {
      const crossedSafe = !prev.meets && overall.meetsTarget && overall.total > 0;
      const completedDay = !prev.allDone && curAllDone && isViewingToday;
      if (crossedSafe || completedDay) {
        triggerCelebrationBurst(heroStatusAnchorRef.current);
      }
    }
    prevMilestoneRef.current = {
      meets: overall.meetsTarget,
      allDone: curAllDone,
    };
  }, [loading, overall.meetsTarget, overall.total, scheduleItems.length, markedCount, isViewingToday]);

  if (loading) {
    return (
      <div className="space-y-6">
        <SkeletonCard variant="hero" />
        <SkeletonCard variant="schedule" count={3} />
        <SkeletonCard variant="subject" count={3} />
      </div>
    );
  }

  const ringRadius = 42;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - Math.min(100, Math.max(0, pctValue)) / 100);

  const selectedDayDisplay = selectedDate.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  async function handleBatchUnmarked(targetStatus: 'attended' | 'cancelled') {
    const unlogged = scheduleItems.filter((item) => item.status === null);
    if (unlogged.length === 0) return;
    if (targetStatus === 'cancelled') setHolidayBusy(true);
    else setMarkAllBusy(true);
    try {
      for (const item of unlogged) {
        await onToggleAttendance(
          item.slot,
          item.subject.name,
          selectedDateKey,
          targetStatus,
          item.status
        );
      }
    } finally {
      setHolidayBusy(false);
      setMarkAllBusy(false);
    }
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Clean borderless Day & Date line above Overall Attendance */}
      <div
        data-testid="dashboard-date-row"
        className="flex items-center justify-between px-1 text-xs font-semibold text-[var(--text-secondary)]"
      >
        <span className="inline-flex items-center gap-1.5">
          <CalendarDays className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold)]" aria-hidden="true" />
          <span>{formattedDayDate}</span>
        </span>
        {isDateSynced ? (
          <span
            title="Today's date is live"
            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--status-safe)]"
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="animate-live-ping absolute inline-flex h-full w-full rounded-full bg-[var(--status-safe)]" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--status-safe)]" />
            </span>
            <span>Live</span>
          </span>
        ) : null}
      </div>

      {/* Top Row: Overall Attendance Hero + Stat Stack */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Signature Theme-Cohesive Attendance Hero Card */}
        <section
          aria-label="Overall attendance"
          className="attendx-obsidian-hero ax20-hero-shimmer-streak ax-tilt-surface ax20-card-wave flex flex-col justify-between p-4 sm:p-6 lg:col-span-8"
        >
          <div
            aria-hidden="true"
            className="ax20-hero-aurora-blob pointer-events-none absolute -top-16 -right-12 h-52 w-52 rounded-full blur-3xl"
            style={{ background: 'radial-gradient(circle, var(--primary-soft) 0%, transparent 72%)' }}
          />
          <div
            aria-hidden="true"
            className="ax20-hero-aurora-blob pointer-events-none absolute -bottom-16 -left-10 h-44 w-44 rounded-full blur-3xl"
            style={{
              animationDelay: '-4.2s',
              background: 'radial-gradient(circle, var(--accent-gold-soft) 0%, transparent 72%)',
            }}
          />
          <div aria-hidden="true" className="ax-tilt-glare pointer-events-none absolute inset-0" />
          <div className="relative flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="font-display text-lg leading-tight font-extrabold tracking-tight text-[var(--text-primary)] sm:text-xl">
                Overall Attendance
              </p>
              <div className="mt-1.5">
                <RollingNumber
                  testId="overall-percentage"
                  value={overall.percentage}
                  decimals={0}
                  className={`ax20-metric-pop attendx-pct-num text-[52px] sm:text-[60px] ${
                    overall.total === 0
                      ? 'text-[var(--text-primary)]'
                      : overall.meetsTarget
                        ? 'text-[var(--status-safe)]'
                        : 'text-[var(--status-risk)]'
                  }`}
                />
              </div>
              <p className="mt-2 text-xs leading-tight font-semibold text-[var(--text-secondary)]">
                {overall.total === 0
                  ? `Mark classes below • Goal ${targetPct}%`
                  : `${animatedAttended} of ${animatedTotal} attended • ${overall.missed} missed`}
              </p>
              {analytics.weeklyDeltaPct !== null ? (
                <p
                  className={`mt-2 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    analytics.weeklyDeltaPct >= 0
                      ? 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                      : 'bg-[var(--status-risk-soft)] text-[var(--status-risk)]'
                  }`}
                >
                  {analytics.weeklyDeltaPct >= 0 ? (
                    <TrendingUp className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <TrendingDown className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>
                    {analytics.weeklyDeltaPct >= 0 ? '+' : ''}
                    {analytics.weeklyDeltaPct.toFixed(1)}% this week
                  </span>
                </p>
              ) : null}
            </div>

            <div className="flex shrink-0 flex-col items-center gap-2">
              <span
                ref={heroStatusAnchorRef}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-0.5 text-[11px] font-bold ${
                  overall.total === 0
                    ? 'border border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)] text-[var(--accent-gold)]'
                    : overall.meetsTarget
                      ? 'ax20-status-safe bg-[var(--status-safe)] text-white shadow-xs'
                      : 'ax20-status-risk bg-[var(--status-risk)] text-white shadow-xs'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`ax20-live-sonar h-1.5 w-1.5 rounded-full ${
                    overall.total === 0 ? 'bg-[var(--accent-gold)]' : 'bg-white'
                  }`}
                />
                <span>
                  {overall.total === 0
                    ? 'Ready'
                    : overall.meetsTarget
                      ? 'Safe Zone'
                      : 'Needs Focus'}
                </span>
              </span>

              {/* Dual-Ring Orbiting Attendance Gauge */}
              <div className="relative h-[92px] w-[92px] shrink-0 sm:h-[118px] sm:w-[118px]">
                <div
                  aria-hidden="true"
                  className="absolute -inset-1.5 rounded-full opacity-75 blur-md"
                  style={{
                    background:
                      overall.total > 0 && overall.meetsTarget
                        ? 'radial-gradient(circle, var(--status-safe-soft) 0%, transparent 72%)'
                        : 'radial-gradient(circle, var(--primary-soft) 0%, transparent 72%)',
                  }}
                />
                <svg viewBox="0 0 100 100" className="relative h-full w-full -rotate-90" aria-hidden="true">
                  <defs>
                    <linearGradient id="attendx-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor={overall.meetsTarget ? 'var(--status-safe)' : 'var(--primary)'} />
                      <stop offset="65%" stopColor={overall.meetsTarget ? 'var(--status-safe)' : 'var(--accent-rose)'} />
                      <stop offset="100%" stopColor="var(--accent-gold)" />
                    </linearGradient>
                  </defs>
                  <circle
                    cx="50"
                    cy="50"
                    r={47}
                    fill="none"
                    stroke="var(--accent-gold)"
                    strokeOpacity="0.28"
                    strokeWidth="1.2"
                    strokeDasharray="2 5"
                  />
                  <g className="ax20-hero-orbit">
                    <circle cx="97" cy="50" r="2.6" fill="var(--accent-gold)" />
                  </g>
                  <circle
                    cx="50"
                    cy="50"
                    r={ringRadius}
                    fill="none"
                    stroke="var(--ring-track)"
                    strokeWidth="8.5"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r={ringRadius}
                    fill="none"
                    stroke="url(#attendx-ring-grad)"
                    strokeWidth="8.5"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringReady ? ringOffset : ringCircumference}
                    className="ax20-hero-ring"
                    style={{ transition: 'stroke-dashoffset 880ms cubic-bezier(0.16, 1, 0.3, 1)' }}
                  />
                </svg>
                <div className="absolute inset-[14px] flex flex-col items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-center shadow-xs">
                  <ShieldCheck
                    className={`h-4 w-4 ${
                      overall.total === 0
                        ? 'text-[var(--accent-gold)]'
                        : overall.meetsTarget
                          ? 'text-[var(--status-safe)]'
                          : 'text-[var(--primary)]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="tabular-nums font-display mt-0.5 text-[10.5px] font-extrabold text-[var(--text-primary)]">
                    Goal {targetPct}%
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Unified Mobile Telemetry Bar */}
          <div className="relative mt-4 grid grid-cols-3 divide-x divide-[var(--border-subtle)] rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/92 py-2.5 shadow-xs lg:hidden">
            <div className="px-2 text-center">
              <p className="truncate text-[11px] font-semibold text-[var(--text-secondary)]">
                Attended
              </p>
              <p className="tabular-nums font-display mt-0.5 text-lg font-extrabold whitespace-nowrap text-[var(--text-primary)]">
                {overall.attended} / {overall.total}
              </p>
            </div>
            <div className="px-2 text-center">
              <p className="truncate text-[11px] font-semibold text-[var(--status-safe)]">
                Safe Bunks
              </p>
              <p
                data-testid="overall-safe-bunks"
                className="tabular-nums font-display mt-0.5 text-lg font-extrabold whitespace-nowrap text-[var(--status-safe)]"
              >
                {overall.maxSafeNow === Number.POSITIVE_INFINITY ? 'All' : overall.maxSafeNow}
              </p>
            </div>
            <div className="px-2 text-center">
              <p
                className={`truncate text-[11px] font-semibold ${
                  overall.meetsTarget || overall.total === 0
                    ? 'text-[var(--text-secondary)]'
                    : 'text-[var(--status-risk)]'
                }`}
              >
                {overall.meetsTarget ? 'Missed' : `To ${targetPct}%`}
              </p>
              <p
                className={`tabular-nums font-display mt-0.5 text-lg font-extrabold whitespace-nowrap ${
                  overall.meetsTarget || overall.total === 0
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--status-risk)]'
                }`}
              >
                {overall.meetsTarget
                  ? overall.missed
                  : overall.reachable
                    ? overall.classesNeeded
                    : '—'}
              </p>
            </div>
          </div>

          {/* Action / Recovery Banner inside Hero */}
          <button
            type="button"
            onClick={onOpenAnalytics}
            data-testid="overall-needed-status"
            className="attendx-press group relative mt-3 flex w-full items-center justify-between gap-3 rounded-[20px] border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3.5 py-2.5 text-left transition-all duration-200 hover:-translate-y-0.5 sm:mt-3.5 sm:px-4 sm:py-3"
          >
            <div className="flex items-center gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl text-white shadow-xs ${
                  overall.total > 0 && overall.meetsTarget
                    ? 'bg-[var(--status-safe)]'
                    : 'bg-[var(--primary)]'
                }`}
              >
                <Trophy className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <p className="text-xs font-bold text-[var(--text-primary)] sm:text-sm">
                  {overall.total === 0
                    ? 'Tap Present or Absent below to begin'
                    : overall.meetsTarget
                      ? `Safe — miss up to ${
                          overall.maxSafeNow === Number.POSITIVE_INFINITY
                            ? 'all'
                            : overall.maxSafeNow
                        } class${overall.maxSafeNow === 1 ? '' : 'es'} & stay ≥${targetPct}%`
                      : overall.reachable
                        ? `Attend next ${overall.classesNeeded} class${
                            overall.classesNeeded === 1 ? '' : 'es'
                          } to reach ${targetPct}%`
                        : `100% unreachable with ${overall.missed} missed`}
                </p>
                {overall.total > 0 && !overall.meetsTarget && overallReach ? (
                  <p
                    data-testid="overall-target-eta"
                    className="mt-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    Estimated recovery by{' '}
                    {overallReach.date.toLocaleDateString(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    })}
                  </p>
                ) : null}
              </div>
            </div>
            <ChevronRight
              className="ax20-arrow-flow h-4 w-4 shrink-0 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
          </button>
        </section>

        {/* Right Side Stat Cards (Desktop) */}
        <div className="hidden lg:col-span-4 lg:grid lg:grid-rows-3 lg:gap-3">
          <div
            className="attendx-card attendx-card-hover ax-polish-stat-a flex items-center gap-3.5 px-5 py-3.5"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary)]">
              <CalendarDays className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="tabular-nums font-display text-xl font-extrabold text-[var(--text-primary)]">
                {overall.attended} / {overall.total}
              </p>
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                Classes Attended • {overall.missed} Missed
              </p>
            </div>
          </div>

          <div
            className="attendx-card attendx-card-hover ax-polish-stat-b flex items-center gap-3.5 px-5 py-3.5"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--status-safe-soft)] text-[var(--status-safe)]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="tabular-nums font-display text-xl font-extrabold text-[var(--text-primary)]">
                {overall.maxSafeNow === Number.POSITIVE_INFINITY ? '∞' : overall.maxSafeNow}
              </p>
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                Safe Bunks Remaining ({overall.safeToday} today)
              </p>
            </div>
          </div>

          <div
            className="attendx-card attendx-card-hover ax-polish-stat-c flex items-center justify-between gap-3 px-5 py-3.5"
          >
            <div className="min-w-0">
              <p
                className={`inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wide uppercase ${
                  classTiming.current ? 'text-[var(--primary)]' : 'text-[var(--accent-gold)]'
                }`}
              >
                {classTiming.current || classTiming.next ? (
                  <span className="relative flex h-2 w-2" aria-hidden="true">
                    <span
                      className={`animate-live-ping absolute inline-flex h-full w-full rounded-full ${
                        classTiming.current ? 'bg-[var(--primary)]' : 'bg-[var(--accent-gold)]'
                      }`}
                    />
                    <span
                      className={`relative inline-flex h-2 w-2 rounded-full ${
                        classTiming.current ? 'bg-[var(--primary)]' : 'bg-[var(--accent-gold)]'
                      }`}
                    />
                  </span>
                ) : null}
                <span>
                  {classTiming.current
                    ? `Live • ${classTiming.current.minutesLeft}m left`
                    : classTiming.next
                      ? `Next • ${classTiming.next.countdownLabel}`
                      : 'Next Class'}
                </span>
              </p>
              <p className="font-display truncate text-sm font-extrabold text-[var(--text-primary)]">
                {classTiming.current
                  ? classTiming.current.subject.name
                  : classTiming.next
                    ? classTiming.next.subject.name
                    : 'No upcoming classes'}
              </p>
              <p className="truncate text-xs text-[var(--text-secondary)]">
                {classTiming.current
                  ? `${formatTime12h(classTiming.current.slot.startTime)} – ${formatTime12h(
                      classTiming.current.slot.endTime
                    )}${classTiming.current.slot.room ? ` • ${classTiming.current.slot.room}` : ''}`
                  : classTiming.next
                    ? `${
                        classTiming.next.isToday
                          ? ''
                          : `${parseLocalDateKey(classTiming.next.dateKey).toLocaleDateString(undefined, {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                            })} • `
                      }${formatTime12h(classTiming.next.slot.startTime)}${
                        classTiming.next.slot.room ? ` • ${classTiming.next.slot.room}` : ''
                      }`
                    : 'Schedule clear'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenTimetable}
              className="attendx-pill-cta shrink-0 px-3.5 py-2 text-xs font-bold"
            >
              Timetable
            </button>
          </div>
        </div>
      </div>

      {/* Today's Next Class Card (Mobile) */}
      <section aria-label="Today's next class" className="animate-stagger space-y-2.5 lg:hidden" style={{ '--stagger': 1 } as CSSProperties}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-[17px] font-extrabold text-[var(--text-primary)]">
            {classTiming.current
              ? 'Current Class'
              : classTiming.next?.isToday
                ? "Today's Next Class"
                : 'Next Class'}
          </h2>
          {classTiming.current ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--primary-border)] bg-[var(--primary-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--primary)]">
              <Clock3 className="h-3 w-3" aria-hidden="true" />
              <span>{classTiming.current.minutesLeft}m left</span>
            </span>
          ) : classTiming.next ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)] px-2.5 py-1 text-[11px] font-bold text-[var(--accent-gold)]">
              <Clock3 className="h-3 w-3" aria-hidden="true" />
              <span>{classTiming.next.countdownLabel}</span>
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onOpenTimetable}
          className="attendx-card attendx-card-hover ax20-card-wave relative flex w-full items-center justify-between gap-3.5 overflow-hidden p-4 text-left"
        >
          <span
            aria-hidden="true"
            className={`absolute inset-y-3 left-0 w-1 rounded-r-full ${
              classTiming.current
                ? 'bg-[var(--primary)] shadow-[0_0_12px_var(--primary)]'
                : classTiming.next
                  ? 'bg-[var(--accent-gold)]'
                  : 'bg-[var(--border-strong)]'
            }`}
          />
          <div className="flex min-w-0 items-center gap-3 pl-1">
            <div
              className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                classTiming.current
                  ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                  : 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
              }`}
            >
              <CalendarDays className="h-5 w-5" aria-hidden="true" />
              {classTiming.current || classTiming.next ? (
                <span
                  aria-hidden="true"
                  className={`ax20-live-sonar absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ${
                    classTiming.current ? 'bg-[var(--primary)]' : 'bg-[var(--accent-gold)]'
                  }`}
                />
              ) : null}
            </div>
            <div className="min-w-0">
              <p className="font-display truncate text-base font-extrabold capitalize text-[var(--text-primary)]">
                {classTiming.current
                  ? classTiming.current.subject.name
                  : classTiming.next
                    ? classTiming.next.subject.name
                    : 'No more classes scheduled'}
              </p>
              <p className="tabular-nums mt-0.5 text-xs leading-snug font-medium text-[var(--text-secondary)]">
                {classTiming.current
                  ? `${
                      classTiming.current.slot.room ? `${classTiming.current.slot.room} • ` : ''
                    }${formatTime12h(classTiming.current.slot.startTime)} – ${formatTime12h(
                      classTiming.current.slot.endTime
                    )}`
                  : classTiming.next
                    ? `${
                        classTiming.next.isToday
                          ? ''
                          : `${parseLocalDateKey(classTiming.next.dateKey).toLocaleDateString(undefined, {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                            })} • `
                      }${
                        classTiming.next.slot.room ? `${classTiming.next.slot.room} • ` : ''
                      }${formatTime12h(classTiming.next.slot.startTime)} – ${formatTime12h(
                        classTiming.next.slot.endTime
                      )}`
                    : 'Tap to inspect your weekly timetable'}
              </p>
            </div>
          </div>
          <ChevronRight className="ax20-arrow-flow h-5 w-5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
        </button>
      </section>

      {/* Subject-Level "Don't Miss Today" Smart Alert Card */}
      {urgentTodayItems.length > 0 ? (
        <section
          aria-label="Urgent classes today"
          data-testid="dont-miss-today-alert"
          className="animate-fade-slide flex flex-col justify-between gap-3 rounded-2xl border border-[var(--status-risk-border)] bg-[var(--status-risk-soft)] px-4 py-3 sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--status-risk)] text-white shadow-xs">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-xs font-extrabold text-[var(--status-risk)] uppercase tracking-wide">
                Don&apos;t Miss Today
              </p>
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                {urgentTodayItems
                  .slice(0, 2)
                  .map(
                    ({ item, summary }) =>
                      `${item.subject.name} (${
                        summary.percentage !== null ? `${Math.round(summary.percentage)}%` : '0%'
                      } at ${formatTime12h(item.slot.startTime)})`
                  )
                  .join(' • ')}
                {urgentTodayItems.length > 2 ? ` +${urgentTodayItems.length - 2} more` : ''}
                {' — attend to protect your '}
                {targetPct}% target.
              </p>
            </div>
          </div>
          {!isViewingToday ? (
            <button
              type="button"
              onClick={() => onSelectDateKey(todayKey)}
              className="shrink-0 rounded-full bg-[var(--primary)] px-3.5 py-1.5 text-xs font-bold text-white shadow-xs"
            >
              Jump to Today
            </button>
          ) : null}
        </section>
      ) : null}

      {/* Mark Attendance Card */}
      <section
        aria-label="Mark attendance"
        className="attendx-card ax500-scroll-pop animate-stagger p-4 sm:p-6"
        style={{ '--stagger': 2 } as CSSProperties}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="font-display text-[17px] font-extrabold text-[var(--text-primary)] sm:text-lg">
                Mark Attendance
              </h2>
              {scheduleItems.length > 0 ? (
                <span className="tabular-nums shrink-0 rounded-full border border-[var(--primary-border)] bg-[var(--primary-soft)] px-2.5 py-0.5 text-[10.5px] font-bold text-[var(--primary)]">
                  {markedCount}/{scheduleItems.length} marked
                </span>
              ) : null}
            </div>
            {subjects.length > 0 ? (
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {onMarkDateRange && slots.length > 0 ? (
                  <button
                    type="button"
                    onClick={openCatchUpModal}
                    className="attendx-press inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--accent-indigo-border)] bg-[var(--accent-indigo-soft)] px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap text-[var(--accent-indigo)] transition hover:opacity-90 sm:px-3 sm:text-xs"
                  >
                    <CalendarRange className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                    <span>Catch Up</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={openExtraClassModal}
                  className="attendx-press ax30-extra-btn inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)] px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap text-[var(--accent-gold)] transition hover:opacity-90 sm:px-3 sm:text-xs"
                >
                  <Plus className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                  <span>Extra Class</span>
                </button>
              </div>
            ) : null}
          </div>

          <p className="text-xs text-[var(--text-secondary)]">
            Tap to mark — saves automatically.
          </p>

          <div className="flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-1 sm:inline-flex sm:w-auto">
            <button
              type="button"
              onClick={() => onSelectDateKey(todayKey)}
              className={`attendx-press shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[11px] font-bold transition-all sm:px-3.5 sm:text-xs ${
                isViewingToday
                  ? 'bg-[var(--primary)] text-white shadow-sm shadow-[var(--primary-glow)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => onSelectDateKey(yesterdayKey)}
              className={`attendx-press shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[11px] font-bold transition-all sm:px-3.5 sm:text-xs ${
                isViewingYesterday
                  ? 'bg-[var(--primary)] text-white shadow-sm shadow-[var(--primary-glow)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Yesterday
            </button>
            <div className="flex min-w-0 flex-1 items-center justify-between gap-0.5 rounded-full bg-[var(--bg-surface)] px-1 py-0.5 shadow-2xs sm:flex-none sm:justify-start sm:gap-1 sm:px-1.5 sm:py-1">
              <button
                type="button"
                aria-label="Previous day"
                onClick={() => onSelectDateKey(formatLocalDateKey(addLocalDays(selectedDate, -1)))}
                className="shrink-0 rounded-full p-1 text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <label
                htmlFor="schedule-date-picker"
                className="relative inline-flex min-w-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-full px-1 py-0.5 text-[11px] font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] sm:gap-1.5 sm:px-2 sm:text-xs"
              >
                <CalendarDays className="h-3 w-3 shrink-0 text-[var(--primary)] sm:h-3.5 sm:w-3.5" aria-hidden="true" />
                <span className="truncate">{selectedDayDisplay}</span>
                <input
                  id="schedule-date-picker"
                  type="date"
                  aria-label="Schedule date"
                  value={selectedDateKey}
                  onChange={(e) => {
                    if (e.target.value) onSelectDateKey(e.target.value);
                  }}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </label>
              <button
                type="button"
                aria-label="Next day"
                onClick={() => onSelectDateKey(formatLocalDateKey(addLocalDays(selectedDate, 1)))}
                className="shrink-0 rounded-full p-1 text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <div className="mt-4">
          {scheduleItems.length === 0 ? (
            <EmptyState
              compact
              title={
                subjects.length === 0 && slots.length === 0
                  ? setupDraftSummary
                    ? 'Timetable setup in progress'
                    : 'Set up your subjects & timetable'
                  : `No classes scheduled for ${selectedDayDisplay}`
              }
              description={
                subjects.length === 0 && slots.length === 0
                  ? setupDraftSummary
                    ? `Saved draft: ${setupDraftSummary.subjectCount} subject(s), ${setupDraftSummary.completedDaysCount}/7 days done. Open Timetable to finish and unlock your schedule.`
                    : 'Open Timetable anytime to add your subjects and Monday–Sunday classes.'
                  : 'Enjoy your break, or update your schedule in Timetable.'
              }
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenTimetable}
                    className="attendx-pill-cta inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold"
                  >
                    <span>{setupDraftSummary ? 'Continue Timetable Setup' : 'Open Timetable'}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  {onOpenBunkCalc ? (
                    <button
                      type="button"
                      onClick={onOpenBunkCalc}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
                    >
                      <span>Safe Bunk Check</span>
                    </button>
                  ) : null}
                </div>
              }
            />
          ) : (
            <div className="space-y-1.5">
              {scheduleItems.map((item, rowIdx) => {
                const isAttended = item.status === 'attended';
                const isAbsent = item.status === 'absent';
                const isCancelled = item.status === 'cancelled';

                const markStatus = (target: AttendanceStatus) => {
                  const nextAction: AttendanceStatus | null =
                    item.status === target ? null : target;
                  void onToggleAttendance(
                    item.slot,
                    item.subject.name,
                    selectedDateKey,
                    nextAction,
                    item.status
                  );
                };

                return (
                  <SwipeableAttendanceRow
                    key={item.slot.id}
                    testId={`schedule-row-${item.slot.id}`}
                    style={{ '--stagger': Math.min(rowIdx, 8) } as CSSProperties}
                    onSwipeMark={(target) => {
                      void onToggleAttendance(
                        item.slot,
                        item.subject.name,
                        selectedDateKey,
                        target,
                        item.status
                      );
                    }}
                    rowClassName={`ax-time-slot-slide flex flex-col justify-between gap-3 rounded-[20px] border px-3.5 py-3 transition-all sm:flex-row sm:items-center ${
                      isAttended
                        ? 'border-[var(--status-safe)]/30 bg-[var(--status-safe-soft)]/35'
                        : isAbsent
                          ? 'border-[var(--status-risk-border)] bg-[var(--status-risk-soft)]/50'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)]/70 hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        aria-hidden="true"
                        className="h-9 w-1.5 shrink-0 rounded-full transition-colors"
                        style={{
                          backgroundColor: isAttended
                            ? 'var(--status-safe)'
                            : isAbsent
                              ? 'var(--status-risk)'
                              : isCancelled
                                ? 'var(--border-strong)'
                                : item.subject.color,
                        }}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="font-display truncate text-[15px] font-extrabold text-[var(--text-primary)]">
                            {item.subject.name}
                          </p>
                          {item.slot.id.startsWith('extra_') ? (
                            <span className="shrink-0 rounded-full bg-[var(--accent-gold-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent-gold)]">
                              Extra
                            </span>
                          ) : null}
                        </div>
                        <p className="tabular-nums truncate text-xs text-[var(--text-secondary)]">
                          {formatTime12h(item.slot.startTime)} – {formatTime12h(item.slot.endTime)}
                          {item.slot.room ? ` • ${item.slot.room}` : ''}
                          {item.slot.faculty ? ` • ${item.slot.faculty}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="grid w-full grid-cols-3 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:justify-end">
                      <button
                        type="button"
                        onClick={() => markStatus('attended')}
                        aria-pressed={isAttended}
                        aria-label={`Mark ${item.subject.name} attended`}
                        className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-full px-2 py-1.5 text-[11px] font-bold transition-all active:scale-[0.94] sm:px-3.5 sm:text-xs ${
                          isAttended
                            ? 'ax20-mark-present bg-[var(--status-safe)] text-white shadow-sm'
                            : 'border border-[var(--status-safe)]/25 bg-[var(--status-safe-soft)]/50 text-[var(--status-safe)] hover:bg-[var(--status-safe)] hover:text-white'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Present</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => markStatus('absent')}
                        aria-pressed={isAbsent}
                        aria-label={`Mark ${item.subject.name} absent`}
                        className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-full px-2 py-1.5 text-[11px] font-bold transition-all active:scale-[0.94] sm:px-3.5 sm:text-xs ${
                          isAbsent
                            ? 'ax20-mark-absent bg-[var(--status-risk)] text-white shadow-sm'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--status-risk-border)] hover:text-[var(--status-risk)]'
                        }`}
                      >
                        <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Absent</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => markStatus('cancelled')}
                        aria-pressed={isCancelled}
                        aria-label={`Mark ${item.subject.name} cancelled`}
                        className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-full px-2 py-1.5 text-[11px] font-semibold transition-all active:scale-[0.94] sm:px-3 sm:text-xs ${
                          isCancelled
                            ? 'ax-mark-cancelled border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Ban className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Cancelled</span>
                      </button>
                    </div>
                  </SwipeableAttendanceRow>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer action bar: Primary batch actions -> Undo -> Edit History */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {hasUnmarked ? (
              <>
                <button
                  type="button"
                  disabled={isBulkBusy}
                  onClick={() => void handleBatchUnmarked('attended')}
                  className="attendx-press inline-flex items-center gap-1 rounded-full bg-[var(--status-safe-soft)] px-3 py-1.5 text-xs font-bold text-[var(--status-safe)] transition hover:bg-[var(--status-safe)] hover:text-white disabled:opacity-50"
                >
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{markAllBusy ? 'Marking...' : 'Mark All Present'}</span>
                </button>
                <button
                  type="button"
                  disabled={isBulkBusy}
                  onClick={() => void handleBatchUnmarked('cancelled')}
                  className="attendx-press inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                >
                  <span>{holidayBusy ? 'Cancelling...' : 'Mark Holiday'}</span>
                </button>
              </>
            ) : null}
            {onUndoLastAttendance ? (
              <button
                type="button"
                disabled={!canUndo || isBulkBusy}
                onClick={() => void onUndoLastAttendance()}
                className="ax30-undo-btn inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-3.5 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:opacity-85 disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Undo</span>
              </button>
            ) : null}
          </div>

          <button
            type="button"
            onClick={onOpenHistory}
            className="inline-flex items-center gap-1 text-xs font-bold text-[var(--primary)] hover:underline"
          >
            <span>Edit History</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Weekly Attendance Summary Strip */}
      <section
        aria-label="Weekly attendance summary"
        className="attendx-card ax500-scroll-pop animate-stagger p-4 sm:p-6"
        style={{ '--stagger': 3 } as CSSProperties}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-[17px] font-extrabold text-[var(--text-primary)] sm:text-lg">
              This Week&apos;s Summary
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {analytics.currentWeekSummary.conducted === 0
                ? 'No classes marked yet this week'
                : `${analytics.currentWeekSummary.attended}/${analytics.currentWeekSummary.conducted} attended (${formatPrecisePct(analytics.currentWeekSummary.percentage)})`}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAnalytics}
            className="text-xs font-bold text-[var(--primary)] hover:underline"
          >
            Full Analytics →
          </button>
        </div>

        <div className="mt-4 grid grid-cols-7 gap-1 sm:gap-2">
          {analytics.currentWeekDays.map((day, weekIdx) => {
            const isToday = day.dateKey === todayKey;
            const statusColor =
              day.conducted === 0
                ? 'border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]'
                : (day.percentage ?? 0) >= targetPct
                  ? 'border border-[var(--status-safe)]/25 bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                  : 'border border-[var(--primary-border)] bg-[var(--primary-soft)] text-[var(--primary)]';

            return (
              <button
                key={day.dateKey}
                type="button"
                onClick={() => onSelectDateKey(day.dateKey)}
                style={{ animationDelay: `${weekIdx * 36}ms` }}
                className={`attendx-press ax30-week-chip flex min-w-0 flex-col items-center rounded-2xl px-1 py-2 text-center transition-transform hover:-translate-y-0.5 sm:p-2 ${statusColor} ${
                  isToday ? 'ax20-day-today' : ''
                }`}
              >
                <span className="text-[10.5px] font-bold sm:text-[11px]">{day.dayLabel}</span>
                <span className="tabular-nums mt-1 text-[11.5px] font-extrabold sm:text-xs">
                  {day.conducted === 0 ? '—' : `${day.attended}/${day.conducted}`}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Subject-wise Performance */}
      <section aria-label="Subject-wise performance" className="ax500-scroll-pop space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-[17px] font-extrabold text-[var(--text-primary)] sm:text-lg">
              Subject-wise Performance
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Tap any subject for safe bunks &amp; recovery.
            </p>
          </div>

          {subjectSummaries.length > 1 ? (
            <div className="flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1">
              {(
                [
                  { id: 'all', label: `All (${subjectSummaries.length})` },
                  {
                    id: 'safe',
                    label: `Safe (${subjectSummaries.filter((s) => s.total === 0 || s.meetsTarget).length})`,
                  },
                  {
                    id: 'risk',
                    label: `At Risk (${subjectSummaries.filter((s) => s.total > 0 && !s.meetsTarget).length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubjectFilter(tab.id)}
                  className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                    subjectFilter === tab.id
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {subjects.length === 0 ? (
          <EmptyState
            title="No subjects added yet"
            description="Add your subjects and weekly slots in Timetable to unlock live attendance analytics."
            action={
              <button
                type="button"
                onClick={onOpenTimetable}
                className="attendx-pill-cta inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-bold"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>Add Subjects</span>
              </button>
            }
          />
        ) : filteredSubjects.length === 0 ? (
          <div className="attendx-card p-6 text-center text-xs font-medium text-[var(--text-secondary)]">
            No subjects match this filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-3.5 lg:grid-cols-3">
            {filteredSubjects.map((item, idx) => {
              const barPct =
                item.percentage === null ? 0 : Math.min(100, Math.max(0, item.percentage));

              return (
                <button
                  key={item.subject.id}
                  type="button"
                  onClick={() => setSelectedSubjectId(item.subject.id)}
                  data-testid={`subject-card-${item.subject.id}`}
                  className="attendx-card attendx-card-hover ax-tilt-surface ax20-card-wave group relative flex flex-col justify-between overflow-hidden p-4 text-left sm:p-5"
                  style={{ animationDelay: `${Math.min(idx, 8) * 55}ms` }}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full opacity-20 blur-xl transition-opacity group-hover:opacity-35"
                    style={{ backgroundColor: item.subject.color }}
                  />
                  <div className="relative flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="ax30-subject-dot h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-[var(--bg-surface)]"
                          style={{ backgroundColor: item.subject.color }}
                        />
                        <h3 className="font-display truncate text-[15px] font-extrabold text-[var(--text-primary)] sm:text-base">
                          {item.subject.name}
                        </h3>
                      </div>
                      <p className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
                        {item.attended} / {item.total} attended
                        {item.subject.targetPercentage !== undefined
                          ? ` • Goal ${item.targetPct}%`
                          : ''}
                      </p>
                    </div>
                    <span
                      data-testid={`subject-pct-${item.subject.id}`}
                      className={`attendx-pct-num text-2xl ${
                        item.total === 0
                          ? 'text-[var(--text-primary)]'
                          : item.meetsTarget
                            ? 'text-[var(--status-safe)]'
                            : (item.percentage ?? 0) < item.targetPct - 10
                              ? 'text-[var(--status-risk)]'
                              : 'text-[var(--status-warn)]'
                      }`}
                    >
                      {formatPct(item.percentage)}
                    </span>
                  </div>

                  <div className="relative mt-3.5 h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className="ax20-bar-liquid h-full rounded-full transition-all duration-500 ease-out"
                      style={{
                        width: `${barPct}%`,
                        background: getAttendanceBarFill(
                          item.total > 0,
                          item.percentage,
                          item.targetPct
                        ),
                      }}
                    />
                    <span
                      aria-hidden="true"
                      title={`Target ${item.targetPct}%`}
                      className="ax30-target-tick absolute inset-y-0 w-0.5 bg-[var(--text-primary)]/40"
                      style={{ left: `${Math.min(98, Math.max(2, item.targetPct))}%` }}
                    />
                  </div>

                  <div className="relative mt-3 flex items-center justify-between text-xs">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        item.total === 0
                          ? 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                          : item.meetsTarget
                            ? 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                            : 'bg-[var(--status-warn-soft)] text-[var(--status-warn)]'
                      }`}
                    >
                      {item.total === 0
                        ? 'No classes yet'
                        : item.meetsTarget
                          ? `${
                              item.maxSafeNow === Number.POSITIVE_INFINITY
                                ? 'All'
                                : item.maxSafeNow
                            } safe bunk${item.maxSafeNow === 1 ? '' : 's'}`
                          : item.reachable
                            ? `Need ${item.classesNeeded} class${
                                item.classesNeeded === 1 ? '' : 'es'
                              }`
                            : '100% unreachable'}
                    </span>
                    <ChevronRight className="h-4 w-4 text-[var(--text-secondary)] transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <SubjectDetailsModal
        summary={subjectSummaries.find((s) => s.subject.id === selectedSubjectId) ?? null}
        targetPct={
          subjectSummaries.find((s) => s.subject.id === selectedSubjectId)?.targetPct ?? targetPct
        }
        onClose={() => setSelectedSubjectId(null)}
        onUpdateSubject={onUpdateSubject}
      />

      {/* Bulk Catch Up Past Days Modal */}
      {catchUpOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Catch Up Past Days"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card ax-ui-modal-spring max-h-[90dvh] w-full max-w-md space-y-3.5 overflow-y-auto p-5 sm:space-y-4 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                Catch Up Past Days
              </h2>
              <button
                type="button"
                onClick={() => setCatchUpOpen(false)}
                aria-label="Close catch up dialog"
                className="rounded-full p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Fill attendance across multiple missed days in one tap (working days only).
            </p>
            {catchUpError ? (
              <p
                role="alert"
                className="rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3 py-2 text-xs font-bold text-[var(--primary)]"
              >
                {catchUpError}
              </p>
            ) : null}
            <form onSubmit={handleConfirmCatchUp} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="catchup-from"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    From Date
                  </label>
                  <input
                    id="catchup-from"
                    type="date"
                    value={catchUpFrom}
                    onChange={(e) => setCatchUpFrom(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-2xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="catchup-to"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    To Date
                  </label>
                  <input
                    id="catchup-to"
                    type="date"
                    value={catchUpTo}
                    onChange={(e) => setCatchUpTo(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-2xl px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]">
                  Mark classes as
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'attended', label: 'Present' },
                      { id: 'absent', label: 'Absent' },
                      { id: 'cancelled', label: 'Cancelled' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setCatchUpStatus(st.id)}
                      className={`rounded-xl py-2 text-xs font-bold transition ${
                        catchUpStatus === st.id
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={catchUpOnlyUnlogged}
                  onChange={(e) => setCatchUpOnlyUnlogged(e.target.checked)}
                  className="h-4 w-4 rounded accent-[var(--primary)]"
                />
                <span>Only fill unmarked classes (keep existing records)</span>
              </label>

              <p className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)]">
                {catchUpPreviewCount} class(es) will be updated in this range.
              </p>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCatchUpOpen(false)}
                  className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={catchUpBusy || catchUpPreviewCount === 0}
                  className="attendx-pill-cta px-5 py-2 text-xs font-bold disabled:opacity-60"
                >
                  {catchUpBusy ? 'Saving...' : 'Apply to Days'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Add Extra / Rescheduled Class Modal */}
      {extraModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Log Extra Class"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card ax-ui-modal-spring max-h-[90dvh] w-full max-w-md space-y-3.5 overflow-y-auto p-5 sm:space-y-4 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                Log Extra Class ({selectedDayDisplay})
              </h2>
              <button
                type="button"
                onClick={() => setExtraModalOpen(false)}
                aria-label="Close extra class dialog"
                className="rounded-full p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {extraError ? (
              <p
                role="alert"
                className="rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3 py-2 text-xs font-bold text-[var(--primary)]"
              >
                {extraError}
              </p>
            ) : null}
            <form onSubmit={handleSaveExtraClass} className="space-y-3.5">
              <div>
                <label
                  htmlFor="extra-class-subject"
                  className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Subject *
                </label>
                <select
                  id="extra-class-subject"
                  value={extraSubjectId}
                  onChange={(e) => setExtraSubjectId(e.target.value)}
                  className="attendx-input w-full rounded-2xl px-3 py-2 text-sm"
                >
                  {subjects.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="extra-class-start"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Start Time *
                  </label>
                  <input
                    id="extra-class-start"
                    type="time"
                    value={extraStart}
                    onChange={(e) => setExtraStart(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-2xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="extra-class-end"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    End Time *
                  </label>
                  <input
                    id="extra-class-end"
                    type="time"
                    value={extraEnd}
                    onChange={(e) => setExtraEnd(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-2xl px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="extra-class-room"
                  className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Room (Optional)
                </label>
                <input
                  id="extra-class-room"
                  type="text"
                  placeholder="e.g. Lab-2"
                  value={extraRoom}
                  onChange={(e) => setExtraRoom(e.target.value)}
                  className="attendx-input w-full rounded-2xl px-3 py-2 text-sm"
                />
              </div>
              <div>
                <span className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]">
                  Status
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'attended', label: 'Present' },
                      { id: 'absent', label: 'Absent' },
                      { id: 'cancelled', label: 'Cancelled' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setExtraStatus(st.id)}
                      className={`rounded-xl py-2 text-xs font-bold transition ${
                        extraStatus === st.id
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setExtraModalOpen(false)}
                  className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={extraBusy}
                  className="attendx-pill-cta px-5 py-2 text-xs font-bold disabled:opacity-60"
                >
                  {extraBusy ? 'Saving...' : 'Save Extra Class'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
