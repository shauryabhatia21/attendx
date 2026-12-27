import { useMemo, useState } from 'react';
import {
  Calculator,
  CalendarRange,
  CheckCircle2,
  RotateCcw,
  Save,
  ShieldAlert,
} from 'lucide-react';
import {
  calculatePercentage,
  calculateSafeBunks,
  classesNeededToReachTarget,
  getSubjectTotals,
  normalizeTargetPercentage,
  simulateBunkScenario,
} from '../lib/attendanceMath';
import { simulateLeaveImpact } from '../lib/leavePlanner';
import {
  addLocalDays,
  countClassesInDayOrWeek,
  formatLocalDateKey,
  parseLocalDateKey,
} from '../lib/timetable';
import type {
  AttendanceRecord,
  StudentProfile,
  Subject,
  SubjectInput,
  TimetableSlot,
} from '../types/domain';

interface BunkCalculatorCardProps {
  profile: StudentProfile;
  subjects: Subject[];
  slots: TimetableSlot[];
  todayLogs: AttendanceRecord[];
  onUpdateSubject?: (subjectId: string, input: SubjectInput) => Promise<void>;
  clock?: () => Date;
}

type ScenarioId =
  | 'miss_1'
  | 'miss_2'
  | 'miss_5'
  | 'miss_day'
  | 'miss_week'
  | 'attend_5'
  | 'attend_10'
  | 'leave_range';

function fmtPct(pct: number | null): string {
  return pct === null ? '—' : `${pct.toFixed(1)}%`;
}

function fmtShortDate(dateKey: string): string {
  try {
    return parseLocalDateKey(dateKey).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return dateKey;
  }
}

