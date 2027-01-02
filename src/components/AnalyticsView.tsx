import { useMemo, useState } from 'react';
import { BarChart3, ChevronRight, History, TrendingUp } from 'lucide-react';
import { computeAnalyticsBundle } from '../lib/analytics';
import { summarizeSubjectAttendance } from '../lib/attendanceMath';
import { computeRemainingCounts } from '../lib/timetable';
import type {
  AttendanceRecord,
  StudentProfile,
  Subject,
  SubjectInput,
  TimetableSlot,
} from '../types/domain';
import { BunkCalculatorCard } from './BunkCalculatorCard';
import { EmptyState } from './EmptyState';
import { SubjectDetailsModal } from './SubjectDetailsModal';
import { getAttendanceBarFill } from './uiTypes';

interface AnalyticsViewProps {
  profile: StudentProfile;
  subjects: Subject[];
  slots: TimetableSlot[];
  semesterLogs: AttendanceRecord[];
  todayLogs: AttendanceRecord[];
  onOpenHistory: () => void;
  onUpdateSubject?: (subjectId: string, input: SubjectInput) => Promise<void>;
  clock?: () => Date;
}

function fmtPct(pct: number | null): string {
  return pct === null ? '—' : `${pct.toFixed(1)}%`;
}

export function AnalyticsView({
  profile,
  subjects,
  slots,
  semesterLogs,
  todayLogs,
  onOpenHistory,
  onUpdateSubject,
  clock = () => new Date(),
}: AnalyticsViewProps) {
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const now = clock();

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

  const subjectSummaries = useMemo(() => {
    const validIds = new Set(subjects.map((s) => s.id));
    const loggedToday = new Set(todayLogs.map((l) => l.slotId));
    return subjects.map((subject) => {
      const rem = computeRemainingCounts({
        slots,
        now,
        semesterEndDate: profile.semesterEndDate,
        academicYearEndDate: profile.academicYearEndDate,
        todayLoggedSlotIds: loggedToday,
        subjectId: subject.id,
        validSubjectIds: validIds,
        workingDays: profile.workingDays,
      });
      return summarizeSubjectAttendance({
        subject,
        targetPct: subject.targetPercentage ?? profile.targetPercentage,
        remainingToday: rem.remainingToday,
        remainingSemester: rem.remainingSemester,
        remainingYear: rem.remainingYear,
      });
    });
  }, [subjects, slots, now, profile, todayLogs]);

  const { attended, absent, cancelled, conducted } = analytics.breakdown;
  const totalMarked = attended + absent + cancelled;
  const donutRadius = 39;
  const donutCirc = 2 * Math.PI * donutRadius;
  const attendedArc = totalMarked > 0 ? (attended / totalMarked) * donutCirc : 0;
  const absentArc = totalMarked > 0 ? (absent / totalMarked) * donutCirc : 0;

  // Trend SVG geometry
  const trendPoints = analytics.cumulativeTrend;
  const targetY = 120 - (profile.targetPercentage / 100) * 100 - 10;

  const polylinePoints = useMemo(() => {
    if (trendPoints.length === 0) return '';
    if (trendPoints.length === 1) {
      const y = 110 - (trendPoints[0].percentage / 100) * 100;
      return `30,${y} 290,${y}`;
    }
    return trendPoints
      .map((pt, idx) => {
        const x = 20 + (idx / (trendPoints.length - 1)) * 280;
        const y = 110 - (Math.min(100, Math.max(0, pt.percentage)) / 100) * 100;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [trendPoints]);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="attendx-obsidian-mini ax100-obsidian-sheen flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)]">
              <BarChart3 className="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 className="font-display text-xl font-extrabold text-[var(--text-primary)] sm:text-2xl">
              Attendance Analytics
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Live breakdown from your marked classes.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenHistory}
          className="attendx-press inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-bold text-[var(--text-primary)] shadow-xs transition hover:border-[var(--primary-border)] hover:text-[var(--primary)]"
        >
          <History className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden="true" />
          <span>View Full History</span>
        </button>
      </div>

      {subjects.length === 0 ? (
        <EmptyState
          title="No analytics data yet"
          description="Add your subjects and mark a few classes to view weekly, monthly, and trend charts."
        />
      ) : (
        <>
          {/* Row 1: Weekly Attendance & Attended vs Absent Donut */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Weekly Attendance Bar Chart */}
            <section
              aria-label="Weekly attendance chart"
              className="attendx-card ax-tilt-surface ax-enter-card-cascade p-4 sm:p-6 lg:col-span-7"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-[17px] font-extrabold text-[var(--text-primary)]">
                    Weekly Attendance
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Weekly rate vs {profile.targetPercentage}% target
                  </p>
                </div>
                <span className="tabular-nums shrink-0 rounded-full bg-[var(--primary-soft)] px-3 py-1 text-xs font-bold text-[var(--primary)]">
                  Target {profile.targetPercentage}%
                </span>
              </div>

              <div className="relative mt-4 grid h-44 grid-cols-4 items-end gap-2.5 sm:mt-5 sm:grid-cols-8 sm:gap-3">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[var(--accent-gold)]/55"
                  style={{ bottom: `${Math.max(12, Math.min(136, Math.round((profile.targetPercentage / 100) * 120) + 18))}px` }}
                />
                {analytics.weeklyTrend.map((wk, idx) => {
                  const pct = wk.percentage ?? 0;
                  const heightPx = Math.max(8, Math.round((pct / 100) * 120));
                  return (
                    <div key={wk.key} className="relative z-10 flex flex-col items-center justify-end gap-1.5">
                      <span className="attendx-pct-num text-[11px] text-[var(--text-primary)]">
                        {wk.percentage === null ? '—' : `${Math.round(pct)}%`}
                      </span>
                      <div className="flex h-[120px] w-full max-w-[28px] items-end rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-0.5">
                        <div
                          className="ax20-chart-bar ax-flag-bar-rise w-full rounded-full transition-all duration-500"
                          style={{
                            animationDelay: `${idx * 55}ms`,
                            height: `${wk.conducted === 0 ? 4 : heightPx}px`,
                            background: getAttendanceBarFill(
                              wk.conducted > 0,
                              wk.percentage,
                              profile.targetPercentage,
                              '180deg'
                            ),
                          }}
                        />
                      </div>
                      <span className="max-w-full truncate text-[10.5px] font-semibold text-[var(--text-secondary)]">
                        {wk.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Attended vs Absent vs Cancelled Donut */}
            <section
              aria-label="Attended vs absent breakdown"
              className="attendx-card ax-tilt-surface ax-enter-card-cascade ax-stagger-2 flex flex-col justify-between p-4 sm:p-6 lg:col-span-5"
            >
              <div>
                <h3 className="font-display text-[17px] font-extrabold text-[var(--text-primary)]">
                  Attended vs Absent
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  {conducted} conducted classes total
                </p>
              </div>

              <div className="my-3 flex flex-wrap items-center justify-center gap-4 sm:my-4 sm:gap-6">
                <div className="relative h-32 w-32 shrink-0 sm:h-36 sm:w-36">
                  <svg viewBox="0 0 100 100" className="ax20-donut-sweep h-full w-full -rotate-90" aria-hidden="true">
                    <circle
                      cx="50"
                      cy="50"
                      r={46.5}
                      fill="none"
                      stroke="var(--accent-gold)"
                      strokeOpacity="0.28"
                      strokeWidth="1.1"
                      strokeDasharray="2 5"
                    />
                    <circle
                      cx="50"
                      cy="50"
                      r={donutRadius}
                      fill="none"
                      stroke="var(--ring-track)"
                      strokeWidth="10.5"
                    />
                    {totalMarked > 0 ? (
                      <>
                        <circle
                          cx="50"
                          cy="50"
                          r={donutRadius}
                          fill="none"
                          stroke="var(--status-safe)"
                          strokeWidth="10.5"
                          strokeDasharray={`${attendedArc} ${donutCirc}`}
                          strokeDashoffset={0}
                          className="ax-chart-donut-slice"
                          style={{ transition: 'stroke-dasharray 700ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                        />
                        <circle
                          cx="50"
                          cy="50"
                          r={donutRadius}
                          fill="none"
                          stroke="var(--status-risk)"
                          strokeWidth="10.5"
                          strokeDasharray={`${absentArc} ${donutCirc}`}
                          strokeDashoffset={-attendedArc}
                          className="ax-chart-donut-slice ax-stagger-2"
                          style={{
                            transition:
                              'stroke-dasharray 700ms cubic-bezier(0.22, 1, 0.36, 1), stroke-dashoffset 700ms cubic-bezier(0.22, 1, 0.36, 1)',
                          }}
                        />
                      </>
                    ) : null}
                  </svg>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="attendx-pct-num text-[22px] leading-none text-[var(--text-primary)] sm:text-2xl">
                      {conducted === 0 ? '—' : `${Math.round((attended / conducted) * 100)}%`}
                    </span>
                    <span className="mt-1 text-[10px] font-bold leading-none text-[var(--status-safe)]">
                      Present
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div className="ax30-legend-item flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-[var(--status-safe)]" />
                    <span className="font-semibold text-[var(--text-primary)]">
                      Attended: <strong className="tabular-nums">{attended}</strong>
                    </span>
                  </div>
                  <div className="ax30-legend-item ax-stagger-1 flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-[var(--status-risk)]" />
                    <span className="font-semibold text-[var(--text-primary)]">
                      Absent: <strong className="tabular-nums">{absent}</strong>
                    </span>
                  </div>
                  <div className="ax30-legend-item ax-stagger-2 flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-[var(--border-strong)]" />
                    <span className="font-semibold text-[var(--text-secondary)]">
                      Cancelled: <strong className="tabular-nums">{cancelled}</strong>
                    </span>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Row 2: Attendance Trend Line & Monthly Attendance */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Cumulative Trend Line Chart */}
            <section
              aria-label="Attendance trends chart"
              className="attendx-card ax500-scroll-pop p-4 sm:p-6 lg:col-span-7"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-extrabold text-[var(--text-primary)]">
                    Attendance Trends
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Cumulative semester attendance trajectory
                  </p>
                </div>
                <TrendingUp className="ax-chart-trend-arrow h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
              </div>

              {trendPoints.length === 0 ? (
                <div className="mt-6 rounded-2xl bg-[var(--bg-subtle)]/60 p-8 text-center text-xs text-[var(--text-secondary)]">
                  Mark attendance over multiple days to see your trend curve.
                </div>
              ) : (
                <div className="mt-4">
                  <svg viewBox="0 0 320 130" className="h-40 w-full overflow-visible">
                    <defs>
                      <linearGradient id="attendx-trend-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="var(--accent-deep)" />
                        <stop offset="55%" stopColor="var(--primary)" />
                        <stop offset="100%" stopColor="var(--accent-rose)" />
                      </linearGradient>
                      <linearGradient id="attendx-trend-area" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    {/* Subtle chart grid guides */}
                    {[35, 60, 85, 110].map((gridY) => (
                      <line
                        key={gridY}
                        x1="15"
                        y1={gridY}
                        x2="305"
                        y2={gridY}
                        stroke="var(--border-subtle)"
                        strokeWidth="1"
                      />
                    ))}
                    {/* Target threshold line */}
                    <line
                      x1="15"
                      y1={targetY}
                      x2="305"
                      y2={targetY}
                      stroke="var(--accent-gold)"
                      strokeOpacity="0.65"
                      strokeDasharray="4 4"
                      strokeWidth="1.5"
                      className="ax100-viz-target-flow"
                    />
                    <text
                      x="305"
                      y={targetY - 4}
                      textAnchor="end"
                      fill="var(--accent-gold)"
                      fontSize="9"
                      fontWeight="700"
                    >
                      {profile.targetPercentage}%
                    </text>

                    {trendPoints.length >= 2 ? (
                      <polygon
                        fill="url(#attendx-trend-area)"
                        className="ax-flag-area-fade"
                        points={`20,110 ${polylinePoints} 300,110`}
                      />
                    ) : null}

                    <polyline
                      pathLength={100}
                      fill="none"
                      stroke="url(#attendx-trend-grad)"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="ax20-chart-line"
                      points={polylinePoints}
                    />

                    {trendPoints.map((pt, idx) => {
                      const x =
                        trendPoints.length === 1
                          ? 160
                          : 20 + (idx / (trendPoints.length - 1)) * 280;
                      const y =
                        110 - (Math.min(100, Math.max(0, pt.percentage)) / 100) * 100;
                      const isLatest = idx === trendPoints.length - 1;
                      return (
                        <circle
                          key={pt.dateKey}
                          cx={x}
                          cy={y}
                          r={isLatest ? '4' : '3'}
                          fill="var(--bg-surface)"
                          stroke="var(--primary)"
                          strokeWidth="2"
                          className={isLatest ? 'ax20-live-sonar' : 'ax-chart-dot-pop'}
                        >
                          <title>{`${pt.label}: ${pt.percentage}% (${pt.attended}/${pt.conducted})`}</title>
                        </circle>
                      );
                    })}
                  </svg>
                  <div className="mt-1 flex justify-between text-[11px] font-medium text-[var(--text-secondary)]">
                    <span>{trendPoints[0]?.label}</span>
                    <span>{trendPoints[trendPoints.length - 1]?.label}</span>
                  </div>
                </div>
              )}
            </section>

            {/* Monthly Attendance */}
            <section
              aria-label="Monthly attendance chart"
              className="attendx-card p-4 sm:p-6 lg:col-span-5"
            >
              <h3 className="font-display text-base font-extrabold text-[var(--text-primary)]">
                Monthly Attendance
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Monthly conducted &amp; attended comparison
              </p>

              {analytics.monthlySeries.length === 0 ? (
                <div className="mt-6 rounded-2xl bg-[var(--bg-subtle)]/60 p-8 text-center text-xs text-[var(--text-secondary)]">
                  No monthly logs recorded yet.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {analytics.monthlySeries.map((m, idx) => {
                    const pct = m.percentage ?? 0;
                    return (
                      <div key={m.key} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-[var(--text-primary)]">
                            {m.label}
                          </span>
                          <span className="tabular-nums font-semibold text-[var(--text-secondary)]">
                            {m.attended}/{m.conducted} ({fmtPct(m.percentage)})
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                          <div
                            className="ax20-bar-liquid animate-bar-grow h-full rounded-full transition-all duration-500 ease-out"
                            style={{
                              animationDelay: `${idx * 65}ms`,
                              width: `${Math.min(100, Math.max(0, pct))}%`,
                              background: getAttendanceBarFill(
                                m.conducted > 0,
                                m.percentage,
                                profile.targetPercentage
                              ),
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Row 3: Subject-wise Performance & Semester Projections */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Subject-wise Performance */}
            <section
              aria-label="Subject-wise analytics"
              className="attendx-card p-4 sm:p-6 lg:col-span-7"
            >
              <h3 className="font-display text-[17px] font-extrabold text-[var(--text-primary)]">
                Subject-wise Performance
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Tap any subject for safe bunks &amp; recovery.
              </p>

              <div className="mt-4 space-y-2.5">
                {subjectSummaries.map((item) => {
                  const pct = item.percentage ?? 0;
                  return (
                    <button
                      key={item.subject.id}
                      type="button"
                      onClick={() => setSelectedSubjectId(item.subject.id)}
                      className="attendx-press block w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3 text-left transition hover:border-[var(--border-strong)]"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex min-w-0 items-center gap-2 font-bold text-[var(--text-primary)]">
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: item.subject.color }}
                          />
                          <span className="truncate text-sm font-bold">{item.subject.name}</span>
                          {item.subject.targetPercentage !== undefined ? (
                            <span className="shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-bold text-[var(--text-secondary)]">
                              Goal {item.targetPct}%
                            </span>
                          ) : null}
                        </span>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 font-extrabold ${
                            item.total === 0
                              ? 'text-[var(--text-primary)]'
                              : item.meetsTarget
                                ? 'text-[var(--status-safe)]'
                                : 'text-[var(--status-risk)]'
                          }`}
                        >
                          <span className="attendx-pct-num text-sm">{fmtPct(item.percentage)}</span>
                          <ChevronRight className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className="ax20-bar-liquid h-full rounded-full transition-all duration-500 ease-out"
                          style={{
                            width: `${Math.min(100, Math.max(0, pct))}%`,
                            background: getAttendanceBarFill(
                              item.total > 0,
                              item.percentage,
                              item.targetPct
                            ),
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Semester Projections */}
            <section
              aria-label="Semester projections"
              className="attendx-card attendx-holo-card ax500-scroll-pop p-4 sm:p-6 lg:col-span-5"
            >
              <h3 className="font-display text-[17px] font-extrabold text-[var(--text-primary)]">
                Semester Projections
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {analytics.projections.remainingClasses} upcoming classes until {profile.semesterEndDate}
              </p>

              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:gap-3">
                <div className="ax30-proj-tile rounded-[20px] border border-[var(--status-safe)]/25 bg-[var(--status-safe-soft)] p-3.5 transition-transform duration-200 hover:-translate-y-0.5">
                  <p className="text-[11px] font-bold text-[var(--status-safe)]">
                    Best Case (100%)
                  </p>
                  <p className="attendx-pct-num mt-1 text-2xl text-[var(--text-primary)]">
                    {fmtPct(analytics.projections.projectedBestPct)}
                  </p>
                </div>

                <div className="ax30-proj-tile ax-stagger-1 rounded-[20px] border border-[var(--accent-indigo-border)] bg-[var(--accent-indigo-soft)] p-3.5 transition-transform duration-200 hover:-translate-y-0.5">
                  <p className="text-[11px] font-bold text-[var(--accent-indigo)]">
                    Current Pace
                  </p>
                  <p className="attendx-pct-num mt-1 text-2xl text-[var(--text-primary)]">
                    {fmtPct(analytics.projections.projectedCurrentPacePct)}
                  </p>
                </div>

                <div className="ax30-proj-tile ax-stagger-2 rounded-[20px] border border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)] p-3.5 transition-transform duration-200 hover:-translate-y-0.5">
                  <p className="text-[11px] font-bold text-[var(--accent-gold)]">
                    At 85% Attendance
                  </p>
                  <p className="attendx-pct-num mt-1 text-2xl text-[var(--text-primary)]">
                    {fmtPct(analytics.projections.projected85Pct)}
                  </p>
                </div>

                <div className="ax30-proj-tile ax-stagger-3 rounded-[20px] border border-[var(--status-risk-border)] bg-[var(--status-risk-soft)] p-3.5 transition-transform duration-200 hover:-translate-y-0.5">
                  <p className="text-[11px] font-bold text-[var(--status-risk)]">
                    Safe Sem Skips
                  </p>
                  <p className="tabular-nums font-display mt-1 text-2xl font-extrabold text-[var(--text-primary)]">
                    {analytics.projections.maxSafeAbsencesLeft}
                  </p>
                </div>
              </div>
            </section>
          </div>
        </>
      )}

      {/* What-If Simulator placed cleanly below charts (no duplicate X/Y form here) */}
      <BunkCalculatorCard
        profile={profile}
        subjects={subjects}
        slots={slots}
        todayLogs={todayLogs}
        onUpdateSubject={onUpdateSubject}
        variant="simulatorOnly"
        clock={clock}
      />

      <SubjectDetailsModal
        summary={subjectSummaries.find((s) => s.subject.id === selectedSubjectId) ?? null}
        targetPct={
          subjectSummaries.find((s) => s.subject.id === selectedSubjectId)?.targetPct ??
          profile.targetPercentage
        }
        onClose={() => setSelectedSubjectId(null)}
        onUpdateSubject={onUpdateSubject}
      />
    </div>
  );
}
