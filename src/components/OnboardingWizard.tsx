import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  CopyPlus,
  LogOut,
  Moon,
  Pencil,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  Umbrella,
} from 'lucide-react';
import { addLocalDays, formatLocalDateKey, formatTime12h } from '../lib/timetable';
import {
  validateProfileInput,
  validateSubjectInput,
  validateTimetableSlotInput,
} from '../lib/validation';
import type { OnboardingSetupInput, OnboardingSubjectDraft } from '../services/firebase';
import type { DayOfWeek, ThemeMode } from '../types/domain';
import { AmbientBackdrop } from './AmbientBackdrop';
import { AttendXLogo, BrandFooter } from './AttendXLogo';
import type { ImportedTimetableSelection } from './TimetableImportModal';

const TimetableImportModal = lazy(() =>
  import('./TimetableImportModal').then((m) => ({ default: m.TimetableImportModal }))
);
import {
  ATTENDANCE_TARGET_PRESETS,
  AVATAR_COLORS,
  DAY_OPTIONS,
  SUBJECT_COLORS,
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
const COMMON_SUBJECT_PRESETS: ReadonlyArray<{ name: string; code: string }> = [
  { name: 'Mathematics', code: 'MA101' },
  { name: 'Physics', code: 'PH101' },
  { name: 'Data Structures', code: 'CS201' },
  { name: 'DBMS', code: 'CS302' },
  { name: 'Operating Systems', code: 'CS301' },
  { name: 'Computer Networks', code: 'CS303' },
  { name: 'Web Development', code: 'CS204' },
  { name: 'AI & Machine Learning', code: 'CS401' },
];
const QUICK_TIME_PRESETS: ReadonlyArray<{ label: string; start: string; end: string }> = [
  { label: '9–10 AM', start: '09:00', end: '10:00' },
  { label: '10–11 AM', start: '10:00', end: '11:00' },
  { label: '11–12 PM', start: '11:00', end: '12:00' },
  { label: '2–3 PM', start: '14:00', end: '15:00' },
];

interface OnboardingWizardProps {
  uid: string;
  email: string;
  initialDisplayName?: string;
  isDark?: boolean;
  onToggleTheme?: (next: ThemeMode) => void;
  onComplete: (payload: OnboardingSetupInput) => Promise<void>;
  onSignOut: () => void;
  clock?: () => Date;
}

interface DraftSubject {
  tempId: string;
  name: string;
  code: string;
  faculty: string;
  color: string;
  initialAttended: string;
  initialTotal: string;
}

interface DraftSlot {
  tempId: string;
  subjectTempId: string;
  dayOfWeek: DayOfWeek;
  startTime: string;
  endTime: string;
  room: string;
  faculty: string;
}

function makeTempId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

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

const DRAFT_STORAGE_PREFIX = 'attendx_onboarding_draft_v1:';

interface OnboardingDraftSnapshot {
  uid: string;
  step: 1 | 2 | 3;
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
  subjects: DraftSubject[];
  slots: DraftSlot[];
}

function readOnboardingDraft(uid: string): OnboardingDraftSnapshot | null {
  if (import.meta.env.MODE === 'test' || typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.sessionStorage.getItem(`${DRAFT_STORAGE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OnboardingDraftSnapshot>;
    if (parsed.uid !== uid || !Array.isArray(parsed.subjects) || parsed.subjects.length === 0) {
      return null;
    }
    return parsed as OnboardingDraftSnapshot;
  } catch {
    return null;
  }
}

function clearOnboardingDraft(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.sessionStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${uid}`);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function OnboardingWizard({
  uid,
  email,
  initialDisplayName = '',
  isDark = false,
  onToggleTheme,
  onComplete,
  onSignOut,
  clock = () => new Date(),
}: OnboardingWizardProps) {
  const now = clock();
  const defaultStart = formatLocalDateKey(now);
  const defaultEnd = formatLocalDateKey(addLocalDays(now, 120));
  const [savedDraft] = useState<OnboardingDraftSnapshot | null>(() => readOnboardingDraft(uid));
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  const [step, setStep] = useState<1 | 2 | 3>(savedDraft?.step ?? 1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1: Create Your Profile (matching reference phone #1)
  const [displayName, setDisplayName] = useState(
    savedDraft?.displayName || initialDisplayName
  );
  const [collegeName, setCollegeName] = useState(savedDraft?.collegeName ?? '');
  const [course, setCourse] = useState(savedDraft?.course ?? '');
  const [branch, setBranch] = useState(savedDraft?.branch ?? '');
  const [semesterLabel, setSemesterLabel] = useState(
    savedDraft?.semesterLabel || 'Semester 1'
  );
  const defaultSession = `${now.getFullYear()}-${now.getFullYear() + 1}`;
  const [academicSessionDraft, setAcademicSessionDraft] = useState<string | null>(
    savedDraft?.academicSessionDraft ?? null
  );
  const academicSession = academicSessionDraft ?? defaultSession;
  const [targetPercentage, setTargetPercentage] = useState(
    savedDraft?.targetPercentage ?? '75'
  );
  const [workingDays, setWorkingDays] = useState<DayOfWeek[]>(
    savedDraft?.workingDays && savedDraft.workingDays.length > 0
      ? savedDraft.workingDays
      : [1, 2, 3, 4, 5]
  );
  const [avatarColor, setAvatarColor] = useState<string>(
    savedDraft?.avatarColor || AVATAR_COLORS[0]
  );
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [semesterStartDraft, setSemesterStartDraft] = useState<string | null>(
    savedDraft?.semesterStartDraft ?? null
  );
  const [semesterEndDraft, setSemesterEndDraft] = useState<string | null>(
    savedDraft?.semesterEndDraft ?? null
  );
  const semesterStartDate = semesterStartDraft ?? defaultStart;
  const semesterEndDate = semesterEndDraft ?? defaultEnd;
  const [showDates, setShowDates] = useState(false);

  // Step 2: Subjects
  const [bulkSubjectInput, setBulkSubjectInput] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [expandedDetailsIds, setExpandedDetailsIds] = useState<string[]>(['sub_1']);
  const [subjects, setSubjects] = useState<DraftSubject[]>(
    savedDraft?.subjects ?? [
      {
        tempId: 'sub_1',
        name: '',
        code: '',
        faculty: '',
        color: SUBJECT_COLORS[0],
        initialAttended: '0',
        initialTotal: '0',
      },
    ]
  );

  // Step 3: Timetable (matching reference phone #2)
  const [selectedDay, setSelectedDay] = useState<DayOfWeek>(1);
  const [slots, setSlots] = useState<DraftSlot[]>(
    savedDraft?.slots ?? [
      {
        tempId: 'slot_1',
        subjectTempId: 'sub_1',
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:00',
        room: '',
        faculty: '',
      },
    ]
  );

  useEffect(() => {
    if (import.meta.env.MODE === 'test' || typeof window === 'undefined' || !uid) return;
    try {
      const snapshot: OnboardingDraftSnapshot = {
        uid,
        step,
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
        subjects,
        slots,
      };
      window.sessionStorage.setItem(`${DRAFT_STORAGE_PREFIX}${uid}`, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors cleanly.
    }
  }, [
    uid,
    step,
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
    subjects,
    slots,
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

  function addSubjectRow() {
    const nextColor = SUBJECT_COLORS[subjects.length % SUBJECT_COLORS.length];
    setSubjects((prev) => [
      ...prev,
      {
        tempId: makeTempId('sub'),
        name: '',
        code: '',
        faculty: '',
        color: nextColor,
        initialAttended: '0',
        initialTotal: '0',
      },
    ]);
  }

  function removeSubjectRow(tempId: string) {
    if (subjects.length <= 1) return;
    setSubjects((prev) => prev.filter((s) => s.tempId !== tempId));
    setSlots((prev) => prev.filter((slot) => slot.subjectTempId !== tempId));
  }

  function addSlotForDay(day: DayOfWeek) {
    const fallbackSubject = subjects[0];
    const daySlots = slots.filter((s) => s.dayOfWeek === day);
    const nextStartHour = Math.min(17, 9 + daySlots.length);
    const pad = (n: number) => String(n).padStart(2, '0');
    setSlots((prev) => [
      ...prev,
      {
        tempId: makeTempId('slot'),
        subjectTempId: fallbackSubject?.tempId ?? '',
        dayOfWeek: day,
        startTime: `${pad(nextStartHour)}:00`,
        endTime: `${pad(nextStartHour + 1)}:00`,
        room: '',
        faculty: fallbackSubject?.faculty ?? '',
      },
    ]);
  }

  function duplicateSlotNextDay(source: DraftSlot) {
    const order: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0];
    const nextDay = order[(order.indexOf(source.dayOfWeek) + 1) % order.length];
    setSlots((prev) => [
      ...prev,
      {
        ...source,
        tempId: makeTempId('slot'),
        dayOfWeek: nextDay,
      },
    ]);
  }

  function removeSlotRow(tempId: string) {
    setSlots((prev) => prev.filter((s) => s.tempId !== tempId));
  }

  function addPresetOrNamedSubject(name: string, code = '') {
    const trimmed = name.trim();
    if (!trimmed) return;
    setSubjects((prev) => {
      const exists = prev.some((s) => s.name.trim().toLowerCase() === trimmed.toLowerCase());
      if (exists) return prev;
      const blankIdx = prev.findIndex((s) => !s.name.trim() && !s.code.trim());
      if (blankIdx >= 0) {
        return prev.map((item, idx) =>
          idx === blankIdx ? { ...item, name: trimmed, code } : item
        );
      }
      return [
        ...prev,
        {
          tempId: makeTempId('sub'),
          name: trimmed,
          code,
          faculty: '',
          color: SUBJECT_COLORS[prev.length % SUBJECT_COLORS.length],
          initialAttended: '0',
          initialTotal: '0',
        },
      ];
    });
  }

  function handleBulkAddSubjects() {
    const parts = bulkSubjectInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    for (const part of parts) {
      addPresetOrNamedSubject(part);
    }
    setBulkSubjectInput('');
  }

  function copyDaySlotsToWorkingDays(sourceDay: DayOfWeek) {
    const sourceRows = slots.filter((s) => s.dayOfWeek === sourceDay);
    if (sourceRows.length === 0) return;
    const targets = workingDays.filter((d) => d !== sourceDay);
    if (targets.length === 0) return;

    setSlots((prev) => {
      const existing = new Set(
        prev.map((s) => `${s.dayOfWeek}|${s.startTime}|${s.endTime}|${s.subjectTempId}`)
      );
      const next = [...prev];
      for (const day of targets) {
        for (const src of sourceRows) {
          const key = `${day}|${src.startTime}|${src.endTime}|${src.subjectTempId}`;
          if (!existing.has(key)) {
            existing.add(key);
            next.push({ ...src, tempId: makeTempId('slot'), dayOfWeek: day });
          }
        }
      }
      return next;
    });
  }

  async function handleAiTimetableImport(selection: ImportedTimetableSelection) {
    const nextSubjects = subjects.filter((s) => s.name.trim().length > 0);
    const idByName = new Map<string, string>();
    for (const existing of nextSubjects) {
      idByName.set(existing.name.trim().toLowerCase(), existing.tempId);
    }

    for (const sub of selection.subjects) {
      const key = sub.name.trim().toLowerCase();
      if (!idByName.has(key)) {
        const tempId = makeTempId('sub');
        idByName.set(key, tempId);
        nextSubjects.push({
          tempId,
          name: sub.name,
          code: sub.code,
          faculty: sub.faculty ?? '',
          color: sub.color || SUBJECT_COLORS[nextSubjects.length % SUBJECT_COLORS.length],
          initialAttended: '0',
          initialTotal: '0',
        });
      }
    }

    const nextSlots = [...slots.filter((s) => s.room.trim() || nextSubjects.some((sub) => sub.tempId === s.subjectTempId && sub.name.trim()))];
    const seen = new Set(
      nextSlots.map((s) => `${s.dayOfWeek}|${s.startTime}|${s.endTime}|${s.subjectTempId}`)
    );

    for (const impSlot of selection.slots) {
      const subjectTempId = idByName.get(impSlot.subjectName.trim().toLowerCase());
      if (!subjectTempId) continue;
      const dedupeKey = `${impSlot.dayOfWeek}|${impSlot.startTime}|${impSlot.endTime}|${subjectTempId}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      nextSlots.push({
        tempId: makeTempId('slot'),
        subjectTempId,
        dayOfWeek: impSlot.dayOfWeek,
        startTime: impSlot.startTime,
        endTime: impSlot.endTime,
        room: impSlot.room ?? '',
        faculty: impSlot.faculty ?? '',
      });
    }

    if (nextSubjects.length > 0) {
      setSubjects(nextSubjects);
    }
    if (nextSlots.length > 0) {
      setSlots(nextSlots);
      setSelectedDay(nextSlots[0].dayOfWeek);
    }
    setError(null);
    setStep(3);
  }

  function validateStep1(): boolean {
    const check = validateProfileInput({
      displayName,
      collegeName,
      course,
      branch,
      semesterLabel,
      academicSession,
      collegeCriteriaPercentage:
        targetPercentage.trim() === '' ? Number.NaN : Number(targetPercentage),
      targetPercentage:
        targetPercentage.trim() === '' ? Number.NaN : Number(targetPercentage),
      workingDays,
      semesterStartDate,
      semesterEndDate,
      avatarColor,
      onboardingCompleted: true,
    });
    if (!check.ok) {
      setError(Object.values(check.errors)[0] ?? 'Please check your profile details.');
      return false;
    }
    setError(null);
    return true;
  }

  function validateStep2(): boolean {
    if (subjects.length === 0) {
      setError('Add at least one subject to set up your timetable.');
      return false;
    }
    for (let i = 0; i < subjects.length; i += 1) {
      const sub = subjects[i];
      const check = validateSubjectInput({
        name: sub.name,
        code: sub.code,
        faculty: sub.faculty,
        color: sub.color,
        initialAttended: Number(sub.initialAttended || 0),
        initialTotal: Number(sub.initialTotal || 0),
      });
      if (!check.ok) {
        const firstErr = Object.values(check.errors)[0] ?? `Check subject #${i + 1}.`;
        setError(`Subject ${i + 1}: ${firstErr}`);
        return false;
      }
    }
    setError(null);
    return true;
  }

  function handleNext() {
    if (step === 1 && validateStep1()) {
      setStep(2);
      return;
    }
    if (step === 2 && validateStep2()) {
      const validIds = new Set(subjects.map((s) => s.tempId));
      setSlots((prev) =>
        prev.map((slot) =>
          validIds.has(slot.subjectTempId)
            ? slot
            : { ...slot, subjectTempId: subjects[0]?.tempId ?? '' }
        )
      );
      setStep(3);
    }
  }

  async function handleExpressSetup() {
    const cleanTarget =
      targetPercentage.trim() === '' ? 75 : Number(targetPercentage);
    const check = validateProfileInput({
      displayName,
      collegeName,
      course: course.trim() || 'B.Tech',
      branch: branch.trim() || 'General',
      semesterLabel: semesterLabel.trim() || 'Semester 1',
      academicSession: academicSession.trim() || `${now.getFullYear()}-${now.getFullYear() + 1}`,
      collegeCriteriaPercentage: cleanTarget,
      targetPercentage: cleanTarget,
      workingDays,
      semesterStartDate,
      semesterEndDate,
      avatarColor,
      onboardingCompleted: true,
    });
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
      clearOnboardingDraft(uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save express setup.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFinish() {
    if (!validateStep1()) {
      setStep(1);
      return;
    }
    if (!validateStep2()) {
      setStep(2);
      return;
    }

    const slotDraftsBySubject = new Map<string, OnboardingSubjectDraft['slots']>();
    for (const sub of subjects) {
      slotDraftsBySubject.set(sub.tempId, []);
    }

    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      const check = validateTimetableSlotInput({
        subjectId: slot.subjectTempId,
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        room: slot.room,
        faculty: slot.faculty,
        active: true,
      });
      if (!check.ok || !check.data) {
        const firstErr = Object.values(check.errors)[0] ?? `Invalid timetable slot #${i + 1}`;
        setError(`Slot ${i + 1}: ${firstErr}`);
        return;
      }
      const list = slotDraftsBySubject.get(slot.subjectTempId);
      if (list) {
        list.push({
          dayOfWeek: check.data.dayOfWeek,
          startTime: check.data.startTime,
          endTime: check.data.endTime,
          ...(check.data.room ? { room: check.data.room } : {}),
          ...(check.data.faculty ? { faculty: check.data.faculty } : {}),
          active: true,
        });
      }
    }

    const onboardingSubjects: OnboardingSubjectDraft[] = subjects.map((sub) => ({
      name: sub.name,
      code: sub.code,
      faculty: sub.faculty || undefined,
      color: sub.color,
      initialAttended: Number(sub.initialAttended || 0),
      initialTotal: Number(sub.initialTotal || 0),
      slots: slotDraftsBySubject.get(sub.tempId) ?? [],
    }));

    setError(null);
    setSubmitting(true);
    try {
      await onComplete({
        uid,
        email,
        profile: {
          displayName,
          collegeName,
          course,
          branch,
          semesterLabel,
          academicSession,
          collegeCriteriaPercentage: Number(targetPercentage),
          targetPercentage: Number(targetPercentage),
          workingDays,
          semesterStartDate,
          semesterEndDate,
          avatarColor,
          onboardingCompleted: true,
        },
        subjects: onboardingSubjects,
      });
      clearOnboardingDraft(uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save onboarding setup.');
    } finally {
      setSubmitting(false);
    }
  }

  const daySlots = slots
    .filter((s) => s.dayOfWeek === selectedDay)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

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
                clearOnboardingDraft(uid);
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
        {/* Stepper Pills */}
        <div className="mb-4 flex flex-col gap-3 sm:mb-5 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="font-display text-2xl font-extrabold text-[var(--text-primary)]">
            {step === 1
              ? 'Create Your Profile'
              : step === 2
                ? 'Add Your Subjects'
                : 'Timetable'}
          </h1>

          <ol className="grid grid-cols-3 gap-1.5 text-xs font-bold sm:flex sm:items-center sm:gap-2" aria-label="Onboarding steps">
            {[
              { num: 1, label: 'Profile' },
              { num: 2, label: 'Subjects' },
              { num: 3, label: 'Timetable' },
            ].map((item) => {
              const active = step === item.num;
              const done = step > item.num;
              return (
                <li
                  key={item.num}
                  className={`flex items-center justify-center gap-1 rounded-full px-2 py-1.5 transition sm:gap-1.5 sm:px-3.5 ${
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

          {step === 1 ? (
            <div className="animate-fade-slide space-y-5">
              {/* Avatar matching Create Your Profile reference */}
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

              {/* Attendance Target Slider matching reference */}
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

              {/* Working Days Selector + Summary Pills matching reference */}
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
            </div>
          ) : null}

          {step === 2 ? (
            <div className="animate-fade-slide space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
                    Your Semester Subjects
                  </h2>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    Tap common subjects, paste multiple names at once, or upload your timetable photo.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addSubjectRow}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--primary-soft)] px-4 py-2 text-xs font-bold text-[var(--primary)] hover:opacity-90"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add Subject</span>
                </button>
              </div>

              {/* AI Photo Upload Banner to auto-fill Subjects + Weekly Timetable */}
              <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)] p-4 sm:flex-row sm:items-center">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-gold)] text-white shadow-xs">
                    <Camera className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-xs font-extrabold text-[var(--text-primary)]">
                      Have a timetable photo or WhatsApp schedule?
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      AI scans your class timetable image and fills subjects &amp; weekly slots automatically.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="attendx-pill-cta inline-flex shrink-0 items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload Timetable Photo</span>
                </button>
              </div>

              {/* Quick 1-tap Subject Presets & Comma Bulk Add */}
              <div className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5">
                <p className="text-[11px] font-bold tracking-wide text-[var(--text-secondary)] uppercase">
                  1-Tap Quick Add Subjects
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {COMMON_SUBJECT_PRESETS.map((preset) => {
                    const added = subjects.some(
                      (s) => s.name.trim().toLowerCase() === preset.name.toLowerCase()
                    );
                    return (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => addPresetOrNamedSubject(preset.name, preset.code)}
                        className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                          added
                            ? 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--primary-border)]'
                        }`}
                      >
                        {added ? `✓ ${preset.name}` : `+ ${preset.name}`}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                  <input
                    type="text"
                    aria-label="Quick add multiple subjects"
                    value={bulkSubjectInput}
                    onChange={(e) => setBulkSubjectInput(e.target.value)}
                    placeholder="Or type multiple separated by commas: Maths, Physics, DBMS"
                    className="attendx-input flex-1 rounded-xl px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleBulkAddSubjects}
                    disabled={!bulkSubjectInput.trim()}
                    className="rounded-xl bg-[var(--bg-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--primary-soft)] hover:text-[var(--primary)] disabled:opacity-50"
                  >
                    Add All
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                {subjects.map((sub, index) => (
                  <div
                    key={sub.tempId}
                    className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/65 p-4"
                  >
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-xs font-bold tracking-wide text-[var(--text-secondary)] uppercase">
                        Subject #{index + 1}
                      </span>
                      {subjects.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => removeSubjectRow(sub.tempId)}
                          aria-label={`Remove subject ${index + 1}`}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-[var(--primary)] hover:bg-[var(--primary-soft)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                      <div className="sm:col-span-4">
                        <label
                          htmlFor={`sub-name-${sub.tempId}`}
                          className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                        >
                          Subject Name *
                        </label>
                        <input
                          id={`sub-name-${sub.tempId}`}
                          type="text"
                          placeholder="e.g. Data Structures"
                          value={sub.name}
                          onChange={(e) =>
                            setSubjects((prev) =>
                              prev.map((item) =>
                                item.tempId === sub.tempId
                                  ? { ...item, name: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                        />
                      </div>

                      <div className="flex items-end sm:col-span-8">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDetailsIds((prev) =>
                              prev.includes(sub.tempId)
                                ? prev.filter((id) => id !== sub.tempId)
                                : [...prev, sub.tempId]
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <ChevronDown
                            className={`h-3.5 w-3.5 transition-transform ${
                              expandedDetailsIds.includes(sub.tempId) ? 'rotate-180' : ''
                            }`}
                            aria-hidden="true"
                          />
                          <span>
                            {expandedDetailsIds.includes(sub.tempId)
                              ? 'Hide extra fields'
                              : 'Code, Faculty, Past counts'}
                          </span>
                        </button>
                      </div>

                      {expandedDetailsIds.includes(sub.tempId) ? (
                        <>
                      <div className="sm:col-span-4">
                        <label
                          htmlFor={`sub-code-${sub.tempId}`}
                          className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                        >
                          Code (Optional)
                        </label>
                        <input
                          id={`sub-code-${sub.tempId}`}
                          type="text"
                          placeholder="CS201"
                          value={sub.code}
                          onChange={(e) =>
                            setSubjects((prev) =>
                              prev.map((item) =>
                                item.tempId === sub.tempId
                                  ? { ...item, code: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <label
                          htmlFor={`sub-fac-${sub.tempId}`}
                          className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                        >
                          Faculty (Optional)
                        </label>
                        <input
                          id={`sub-fac-${sub.tempId}`}
                          type="text"
                          placeholder="e.g. Prof. Sharma"
                          value={sub.faculty}
                          onChange={(e) =>
                            setSubjects((prev) =>
                              prev.map((item) =>
                                item.tempId === sub.tempId
                                  ? { ...item, faculty: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                        />
                      </div>

                      <div className="sm:col-span-6">
                        <span className="mb-1 block text-xs font-semibold text-[var(--text-primary)]">
                          Past Classes So Far (Optional)
                        </span>
                        <div className="flex items-center gap-2">
                          <input
                            id={`sub-init-att-${sub.tempId}`}
                            aria-label={`Attended so far for subject ${index + 1}`}
                            type="number"
                            min={0}
                            value={sub.initialAttended}
                            onChange={(e) =>
                              setSubjects((prev) =>
                                prev.map((item) =>
                                  item.tempId === sub.tempId
                                    ? { ...item, initialAttended: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="attendx-input tabular-nums w-20 rounded-xl px-3 py-2 text-sm"
                          />
                          <span className="text-xs font-bold text-[var(--text-secondary)]">
                            out of
                          </span>
                          <input
                            id={`sub-init-tot-${sub.tempId}`}
                            aria-label={`Classes held so far for subject ${index + 1}`}
                            type="number"
                            min={0}
                            value={sub.initialTotal}
                            onChange={(e) =>
                              setSubjects((prev) =>
                                prev.map((item) =>
                                  item.tempId === sub.tempId
                                    ? { ...item, initialTotal: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="attendx-input tabular-nums w-20 rounded-xl px-3 py-2 text-sm"
                          />
                        </div>
                      </div>

                      <div className="sm:col-span-6">
                        <span className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]">
                          Tag Color
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {SUBJECT_COLORS.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              onClick={() =>
                                setSubjects((prev) =>
                                  prev.map((item) =>
                                    item.tempId === sub.tempId
                                      ? { ...item, color: hex }
                                      : item
                                  )
                                )
                              }
                              aria-label={`Select color ${hex} for subject ${index + 1}`}
                              className={`h-6 w-6 rounded-full transition ${
                                sub.color === hex
                                  ? 'ring-2 ring-[var(--text-primary)] ring-offset-2'
                                  : ''
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>
                        </>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="animate-fade-slide space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[var(--text-secondary)]">
                  Tap a day below to build your weekly timetable, or upload a photo for AI setup.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)] px-3.5 py-2 text-xs font-bold text-[var(--accent-gold)]"
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Scan Photo (AI)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => addSlotForDay(selectedDay)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--primary-soft)] px-3.5 py-2 text-xs font-bold text-[var(--primary)]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Add Class Slot</span>
                  </button>
                  {daySlots.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => copyDaySlotsToWorkingDays(selectedDay)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy Day to All Working Days</span>
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Day Pills matching reference Timetable phone (no horizontal overflow on mobile) */}
              <div className="grid grid-cols-7 gap-1 sm:flex sm:flex-wrap sm:gap-1.5">
                {DAY_OPTIONS.map((d) => {
                  const active = selectedDay === d.value;
                  const count = slots.filter((s) => s.dayOfWeek === d.value).length;
                  return (
                    <button
                      key={d.value}
                      type="button"
                      onClick={() => setSelectedDay(d.value)}
                      className={`inline-flex items-center justify-center gap-1 rounded-full px-1 py-2 text-[11px] font-bold transition sm:px-4 sm:text-xs ${
                        active
                          ? 'bg-[var(--primary)] text-white shadow-xs'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {count > 0 ? (
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 shrink-0 rounded-full sm:hidden ${
                            active ? 'bg-white' : 'bg-[var(--primary)]'
                          }`}
                        />
                      ) : null}
                      <span>{d.short}</span>
                      {count > 0 ? <span className="hidden sm:inline">({count})</span> : null}
                    </button>
                  );
                })}
              </div>

              {daySlots.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)]/50 p-6 text-center">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    No classes on {DAY_OPTIONS.find((d) => d.value === selectedDay)?.label}
                  </p>
                  <button
                    type="button"
                    onClick={() => addSlotForDay(selectedDay)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Class</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {daySlots.map((slot, index) => (
                    <div
                      key={slot.tempId}
                      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/65 p-4"
                    >
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="h-2.5 w-2.5 rounded-full bg-[var(--primary)]" />
                          <span className="tabular-nums text-xs font-bold text-[var(--text-secondary)]">
                            {formatTime12h(slot.startTime)} – {formatTime12h(slot.endTime)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {QUICK_TIME_PRESETS.map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() =>
                                setSlots((prev) =>
                                  prev.map((item) =>
                                    item.tempId === slot.tempId
                                      ? { ...item, startTime: preset.start, endTime: preset.end }
                                      : item
                                  )
                                )
                              }
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition ${
                                slot.startTime === preset.start && slot.endTime === preset.end
                                  ? 'bg-[var(--primary)] text-white'
                                  : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => duplicateSlotNextDay(slot)}
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-primary)]"
                          >
                            <CopyPlus className="h-3 w-3" aria-hidden="true" />
                            <span>+ Copy next day</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeSlotRow(slot.tempId)}
                            aria-label={`Remove slot ${index + 1}`}
                            className="rounded-full p-1.5 text-[var(--primary)] hover:bg-[var(--primary-soft)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                        <div className="sm:col-span-4">
                          <label
                            htmlFor={`slot-sub-${slot.tempId}`}
                            className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                          >
                            Subject *
                          </label>
                          <select
                            id={`slot-sub-${slot.tempId}`}
                            value={slot.subjectTempId}
                            onChange={(e) =>
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, subjectTempId: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                          >
                            {subjects.map((sub) => (
                              <option key={sub.tempId} value={sub.tempId}>
                                {sub.name || 'Unnamed Subject'}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`slot-start-${slot.tempId}`}
                            className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                          >
                            Start *
                          </label>
                          <input
                            id={`slot-start-${slot.tempId}`}
                            type="time"
                            value={slot.startTime}
                            onChange={(e) =>
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, startTime: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="attendx-input tabular-nums w-full rounded-xl px-2 py-2 text-sm"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`slot-end-${slot.tempId}`}
                            className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                          >
                            End *
                          </label>
                          <input
                            id={`slot-end-${slot.tempId}`}
                            type="time"
                            value={slot.endTime}
                            onChange={(e) =>
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, endTime: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="attendx-input tabular-nums w-full rounded-xl px-2 py-2 text-sm"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`slot-room-${slot.tempId}`}
                            className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                          >
                            Room
                          </label>
                          <input
                            id={`slot-room-${slot.tempId}`}
                            type="text"
                            placeholder="B-201"
                            value={slot.room}
                            onChange={(e) =>
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, room: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`slot-fac-${slot.tempId}`}
                            className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                          >
                            Faculty
                          </label>
                          <input
                            id={`slot-fac-${slot.tempId}`}
                            type="text"
                            placeholder="Optional"
                            value={slot.faculty}
                            onChange={(e) =>
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, faculty: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {error ? (
            <div className="mt-5 rounded-2xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-4 py-3 text-xs font-bold text-[var(--primary)]">
              {error}
            </div>
          ) : null}

          <div
            className={`mt-7 flex items-center gap-3 border-t border-[var(--border-subtle)] pt-5 ${
              step > 1 ? 'justify-between' : 'justify-end'
            }`}
          >
            {step > 1 ? (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep((s) => (s === 3 ? 2 : 1));
                }}
                disabled={submitting}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2 text-sm font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back</span>
              </button>
            ) : null}

            {step < 3 ? (
              <div
                className={
                  step === 1
                    ? 'grid w-full grid-cols-2 gap-2.5 sm:flex sm:w-auto sm:items-center'
                    : 'flex flex-wrap items-center justify-end gap-2'
                }
              >
                {step === 1 ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleExpressSetup()}
                    className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-bold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-60 sm:px-5"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[var(--accent-gold)]" aria-hidden="true" />
                    <span>{submitting ? 'Starting...' : 'Express Setup'}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={handleNext}
                  className="attendx-pill-cta inline-flex min-h-[46px] items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold sm:px-7"
                >
                  <span>Continue</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleFinish}
                disabled={submitting}
                className="attendx-pill-cta inline-flex min-h-[46px] items-center gap-2 px-7 py-2.5 text-sm font-bold disabled:opacity-60"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>{submitting ? 'Saving Timetable...' : 'Launch AttendX'}</span>
              </button>
            )}
          </div>
        </div>
      </main>

      <div className="relative z-10">
        <BrandFooter />
      </div>

      {importOpen ? (
        <Suspense fallback={null}>
          <TimetableImportModal
            open={importOpen}
            onClose={() => setImportOpen(false)}
            onImport={handleAiTimetableImport}
            confirmLabel="Fill Subjects & Timetable"
          />
        </Suspense>
      ) : null}
    </div>
  );
}
