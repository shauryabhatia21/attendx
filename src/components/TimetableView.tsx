import { lazy, Suspense, useMemo, useState, type FormEvent } from 'react';
import {
  CalendarDays,
  Camera,
  Check,
  Clock3,
  Copy,
  Edit2,
  LayoutGrid,
  List,
  Plus,
  Share2,
  Trash2,
  Umbrella,
  X,
} from 'lucide-react';
import {
  addLocalDays,
  formatLocalDateKey,
  formatTime12h,
  getCurrentAndNextClass,
  getTodaySchedule,
  getWeeklyScheduleByDay,
  parseLocalDateKey,
} from '../lib/timetable';
import { validateSubjectInput, validateTimetableSlotInput } from '../lib/validation';
import { encodeTimetableShareCode } from '../services/ai/timetableVision';
import type { OnboardingSubjectDraft } from '../services/firebase';
import type {
  DayOfWeek,
  SetupDraftData,
  StudentProfile,
  Subject,
  SubjectInput,
  TimetableSlot,
  TimetableSlotInput,
} from '../types/domain';
import { EmptyState } from './EmptyState';
import { GuidedTimetableFlow } from './GuidedTimetableFlow';
import { SkeletonCard } from './SkeletonCard';
import type { ImportedTimetableSelection } from './TimetableImportModal';

const TimetableImportModal = lazy(() =>
  import('./TimetableImportModal').then((m) => ({ default: m.TimetableImportModal }))
);
import { DAY_OPTIONS, SUBJECT_COLORS } from './uiTypes';

const QUICK_SUBJECT_CHIPS: ReadonlyArray<{ name: string; code: string }> = [
  { name: 'Mathematics', code: 'MA101' },
  { name: 'Physics', code: 'PH101' },
  { name: 'Data Structures', code: 'CS201' },
  { name: 'DBMS', code: 'CS302' },
  { name: 'Operating Systems', code: 'CS301' },
  { name: 'Computer Networks', code: 'CS303' },
];

const QUICK_TIME_PRESETS: ReadonlyArray<{ label: string; start: string; end: string }> = [
  { label: '9–10 AM', start: '09:00', end: '10:00' },
  { label: '10–11 AM', start: '10:00', end: '11:00' },
  { label: '11–12 PM', start: '11:00', end: '12:00' },
  { label: '12–1 PM', start: '12:00', end: '13:00' },
  { label: '2–3 PM', start: '14:00', end: '15:00' },
  { label: '3–4 PM', start: '15:00', end: '16:00' },
];

interface TimetableViewProps {
  profile: StudentProfile;
  subjects: Subject[];
  slots: TimetableSlot[];
  loading?: boolean;
  setupDraft?: SetupDraftData | null;
  onSaveSetupDraft?: (draft: SetupDraftData) => Promise<void> | void;
  onDoItLaterSetup?: (draft: SetupDraftData) => Promise<void>;
  onCompleteGuidedSetup?: (result: {
    subjects: OnboardingSubjectDraft[];
    workingDays: DayOfWeek[];
  }) => Promise<void>;
  onAddSubject: (input: SubjectInput) => Promise<Subject | void>;
  onUpdateSubject: (subjectId: string, input: SubjectInput) => Promise<void>;
  onDeleteSubject: (subjectId: string) => Promise<number>;
  onAddSlot: (input: TimetableSlotInput) => Promise<void>;
  onUpdateSlot: (slotId: string, input: TimetableSlotInput) => Promise<void>;
  onDeleteSlot: (slotId: string) => Promise<void>;
  onMarkHolidayRange?: (fromDate: string, toDate: string) => Promise<number>;
  clock?: () => Date;
}

