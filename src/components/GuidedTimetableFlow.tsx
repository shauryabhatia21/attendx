import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  CopyPlus,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  Umbrella,
} from 'lucide-react';
import { formatTime12h } from '../lib/timetable';
import { validateSubjectInput, validateTimetableSlotInput } from '../lib/validation';
import type { OnboardingSubjectDraft } from '../services/firebase';
import type {
  DayOfWeek,
  DraftSlotItem,
  DraftSubjectItem,
  GuidedSetupStage,
  SetupDraftData,
} from '../types/domain';
import type { ImportedTimetableSelection } from './TimetableImportModal';
import { DAY_OPTIONS, SUBJECT_COLORS } from './uiTypes';

const TimetableImportModal = lazy(() =>
  import('./TimetableImportModal').then((m) => ({ default: m.TimetableImportModal }))
);

const SUBJECT_COUNT_PRESETS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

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

export interface GuidedTimetableFlowProps {
  mode: 'onboarding' | 'timetable';
  workingDays: DayOfWeek[];
  initialDraft?: SetupDraftData | null;
  submitting?: boolean;
  onBackToProfile?: () => void;
  onSaveDraft?: (draft: SetupDraftData) => Promise<void> | void;
  onDoItLater?: (draft: SetupDraftData) => Promise<void>;
  onComplete: (result: {
    subjects: OnboardingSubjectDraft[];
    workingDays: DayOfWeek[];
  }) => Promise<void>;
}

function makeTempId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

function makeBlankSubject(index: number): DraftSubjectItem {
  return {
    tempId: index === 0 ? 'sub_1' : makeTempId('sub'),
    name: '',
    code: '',
    faculty: '',
    color: SUBJECT_COLORS[index % SUBJECT_COLORS.length],
    initialAttended: '0',
    initialTotal: '0',
  };
}

function makeDefaultSlot(dayOfWeek: DayOfWeek, subjectTempId: string, existingCount = 0): DraftSlotItem {
  const nextHour = Math.min(17, 9 + existingCount);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    tempId: makeTempId('slot'),
    subjectTempId,
    dayOfWeek,
    startTime: `${pad(nextHour)}:00`,
    endTime: `${pad(nextHour + 1)}:00`,
    room: '',
    faculty: '',
  };
}

function defaultHolidayDays(workingDays: DayOfWeek[]): DayOfWeek[] {
  const active = new Set(workingDays);
  return DAY_OPTIONS.map((d) => d.value).filter((d) => !active.has(d));
}

function syncSubjectsList(current: DraftSubjectItem[], targetCount: number): DraftSubjectItem[] {
  const bounded = Math.max(1, Math.min(15, targetCount));
  if (current.length === bounded) return current;
  if (current.length > bounded) {
    return current.slice(0, bounded);
  }
  const next = [...current];
  while (next.length < bounded) {
    next.push(makeBlankSubject(next.length));
  }
  return next;
}

