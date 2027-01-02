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
  formatLocalDateKey,
  parseLocalDateKey,
} from '../lib/timetable';
import { useAnimatedNumber } from '../hooks/useMotionPack';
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
  variant?: 'full' | 'simulatorOnly';
  clock?: () => Date;
}

type ScenarioId = 'miss_1' | 'miss_2' | 'attend_5' | 'leave_range';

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
  variant = 'full',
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

  const quickResult = useMemo(() => {
    if (scenario === 'leave_range') return null;

    const deltaMap: Record<
      Exclude<ScenarioId, 'leave_range'>,
      { deltaAttended: number; deltaConducted: number; label: string }
    > = {
      miss_1: { deltaAttended: 0, deltaConducted: 1, label: 'Missing 1 class' },
      miss_2: { deltaAttended: 0, deltaConducted: 2, label: 'Missing 2 classes' },
      attend_5: { deltaAttended: 5, deltaConducted: 5, label: 'Attending next 5 classes' },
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
  }, [scenario, activeAttended, activeTotal, parsedTarget]);

  const animatedQuickAfterPct = useAnimatedNumber(quickResult?.afterPct ?? 0, 420, 1);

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

  const presets: ReadonlyArray<{
    id: ScenarioId;
    mobileLabel: string;
    desktopLabel: string;
  }> = [
    { id: 'miss_1', mobileLabel: 'Miss 1', desktopLabel: 'Miss 1 class' },
    { id: 'miss_2', mobileLabel: 'Miss 2', desktopLabel: 'Miss 2 classes' },
    { id: 'attend_5', mobileLabel: 'Attend 5', desktopLabel: 'Attend Next 5' },
    { id: 'leave_range', mobileLabel: 'Leave', desktopLabel: 'Leave Dates' },
  ];

  return (
    <div className="space-y-4">
      {variant === 'full' ? (
        <section
          aria-label="Safe Bunk Class Counter"
          className="attendx-card attendx-holo-card ax-tilt-surface ax-enter-card-cascade p-4 sm:p-6"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-[17px] font-extrabold text-[var(--text-primary)] sm:text-xl">
                Classes Taken &amp; Safe Bunks
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Enter your count to see safe skips for {parsedTarget}% target.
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
                className="attendx-input min-w-0 flex-1 rounded-2xl px-3.5 py-2 text-xs font-bold sm:w-56 sm:flex-none"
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
                  className="attendx-press inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
                className="mb-1 block truncate text-xs font-bold text-[var(--text-primary)]"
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
                className="attendx-input tabular-nums w-full rounded-2xl px-3 py-2.5 text-base font-extrabold"
              />
            </div>

            <div>
              <label
                htmlFor="bunk-calc-total"
                className="mb-1 block truncate text-xs font-bold text-[var(--text-primary)]"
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
                className="attendx-input tabular-nums w-full rounded-2xl px-3 py-2.5 text-base font-extrabold"
              />
            </div>

            <div>
              <label
                htmlFor="bunk-calc-target"
                className="mb-1 block truncate text-xs font-bold text-[var(--text-primary)]"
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
                className="attendx-input tabular-nums w-full rounded-2xl px-3 py-2.5 text-base font-extrabold"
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
              className={`mt-3.5 flex flex-col justify-between gap-3 rounded-[20px] border p-3.5 transition-colors sm:flex-row sm:items-center sm:p-4 ${
                activeTotal === 0
                  ? 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)]'
                  : customCalc.meetsTarget
                    ? 'border-[var(--status-safe)]/30 bg-[var(--status-safe-soft)]/55'
                    : 'border-[var(--status-risk-border)] bg-[var(--status-risk-soft)]/65'
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    key={`${activeAttended}-${activeTotal}-${parsedTarget}`}
                    className={`animate-metric-bump attendx-pct-num text-3xl ${
                      activeTotal === 0
                        ? 'text-[var(--text-primary)]'
                        : customCalc.meetsTarget
                          ? 'text-[var(--status-safe)]'
                          : 'text-[var(--status-risk)]'
                    }`}
                  >
                    {fmtPct(customCalc.pct)}
                  </span>
                  <span
                    data-testid="bunk-calc-safe-leaves"
                    className={`rounded-full px-3 py-1 text-xs font-bold ${
                      activeTotal === 0
                        ? 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        : customCalc.meetsTarget
                          ? 'bg-[var(--status-safe)] text-white shadow-xs'
                          : 'bg-[var(--status-risk)] text-white shadow-xs'
                    }`}
                  >
                    {activeTotal === 0
                      ? '0 classes'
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
                <p className="text-xs font-medium text-[var(--text-secondary)]">
                  {activeTotal === 0
                    ? `Enter attended and total classes to check ${parsedTarget}% status.`
                    : customCalc.meetsTarget
                      ? `You can miss ${
                          customCalc.safeBunks === Number.POSITIVE_INFINITY
                            ? 'any'
                            : customCalc.safeBunks
                        } class${customCalc.safeBunks === 1 ? '' : 'es'} and stay at ${parsedTarget}%.`
                      : customCalc.reachable
                        ? `Attend ${customCalc.classesNeeded} consecutive class${
                            customCalc.classesNeeded === 1 ? '' : 'es'
                          } to hit ${parsedTarget}%.`
                        : '100% cannot be reached after a missed class.'}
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
              absent — update history to lower counts.
            </p>
          ) : null}

          {saveFeedback ? (
            <p role="status" className="mt-2 text-xs font-semibold text-[var(--status-safe)]">
              {saveFeedback}
            </p>
          ) : null}
        </section>
      ) : null}

      {/* Lower Box: What-If Scenario Simulator (Miss 1 class, Miss 2 classes, etc.) */}
      <section aria-label="Bunk Calculator" className="attendx-card ax500-scroll-pop ax-enter-fade-up p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] px-3 py-1 text-[11px] font-bold text-[var(--accent-gold)]">
              <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Bunk Calculator</span>
            </div>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
              Preview attendance impact before you skip.
            </p>
          </div>
          {variant === 'simulatorOnly' ? (
            <select
              aria-label="Calculator scope"
              value={selectedSubjectId}
              onChange={(e) => {
                setSelectedSubjectId(e.target.value);
                setManualDraft(null);
                setTargetDraft(null);
              }}
              className="attendx-input rounded-xl px-3 py-1.5 text-xs font-bold sm:w-52"
            >
              <option value="overall">Overall Attendance</option>
              {subjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {/* Unified Segmented Scenario Switcher */}
        <div
          data-testid="bunk-calc-presets"
          className="mt-3.5 grid grid-cols-4 gap-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-1 sm:inline-flex sm:flex-wrap sm:gap-1.5 sm:rounded-full"
        >
          {presets.map((p) => {
            const active = scenario === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-label={p.desktopLabel}
                onClick={() => setScenario(p.id)}
                className={`attendx-press inline-flex items-center justify-center rounded-xl px-1.5 py-2 text-center text-[11px] font-bold whitespace-nowrap transition-all sm:rounded-full sm:px-4 sm:py-1.5 sm:text-xs ${
                  active
                    ? 'ax100-bunk-glow ax-ui-cta-sheen bg-[var(--primary)] text-white shadow-sm shadow-[var(--primary-glow)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/80 hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="sm:hidden">{p.mobileLabel}</span>
                <span className="hidden sm:inline">{p.desktopLabel}</span>
              </button>
            );
          })}
        </div>

      {/* Instant Scenario Result */}
      {scenario !== 'leave_range' && quickResult ? (
        <div
          key={`${scenario}-${selectedSubjectId}`}
          data-testid="bunk-calc-result"
          className={`mt-3.5 grid grid-cols-1 gap-3 rounded-[20px] border p-3.5 transition-colors sm:mt-5 sm:grid-cols-12 sm:items-center sm:gap-4 sm:p-4 ${
            quickResult.meetsTargetAfter
              ? 'ax100-bunk-safe border-[var(--status-safe)]/30 bg-[var(--status-safe-soft)]/45'
              : 'ax100-bunk-risk border-[var(--status-risk-border)] bg-[var(--status-risk-soft)]/60'
          }`}
        >
          <div className="space-y-1 sm:col-span-5">
            <p className="text-xs font-semibold text-[var(--text-secondary)]">
              {quickResult.label}
            </p>
            <div className="flex items-baseline gap-2.5">
              <span className="attendx-pct-num text-sm text-[var(--text-secondary)]">
                {fmtPct(quickResult.beforePct)}
              </span>
              <span className="ax20-arrow-flow text-xs text-[var(--text-secondary)]">→</span>
              <span
                key={`${scenario}-${selectedSubjectId}`}
                data-testid="bunk-calc-after-pct"
                className={`ax20-metric-pop attendx-pct-num text-3xl sm:text-4xl ${
                  quickResult.meetsTargetAfter
                    ? 'text-[var(--status-safe)]'
                    : 'text-[var(--status-risk)]'
                }`}
              >
                {fmtPct(quickResult.afterPct === null ? null : animatedQuickAfterPct)}
              </span>
            </div>
            <p className="tabular-nums text-xs font-medium text-[var(--text-secondary)]">
              Count: {quickResult.afterAttended} / {quickResult.afterTotal}
              {quickResult.deltaPct !== null
                ? ` (${quickResult.deltaPct >= 0 ? '+' : ''}${quickResult.deltaPct.toFixed(1)}%)`
                : ''}
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 shadow-xs sm:col-span-7 sm:p-4">
            <div className="flex items-start gap-2.5">
              {quickResult.meetsTargetAfter ? (
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-safe)]"
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-risk)]"
                  aria-hidden="true"
                />
              )}
              <div>
                <p className="font-display text-sm font-extrabold text-[var(--text-primary)]">
                  {quickResult.meetsTargetAfter
                    ? `Safe! Stays above ${parsedTarget}%`
                    : `Drops below ${parsedTarget}%`}
                </p>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {quickResult.meetsTargetAfter
                    ? `${
                        quickResult.safeBunksAfter === Number.POSITIVE_INFINITY
                          ? 'Unlimited'
                          : quickResult.safeBunksAfter
                      } safe bunk(s) left after this.`
                    : quickResult.reachableAfter
                      ? `Attend ${quickResult.classesNeededAfter} straight class(es) to recover.`
                      : '100% cannot be reached after this miss.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Custom Date-Range Leave Simulator */}
      {scenario === 'leave_range' ? (
        <div className="mt-3.5 space-y-3 rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 p-3.5 sm:mt-5 sm:space-y-4 sm:p-4">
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
                className="attendx-input tabular-nums w-full rounded-2xl px-3 py-2 text-sm"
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
                className="attendx-input tabular-nums w-full rounded-2xl px-3 py-2 text-sm"
              />
            </div>
          </div>

          {dateError ? (
            <p role="alert" className="text-xs font-bold text-[var(--primary)]">
              {dateError}
            </p>
          ) : leaveSimulation ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl bg-[var(--bg-surface)] p-3">
                <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Classes Missed
                </p>
                <p className="tabular-nums mt-1 text-xl font-extrabold text-[var(--text-primary)]">
                  {leaveSimulation.missedDuringLeave}
                </p>
              </div>
              <div className="rounded-2xl bg-[var(--bg-surface)] p-3">
                <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  After Leave
                </p>
                <p className="attendx-pct-num mt-1 text-xl text-[var(--text-primary)]">
                  {fmtPct(leaveSimulation.postLeavePct)}
                </p>
              </div>
              <div className="rounded-2xl bg-[var(--bg-surface)] p-3">
                <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Recovery Needed
                </p>
                <p className="tabular-nums mt-1 text-xl font-extrabold text-[var(--text-primary)]">
                  {leaveSimulation.safeAfterLeave
                    ? '0 cls'
                    : `${leaveSimulation.classesToRecover} cls`}
                </p>
              </div>
              <div className="rounded-2xl bg-[var(--bg-surface)] p-3">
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