export function TimetableView({
  profile,
  subjects,
  slots,
  loading = false,
  setupDraft = null,
  onSaveSetupDraft,
  onDoItLaterSetup,
  onCompleteGuidedSetup,
  onAddSubject,
  onUpdateSubject,
  onDeleteSubject,
  onAddSlot,
  onUpdateSlot,
  onDeleteSlot,
  onMarkHolidayRange,
  clock = () => new Date(),
}: TimetableViewProps) {
  const now = clock();
  const todayDow = now.getDay() as DayOfWeek;
  const [manualDay, setManualDay] = useState<DayOfWeek | null>(null);
  const selectedDay = manualDay ?? todayDow;
  const [layoutMode, setLayoutMode] = useState<'day' | 'week'>('day');

  // Subject form state
  const [subjectModalOpen, setSubjectModalOpen] = useState(false);
  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null);
  const [subName, setSubName] = useState('');
  const [subCode, setSubCode] = useState('');
  const [subFaculty, setSubFaculty] = useState('');
  const [subColor, setSubColor] = useState<string>(SUBJECT_COLORS[0]);
  const [subTargetPct, setSubTargetPct] = useState('');
  const [subInitAttended, setSubInitAttended] = useState('0');
  const [subInitTotal, setSubInitTotal] = useState('0');
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [subjectBusy, setSubjectBusy] = useState(false);
  const [confirmDeleteSubject, setConfirmDeleteSubject] = useState<Subject | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Slot form state
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [slotSubjectId, setSlotSubjectId] = useState('');
  const [slotDay, setSlotDay] = useState<DayOfWeek>(1);
  const [slotDaysMulti, setSlotDaysMulti] = useState<DayOfWeek[]>([1]);
  const [slotStart, setSlotStart] = useState('09:00');
  const [slotEnd, setSlotEnd] = useState('10:00');
  const [slotRoom, setSlotRoom] = useState('');
  const [slotFaculty, setSlotFaculty] = useState('');
  const [slotActive, setSlotActive] = useState(true);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [slotBusy, setSlotBusy] = useState(false);
  const [deletingSlotId, setDeletingSlotId] = useState<string | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  // Batchmate Share modal
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  // Planned Holiday / Exam Break modal
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [holidayFrom, setHolidayFrom] = useState(() => formatLocalDateKey(now));
  const [holidayTo, setHolidayTo] = useState(() => formatLocalDateKey(addLocalDays(now, 2)));
  const [holidayBusy, setHolidayBusy] = useState(false);
  const [holidayError, setHolidayError] = useState<string | null>(null);
  const [guidedSubmitting, setGuidedSubmitting] = useState(false);

  const grouped = useMemo(
    () => getWeeklyScheduleByDay(slots, subjects, { includeInactive: true }),
    [slots, subjects]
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

  const workingSet = useMemo(
    () => new Set<DayOfWeek>(profile.workingDays),
    [profile.workingDays]
  );

  const sortedSubjects = useMemo(() => {
    const slotCountById = new Map<string, number>();
    for (const s of slots) {
      slotCountById.set(s.subjectId, (slotCountById.get(s.subjectId) ?? 0) + 1);
    }
    return [...subjects]
      .map((subject) => ({
        subject,
        slotCount: slotCountById.get(subject.id) ?? 0,
      }))
      .sort((a, b) => {
        if ((a.slotCount > 0) !== (b.slotCount > 0)) {
          return a.slotCount > 0 ? -1 : 1;
        }
        if (b.slotCount !== a.slotCount) {
          return b.slotCount - a.slotCount;
        }
        return a.subject.name.localeCompare(b.subject.name);
      });
  }, [subjects, slots]);

  const unscheduledCount = useMemo(
    () => sortedSubjects.filter((item) => item.slotCount === 0).length,
    [sortedSubjects]
  );

  const shareCode = useMemo(() => {
    if (subjects.length === 0 || slots.length === 0) return '';
    return encodeTimetableShareCode(subjects, slots, subjects);
  }, [subjects, slots]);

  const holidayPreviewCount = useMemo(() => {
    if (!holidayModalOpen || !holidayFrom || !holidayTo || holidayFrom > holidayTo) return 0;
    try {
      let cur = parseLocalDateKey(holidayFrom);
      const end = parseLocalDateKey(holidayTo);
      let count = 0;
      let guard = 0;
      while (cur <= end && guard < 62) {
        if (workingSet.has(cur.getDay() as DayOfWeek)) {
          count += getTodaySchedule(slots, subjects, [], cur).length;
        }
        cur = addLocalDays(cur, 1);
        guard += 1;
      }
      return count;
    } catch {
      return 0;
    }
  }, [holidayModalOpen, holidayFrom, holidayTo, workingSet, slots, subjects]);

  async function handleCopyShareCode() {
    if (!shareCode) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareCode);
      }
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      setShareCopied(false);
    }
  }

  async function handleApplyHolidayRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onMarkHolidayRange) return;
    if (!holidayFrom || !holidayTo || holidayFrom > holidayTo) {
      setHolidayError('End date must be on or after start date.');
      return;
    }
    setHolidayError(null);
    setHolidayBusy(true);
    try {
      await onMarkHolidayRange(holidayFrom, holidayTo);
      setHolidayModalOpen(false);
    } catch (err) {
      setHolidayError(err instanceof Error ? err.message : 'Unable to apply holiday dates.');
    } finally {
      setHolidayBusy(false);
    }
  }

  function openNewSubject() {
    setEditingSubjectId(null);
    setSubName('');
    setSubCode('');
    setSubFaculty('');
    setSubColor(SUBJECT_COLORS[subjects.length % SUBJECT_COLORS.length]);
    setSubTargetPct('');
    setSubInitAttended('0');
    setSubInitTotal('0');
    setSubjectError(null);
    setSubjectModalOpen(true);
  }

  function openEditSubject(subject: Subject) {
    setEditingSubjectId(subject.id);
    setSubName(subject.name);
    setSubCode(subject.code);
    setSubFaculty(subject.faculty ?? '');
    setSubColor(subject.color);
    setSubTargetPct(
      subject.targetPercentage !== undefined ? String(subject.targetPercentage) : ''
    );
    setSubInitAttended(String(subject.initialAttended));
    setSubInitTotal(String(subject.initialTotal));
    setSubjectError(null);
    setSubjectModalOpen(true);
  }

  async function handleSaveSubject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const rawCustomTarget = subTargetPct.trim();
    const parsedCustomTarget =
      rawCustomTarget === '' ? undefined : Number(rawCustomTarget);

    const payload: SubjectInput = {
      name: subName,
      code: subCode,
      faculty: subFaculty,
      color: subColor,
      ...(parsedCustomTarget !== undefined ? { targetPercentage: parsedCustomTarget } : {}),
      initialAttended: Number(subInitAttended || 0),
      initialTotal: Number(subInitTotal || 0),
    };
    const check = validateSubjectInput(payload);
    if (!check.ok || !check.data) {
      setSubjectError(Object.values(check.errors)[0] ?? 'Invalid subject details.');
      return;
    }

    setSubjectError(null);
    setSubjectBusy(true);
    try {
      if (editingSubjectId) {
        await onUpdateSubject(editingSubjectId, check.data);
      } else {
        await onAddSubject(check.data);
      }
      setSubjectModalOpen(false);
    } catch (err) {
      setSubjectError(err instanceof Error ? err.message : 'Failed to save subject.');
    } finally {
      setSubjectBusy(false);
    }
  }

  async function handleConfirmDeleteSubject() {
    if (!confirmDeleteSubject) return;
    setDeleteError(null);
    setSubjectBusy(true);
    try {
      await onDeleteSubject(confirmDeleteSubject.id);
      setConfirmDeleteSubject(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete subject.');
    } finally {
      setSubjectBusy(false);
    }
  }

  async function handleDeleteSlotClick(slotId: string) {
    setDeletingSlotId(slotId);
    try {
      await onDeleteSlot(slotId);
    } catch {
      // Toast shown by caller
    } finally {
      setDeletingSlotId(null);
    }
  }

  function openNewSlot(defaultDay: DayOfWeek = selectedDay, preselectedSubjectId?: string) {
    const chosenSub =
      (preselectedSubjectId ? subjects.find((s) => s.id === preselectedSubjectId) : undefined) ??
      subjects[0];
    setEditingSlotId(null);
    setSlotSubjectId(chosenSub?.id ?? '');
    setSlotDay(defaultDay);
    setSlotDaysMulti([defaultDay]);
    setSlotStart('09:00');
    setSlotEnd('10:00');
    setSlotRoom('');
    setSlotFaculty(chosenSub?.faculty ?? '');
    setSlotActive(true);
    setSlotError(null);
    setSlotModalOpen(true);
  }

  function openEditSlot(slot: TimetableSlot) {
    setEditingSlotId(slot.id);
    setSlotSubjectId(slot.subjectId);
    setSlotDay(slot.dayOfWeek);
    setSlotDaysMulti([slot.dayOfWeek]);
    setSlotStart(slot.startTime);
    setSlotEnd(slot.endTime);
    setSlotRoom(slot.room ?? '');
    setSlotFaculty(slot.faculty ?? '');
    setSlotActive(slot.active);
    setSlotError(null);
    setSlotModalOpen(true);
  }

  function toggleMultiSlotDay(day: DayOfWeek) {
    setSlotDaysMulti((prev) => {
      if (prev.includes(day)) {
        if (prev.length <= 1) return prev;
        const next = prev.filter((d) => d !== day);
        setSlotDay(next[0]);
        return next;
      }
      const next = [...prev, day];
      setSlotDay(next[0]);
      return next;
    });
  }

  async function handleSaveSlot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const daysToSave = editingSlotId
      ? [slotDay]
      : slotDaysMulti.length > 0
        ? slotDaysMulti
        : [slotDay];

    const validatedPayloads: TimetableSlotInput[] = [];
    for (const day of daysToSave) {
      const check = validateTimetableSlotInput({
        subjectId: slotSubjectId,
        dayOfWeek: day,
        startTime: slotStart,
        endTime: slotEnd,
        room: slotRoom,
        faculty: slotFaculty,
        active: slotActive,
      });
      if (!check.ok || !check.data) {
        setSlotError(Object.values(check.errors)[0] ?? 'Invalid timetable slot.');
        return;
      }
      validatedPayloads.push(check.data);
    }

    setSlotError(null);
    setSlotBusy(true);
    try {
      if (editingSlotId) {
        await onUpdateSlot(editingSlotId, validatedPayloads[0]);
      } else {
        for (const cleanPayload of validatedPayloads) {
          await onAddSlot(cleanPayload);
        }
      }
      setSlotModalOpen(false);
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : 'Failed to save class slot.');
    } finally {
      setSlotBusy(false);
    }
  }

  async function handleBulkImport(selection: ImportedTimetableSelection) {
    const idByName = new Map<string, string>();
    for (const s of subjects) {
      idByName.set(s.name.trim().toLowerCase(), s.id);
    }

    for (const sub of selection.subjects) {
      const key = sub.name.trim().toLowerCase();
      if (!idByName.has(key)) {
        const created = await onAddSubject({
          name: sub.name,
          code: sub.code,
          faculty: sub.faculty ?? '',
          color: sub.color || SUBJECT_COLORS[idByName.size % SUBJECT_COLORS.length],
          initialAttended: 0,
          initialTotal: 0,
        });
        if (created && typeof created === 'object' && 'id' in created) {
          idByName.set(key, created.id);
        }
      }
    }

    const existingSlotKeys = new Set(
      slots.map((s) => `${s.subjectId}|${s.dayOfWeek}|${s.startTime}|${s.endTime}`)
    );

    for (const slot of selection.slots) {
      const subjectId = idByName.get(slot.subjectName.trim().toLowerCase());
      if (!subjectId) continue;
      const dedupeKey = `${subjectId}|${slot.dayOfWeek}|${slot.startTime}|${slot.endTime}`;
      if (existingSlotKeys.has(dedupeKey)) continue;
      existingSlotKeys.add(dedupeKey);
      await onAddSlot({
        subjectId,
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        room: slot.room ?? '',
        faculty: slot.faculty ?? '',
        active: true,
      });
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <SkeletonCard variant="subject" count={3} />
        <SkeletonCard variant="schedule" count={4} />
      </div>
    );
  }

  if (subjects.length === 0 && slots.length === 0 && onCompleteGuidedSetup) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 sm:space-y-5">
        <div>
          <h2 className="font-display text-2xl font-extrabold text-[var(--text-primary)]">
            Subjects &amp; Timetable Setup
          </h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Same step-by-step setup: choose your subject count, name them, and complete Monday–Sunday (or mark holidays).
          </p>
        </div>

        <div className="attendx-card p-4 sm:p-8">
          <GuidedTimetableFlow
            mode="timetable"
            workingDays={profile.workingDays}
            initialDraft={setupDraft}
            submitting={guidedSubmitting}
            onSaveDraft={onSaveSetupDraft}
            onDoItLater={onDoItLaterSetup}
            onComplete={async (result) => {
              setGuidedSubmitting(true);
              try {
                await onCompleteGuidedSetup(result);
              } finally {
                setGuidedSubmitting(false);
              }
            }}
          />
        </div>
      </div>
    );
  }

  const selectedEntries = grouped[selectedDay];

  function renderSlotCard(slot: TimetableSlot, subject: Subject, dayLabel: string) {
    const isCurrent =
      classTiming.current?.slot.id === slot.id && slot.dayOfWeek === todayDow;
    const isNext =
      classTiming.next?.slot.id === slot.id &&
      classTiming.next?.isToday &&
      slot.dayOfWeek === todayDow;

    return (
      <div
        key={slot.id}
        className={`attendx-card attendx-card-hover animate-row-reveal flex items-center justify-between gap-2.5 p-3.5 sm:gap-3 sm:p-4 ${
          !slot.active ? 'opacity-60' : ''
        } ${isCurrent ? 'border-[var(--primary)] ring-1 ring-[var(--primary)]' : ''}`}
      >
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: isCurrent ? 'var(--primary)' : subject.color }}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="tabular-nums text-xs font-semibold text-[var(--text-secondary)]">
                {formatTime12h(slot.startTime)} – {formatTime12h(slot.endTime)}
              </p>
              {isCurrent ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--primary)] px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                  <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                    <span className="animate-live-ping absolute inline-flex h-full w-full rounded-full bg-white" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
                  </span>
                  <span>Current Class • {classTiming.current?.minutesLeft}m left</span>
                </span>
              ) : isNext ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-gold-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent-gold)]">
                  <Clock3 className="h-3 w-3" aria-hidden="true" />
                  <span>Next • {classTiming.next?.countdownLabel}</span>
                </span>
              ) : null}
              {!slot.active ? (
                <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                  Paused
                </span>
              ) : null}
            </div>

            <p className="font-display mt-0.5 truncate text-base font-bold text-[var(--text-primary)]">
              {subject.name}
            </p>
            {(slot.room || slot.faculty || subject.faculty) ? (
              <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                {[slot.room, slot.faculty || subject.faculty].filter(Boolean).join(' • ')}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => openEditSlot(slot)}
            aria-label={`Edit ${subject.name} slot on ${dayLabel}`}
            className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <Edit2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void handleDeleteSlotClick(slot.id)}
            disabled={deletingSlotId === slot.id}
            aria-label={`Delete ${subject.name} slot on ${dayLabel}`}
            className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--primary-soft)] hover:text-[var(--primary)] disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-16 sm:space-y-6 lg:pb-0">
      {/* Theme-Cohesive Showcase Header: Weekly Timetable + top-right Scan Photo (AI) */}
      <div className="space-y-3">
        <div
          data-testid="timetable-header-row"
          className="attendx-obsidian-mini ax100-obsidian-sheen flex items-center justify-between gap-3 p-4 sm:p-5"
        >
          <div className="min-w-0">
            <h2 className="font-display text-xl font-extrabold text-[var(--text-primary)] sm:text-2xl">
              Weekly Timetable
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Past attendance stays unchanged when editing slots.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="attendx-press ax100-bunk-glow inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)] px-3.5 py-1.5 text-[11px] font-bold whitespace-nowrap text-[var(--accent-gold)] shadow-xs transition hover:opacity-90 sm:min-h-[42px] sm:px-4 sm:text-xs"
          >
            <Camera className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
            <span>Scan Photo (AI)</span>
          </button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
            <button
              type="button"
              onClick={() => openNewSlot(selectedDay)}
              disabled={subjects.length === 0}
              className="attendx-pill-cta inline-flex min-h-[38px] items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-bold whitespace-nowrap disabled:opacity-50 sm:min-h-[40px] sm:px-4"
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Add Slot</span>
            </button>
            <button
              type="button"
              onClick={openNewSubject}
              className="attendx-press inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-bold whitespace-nowrap text-[var(--text-primary)] shadow-xs transition hover:border-[var(--primary-border)] hover:text-[var(--primary)] sm:min-h-[40px] sm:px-4"
            >
              <Plus className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
              <span>Add Subject</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
            <div className="inline-flex items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] p-0.5 shadow-xs">
              <button
                type="button"
                onClick={() => setLayoutMode('day')}
                aria-label="Day view"
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold sm:px-3 sm:text-xs ${
                  layoutMode === 'day'
                    ? 'bg-[var(--primary)] text-white'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Day</span>
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('week')}
                aria-label="Full week view"
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold sm:px-3 sm:text-xs ${
                  layoutMode === 'week'
                    ? 'bg-[var(--primary)] text-white'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Week</span>
              </button>
            </div>

            {onMarkHolidayRange && slots.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setHolidayError(null);
                  setHolidayModalOpen(true);
                }}
                className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-bold whitespace-nowrap text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] sm:min-h-[38px] sm:flex-none sm:gap-1.5 sm:px-3.5 sm:text-xs"
              >
                <Umbrella className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold)]" aria-hidden="true" />
                <span>Plan Holiday</span>
              </button>
            ) : null}
            {slots.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setShareCopied(false);
                  setShareModalOpen(true);
                }}
                className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-[11px] font-bold whitespace-nowrap text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] sm:min-h-[38px] sm:gap-1.5 sm:px-3.5 sm:text-xs"
              >
                <Share2 className="h-3.5 w-3.5 shrink-0 text-[var(--primary)]" aria-hidden="true" />
                <span>Share</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Timetable Display (Day Tabs matching reference OR Full Week Grid) */}
      {subjects.length === 0 ? (
        <EmptyState
          title="No subjects configured"
          description="Add your first subject before scheduling Monday–Sunday classes."
          action={
            <button
              type="button"
              onClick={openNewSubject}
              className="attendx-pill-cta inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-bold"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add First Subject</span>
            </button>
          }
        />
      ) : layoutMode === 'day' ? (
        <section aria-label="Daily timetable" className="space-y-3 sm:space-y-4">
          {/* 7-day pill selector: all days fit in one row on mobile with zero scrollbar clipping */}
          <div
            data-testid="timetable-day-tabs"
            className="grid grid-cols-7 gap-1 sm:flex sm:flex-wrap sm:gap-1.5"
          >
            {DAY_OPTIONS.map((d) => {
              const active = selectedDay === d.value;
              const isTodayDay = d.value === todayDow;
              const isHoliday = !workingSet.has(d.value);
              return (
                <button
                  key={d.value}
                  type="button"
                  onClick={() => setManualDay(d.value)}
                  title={`${d.label}${isHoliday ? ' (Holiday)' : ''}`}
                  aria-pressed={active}
                  className={`attendx-press inline-flex items-center justify-center gap-1 rounded-full px-1 py-2 text-[11px] font-bold transition sm:gap-1.5 sm:px-4 sm:py-2 sm:text-xs ${
                    active
                      ? 'ax100-tt-day-bounce bg-[var(--primary)] text-white shadow-sm shadow-[var(--primary-glow)]'
                      : isHoliday
                        ? 'border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        : 'border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--primary-border)] hover:text-[var(--primary)]'
                  }`}
                >
                  {isTodayDay ? (
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        active ? 'bg-white' : 'bg-[var(--status-safe)]'
                      }`}
                    />
                  ) : null}
                  <span>{d.short}</span>
                  {isHoliday ? <span className="hidden sm:inline">{' '}• Off</span> : null}
                </button>
              );
            })}
          </div>

          {!workingSet.has(selectedDay) ? (
            <div className="flex items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 px-3.5 py-2.5 text-xs font-medium text-[var(--text-secondary)] sm:px-4">
              <Umbrella className="ax100-tt-holiday-sway h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
              <span>
                {DAY_OPTIONS.find((d) => d.value === selectedDay)?.label} is configured as a
                holiday in your working days.
              </span>
            </div>
          ) : null}

          {selectedEntries.length === 0 ? (
            <EmptyState
              compact
              title={`No classes on ${
                DAY_OPTIONS.find((d) => d.value === selectedDay)?.label ?? 'this day'
              }`}
              description="Tap Add Slot to schedule a class for this day."
              action={
                <button
                  type="button"
                  onClick={() => openNewSlot(selectedDay)}
                  className="attendx-pill-cta inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Class Slot</span>
                </button>
              }
            />
          ) : (
            <div key={`day-${selectedDay}`} className="ax-time-slot-slide space-y-3">
              {selectedEntries.map(({ slot, subject }) =>
                renderSlotCard(
                  slot,
                  subject,
                  DAY_OPTIONS.find((d) => d.value === selectedDay)?.label ?? ''
                )
              )}
            </div>
          )}
        </section>
      ) : (
        <section aria-label="Weekly timetable grid" className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {DAY_OPTIONS.map((day) => {
            const entries = grouped[day.value];
            return (
              <div key={day.value} className="attendx-card ax-hover-lift p-4">
                <div className="mb-3 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                  <div className="flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
                    <h3 className="font-display text-base font-bold text-[var(--text-primary)]">
                      {day.label}
                    </h3>
                    {!workingSet.has(day.value) ? (
                      <span className="rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                        Holiday
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => openNewSlot(day.value)}
                    aria-label={`Add slot on ${day.label}`}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--primary-soft)] px-2.5 py-1 text-xs font-bold text-[var(--primary)]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add</span>
                  </button>
                </div>

                {entries.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[var(--text-secondary)]">
                    No classes scheduled
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {entries.map(({ slot, subject }) =>
                      renderSlotCard(slot, subject, day.label)
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* Subjects List Management (Sorted: scheduled subjects first, quick Schedule for 0-slot subjects) */}
      {sortedSubjects.length > 0 ? (
        <section aria-label="Manage subjects" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-[17px] font-extrabold text-[var(--text-primary)] sm:text-lg">
              Subjects ({sortedSubjects.length})
            </h3>
            {unscheduledCount > 0 ? (
              <span className="rounded-full border border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent-gold)]">
                {unscheduledCount} need{unscheduledCount === 1 ? 's' : ''} slot
              </span>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
            {sortedSubjects.map(({ subject, slotCount }) => (
              <div
                key={subject.id}
                className="attendx-card flex items-center justify-between gap-2.5 p-3.5 sm:gap-3 sm:p-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: subject.color }}
                    />
                    <h4 className="font-display truncate text-[15px] font-extrabold text-[var(--text-primary)] sm:text-base">
                      {subject.name}
                    </h4>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                    {[
                      subject.code,
                      subject.faculty,
                      subject.targetPercentage !== undefined
                        ? `Goal ${subject.targetPercentage}%`
                        : '',
                      slotCount === 0
                        ? 'No slots yet'
                        : `${slotCount} class${slotCount === 1 ? '' : 'es'}/wk`,
                    ]
                      .filter(Boolean)
                      .join(' • ')}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {slotCount === 0 ? (
                    <button
                      type="button"
                      onClick={() => openNewSlot(selectedDay, subject.id)}
                      aria-label={`Schedule class for ${subject.name}`}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--primary-soft)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--primary)] hover:bg-[var(--primary)] hover:text-white"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>Schedule</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => openEditSubject(subject)}
                    aria-label={`Edit subject ${subject.name}`}
                    className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  >
                    <Edit2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError(null);
                      setConfirmDeleteSubject(subject);
                    }}
                    aria-label={`Delete subject ${subject.name}`}
                    className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--primary-soft)] hover:text-[var(--primary)]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Subject Modal */}
      {subjectModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="subject-modal-title"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in max-h-[90dvh] w-full max-w-md overflow-y-auto p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2
                id="subject-modal-title"
                className="font-display text-lg font-extrabold text-[var(--text-primary)]"
              >
                {editingSubjectId ? 'Edit Subject' : 'Add Subject'}
              </h2>
              <button
                type="button"
                onClick={() => setSubjectModalOpen(false)}
                aria-label="Close subject dialog"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {subjectError ? (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3 py-2 text-xs font-bold text-[var(--primary)]"
              >
                {subjectError}
              </div>
            ) : null}

            <form onSubmit={handleSaveSubject} className="space-y-4">
              {!editingSubjectId ? (
                <div>
                  <span className="mb-1.5 block text-[11px] font-bold tracking-wide text-[var(--text-secondary)] uppercase">
                    Quick Fill Common Subject
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_SUBJECT_CHIPS.map((chip) => (
                      <button
                        key={chip.name}
                        type="button"
                        onClick={() => {
                          setSubName(chip.name);
                          setSubCode(chip.code);
                        }}
                        className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-primary)] hover:border-[var(--primary-border)]"
                      >
                        + {chip.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="tt-sub-name"
                  className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Subject Name *
                </label>
                <input
                  id="tt-sub-name"
                  type="text"
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder="e.g. Data Structures"
                  className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="tt-sub-code"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Code (Optional)
                  </label>
                  <input
                    id="tt-sub-code"
                    type="text"
                    value={subCode}
                    onChange={(e) => setSubCode(e.target.value)}
                    placeholder="CS201"
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tt-sub-faculty"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Faculty (Optional)
                  </label>
                  <input
                    id="tt-sub-faculty"
                    type="text"
                    value={subFaculty}
                    onChange={(e) => setSubFaculty(e.target.value)}
                    placeholder="Dr. Verma"
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="tt-sub-target"
                  className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Custom Attendance Target % (Optional)
                </label>
                <input
                  id="tt-sub-target"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={subTargetPct}
                  onChange={(e) => setSubTargetPct(e.target.value)}
                  placeholder={`Default (${profile.targetPercentage}%)`}
                  className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
                />
              </div>

              <div>
                <span className="mb-1 block text-xs font-semibold text-[var(--text-primary)]">
                  Initial Past Classes (Optional)
                </span>
                <div className="flex items-center gap-2">
                  <input
                    id="tt-sub-init-att"
                    aria-label="Initial attended"
                    type="number"
                    min={0}
                    value={subInitAttended}
                    onChange={(e) => setSubInitAttended(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
                  />
                  <span className="text-xs font-bold text-[var(--text-secondary)]">out of</span>
                  <input
                    id="tt-sub-init-tot"
                    aria-label="Initial total"
                    type="number"
                    min={0}
                    value={subInitTotal}
                    onChange={(e) => setSubInitTotal(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]">
                  Color
                </span>
                <div className="flex flex-wrap gap-2">
                  {SUBJECT_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setSubColor(hex)}
                      aria-label={`Select subject color ${hex}`}
                      className={`h-7 w-7 rounded-full ${
                        subColor === hex
                          ? 'ring-2 ring-[var(--text-primary)] ring-offset-2'
                          : ''
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSubjectModalOpen(false)}
                  className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={subjectBusy}
                  className="attendx-pill-cta px-5 py-2 text-xs font-bold disabled:opacity-60"
                >
                  {subjectBusy ? 'Saving...' : 'Save Subject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Cascade Delete Subject Confirmation */}
      {confirmDeleteSubject ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-subject-title"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in w-full max-w-sm p-6">
            <h2
              id="delete-subject-title"
              className="font-display text-lg font-extrabold text-[var(--text-primary)]"
            >
              Delete {confirmDeleteSubject.name}?
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              This removes the subject and its future timetable slots. Historical attendance
              records are preserved.
            </p>
            {deleteError ? (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3 py-2 text-xs font-bold text-[var(--primary)]"
              >
                {deleteError}
              </div>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteSubject(null)}
                className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteSubject()}
                disabled={subjectBusy}
                className="attendx-pill-cta px-4 py-2 text-xs font-bold disabled:opacity-60"
              >
                {subjectBusy ? 'Deleting...' : 'Delete Subject'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Slot Modal */}
      {slotModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="slot-modal-title"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in max-h-[90dvh] w-full max-w-md overflow-y-auto p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2
                id="slot-modal-title"
                className="font-display text-lg font-extrabold text-[var(--text-primary)]"
              >
                {editingSlotId ? 'Edit Class Slot' : 'Add Class Slot'}
              </h2>
              <button
                type="button"
                onClick={() => setSlotModalOpen(false)}
                aria-label="Close slot dialog"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {slotError ? (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3 py-2 text-xs font-bold text-[var(--primary)]"
              >
                {slotError}
              </div>
            ) : null}

            <form onSubmit={handleSaveSlot} className="space-y-4">
              <div>
                <label
                  htmlFor="tt-slot-subject"
                  className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Subject *
                </label>
                <select
                  id="tt-slot-subject"
                  value={slotSubjectId}
                  onChange={(e) => setSlotSubjectId(e.target.value)}
                  className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                >
                  {subjects.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                {!editingSlotId ? (
                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-[var(--text-primary)]">
                      Repeat on Days * (select one or multiple)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {DAY_OPTIONS.map((d) => {
                        const selected = slotDaysMulti.includes(d.value);
                        return (
                          <button
                            key={d.value}
                            type="button"
                            onClick={() => toggleMultiSlotDay(d.value)}
                            aria-pressed={selected}
                            className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${
                              selected
                                ? 'bg-[var(--primary)] text-white shadow-xs'
                                : 'border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {d.short}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <>
                    <label
                      htmlFor="tt-slot-day"
                      className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                    >
                      Day of Week *
                    </label>
                    <select
                      id="tt-slot-day"
                      value={slotDay}
                      onChange={(e) => setSlotDay(Number(e.target.value) as DayOfWeek)}
                      className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                    >
                      {DAY_OPTIONS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>

              <div>
                <span className="mb-1.5 block text-[11px] font-bold tracking-wide text-[var(--text-secondary)] uppercase">
                  1-Tap Time Slot
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_TIME_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setSlotStart(preset.start);
                        setSlotEnd(preset.end);
                      }}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                        slotStart === preset.start && slotEnd === preset.end
                          ? 'bg-[var(--primary)] text-white'
                          : 'border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="tt-slot-start"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Start Time *
                  </label>
                  <input
                    id="tt-slot-start"
                    type="time"
                    value={slotStart}
                    onChange={(e) => setSlotStart(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tt-slot-end"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    End Time *
                  </label>
                  <input
                    id="tt-slot-end"
                    type="time"
                    value={slotEnd}
                    onChange={(e) => setSlotEnd(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="tt-slot-room"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Classroom (Optional)
                  </label>
                  <input
                    id="tt-slot-room"
                    type="text"
                    value={slotRoom}
                    onChange={(e) => setSlotRoom(e.target.value)}
                    placeholder="e.g. B-201"
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tt-slot-faculty"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Faculty (Optional)
                  </label>
                  <input
                    id="tt-slot-faculty"
                    type="text"
                    value={slotFaculty}
                    onChange={(e) => setSlotFaculty(e.target.value)}
                    placeholder="Optional"
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={slotActive}
                  onChange={(e) => setSlotActive(e.target.checked)}
                  className="h-4 w-4 accent-[var(--primary)]"
                />
                <span>Active in weekly timetable &amp; reminders</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSlotModalOpen(false)}
                  className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={slotBusy}
                  className="attendx-pill-cta px-5 py-2 text-xs font-bold disabled:opacity-60"
                >
                  {slotBusy ? 'Saving...' : 'Save Slot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
      {importModalOpen ? (
        <Suspense fallback={null}>
          <TimetableImportModal
            open={importModalOpen}
            onClose={() => setImportModalOpen(false)}
            existingSubjects={subjects}
            onImport={handleBulkImport}
          />
        </Suspense>
      ) : null}

      {/* Share Timetable with Classmates Modal */}
      {shareModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Share Timetable with Classmates"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in max-h-[90dvh] w-full max-w-md space-y-3.5 overflow-y-auto p-5 sm:space-y-4 sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Share2 className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
                <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                  Share Timetable Code
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                aria-label="Close share timetable dialog"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              Send this code to batchmates on WhatsApp. They can paste it in{' '}
              <strong className="text-[var(--text-primary)]">Scan Photo (AI) → Text / Share Code</strong>{' '}
              to import all {subjects.length} subject(s) and {slots.length} weekly slot(s) in one tap.
            </p>
            <textarea
              readOnly
              rows={4}
              aria-label="Timetable share code"
              value={shareCode}
              onFocus={(e) => e.currentTarget.select()}
              className="attendx-input w-full rounded-2xl p-3 font-mono text-[11px] leading-relaxed"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void handleCopyShareCode()}
                className="attendx-pill-cta inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold"
              >
                {shareCopied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>{shareCopied ? 'Copied!' : 'Copy Code'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Planned Holiday / Exam Leave Calendar Modal */}
      {holidayModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Plan College Holiday or Break"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in max-h-[90dvh] w-full max-w-md space-y-3.5 overflow-y-auto p-5 sm:space-y-4 sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Umbrella className="h-4 w-4 text-[var(--accent-gold)]" aria-hidden="true" />
                <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                  Plan Holiday / Exam Break
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setHolidayModalOpen(false)}
                aria-label="Close holiday planner dialog"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Mark upcoming college holidays or breaks so scheduled classes on those days are marked
              Cancelled and never lower your attendance percentage.
            </p>
            {holidayError ? (
              <p
                role="alert"
                className="rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3 py-2 text-xs font-bold text-[var(--primary)]"
              >
                {holidayError}
              </p>
            ) : null}
            <form onSubmit={handleApplyHolidayRange} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="tt-holiday-from"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    From Date
                  </label>
                  <input
                    id="tt-holiday-from"
                    type="date"
                    value={holidayFrom}
                    onChange={(e) => setHolidayFrom(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tt-holiday-to"
                    className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    To Date
                  </label>
                  <input
                    id="tt-holiday-to"
                    type="date"
                    value={holidayTo}
                    onChange={(e) => setHolidayTo(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="rounded-xl bg-[var(--bg-subtle)]/70 px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)]">
                {holidayPreviewCount} scheduled class(es) in this range will be marked Cancelled.
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setHolidayModalOpen(false)}
                  className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={holidayBusy || holidayPreviewCount === 0}
                  className="attendx-pill-cta px-5 py-2 text-xs font-bold disabled:opacity-50"
                >
                  {holidayBusy ? 'Saving...' : 'Mark Holiday Dates'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