export function GuidedTimetableFlow({
  mode,
  workingDays,
  initialDraft = null,
  submitting = false,
  onBackToProfile,
  onSaveDraft,
  onDoItLater,
  onComplete,
}: GuidedTimetableFlowProps) {
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const dirtyRef = useRef(false);

  const [stage, setStage] = useState<GuidedSetupStage>(initialDraft?.stage ?? 'count');
  const [subjectCount, setSubjectCount] = useState<number>(
    initialDraft?.subjectCount ?? 5
  );
  const [subjects, setSubjects] = useState<DraftSubjectItem[]>(() => {
    if (initialDraft?.subjects && initialDraft.subjects.length > 0) {
      return initialDraft.subjects;
    }
    return [makeBlankSubject(0)];
  });
  const [slots, setSlots] = useState<DraftSlotItem[]>(() => initialDraft?.slots ?? []);
  const [holidayDays, setHolidayDays] = useState<DayOfWeek[]>(() =>
    initialDraft?.holidayDays ? initialDraft.holidayDays : defaultHolidayDays(workingDays)
  );
  const [completedDays, setCompletedDays] = useState<DayOfWeek[]>(
    () => initialDraft?.completedDays ?? []
  );
  const [activeDayIndex, setActiveDayIndex] = useState<number>(
    initialDraft?.activeDayIndex ?? 0
  );

  const [bulkSubjectInput, setBulkSubjectInput] = useState('');
  const [expandedDetailsIds, setExpandedDetailsIds] = useState<string[]>(() =>
    initialDraft?.subjects?.[0]?.tempId ? [initialDraft.subjects[0].tempId] : ['sub_1']
  );
  const [importOpen, setImportOpen] = useState(false);
  const [laterBusy, setLaterBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!initialDraft || dirtyRef.current) return;
    setStage(initialDraft.stage);
    setSubjectCount(initialDraft.subjectCount);
    if (initialDraft.subjects.length > 0) {
      setSubjects(initialDraft.subjects);
      setExpandedDetailsIds([initialDraft.subjects[0].tempId]);
    }
    setSlots(initialDraft.slots);
    setHolidayDays(initialDraft.holidayDays);
    setCompletedDays(initialDraft.completedDays);
    setActiveDayIndex(initialDraft.activeDayIndex);
  }, [initialDraft]);

  useEffect(() => {
    if (error && typeof errorBannerRef.current?.scrollIntoView === 'function') {
      errorBannerRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [error]);

  const markDirty = () => {
    dirtyRef.current = true;
  };

  function buildDraftSnapshot(overrides: Partial<SetupDraftData> = {}): SetupDraftData {
    return {
      stage,
      subjectCount,
      activeDayIndex,
      completedDays,
      holidayDays,
      subjects,
      slots,
      updatedAt: new Date().toISOString(),
      ...overrides,
    };
  }

  function persistDraftSilently(overrides: Partial<SetupDraftData> = {}) {
    if (!onSaveDraft) return;
    void Promise.resolve(onSaveDraft(buildDraftSnapshot(overrides))).catch(() => {});
  }

  function getSlotsForDay(day: DayOfWeek, slotList: DraftSlotItem[] = slots): DraftSlotItem[] {
    return slotList
      .filter((s) => s.dayOfWeek === day)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  function isDayReady(
    day: DayOfWeek,
    slotList: DraftSlotItem[] = slots,
    holidays: DayOfWeek[] = holidayDays
  ): boolean {
    if (holidays.includes(day)) return true;
    const rows = getSlotsForDay(day, slotList);
    if (rows.length === 0) return false;
    return rows.every(
      (slot) =>
        validateTimetableSlotInput({
          subjectId: slot.subjectTempId,
          dayOfWeek: slot.dayOfWeek,
          startTime: slot.startTime,
          endTime: slot.endTime,
          room: slot.room,
          faculty: slot.faculty,
          active: true,
        }).ok
    );
  }

  const currentDayOption = DAY_OPTIONS[activeDayIndex] ?? DAY_OPTIONS[0];
  const currentDay = currentDayOption.value;
  const isCurrentHoliday = holidayDays.includes(currentDay);
  const currentDaySlots = getSlotsForDay(currentDay);

  let maxUnlockedIndex = 0;
  for (let i = 0; i < DAY_OPTIONS.length - 1; i += 1) {
    const dayVal = DAY_OPTIONS[i].value;
    if (completedDays.includes(dayVal) && isDayReady(dayVal)) {
      maxUnlockedIndex = i + 1;
    } else {
      break;
    }
  }

  function handleContinueFromCount() {
    const cleanCount = Math.max(1, Math.min(15, Math.floor(Number(subjectCount) || 1)));
    markDirty();
    const synced = syncSubjectsList(subjects, cleanCount);
    setSubjectCount(cleanCount);
    setSubjects(synced);
    setExpandedDetailsIds((prev) =>
      prev.length > 0 ? prev : synced[0] ? [synced[0].tempId] : []
    );
    setError(null);
    setStage('subjects');
    persistDraftSilently({
      stage: 'subjects',
      subjectCount: cleanCount,
      subjects: synced,
    });
  }

  function addSubjectRow() {
    markDirty();
    const nextColor = SUBJECT_COLORS[subjects.length % SUBJECT_COLORS.length];
    const nextList = [
      ...subjects,
      {
        tempId: makeTempId('sub'),
        name: '',
        code: '',
        faculty: '',
        color: nextColor,
        initialAttended: '0',
        initialTotal: '0',
      },
    ];
    setSubjects(nextList);
    setSubjectCount(nextList.length);
  }

  function removeSubjectRow(tempId: string) {
    if (subjects.length <= 1) return;
    markDirty();
    const nextList = subjects.filter((s) => s.tempId !== tempId);
    setSubjects(nextList);
    setSubjectCount(nextList.length);
    setSlots((prev) => prev.filter((slot) => slot.subjectTempId !== tempId));
  }

  function addPresetOrNamedSubject(name: string, code = '') {
    const trimmed = name.trim();
    if (!trimmed) return;
    markDirty();
    setSubjects((prev) => {
      const exists = prev.some((s) => s.name.trim().toLowerCase() === trimmed.toLowerCase());
      if (exists) return prev;
      const blankIdx = prev.findIndex((s) => !s.name.trim() && !s.code.trim());
      if (blankIdx >= 0) {
        return prev.map((item, idx) =>
          idx === blankIdx ? { ...item, name: trimmed, code } : item
        );
      }
      const nextList = [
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
      setSubjectCount(nextList.length);
      return nextList;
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

  function validateSubjectsList(): boolean {
    if (subjects.length === 0) {
      setError('Add at least one subject to build your timetable.');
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

  function handleContinueFromSubjects() {
    if (!validateSubjectsList()) return;
    markDirty();
    const validIds = new Set(subjects.map((s) => s.tempId));
    const fallbackSubId = subjects[0]?.tempId ?? '';
    let nextSlots = slots.map((slot) =>
      validIds.has(slot.subjectTempId) ? slot : { ...slot, subjectTempId: fallbackSubId }
    );
    const firstDay = DAY_OPTIONS[0].value;
    if (!holidayDays.includes(firstDay) && getSlotsForDay(firstDay, nextSlots).length === 0) {
      nextSlots = [...nextSlots, makeDefaultSlot(firstDay, fallbackSubId, 0)];
    }
    setSlots(nextSlots);
    setStage('day');
    setActiveDayIndex(0);
    persistDraftSilently({
      stage: 'day',
      activeDayIndex: 0,
      slots: nextSlots,
    });
  }

  function toggleHolidayForCurrentDay() {
    markDirty();
    setError(null);
    if (isCurrentHoliday) {
      const nextHolidays = holidayDays.filter((d) => d !== currentDay);
      setHolidayDays(nextHolidays);
      let nextSlots = slots;
      if (getSlotsForDay(currentDay, nextSlots).length === 0 && subjects[0]) {
        nextSlots = [...nextSlots, makeDefaultSlot(currentDay, subjects[0].tempId, 0)];
        setSlots(nextSlots);
      }
      persistDraftSilently({ holidayDays: nextHolidays, slots: nextSlots });
    } else {
      const nextHolidays = Array.from(new Set([...holidayDays, currentDay]));
      setHolidayDays(nextHolidays);
      persistDraftSilently({ holidayDays: nextHolidays });
    }
  }

  function addSlotForCurrentDay() {
    markDirty();
    setError(null);
    const fallbackSubject = subjects[0];
    if (!fallbackSubject) return;
    const dayRows = getSlotsForDay(currentDay);
    const nextSlots = [
      ...slots,
      {
        ...makeDefaultSlot(currentDay, fallbackSubject.tempId, dayRows.length),
        faculty: fallbackSubject.faculty ?? '',
      },
    ];
    setSlots(nextSlots);
  }

  function copyFromDay(sourceDay: DayOfWeek) {
    const sourceRows = getSlotsForDay(sourceDay);
    if (sourceRows.length === 0) return;
    markDirty();
    setError(null);
    const copied = sourceRows.map((src) => ({
      ...src,
      tempId: makeTempId('slot'),
      dayOfWeek: currentDay,
    }));
    const nextSlots = [...slots.filter((s) => s.dayOfWeek !== currentDay), ...copied];
    setSlots(nextSlots);
    if (isCurrentHoliday) {
      setHolidayDays((prev) => prev.filter((d) => d !== currentDay));
    }
  }

  function validateCurrentDay(): boolean {
    if (isCurrentHoliday) {
      setError(null);
      return true;
    }
    const dayRows = getSlotsForDay(currentDay);
    if (dayRows.length === 0) {
      setError(
        `Add at least 1 class for ${currentDayOption.label} or turn on the Holiday option above before continuing.`
      );
      return false;
    }
    for (let i = 0; i < dayRows.length; i += 1) {
      const slot = dayRows[i];
      const check = validateTimetableSlotInput({
        subjectId: slot.subjectTempId,
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        room: slot.room,
        faculty: slot.faculty,
        active: true,
      });
      if (!check.ok) {
        const firstErr = Object.values(check.errors)[0] ?? `Check class #${i + 1}`;
        setError(`${currentDayOption.label} class #${i + 1}: ${firstErr}`);
        return false;
      }
    }
    setError(null);
    return true;
  }

  function handleNextDay() {
    if (!validateCurrentDay()) return;
    markDirty();
    const nextCompleted = Array.from(new Set([...completedDays, currentDay]));
    setCompletedDays(nextCompleted);

    const nextIdx = Math.min(DAY_OPTIONS.length - 1, activeDayIndex + 1);
    const nextDay = DAY_OPTIONS[nextIdx].value;
    let nextSlots = slots;
    if (
      !holidayDays.includes(nextDay) &&
      getSlotsForDay(nextDay, nextSlots).length === 0 &&
      subjects[0]
    ) {
      nextSlots = [...nextSlots, makeDefaultSlot(nextDay, subjects[0].tempId, 0)];
      setSlots(nextSlots);
    }
    setActiveDayIndex(nextIdx);
    persistDraftSilently({
      stage: 'day',
      activeDayIndex: nextIdx,
      completedDays: nextCompleted,
      slots: nextSlots,
    });
  }

  async function handleFinishTimetable() {
    if (!validateSubjectsList()) {
      setStage('subjects');
      return;
    }
    if (!validateCurrentDay()) return;

    const allCompleted = Array.from(new Set([...completedDays, currentDay]));
    for (let i = 0; i < DAY_OPTIONS.length; i += 1) {
      const d = DAY_OPTIONS[i].value;
      if (!isDayReady(d)) {
        setActiveDayIndex(i);
        setError(`Please complete ${DAY_OPTIONS[i].label} or mark it as a Holiday first.`);
        return;
      }
    }

    const finalWorkingDays = DAY_OPTIONS.map((d) => d.value).filter(
      (d) => !holidayDays.includes(d)
    );
    if (finalWorkingDays.length === 0) {
      setError('Keep at least 1 class day (all 7 days cannot be marked as Holiday).');
      return;
    }

    const slotDraftsBySubject = new Map<string, OnboardingSubjectDraft['slots']>();
    for (const sub of subjects) {
      slotDraftsBySubject.set(sub.tempId, []);
    }

    for (const slot of slots) {
      if (holidayDays.includes(slot.dayOfWeek)) continue;
      const check = validateTimetableSlotInput({
        subjectId: slot.subjectTempId,
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        room: slot.room,
        faculty: slot.faculty,
        active: true,
      });
      if (!check.ok || !check.data) continue;
      const bucket = slotDraftsBySubject.get(slot.subjectTempId);
      if (bucket) {
        bucket.push({
          dayOfWeek: check.data.dayOfWeek,
          startTime: check.data.startTime,
          endTime: check.data.endTime,
          ...(check.data.room ? { room: check.data.room } : {}),
          ...(check.data.faculty ? { faculty: check.data.faculty } : {}),
          active: true,
        });
      }
    }

    const payloadSubjects: OnboardingSubjectDraft[] = subjects.map((sub) => ({
      name: sub.name.trim(),
      code: sub.code.trim(),
      ...(sub.faculty.trim() ? { faculty: sub.faculty.trim() } : {}),
      color: sub.color,
      initialAttended: Number(sub.initialAttended || 0),
      initialTotal: Number(sub.initialTotal || 0),
      slots: slotDraftsBySubject.get(sub.tempId) ?? [],
    }));

    setCompletedDays(allCompleted);
    setError(null);
    await onComplete({
      subjects: payloadSubjects,
      workingDays: finalWorkingDays,
    });
  }

  async function handleDoItLaterClick() {
    if (!onDoItLater) return;
    setError(null);
    setLaterBusy(true);
    try {
      await onDoItLater(buildDraftSnapshot());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save progress right now.');
    } finally {
      setLaterBusy(false);
    }
  }

  async function handleAiTimetableImport(selection: ImportedTimetableSelection) {
    markDirty();
    const existingNonEmpty = subjects.filter((s) => s.name.trim().length > 0);
    const nextSubjects = [...existingNonEmpty];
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

    const validSubIds = new Set(nextSubjects.map((s) => s.tempId));
    const nextSlots = slots.filter((s) => validSubIds.has(s.subjectTempId));
    const seen = new Set(
      nextSlots.map((s) => `${s.dayOfWeek}|${s.startTime}|${s.endTime}|${s.subjectTempId}`)
    );

    const importedDaysWithSlots = new Set<DayOfWeek>();
    for (const impSlot of selection.slots) {
      const subjectTempId = idByName.get(impSlot.subjectName.trim().toLowerCase());
      if (!subjectTempId) continue;
      importedDaysWithSlots.add(impSlot.dayOfWeek);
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

    const nextHolidays: DayOfWeek[] =
      importedDaysWithSlots.size > 0
        ? DAY_OPTIONS.map((d) => d.value).filter((d) => !importedDaysWithSlots.has(d))
        : holidayDays;

    const allDaysCompleted: DayOfWeek[] =
      importedDaysWithSlots.size > 0 ? DAY_OPTIONS.map((d) => d.value) : completedDays;

    if (nextSubjects.length > 0) {
      setSubjects(nextSubjects);
      setSubjectCount(nextSubjects.length);
      setExpandedDetailsIds([nextSubjects[0].tempId]);
    }
    setSlots(nextSlots);
    setHolidayDays(nextHolidays);
    setCompletedDays(allDaysCompleted);
    const firstSlotDayIdx =
      nextSlots.length > 0
        ? Math.max(
            0,
            DAY_OPTIONS.findIndex((d) => d.value === nextSlots[0].dayOfWeek)
          )
        : 0;
    setActiveDayIndex(firstSlotDayIdx);
    setError(null);
    setStage('day');
    persistDraftSilently({
      stage: 'day',
      subjectCount: nextSubjects.length || subjectCount,
      subjects: nextSubjects,
      slots: nextSlots,
      holidayDays: nextHolidays,
      completedDays: allDaysCompleted,
      activeDayIndex: firstSlotDayIdx,
    });
  }

  const completedClassDays = DAY_OPTIONS.filter(
    (d, i) =>
      i < activeDayIndex &&
      !holidayDays.includes(d.value) &&
      getSlotsForDay(d.value).length > 0
  );
  const latestCopySource =
    completedClassDays.length > 0
      ? completedClassDays[completedClassDays.length - 1]
      : null;

  return (
    <div className="space-y-5">
      {/* Unified Sub-Step Progress Header matching Onboarding aesthetics */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          {(
            [
              { id: 'count', num: 1, label: 'Subject Count' },
              { id: 'subjects', num: 2, label: 'Subject Names' },
              { id: 'day', num: 3, label: 'Day-by-Day Timetable' },
            ] as const
          ).map((item) => {
            const active = stage === item.id;
            const passed =
              (item.id === 'count' && stage !== 'count') ||
              (item.id === 'subjects' && stage === 'day');
            return (
              <span
                key={item.id}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 transition ${
                  active
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : passed
                      ? 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                <span>{passed ? '✓' : item.num}</span>
                <span>{item.label}</span>
              </span>
            );
          })}
        </div>

        {onDoItLater ? (
          <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
            Auto-saved as you go
          </span>
        ) : null}
      </div>

      {error ? (
        <div
          ref={errorBannerRef}
          role="alert"
          className="rounded-2xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-4 py-3 text-xs font-bold text-[var(--primary)]"
        >
          {error}
        </div>
      ) : null}

      {/* STAGE 1: Subject Count */}
      {stage === 'count' ? (
        <div className="animate-fade-slide space-y-5">
          <div>
            <h2 className="font-display text-xl font-extrabold text-[var(--text-primary)]">
              How many subjects do you have?
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Select the total number of subjects for this semester, then name each one in the next tab.
            </p>
          </div>

          <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
            {SUBJECT_COUNT_PRESETS.map((num) => {
              const active = subjectCount === num;
              return (
                <button
                  key={num}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    markDirty();
                    setSubjectCount(num);
                    setError(null);
                  }}
                  className={`font-display flex min-h-[48px] items-center justify-center rounded-2xl border text-base font-extrabold transition ${
                    active
                      ? 'border-[var(--primary)] bg-[var(--primary)] text-white shadow-sm'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--primary-border)]'
                  }`}
                >
                  {num}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 p-4">
            <label
              htmlFor="guided-subject-count"
              className="text-xs font-bold text-[var(--text-primary)]"
            >
              Or enter exact subject count (1–15)
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Decrease subject count"
                onClick={() => {
                  markDirty();
                  setSubjectCount((c) => Math.max(1, c - 1));
                }}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-base font-bold text-[var(--text-primary)]"
              >
                −
              </button>
              <input
                id="guided-subject-count"
                type="number"
                min={1}
                max={15}
                value={subjectCount}
                onChange={(e) => {
                  markDirty();
                  const val = Math.floor(Number(e.target.value));
                  if (Number.isFinite(val)) {
                    setSubjectCount(Math.max(1, Math.min(15, val)));
                  }
                }}
                className="attendx-input tabular-nums w-16 rounded-xl px-2 py-2 text-center text-sm font-extrabold"
              />
              <button
                type="button"
                aria-label="Increase subject count"
                onClick={() => {
                  markDirty();
                  setSubjectCount((c) => Math.min(15, c + 1));
                }}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-base font-bold text-[var(--text-primary)]"
              >
                +
              </button>
            </div>
          </div>

          {/* AI Photo Upload Banner */}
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
                  AI reads your schedule and fills subjects &amp; weekly slots automatically.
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
        </div>
      ) : null}

      {/* STAGE 2: Subject Names for N Subjects */}
      {stage === 'subjects' ? (
        <div className="animate-fade-slide space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
                Your Semester Subjects ({subjects.length})
              </h2>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Fill in all {subjects.length} subject name{subjects.length === 1 ? '' : 's'} below or tap quick presets.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addSubjectRow}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--primary-soft)] px-4 py-2 text-xs font-bold text-[var(--primary)] hover:opacity-90"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add Subject</span>
              </button>
            </div>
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

          <div className="space-y-3.5">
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
                  <div className="sm:col-span-5">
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
                      onChange={(e) => {
                        markDirty();
                        setSubjects((prev) =>
                          prev.map((item) =>
                            item.tempId === sub.tempId
                              ? { ...item, name: e.target.value }
                              : item
                          )
                        );
                      }}
                      className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="flex items-end sm:col-span-7">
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
                          onChange={(e) => {
                            markDirty();
                            setSubjects((prev) =>
                              prev.map((item) =>
                                item.tempId === sub.tempId
                                  ? { ...item, code: e.target.value }
                                  : item
                              )
                            );
                          }}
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
                          onChange={(e) => {
                            markDirty();
                            setSubjects((prev) =>
                              prev.map((item) =>
                                item.tempId === sub.tempId
                                  ? { ...item, faculty: e.target.value }
                                  : item
                              )
                            );
                          }}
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
                            onChange={(e) => {
                              markDirty();
                              setSubjects((prev) =>
                                prev.map((item) =>
                                  item.tempId === sub.tempId
                                    ? { ...item, initialAttended: e.target.value }
                                    : item
                                )
                              );
                            }}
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
                            onChange={(e) => {
                              markDirty();
                              setSubjects((prev) =>
                                prev.map((item) =>
                                  item.tempId === sub.tempId
                                    ? { ...item, initialTotal: e.target.value }
                                    : item
                                )
                              );
                            }}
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
                              onClick={() => {
                                markDirty();
                                setSubjects((prev) =>
                                  prev.map((item) =>
                                    item.tempId === sub.tempId
                                      ? { ...item, color: hex }
                                      : item
                                  )
                                );
                              }}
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

      {/* STAGE 3: Day-by-Day Locked Tabs with Holiday Option */}
      {stage === 'day' ? (
        <div className="animate-fade-slide space-y-5">
          {/* 7-Day Stepper Row (strict unlock progression) */}
          <div
            data-testid="guided-day-stepper"
            className="grid grid-cols-7 gap-1 sm:flex sm:flex-wrap sm:gap-1.5"
          >
            {DAY_OPTIONS.map((d, idx) => {
              const active = idx === activeDayIndex;
              const locked = idx > maxUnlockedIndex;
              const isHoliday = holidayDays.includes(d.value);
              const done = completedDays.includes(d.value) && isDayReady(d.value);

              return (
                <button
                  key={d.value}
                  type="button"
                  disabled={locked}
                  aria-disabled={locked}
                  aria-current={active ? 'step' : undefined}
                  aria-label={`${d.label}${
                    isHoliday ? ' (Holiday)' : done ? ' (Done)' : locked ? ' (Locked)' : ''
                  }`}
                  onClick={() => {
                    if (locked) return;
                    setError(null);
                    setActiveDayIndex(idx);
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-full px-1 py-2 text-[11px] font-bold transition sm:px-3.5 sm:text-xs ${
                    active
                      ? 'bg-[var(--primary)] text-white shadow-xs'
                      : locked
                        ? 'cursor-not-allowed border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 text-[var(--text-secondary)] opacity-50'
                        : done
                          ? isHoliday
                            ? 'bg-[var(--bg-gold-tint)] text-[var(--accent-gold)] ring-1 ring-[var(--accent-gold-border)]'
                            : 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                  }`}
                >
                  {locked ? (
                    <Lock className="hidden h-3 w-3 sm:inline" aria-hidden="true" />
                  ) : done ? (
                    isHoliday ? (
                      <Umbrella className="hidden h-3 w-3 sm:inline" aria-hidden="true" />
                    ) : (
                      <Check className="hidden h-3 w-3 sm:inline" aria-hidden="true" />
                    )
                  ) : null}
                  <span>{d.short}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                {currentDayOption.label} Schedule
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Day {activeDayIndex + 1} of 7 · Fill {currentDayOption.label}&apos;s classes or mark as Holiday to unlock the next day.
              </p>
            </div>
          </div>

          {/* Holiday Toggle Option */}
          <button
            type="button"
            role="switch"
            aria-checked={isCurrentHoliday}
            onClick={toggleHolidayForCurrentDay}
            className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left transition ${
              isCurrentHoliday
                ? 'border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/65 hover:border-[var(--primary-border)]'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  isCurrentHoliday
                    ? 'bg-[var(--accent-gold)] text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                <Umbrella className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-extrabold text-[var(--text-primary)]">
                  Holiday — No classes on {currentDayOption.label}
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {isCurrentHoliday
                    ? `${currentDayOption.label} is marked as a holiday. Tap to switch back and add classes.`
                    : `Turn this on if you have no classes on ${currentDayOption.label}.`}
                </p>
              </div>
            </div>
            <span
              className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-extrabold ${
                isCurrentHoliday
                  ? 'bg-[var(--accent-gold)] text-white'
                  : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
              }`}
            >
              {isCurrentHoliday ? 'Holiday ON' : 'Class Day'}
            </span>
          </button>

          {isCurrentHoliday ? (
            <div className="rounded-2xl border border-dashed border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)]/55 p-6 text-center">
              <p className="text-sm font-bold text-[var(--text-primary)]">
                No classes scheduled on {currentDayOption.label}
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                {activeDayIndex < 6
                  ? `You can continue straight to ${DAY_OPTIONS[activeDayIndex + 1].label} below.`
                  : 'All 7 days are complete — tap Save below to finish setup.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={addSlotForCurrentDay}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--primary-soft)] px-3.5 py-2 text-xs font-bold text-[var(--primary)]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Add Class Slot</span>
                  </button>
                  {latestCopySource ? (
                    <button
                      type="button"
                      onClick={() => copyFromDay(latestCopySource.value)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy {latestCopySource.short} Classes</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-gold-border)] bg-[var(--bg-gold-tint)] px-3.5 py-2 text-xs font-bold text-[var(--accent-gold)]"
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Scan Photo (AI)</span>
                  </button>
                </div>
              </div>

              {currentDaySlots.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)]/50 p-6 text-center">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    No classes added for {currentDayOption.label} yet
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    Add at least 1 class slot or mark {currentDayOption.label} as a Holiday above.
                  </p>
                  <button
                    type="button"
                    onClick={addSlotForCurrentDay}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--primary)] px-4 py-2 text-xs font-bold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Class</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {currentDaySlots.map((slot, index) => (
                    <div
                      key={slot.tempId}
                      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/65 p-4"
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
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
                              onClick={() => {
                                markDirty();
                                setSlots((prev) =>
                                  prev.map((item) =>
                                    item.tempId === slot.tempId
                                      ? { ...item, startTime: preset.start, endTime: preset.end }
                                      : item
                                  )
                                );
                              }}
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
                            onClick={() => {
                              markDirty();
                              setSlots((prev) => prev.filter((s) => s.tempId !== slot.tempId));
                            }}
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
                            onChange={(e) => {
                              markDirty();
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, subjectTempId: e.target.value }
                                    : item
                                )
                              );
                            }}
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
                            onChange={(e) => {
                              markDirty();
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, startTime: e.target.value }
                                    : item
                                )
                              );
                            }}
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
                            onChange={(e) => {
                              markDirty();
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, endTime: e.target.value }
                                    : item
                                )
                              );
                            }}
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
                            onChange={(e) => {
                              markDirty();
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, room: e.target.value }
                                    : item
                                )
                              );
                            }}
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
                            onChange={(e) => {
                              markDirty();
                              setSlots((prev) =>
                                prev.map((item) =>
                                  item.tempId === slot.tempId
                                    ? { ...item, faculty: e.target.value }
                                    : item
                                )
                              );
                            }}
                            className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}

      {/* Primary Step Footer */}
      <div
        className={`flex items-center gap-3 border-t border-[var(--border-subtle)] pt-5 ${
          stage === 'count' && !onBackToProfile ? 'justify-end' : 'justify-between'
        }`}
      >
        {stage !== 'count' || onBackToProfile ? (
          <button
            type="button"
            disabled={submitting || laterBusy}
            onClick={() => {
              setError(null);
              if (stage === 'count') {
                onBackToProfile?.();
              } else if (stage === 'subjects') {
                setStage('count');
              } else if (activeDayIndex === 0) {
                setStage('subjects');
              } else {
                setActiveDayIndex((idx) => Math.max(0, idx - 1));
              }
            }}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2 text-sm font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back</span>
          </button>
        ) : null}

        {stage === 'count' ? (
          <button
            type="button"
            onClick={handleContinueFromCount}
            disabled={submitting || laterBusy}
            className="attendx-pill-cta inline-flex min-h-[46px] items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold sm:px-7"
          >
            <span>Continue</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : stage === 'subjects' ? (
          <button
            type="button"
            onClick={handleContinueFromSubjects}
            disabled={submitting || laterBusy}
            className="attendx-pill-cta inline-flex min-h-[46px] items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold sm:px-7"
          >
            <span>Continue</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : activeDayIndex < DAY_OPTIONS.length - 1 ? (
          <button
            type="button"
            onClick={handleNextDay}
            disabled={submitting || laterBusy}
            className="attendx-pill-cta inline-flex min-h-[46px] items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold sm:px-7"
          >
            <span>Next: {DAY_OPTIONS[activeDayIndex + 1].short}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleFinishTimetable()}
            disabled={submitting || laterBusy}
            className="attendx-pill-cta inline-flex min-h-[46px] items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold disabled:opacity-60 sm:px-7"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>
              {submitting
                ? 'Saving Timetable...'
                : mode === 'onboarding'
                  ? 'Launch AttendX'
                  : 'Save Timetable'}
            </span>
          </button>
        )}
      </div>

      {/* Bottom Do It Later Bar (shown once subject names are completed) */}
      {onDoItLater && (stage === 'day' || mode === 'timetable') ? (
        <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)]/45 px-4 py-3 text-center">
          <button
            type="button"
            onClick={() => void handleDoItLaterClick()}
            disabled={submitting || laterBusy}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--primary-border)] hover:text-[var(--primary)] disabled:opacity-60"
          >
            <span>{laterBusy ? 'Saving Progress...' : 'Do it later'}</span>
          </button>
          <p className="text-[11px] text-[var(--text-secondary)]">
            Saves everything you filled so far. Subjects &amp; schedule show in the app once all 7 days are complete.
          </p>
        </div>
      ) : null}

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
