import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Code2, Flame, Lightbulb, Plus, TrendingUp, X } from 'lucide-react';
import { simulateBunkScenario } from '../lib/attendanceMath';
import { useBottomSheetDrag } from '../hooks/useMotionPack';
import type { SubjectAttendanceSummary, SubjectInput } from '../types/domain';

interface SubjectDetailsModalProps {
  summary: SubjectAttendanceSummary | null;
  targetPct: number;
  onClose: () => void;
  onUpdateSubject?: (subjectId: string, input: SubjectInput) => Promise<void>;
}

export function SubjectDetailsModal({
  summary,
  targetPct,
  onClose,
  onUpdateSubject,
}: SubjectDetailsModalProps) {
  const [simMode, setSimMode] = useState<'attend5' | 'miss1' | 'miss2' | 'miss5'>('attend5');
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustMsg, setAdjustMsg] = useState<string | null>(null);

  async function handleQuickAdjust(deltaAttended: number, deltaTotal: number) {
    if (!summary || !onUpdateSubject || adjustBusy) return;
    setAdjustBusy(true);
    setAdjustMsg(null);
    try {
      const sub = summary.subject;
      await onUpdateSubject(sub.id, {
        name: sub.name,
        code: sub.code,
        color: sub.color,
        ...(sub.faculty ? { faculty: sub.faculty } : {}),
        ...(sub.targetPercentage !== undefined
          ? { targetPercentage: sub.targetPercentage }
          : {}),
        initialAttended: sub.initialAttended + deltaAttended,
        initialTotal: sub.initialTotal + deltaTotal,
      });
      setAdjustMsg(deltaAttended > 0 ? '+1 Present saved' : '+1 Absent saved');
    } catch (err) {
      setAdjustMsg(err instanceof Error ? err.message : 'Could not update count.');
    } finally {
      setAdjustBusy(false);
    }
  }

  const effectiveTarget = summary?.targetPct ?? targetPct;

  const simulation = useMemo(() => {
    if (!summary) return null;
    const map = {
      attend5: { deltaAttended: 5, deltaConducted: 5 },
      miss1: { deltaAttended: 0, deltaConducted: 1 },
      miss2: { deltaAttended: 0, deltaConducted: 2 },
      miss5: { deltaAttended: 0, deltaConducted: 5 },
    }[simMode];

    return simulateBunkScenario({
      attended: summary.attended,
      total: summary.total,
      targetPct: effectiveTarget,
      ...map,
    });
  }, [summary, effectiveTarget, simMode]);

  const { sheetStyle, handleProps } = useBottomSheetDrag(onClose);

  if (!summary || !simulation) return null;

  const pct = summary.percentage ?? 0;
  const ringRadius = 40;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - Math.min(100, Math.max(0, pct)) / 100);

  const dialogContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Subject Details for ${summary.subject.name}`}
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div
        style={sheetStyle}
        className="attendx-card animate-sheet-in flex max-h-[90dvh] min-h-0 w-full max-w-md flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl"
      >
        {/* Draggable Mobile Handle + Header */}
        <div
          {...handleProps}
          className="shrink-0 touch-none cursor-grab border-b border-[var(--border-subtle)]/70 bg-[var(--bg-surface)] px-4 pt-2 pb-3 active:cursor-grabbing sm:px-6 sm:pt-5"
        >
          <div
            aria-hidden="true"
            className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-[var(--border-strong)]/60 sm:hidden"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-bold tracking-wide text-[var(--text-secondary)] uppercase">
              Subject Details
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close subject details"
              className="rounded-full p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:px-6 sm:pb-6">

        <div className="flex items-center gap-3">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-xl text-white shadow-xs"
            style={{ backgroundColor: summary.subject.color }}
          >
            <Code2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display truncate text-xl font-extrabold text-[var(--text-primary)]">
              {summary.subject.name}
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {[
                summary.subject.code,
                summary.subject.faculty,
                summary.subject.targetPercentage !== undefined
                  ? `Goal: ${effectiveTarget}%`
                  : '',
              ]
                .filter(Boolean)
                .join(' • ') || `Target: ${effectiveTarget}%`}
            </p>
          </div>
        </div>

        {/* Ring + Attended / Safe Bunks matching reference */}
        <div className="mt-4 flex items-center gap-4 sm:mt-6 sm:gap-5">
          <div className="relative h-24 w-24 shrink-0">
            <div
              aria-hidden="true"
              className="absolute inset-0 rounded-full opacity-75 blur-md"
              style={{
                background: 'radial-gradient(circle, var(--primary-soft) 0%, transparent 72%)',
              }}
            />
            <svg viewBox="0 0 100 100" className="relative h-24 w-24 -rotate-90" aria-hidden="true">
              <circle
                cx="50"
                cy="50"
                r={46}
                fill="none"
                stroke="var(--accent-gold)"
                strokeOpacity="0.24"
                strokeWidth="1.2"
                strokeDasharray="2 5"
              />
              <circle
                cx="50"
                cy="50"
                r={ringRadius}
                fill="none"
                stroke="var(--ring-track)"
                strokeWidth="9"
              />
              <circle
                cx="50"
                cy="50"
                r={ringRadius}
                fill="none"
                stroke="var(--primary)"
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
              />
            </svg>
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="attendx-pct-num text-lg text-[var(--text-primary)]">
                {summary.percentage === null ? '—' : `${Math.round(summary.percentage)}%`}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div>
              <p className="tabular-nums text-xl font-extrabold text-[var(--text-primary)]">
                {summary.attended} / {summary.total}
              </p>
              <p className="text-xs text-[var(--text-secondary)]">Attended</p>
            </div>
            <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
              <Flame className="ax100-sub-flame h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
              <span>
                {summary.maxSafeNow === Number.POSITIVE_INFINITY
                  ? 'Unlimited'
                  : summary.maxSafeNow}{' '}
                Safe Bunks
              </span>
            </div>
          </div>
        </div>

        {/* Full-width Quick Adjust row directly below Ring & Attendance Summary */}
        {onUpdateSubject ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/55 px-3.5 py-2.5">
            <span className="text-[11px] font-bold tracking-wide text-[var(--text-secondary)] uppercase">
              Quick Adjust
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={adjustBusy}
                onClick={() => void handleQuickAdjust(1, 1)}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--primary-soft)] px-3 py-1.5 text-xs font-bold text-[var(--primary)] transition hover:bg-[var(--primary)] hover:text-white disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>1 Present</span>
              </button>
              <button
                type="button"
                disabled={adjustBusy}
                onClick={() => void handleQuickAdjust(0, 1)}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>1 Absent</span>
              </button>
              {adjustMsg ? (
                <span role="status" className="text-[11px] font-semibold text-[var(--status-safe)]">
                  {adjustMsg}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Projected Pill matching reference */}
        <div className="mt-5 space-y-3">
          <div
            className={`ax-micro-card-settle flex items-center justify-between rounded-2xl px-4 py-3 text-sm font-bold text-[var(--text-primary)] ${
              simulation.meetsTargetAfter
                ? 'bg-[var(--bg-gold-tint)]'
                : 'bg-[var(--bg-banner-tint)]'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <TrendingUp
                className={`ax-chart-trend-arrow h-4 w-4 ${
                  simulation.meetsTargetAfter
                    ? 'text-[var(--accent-gold)]'
                    : 'text-[var(--primary)]'
                }`}
                aria-hidden="true"
              />
              <span>
                Projected:{' '}
                {simulation.afterPct === null ? '—' : `${simulation.afterPct.toFixed(1)}%`}
              </span>
            </span>
            <span
              className={`text-xs font-semibold ${
                simulation.meetsTargetAfter
                  ? 'text-[var(--accent-gold)]'
                  : 'text-[var(--primary)]'
              }`}
            >
              ({simulation.afterAttended}/{simulation.afterTotal})
            </span>
          </div>

          {/* Recovery Plan Box matching reference */}
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 p-4">
            <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
              <Lightbulb className="h-4 w-4 text-[var(--status-warn)]" aria-hidden="true" />
              <span>{summary.meetsTarget ? 'Bunk Status' : 'Recovery Plan'}</span>
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
              {summary.total === 0
                ? 'No classes conducted yet. Mark your first class to start calculating.'
                : summary.meetsTarget
                  ? `You are safely above ${effectiveTarget}%. You can miss ${
                      summary.maxSafeNow === Number.POSITIVE_INFINITY
                        ? 'all'
                        : summary.maxSafeNow
                    } upcoming class(es) without dropping below target.`
                  : summary.reachable
                    ? `Attend next ${summary.classesNeeded} consecutive class${
                        summary.classesNeeded === 1 ? '' : 'es'
                      } to reach ${effectiveTarget}%.`
                    : `100% target cannot be reached with ${summary.missed} missed class(es).`}
            </p>
          </div>

          {/* Quick Per-Subject Simulator */}
          <div className="space-y-2 pt-1">
            <p className="text-[11px] font-bold tracking-wide text-[var(--text-secondary)] uppercase">
              Simulate Subject
            </p>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'attend5', label: '+5 Attend' },
                  { id: 'miss1', label: 'Miss 1' },
                  { id: 'miss2', label: 'Miss 2' },
                  { id: 'miss5', label: 'Miss 5' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSimMode(opt.id)}
                  className={`rounded-xl py-2 text-xs font-bold transition ${
                    simMode === opt.id
                      ? 'bg-[var(--primary)] text-white'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(dialogContent, document.body);
  }
  return dialogContent;
}
