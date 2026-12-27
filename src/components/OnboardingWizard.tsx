import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  ChevronDown,
  LogOut,
  Moon,
  Pencil,
  Sparkles,
  Sun,
  Umbrella,
} from 'lucide-react';
import { addLocalDays, formatLocalDateKey } from '../lib/timetable';
import { validateProfileInput } from '../lib/validation';
import type { OnboardingSetupInput, OnboardingSubjectDraft } from '../services/firebase';
import type { DayOfWeek, SetupDraftData, ThemeMode } from '../types/domain';
import { AmbientBackdrop } from './AmbientBackdrop';
import { AttendXLogo, BrandFooter } from './AttendXLogo';
import { GuidedTimetableFlow } from './GuidedTimetableFlow';
import {
  ATTENDANCE_TARGET_PRESETS,
  AVATAR_COLORS,
  DAY_OPTIONS,
} from './uiTypes';

const COURSE_PRESETS = ['B.Tech', 'BCA', 'BBA', 'B.Sc', 'B.Com', 'MBA'] as const;
const BRANCH_PRESETS = [
  'Computer Science',
  'IT',
  'ECE',
  'Mechanical',
  'Data Science',
] as const;
const SEMESTER_PRESETS = [
  'Semester 1',
  'Semester 2',
  'Semester 3',
  'Semester 4',
  'Semester 5',
  'Semester 6',
] as const;

interface OnboardingWizardProps {
  uid: string;
  email: string;
  initialDisplayName?: string;
  setupDraft?: SetupDraftData | null;
  onSaveSetupDraft?: (draft: SetupDraftData) => Promise<void> | void;
  isDark?: boolean;
  onToggleTheme?: (next: ThemeMode) => void;
  onComplete: (payload: OnboardingSetupInput) => Promise<void>;
  onSignOut: () => void;
  clock?: () => Date;
}

interface ProfileDraftSnapshot {
  uid: string;
  stage: 'profile' | 'guided';
  displayName: string;
  collegeName: string;
  course: string;
  branch: string;
  semesterLabel: string;
  academicSessionDraft: string | null;
  targetPercentage: string;
  workingDays: DayOfWeek[];
  avatarColor: string;
  semesterStartDraft: string | null;
  semesterEndDraft: string | null;
}

const PROFILE_DRAFT_PREFIX = 'attendx_profile_draft_v2:';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AX';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function summarizeDayList(days: DayOfWeek[]): string {
  if (days.length === 0) return 'None';
  const ordered = [1, 2, 3, 4, 5, 6, 0] as const;
  const labels: Record<DayOfWeek, string> = {
    1: 'Mon',
    2: 'Tue',
    3: 'Wed',
    4: 'Thu',
    5: 'Fri',
    6: 'Sat',
    0: 'Sun',
  };
  const active = ordered.filter((d) => days.includes(d));
  if (active.join(',') === '1,2,3,4,5') return 'Mon - Fri';
  if (active.join(',') === '1,2,3,4,5,6') return 'Mon - Sat';
  if (active.join(',') === '6,0') return 'Sat - Sun';
  return active.map((d) => labels[d]).join(', ');
}