export function BunkCalculatorCard({
  profile,
  subjects,
  slots,
  todayLogs,
  onUpdateSubject,
  clock = () => new Date(),
}: BunkCalculatorCardProps) {
  const now = clock();
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('overall');
  const [scenario, setScenario] = useState<ScenarioId>('miss_1');
  const [manualDraft, setManualDraft] = useState<{
    scopeId: string;
    attended: string;
    total: string;
  } | null>(null);
  const [targetDraft, setTargetDraft] = useState<string | null>(null);
  const [savingCount, setSavingCount] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const tomorrowKey = formatLocalDateKey(addLocalDays(now, 1));
  const defaultToKey = formatLocalDateKey(addLocalDays(now, 3));
  const [leaveDatesDraft, setLeaveDatesDraft] = useState<{
    from?: string;
    to?: string;
  } | null>(null);
  const fromDate = leaveDatesDraft?.from ?? tomorrowKey;
  const toDate = leaveDatesDraft?.to ?? defaultToKey;

  const selectedSubject = subjects.find((s) => s.id === selectedSubjectId) ?? null;

  const baseCounts = useMemo(() => {
    if (selectedSubject) {
      return getSubjectTotals(selectedSubject);
    }
    return subjects.reduce(
      (acc, s) => {
        const c = getSubjectTotals(s);
        return { attended: acc.attended + c.attended, total: acc.total + c.total };
      },
      { attended: 0, total: 0 }
    );
  }, [subjects, selectedSubject]);

  const defaultTargetForScope = selectedSubject?.targetPercentage ?? profile.targetPercentage;
  const activeDraft = manualDraft?.scopeId === selectedSubjectId ? manualDraft : null;
  const attendedInputStr = activeDraft ? activeDraft.attended : String(baseCounts.attended);
  const totalInputStr = activeDraft ? activeDraft.total : String(baseCounts.total);
  const targetInputStr = targetDraft ?? String(defaultTargetForScope);

  const rawAttended = attendedInputStr.trim() === '' ? 0 : Math.floor(Number(attendedInputStr));
  const rawTotal = totalInputStr.trim() === '' ? 0 : Math.floor(Number(totalInputStr));
  const rawTargetNum =
    targetInputStr.trim() === '' ? defaultTargetForScope : Number(targetInputStr);
  const { safeTarget: parsedTarget, T10 } = normalizeTargetPercentage(
    Number.isFinite(rawTargetNum) ? rawTargetNum : defaultTargetForScope
  );

  const countInputError =
    !Number.isFinite(rawAttended) || rawAttended < 0 || !Number.isFinite(rawTotal) || rawTotal < 0
      ? 'Enter valid non-negative class counts.'
      : rawAttended > rawTotal
        ? 'Classes taken cannot exceed total classes conducted.'
        : null;

  const activeAttended = countInputError ? baseCounts.attended : rawAttended;
  const activeTotal = countInputError ? baseCounts.total : rawTotal;

  const customCalc = useMemo(() => {
    const pct = calculatePercentage(activeAttended, activeTotal);
    const safe = calculateSafeBunks({
      attended: activeAttended,
      total: activeTotal,
      targetPct: parsedTarget,
      remainingToday: 0,
      remainingSemester: 0,
      remainingYear: 0,
    });
    const needed = classesNeededToReachTarget(activeAttended, activeTotal, parsedTarget);
    const meetsTarget = activeTotal > 0 && 1000 * activeAttended >= T10 * activeTotal;
    return {
      pct,
      safeBunks: safe.maxSafeNow,
      classesNeeded: needed.needed,
      reachable: needed.reachable,
      meetsTarget,
    };
  }, [activeAttended, activeTotal, parsedTarget, T10]);

  const enteredMissed = activeTotal - activeAttended;
  const loggedMissed = selectedSubject
    ? selectedSubject.loggedTotal - selectedSubject.loggedAttended
    : 0;
  const countsChanged =
    selectedSubject !== null &&
    (activeAttended !== baseCounts.attended || activeTotal !== baseCounts.total);
  const canSaveBelowLogged =
    !selectedSubject ||
    (activeAttended >= selectedSubject.loggedAttended && enteredMissed >= loggedMissed);

  async function handleSaveSubjectCount() {
    if (!selectedSubject || !onUpdateSubject || countInputError || !canSaveBelowLogged) return;
    setSavingCount(true);
    setSaveFeedback(null);
    try {
      await onUpdateSubject(selectedSubject.id, {
        name: selectedSubject.name,
        code: selectedSubject.code,
        color: selectedSubject.color,
        ...(selectedSubject.faculty ? { faculty: selectedSubject.faculty } : {}),
        ...(selectedSubject.targetPercentage !== undefined
          ? { targetPercentage: selectedSubject.targetPercentage }
          : {}),
        initialAttended: activeAttended - selectedSubject.loggedAttended,
        initialTotal: activeTotal - selectedSubject.loggedTotal,
      });
      setManualDraft(null);
      setSaveFeedback(`Saved ${activeAttended}/${activeTotal} to ${selectedSubject.name}.`);
    } catch (err) {
      setSaveFeedback(err instanceof Error ? err.message : 'Unable to save class count.');
    } finally {
      setSavingCount(false);
    }
  }

  const { classesPerDay, classesPerWeek } = useMemo(
    () =>
      countClassesInDayOrWeek({
        slots,
        subjects,
        workingDays: profile.workingDays,
        now,
        subjectId: selectedSubject?.id,
      }),
    [slots, subjects, profile.workingDays, now, selectedSubject]
  );

  const quickResult = useMemo(() => {
    if (scenario === 'leave_range') return null;

    const deltaMap: Record<
      Exclude<ScenarioId, 'leave_range'>,
      { deltaAttended: number; deltaConducted: number; label: string }
    > = {
      miss_1: { deltaAttended: 0, deltaConducted: 1, label: 'Missing 1 class' },
      miss_2: { deltaAttended: 0, deltaConducted: 2, label: 'Missing 2 classes' },
      miss_5: { deltaAttended: 0, deltaConducted: 5, label: 'Missing 5 classes' },
      miss_day: {
        deltaAttended: 0,
        deltaConducted: Math.max(1, classesPerDay),
        label: `Missing 1 complete day (${Math.max(1, classesPerDay)} classes)`,
      },
      miss_week: {
        deltaAttended: 0,
        deltaConducted: Math.max(1, classesPerWeek),
        label: `Missing 1 complete week (${Math.max(1, classesPerWeek)} classes)`,
      },
      attend_5: { deltaAttended: 5, deltaConducted: 5, label: 'Attending next 5 classes' },
      attend_10: { deltaAttended: 10, deltaConducted: 10, label: 'Attending next 10 classes' },
    };

    const chosen = deltaMap[scenario];
    return {
      label: chosen.label,
      ...simulateBunkScenario({
        attended: activeAttended,
        total: activeTotal,
        targetPct: parsedTarget,
        deltaAttended: chosen.deltaAttended,
        deltaConducted: chosen.deltaConducted,
      }),
    };
  }, [scenario, activeAttended, activeTotal, parsedTarget, classesPerDay, classesPerWeek]);

  const dateError =
    fromDate && toDate && fromDate > toDate
      ? 'Leave end date must be on or after start date.'
      : null;

  const leaveSimulation = useMemo(() => {
    if (scenario !== 'leave_range' || dateError || subjects.length === 0) {
      return null;
    }
    try {
      return simulateLeaveImpact({
        fromDate,
        toDate,
        assumeAttendUntilLeave: true,
        subjects,
        slots,
        todayLogs,
        now,
        collegeCriteriaPct: profile.targetPercentage,
        semesterEndDate: profile.semesterEndDate,
        workingDays: profile.workingDays,
      });
    } catch {
      return null;
    }
  }, [
    scenario,
    dateError,
    fromDate,
    toDate,
    subjects,
    slots,
    todayLogs,
    now,
    profile.targetPercentage,
    profile.semesterEndDate,
    profile.workingDays,
  ]);

  const presets: ReadonlyArray<{ id: ScenarioId; label: string }> = [
    { id: 'miss_1', label: 'Miss 1 class' },
    { id: 'miss_2', label: 'Miss 2 classes' },
    { id: 'miss_5', label: 'Miss 5 classes' },
    { id: 'miss_day', label: 'Complete Day' },
    { id: 'attend_5', label: 'Attend Next 5' },
    { id: 'leave_range', label: 'Leave Dates' },
  ];

  return (
    <div className="space-y-4">
      {/* Upper Box: Direct X out of Y Class Counter + Safe Leave Answer */}
      <section aria-label="Safe Bunk Class Counter" className="attendx-card attendx-holo-card p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-base font-extrabold text-[var(--text-primary)] sm:text-lg">
              Classes Taken &amp; Safe Bunks
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Enter classes attended out of total held to stay above {parsedTarget}%.
            </p>
          </div>

          <div className="flex items-center gap-2 sm:w-auto">
            <label htmlFor="bunk-calc-subject" className="sr-only">
              Scope
            </label>
            <select
              id="bunk-calc-subject"
              value={selectedSubjectId}
              onChange={(e) => {
                setSelectedSubjectId(e.target.value);
                setManualDraft(null);
                setTargetDraft(null);
                setSaveFeedback(null);
              }}
              className="attendx-input min-w-0 flex-1 rounded-xl px-3 py-2 text-xs font-bold sm:w-56 sm:flex-none"
            >
              <option value="overall">Overall / Custom Count</option>
              {subjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                </option>
              ))}
            </select>
            {activeDraft || targetDraft !== null ? (
              <button
                type="button"
                onClick={() => {
                  setManualDraft(null);
                  setTargetDraft(null);
                  setSaveFeedback(null);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-3 py-2 text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-3.5 grid grid-cols-3 gap-2 sm:gap-3">
          <div>
            <label
              htmlFor="bunk-calc-attended"
              className="mb-1 block truncate text-[11px] font-semibold text-[var(--text-primary)] sm:text-xs"
            >
              Classes Taken<span className="sr-only sm:not-sr-only"> (Attended)</span>
            </label>
            <input
              id="bunk-calc-attended"
              type="number"
              min={0}
              max={10000}
              inputMode="numeric"
              value={attendedInputStr}
              onChange={(e) => {
                setSaveFeedback(null);
                setManualDraft({
                  scopeId: selectedSubjectId,
                  attended: e.target.value,
                  total: totalInputStr,
                });
              }}
              className="attendx-input tabular-nums w-full rounded-xl px-2.5 py-2 text-sm font-bold sm:px-3"
            />
          </div>

          <div>
            <label
              htmlFor="bunk-calc-total"
              className="mb-1 block truncate text-[11px] font-semibold text-[var(--text-primary)] sm:text-xs"
            >
              <span className="sr-only sm:not-sr-only">Out of </span>Total
              <span className="sr-only sm:not-sr-only"> Conducted</span>
            </label>
            <input
              id="bunk-calc-total"
              type="number"
              min={0}
              max={10000}
              inputMode="numeric"
              value={totalInputStr}
              onChange={(e) => {
                setSaveFeedback(null);
                setManualDraft({
                  scopeId: selectedSubjectId,
                  attended: attendedInputStr,
                  total: e.target.value,
                });
              }}
              className="attendx-input tabular-nums w-full rounded-xl px-2.5 py-2 text-sm font-bold sm:px-3"
            />
          </div>

          <div>
            <label
              htmlFor="bunk-calc-target"
              className="mb-1 block truncate text-[11px] font-semibold text-[var(--text-primary)] sm:text-xs"
            >
              Target %
            </label>
            <input
              id="bunk-calc-target"
              type="number"
              min={0}
              max={100}
              step={1}
              inputMode="numeric"
              value={targetInputStr}
              onChange={(e) => setTargetDraft(e.target.value)}
              className="attendx-input tabular-nums w-full rounded-xl px-2.5 py-2 text-sm font-bold sm:px-3"
            />
          </div>
        </div>

        {countInputError ? (
          <p role="alert" className="mt-3 text-xs font-bold text-[var(--primary)]">
            {countInputError}
          </p>
        ) : (
          <div
            data-testid="bunk-calc-custom-summary"
            className="mt-3 flex flex-col justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/55 p-3.5 sm:flex-row sm:items-center sm:p-4"
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  key={`${activeAttended}-${activeTotal}-${parsedTarget}`}
                  className="animate-metric-bump tabular-nums font-display text-2xl font-extrabold text-[var(--text-primary)]"
                >
                  {fmtPct(customCalc.pct)}
                </span>
                <span
                  data-testid="bunk-calc-safe-leaves"
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    activeTotal === 0
                      ? 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      : customCalc.meetsTarget
                        ? 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                        : 'bg-[var(--primary-soft)] text-[var(--primary)]'
                  }`}
                >
                  {activeTotal === 0
                    ? '0 classes entered'
                    : customCalc.meetsTarget
                      ? `${
                          customCalc.safeBunks === Number.POSITIVE_INFINITY
                            ? 'Unlimited'
                            : customCalc.safeBunks
                        } safe bunk${customCalc.safeBunks === 1 ? '' : 's'} left`
                      : customCalc.reachable
                        ? `0 safe bunks • Need ${customCalc.classesNeeded} class${
                            customCalc.classesNeeded === 1 ? '' : 'es'
                          }`
                        : 'Target unreachable'}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                {activeTotal === 0
                  ? `Enter classes attended and total classes held to calculate how many leaves keep you above ${parsedTarget}%.`
                  : customCalc.meetsTarget
                    ? `Out of ${activeAttended}/${activeTotal} classes, you can safely miss ${
                        customCalc.safeBunks === Number.POSITIVE_INFINITY
                          ? 'any number of'
                          : customCalc.safeBunks
                      } upcoming class${customCalc.safeBunks === 1 ? '' : 'es'} without dropping below ${parsedTarget}%.`
                    : customCalc.reachable
                      ? `Do not skip right now — attend ${customCalc.classesNeeded} consecutive class${
                          customCalc.classesNeeded === 1 ? '' : 'es'
                        } to reach ${parsedTarget}%.`
                      : `100% cannot be reached once a class has been missed.`}
              </p>
            </div>

            {selectedSubject && onUpdateSubject && countsChanged ? (
              <div className="shrink-0">
                <button
                  type="button"
                  disabled={savingCount || !canSaveBelowLogged}
                  onClick={() => void handleSaveSubjectCount()}
                  className="attendx-pill-cta inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{savingCount ? 'Saving...' : `Save to ${selectedSubject.name}`}</span>
                </button>
              </div>
            ) : null}
          </div>
        )}

        {selectedSubject && countsChanged && !canSaveBelowLogged ? (
          <p className="mt-2 text-[11px] font-semibold text-[var(--status-warn)]">
            Daily tracker already logs {selectedSubject.loggedAttended} present and {loggedMissed}{' '}
            absent — update daily history to go below those counts.
          </p>
        ) : null}

        {saveFeedback ? (
          <p role="status" className="mt-2 text-xs font-semibold text-[var(--status-safe)]">
            {saveFeedback}
          </p>
        ) : null}
      </section>

      {/* Lower Box: What-If Scenario Simulator (Miss 1 class, Miss 2 classes, etc.) */}
      <section aria-label="Bunk Calculator" className="attendx-card p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] px-3 py-1 text-[11px] font-bold text-[var(--accent-gold)]">
              <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Bunk Calculator &amp; What-If Simulator</span>
            </div>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
              Simulate missing classes, a full day, or planning leave dates
            </p>
          </div>
        </div>

        {/* Scenario Pills */}
        <div className="mt-3 flex flex-wrap gap-1.5 sm:mt-3.5 sm:gap-2">
          {presets.map((p) => {
            const active = scenario === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setScenario(p.id)}
                className={`rounded-full px-3 py-1.5 text-[11px] font-bold transition sm:px-3.5 sm:text-xs ${
                  active
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

      {/* Instant Scenario Result */}
      {scenario !== 'leave_range' && quickResult ? (
        <div
          data-testid="bunk-calc-result"
          className="mt-3.5 grid grid-cols-1 gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 p-3.5 sm:mt-5 sm:grid-cols-12 sm:items-center sm:gap-4 sm:p-4"
        >
          <div className="space-y-1 sm:col-span-5">
            <p className="text-xs font-semibold text-[var(--text-secondary)]">
              {quickResult.label}
            </p>
            <div className="flex items-baseline gap-2.5">
              <span className="tabular-nums text-sm font-bold text-[var(--text-secondary)]">
                {fmtPct(quickResult.beforePct)}
              </span>
              <span className="text-xs text-[var(--text-secondary)]">→</span>
              <span
                key={`${scenario}-${selectedSubjectId}`}
                data-testid="bunk-calc-after-pct"
                className="animate-metric-bump tabular-nums font-display text-3xl font-extrabold text-[var(--text-primary)]"
              >
                {fmtPct(quickResult.afterPct)}
              </span>
            </div>
            <p className="tabular-nums text-xs text-[var(--text-secondary)]">
              Resulting count: {quickResult.afterAttended} / {quickResult.afterTotal}
              {quickResult.deltaPct !== null
                ? ` (${quickResult.deltaPct >= 0 ? '+' : ''}${quickResult.deltaPct.toFixed(1)}%)`
                : ''}
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--bg-surface)] p-3.5 sm:col-span-7 sm:p-4">
            <div className="flex items-start gap-2.5">
              {quickResult.meetsTargetAfter ? (
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-safe)]"
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--primary)]"
                  aria-hidden="true"
                />
              )}
              <div>
                <p className="font-display text-sm font-extrabold text-[var(--text-primary)]">
                  {quickResult.meetsTargetAfter
                    ? `Safe! Remains at or above ${parsedTarget}%`
                    : `Drops below ${parsedTarget}%`}
                </p>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {quickResult.meetsTargetAfter
                    ? `${
                        quickResult.safeBunksAfter === Number.POSITIVE_INFINITY
                          ? 'Unlimited'
                          : quickResult.safeBunksAfter
                      } safe bunk(s) still available after this.`
                    : quickResult.reachableAfter
                      ? `You would need ${quickResult.classesNeededAfter} consecutive class(es) to recover.`
                      : '100% target cannot be reached after this miss.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Custom Date-Range Leave Simulator */}
      {scenario === 'leave_range' ? (
        <div className="mt-3.5 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 p-3.5 sm:mt-5 sm:space-y-4 sm:p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="leave-from-date"
                className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
              >
                Leave From
              </label>
              <input
                id="leave-from-date"
                type="date"
                value={fromDate}
                onChange={(e) =>
                  setLeaveDatesDraft((prev) => ({ ...prev, from: e.target.value }))
                }
                className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="leave-to-date"
                className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
              >
                Leave To
              </label>
              <input
                id="leave-to-date"
                type="date"
                value={toDate}
                onChange={(e) =>
                  setLeaveDatesDraft((prev) => ({ ...prev, to: e.target.value }))
                }
                className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
          </div>

          {dateError ? (
            <p role="alert" className="text-xs font-bold text-[var(--primary)]">
              {dateError}
            </p>
          ) : leaveSimulation ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-[var(--bg-surface)] p-3">
                <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Classes Missed
                </p>
                <p className="tabular-nums mt-1 text-xl font-extrabold text-[var(--text-primary)]">
                  {leaveSimulation.missedDuringLeave}
                </p>
              </div>
              <div className="rounded-xl bg-[var(--bg-surface)] p-3">
                <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  After Leave
                </p>
                <p className="tabular-nums mt-1 text-xl font-extrabold text-[var(--text-primary)]">
                  {fmtPct(leaveSimulation.postLeavePct)}
                </p>
              </div>
              <div className="rounded-xl bg-[var(--bg-surface)] p-3">
                <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Recovery Needed
                </p>
                <p className="tabular-nums mt-1 text-xl font-extrabold text-[var(--text-primary)]">
                  {leaveSimulation.safeAfterLeave
                    ? '0 cls'
                    : `${leaveSimulation.classesToRecover} cls`}
                </p>
              </div>
              <div className="rounded-xl bg-[var(--bg-surface)] p-3">
                <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Recovery Date
                </p>
                <p className="mt-1 inline-flex items-center gap-1 text-sm font-bold text-[var(--text-primary)]">
                  <CalendarRange className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden="true" />
                  <span>
                    {leaveSimulation.safeAfterLeave
                      ? 'Safe now'
                      : leaveSimulation.recoveryDateKey
                        ? fmtShortDate(leaveSimulation.recoveryDateKey)
                        : '—'}
                  </span>
                </p>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      </section>
    </div>
  );
}