function readProfileDraft(uid: string): ProfileDraftSnapshot | null {
  if (import.meta.env.MODE === 'test' || typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${PROFILE_DRAFT_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ProfileDraftSnapshot>;
    if (parsed.uid !== uid) return null;
    return parsed as ProfileDraftSnapshot;
  } catch {
    return null;
  }
}

function clearProfileDraft(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${PROFILE_DRAFT_PREFIX}${uid}`);
  } catch {
    // Ignore storage errors cleanly.
  }
}

export function OnboardingWizard({
  uid,
  email,
  initialDisplayName = '',
  setupDraft = null,
  onSaveSetupDraft,
  isDark = false,
  onToggleTheme,
  onComplete,
  onSignOut,
  clock = () => new Date(),
}: OnboardingWizardProps) {
  const now = clock();
  const defaultStart = formatLocalDateKey(now);
  const defaultEnd = formatLocalDateKey(addLocalDays(now, 120));
  const [savedProfileDraft] = useState<ProfileDraftSnapshot | null>(() => readProfileDraft(uid));
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  const [stage, setStage] = useState<'profile' | 'guided'>(
    savedProfileDraft?.stage ?? 'profile'
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState(
    savedProfileDraft?.displayName || initialDisplayName
  );
  const [collegeName, setCollegeName] = useState(savedProfileDraft?.collegeName ?? '');
  const [course, setCourse] = useState(savedProfileDraft?.course ?? '');
  const [branch, setBranch] = useState(savedProfileDraft?.branch ?? '');
  const [semesterLabel, setSemesterLabel] = useState(
    savedProfileDraft?.semesterLabel || 'Semester 1'
  );
  const defaultSession = `${now.getFullYear()}-${now.getFullYear() + 1}`;
  const [academicSessionDraft, setAcademicSessionDraft] = useState<string | null>(
    savedProfileDraft?.academicSessionDraft ?? null
  );
  const academicSession = academicSessionDraft ?? defaultSession;
  const [targetPercentage, setTargetPercentage] = useState(
    savedProfileDraft?.targetPercentage ?? '75'
  );
  const [workingDays, setWorkingDays] = useState<DayOfWeek[]>(
    savedProfileDraft?.workingDays && savedProfileDraft.workingDays.length > 0
      ? savedProfileDraft.workingDays
      : [1, 2, 3, 4, 5]
  );
  const [avatarColor, setAvatarColor] = useState<string>(
    savedProfileDraft?.avatarColor || AVATAR_COLORS[0]
  );
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [semesterStartDraft, setSemesterStartDraft] = useState<string | null>(
    savedProfileDraft?.semesterStartDraft ?? null
  );
  const [semesterEndDraft, setSemesterEndDraft] = useState<string | null>(
    savedProfileDraft?.semesterEndDraft ?? null
  );
  const semesterStartDate = semesterStartDraft ?? defaultStart;
  const semesterEndDate = semesterEndDraft ?? defaultEnd;
  const [showDates, setShowDates] = useState(false);

  useEffect(() => {
    if (import.meta.env.MODE === 'test' || typeof window === 'undefined' || !uid) return;
    try {
      const snapshot: ProfileDraftSnapshot = {
        uid,
        stage,
        displayName,
        collegeName,
        course,
        branch,
        semesterLabel,
        academicSessionDraft,
        targetPercentage,
        workingDays,
        avatarColor,
        semesterStartDraft,
        semesterEndDraft,
      };
      window.localStorage.setItem(`${PROFILE_DRAFT_PREFIX}${uid}`, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors cleanly.
    }
  }, [
    uid,
    stage,
    displayName,
    collegeName,
    course,
    branch,
    semesterLabel,
    academicSessionDraft,
    targetPercentage,
    workingDays,
    avatarColor,
    semesterStartDraft,
    semesterEndDraft,
  ]);

  useEffect(() => {
    if (error && typeof errorBannerRef.current?.scrollIntoView === 'function') {
      errorBannerRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [error]);

  const targetNum = Number(targetPercentage);
  const sliderVal = Number.isFinite(targetNum) ? Math.min(100, Math.max(0, targetNum)) : 75;
  const holidayDays = ([1, 2, 3, 4, 5, 6, 0] as DayOfWeek[]).filter(
    (d) => !workingDays.includes(d)
  );

  function toggleWorkingDay(day: DayOfWeek) {
    setWorkingDays((prev) => {
      if (prev.includes(day)) {
        if (prev.length === 1) return prev;
        return prev.filter((d) => d !== day);
      }
      return [...prev, day];
    });
  }

  function validateProfile(useDefaultsForOptional = false) {
    const cleanTarget =
      useDefaultsForOptional && targetPercentage.trim() === ''
        ? 75
        : targetPercentage.trim() === ''
          ? Number.NaN
          : Number(targetPercentage);

    return validateProfileInput({
      displayName,
      collegeName,
      course: useDefaultsForOptional ? course.trim() || 'B.Tech' : course,
      branch: useDefaultsForOptional ? branch.trim() || 'General' : branch,
      semesterLabel: useDefaultsForOptional
        ? semesterLabel.trim() || 'Semester 1'
        : semesterLabel,
      academicSession: useDefaultsForOptional
        ? academicSession.trim() || defaultSession
        : academicSession,
      collegeCriteriaPercentage: cleanTarget,
      targetPercentage: cleanTarget,
      workingDays,
      semesterStartDate,
      semesterEndDate,
      avatarColor,
      onboardingCompleted: true,
    });
  }

  function handleContinueFromProfile() {
    const check = validateProfile(false);
    if (!check.ok) {
      setError(Object.values(check.errors)[0] ?? 'Please check your profile details.');
      return;
    }
    setError(null);
    setStage('guided');
  }

  async function handleEnterAppDirectly() {
    const check = validateProfile(true);
    if (!check.ok || !check.data) {
      setError(Object.values(check.errors)[0] ?? 'Enter your name and college to start.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onComplete({
        uid,
        email,
        profile: check.data,
        subjects: [],
      });
      clearProfileDraft(uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save setup.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDoItLater(draft: SetupDraftData) {
    const check = validateProfile(true);
    if (!check.ok || !check.data) {
      setError(Object.values(check.errors)[0] ?? 'Please check your profile details.');
      setStage('profile');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onSaveSetupDraft?.(draft);
      await onComplete({
        uid,
        email,
        profile: check.data,
        subjects: [],
      });
      clearProfileDraft(uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save progress.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCompleteGuidedSetup(result: {
    subjects: OnboardingSubjectDraft[];
    workingDays: DayOfWeek[];
  }) {
    const check = validateProfile(true);
    if (!check.ok || !check.data) {
      setError(Object.values(check.errors)[0] ?? 'Please check your profile details.');
      setStage('profile');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      await onComplete({
        uid,
        email,
        profile: {
          ...check.data,
          workingDays: result.workingDays,
          onboardingCompleted: true,
        },
        subjects: result.subjects,
      });
      clearProfileDraft(uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save onboarding setup.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <AmbientBackdrop variant="onboarding" />

      <header className="relative z-20 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/82 backdrop-blur-xl">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <AttendXLogo size={36} />
            <div>
              <span className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                AttendX
              </span>
              <p className="text-xs text-[var(--text-secondary)]">Track. Plan. Stay Safe.</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onToggleTheme ? (
              <div
                role="group"
                aria-label="Theme toggle"
                className="flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 shadow-xs"
              >
                <button
                  type="button"
                  onClick={() => onToggleTheme('light')}
                  aria-label="Switch to Light theme"
                  aria-pressed={!isDark}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                    !isDark ? 'bg-[var(--primary)] text-white' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onToggleTheme('dark')}
                  aria-label="Switch to Dark theme"
                  aria-pressed={isDark}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                    isDark ? 'bg-[var(--primary)] text-white' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => {
                onSignOut();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-3xl flex-1 px-4 py-4 sm:px-6 sm:py-8">
        <div className="mb-4 flex flex-col gap-3 sm:mb-5 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="font-display text-2xl font-extrabold text-[var(--text-primary)]">
            {stage === 'profile' ? 'Create Your Profile' : 'Subjects & Timetable Setup'}
          </h1>

          <ol
            className="grid grid-cols-2 gap-1.5 text-xs font-bold sm:flex sm:items-center sm:gap-2"
            aria-label="Onboarding steps"
          >
            {[
              { id: 'profile', num: 1, label: 'Profile' },
              { id: 'guided', num: 2, label: 'Subjects & Days' },
            ].map((item) => {
              const active = stage === item.id;
              const done = stage === 'guided' && item.id === 'profile';
              return (
                <li
                  key={item.id}
                  className={`flex items-center justify-center gap-1 rounded-full px-3 py-1.5 transition sm:gap-1.5 sm:px-3.5 ${
                    active
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : done
                        ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                        : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span>{done ? '✓' : item.num}</span>
                  <span>{item.label}</span>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="attendx-card animate-page-enter p-4 sm:p-8">
          {error ? (
            <div
              ref={errorBannerRef}
              role="alert"
              className="mb-5 rounded-2xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-4 py-3 text-xs font-bold text-[var(--primary)]"
            >
              {error}
            </div>
          ) : null}

          {stage === 'profile' ? (
            <div className="animate-fade-slide space-y-5">
              {/* Avatar */}
              <div className="flex flex-col items-center gap-2">
                <div className="relative">
                  <div
                    className="font-display flex h-20 w-20 items-center justify-center rounded-full text-2xl font-extrabold text-white shadow-md"
                    style={{ backgroundColor: avatarColor }}
                  >
                    {getInitials(displayName)}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAvatarPicker((prev) => !prev)}
                    aria-label="Change avatar color"
                    className="absolute right-0 bottom-0 flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm hover:bg-[var(--bg-subtle)]"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {showAvatarPicker ? (
                  <div className="flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5">
                    {AVATAR_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => {
                          setAvatarColor(hex);
                          setShowAvatarPicker(false);
                        }}
                        aria-label={`Avatar color ${hex}`}
                        className={`h-5 w-5 rounded-full ${
                          avatarColor === hex ? 'ring-2 ring-[var(--text-primary)] ring-offset-1' : ''
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="ob-name"
                    className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Full Name *
                  </label>
                  <input
                    id="ob-name"
                    type="text"
                    placeholder="e.g. Shaurya Bhatia"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="attendx-input w-full rounded-2xl px-4 py-3 text-sm font-medium"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="ob-college"
                    className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    College Name *
                  </label>
                  <input
                    id="ob-college"
                    type="text"
                    placeholder="e.g. Bennett University"
                    value={collegeName}
                    onChange={(e) => setCollegeName(e.target.value)}
                    className="attendx-input w-full rounded-2xl px-4 py-3 text-sm font-medium"
                  />
                </div>

                <div>
                  <label
                    htmlFor="ob-course"
                    className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Course *
                  </label>
                  <input
                    id="ob-course"
                    type="text"
                    placeholder="e.g. B.Tech"
                    value={course}
                    onChange={(e) => setCourse(e.target.value)}
                    className="attendx-input w-full rounded-2xl px-4 py-3 text-sm font-medium"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {COURSE_PRESETS.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setCourse(item)}
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                          course === item
                            ? 'bg-[var(--primary)] text-white'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="ob-branch"
                    className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Branch *
                  </label>
                  <input
                    id="ob-branch"
                    type="text"
                    placeholder="e.g. Computer Science"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    className="attendx-input w-full rounded-2xl px-4 py-3 text-sm font-medium"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {BRANCH_PRESETS.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setBranch(item)}
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                          branch === item
                            ? 'bg-[var(--primary)] text-white'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="ob-semester"
                    className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Semester *
                  </label>
                  <input
                    id="ob-semester"
                    type="text"
                    placeholder="e.g. Semester 1"
                    value={semesterLabel}
                    onChange={(e) => setSemesterLabel(e.target.value)}
                    className="attendx-input w-full rounded-2xl px-4 py-3 text-sm font-medium"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {SEMESTER_PRESETS.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setSemesterLabel(item)}
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition ${
                          semesterLabel === item
                            ? 'bg-[var(--primary)] text-white'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {item.replace('Semester ', 'Sem ')}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="ob-session"
                    className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]"
                  >
                    Academic Session *
                  </label>
                  <input
                    id="ob-session"
                    type="text"
                    placeholder="e.g. 2026-2027"
                    value={academicSession}
                    onChange={(e) => setAcademicSessionDraft(e.target.value)}
                    className="attendx-input w-full rounded-2xl px-4 py-3 text-sm font-medium"
                  />
                </div>
              </div>

              {/* Attendance Target Slider */}
              <div className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 p-4">
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor="ob-target"
                    className="text-xs font-bold text-[var(--text-primary)]"
                  >
                    Attendance Target (%) *
                  </label>
                  <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1">
                    <input
                      id="ob-target"
                      type="number"
                      min={0}
                      max={100}
                      step="1"
                      value={targetPercentage}
                      onChange={(e) => setTargetPercentage(e.target.value)}
                      className="tabular-nums w-12 bg-transparent text-right text-sm font-extrabold text-[var(--text-primary)] outline-none"
                    />
                    <span className="text-xs font-bold text-[var(--text-secondary)]">%</span>
                  </div>
                </div>

                <input
                  type="range"
                  aria-label="Attendance target slider"
                  min={0}
                  max={100}
                  step={1}
                  value={sliderVal}
                  onChange={(e) => setTargetPercentage(e.target.value)}
                  className="attendx-slider w-full"
                />

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {ATTENDANCE_TARGET_PRESETS.map((preset) => {
                    const active = sliderVal === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTargetPercentage(String(preset))}
                        className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                          active
                            ? 'bg-[var(--primary)] text-white shadow-xs'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {preset}%
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Working Days Selector */}
              <div className="space-y-3">
                <p className="text-xs font-bold text-[var(--text-primary)]">Working Days</p>
                <div className="flex flex-wrap gap-1.5">
                  {DAY_OPTIONS.map((d) => {
                    const active = workingDays.includes(d.value);
                    return (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() => toggleWorkingDay(d.value)}
                        aria-pressed={active}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                          active
                            ? 'bg-[var(--primary)] text-white shadow-xs'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {d.short}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                  <div className="flex items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/75 p-2.5 sm:gap-2.5 sm:p-3">
                    <Calendar className="h-4 w-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-[var(--text-primary)]">
                        {summarizeDayList(workingDays)}
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)]">Working Days</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/75 p-3">
                    <Umbrella className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-[var(--text-primary)]">
                        {summarizeDayList(holidayDays)}
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)]">Holidays</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Optional Semester Dates */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowDates((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${showDates ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Customize semester start &amp; end dates</span>
                </button>
                {showDates ? (
                  <div className="mt-3 grid grid-cols-1 gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 p-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="ob-sem-start"
                        className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                      >
                        Semester Start Date
                      </label>
                      <input
                        id="ob-sem-start"
                        type="date"
                        value={semesterStartDate}
                        onChange={(e) => setSemesterStartDraft(e.target.value)}
                        className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="ob-sem-end"
                        className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                      >
                        Semester End Date
                      </label>
                      <input
                        id="ob-sem-end"
                        type="date"
                        value={semesterEndDate}
                        onChange={(e) => setSemesterEndDraft(e.target.value)}
                        className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="mt-7 space-y-2 border-t border-[var(--border-subtle)] pt-5">
                <div className="grid grid-cols-1 gap-2.5 sm:flex sm:items-center sm:justify-between">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleEnterAppDirectly()}
                    className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-2.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--primary-border)] hover:text-[var(--primary)] disabled:opacity-60"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[var(--accent-gold)]" aria-hidden="true" />
                    <span>{submitting ? 'Opening App...' : 'Go to App (Setup Timetable Later)'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleContinueFromProfile}
                    className="attendx-pill-cta inline-flex min-h-[46px] items-center justify-center gap-2 px-7 py-2.5 text-sm font-bold"
                  >
                    <span>Continue</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                <p className="text-center text-[11px] text-[var(--text-secondary)] sm:text-left">
                  Fill Name &amp; College to enter the app immediately — add subjects &amp; timetable anytime from the Timetable tab.
                </p>
              </div>
            </div>
          ) : (
            <GuidedTimetableFlow
              mode="onboarding"
              workingDays={workingDays}
              initialDraft={setupDraft}
              submitting={submitting}
              onBackToProfile={() => {
                setError(null);
                setStage('profile');
              }}
              onSaveDraft={onSaveSetupDraft}
              onDoItLater={handleDoItLater}
              onComplete={handleCompleteGuidedSetup}
            />
          )}
        </div>
      </main>

      <div className="relative z-10">
        <BrandFooter />
      </div>
    </div>
  );
}
