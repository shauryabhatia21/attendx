import { computeAnalyticsBundle } from '../../lib/analytics';
import {
  classesNeededToReachTarget,
  simulateBunkScenario,
  summarizeOverallAttendance,
  summarizeSubjectAttendance,
} from '../../lib/attendanceMath';
import { simulateLeaveImpact } from '../../lib/leavePlanner';
import {
  addLocalDays,
  computeRemainingCounts,
  countClassesInDayOrWeek,
  estimateTargetReachDate,
  formatLocalDateKey,
  formatTime12h,
  getCurrentAndNextClass,
  getTodaySchedule,
  getWeeklyScheduleByDay,
} from '../../lib/timetable';
import type {
  AttendanceRecord,
  AttendanceStatus,
  DayOfWeek,
  StudentProfile,
  Subject,
  SubjectAttendanceSummary,
  TimetableSlot,
} from '../../types/domain';

export interface RawDatabaseExport {
  exportedAt?: string;
  profile: Record<string, unknown> | null;
  subjects: Array<Record<string, unknown> & { id: string }>;
  timetable: Array<Record<string, unknown> & { id: string }>;
  attendance: Array<Record<string, unknown> & { id: string }>;
}

export interface StudentDatabaseSnapshot {
  profile: StudentProfile | null;
  subjects: Subject[];
  slots: TimetableSlot[];
  logs: AttendanceRecord[];
  source: 'firestore' | 'session';
  fetchedAt: Date;
  counts: {
    subjects: number;
    slots: number;
    logs: number;
  };
}

export interface AssistantMetricChip {
  label: string;
  value: string;
  tone?: 'neutral' | 'safe' | 'warn' | 'risk';
}

export type AssistantAction =
  | {
      type: 'mark_day';
      label: string;
      dateKey: string;
      status: AttendanceStatus;
      items: Array<{
        slot: TimetableSlot;
        subjectName: string;
        currentStatus: AttendanceStatus | null;
      }>;
    }
  | {
      type: 'mark_subject';
      label: string;
      dateKey: string;
      subjectId: string;
      subjectName: string;
      status: AttendanceStatus;
      items: Array<{
        slot: TimetableSlot;
        subjectName: string;
        currentStatus: AttendanceStatus | null;
      }>;
    }
  | {
      type: 'add_subject';
      label: string;
      name: string;
      code: string;
    };

export interface AssistantReply {
  text: string;
  metrics: AssistantMetricChip[];
  suggestions: string[];
  matchedSubjectId?: string;
  action?: AssistantAction;
}

const DAY_NAMES: Record<DayOfWeek, string> = {
  0: 'Sunday',
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
};

const DAY_KEYWORD_PATTERNS: ReadonlyArray<{ day: DayOfWeek; re: RegExp }> = [
  { day: 1, re: /\b(mon|monday|somvar)\b/ },
  { day: 2, re: /\b(tue|tues|tuesday|mangalvar)\b/ },
  { day: 3, re: /\b(wed|weds|wednesday|budhvar)\b/ },
  { day: 4, re: /\b(thu|thur|thurs|thursday|guruvar)\b/ },
  { day: 5, re: /\b(fri|friday|shukravar)\b/ },
  { day: 6, re: /\b(sat|saturday|shanivar)\b/ },
  { day: 0, re: /\b(sun|sunday|ravivar)\b/ },
];

const STOP_WORDS = new Set([
  'the',
  'for',
  'and',
  'with',
  'from',
  'what',
  'when',
  'where',
  'which',
  'how',
  'many',
  'much',
  'can',
  'will',
  'miss',
  'bunk',
  'skip',
  'attend',
  'classes',
  'class',
  'attendance',
  'subject',
  'subjects',
  'today',
  'tomorrow',
  'mein',
  'kya',
  'hai',
  'kitna',
  'kitni',
  'kitne',
]);

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asNonNegInt(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function normalizeStatus(val: unknown): AttendanceStatus {
  if (val === 'attended' || val === 'absent' || val === 'cancelled') {
    return val;
  }
  return 'cancelled';
}

function normalizeProfileDoc(raw: Record<string, unknown> | null): StudentProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const workingRaw = Array.isArray(raw.workingDays) ? raw.workingDays : [1, 2, 3, 4, 5];
  const workingDays = workingRaw
    .map((d) => Number(d))
    .filter((d): d is DayOfWeek => Number.isInteger(d) && d >= 0 && d <= 6);

  return {
    uid: asString(raw.uid),
    role: raw.role === 'admin' ? 'admin' : 'student',
    displayName: asString(raw.displayName, 'Student'),
    email: asString(raw.email),
    collegeName: asString(raw.collegeName, 'College'),
    course: asString(raw.course),
    branch: asString(raw.branch),
    semesterLabel: asString(raw.semesterLabel, 'Current Semester'),
    academicSession: asString(raw.academicSession),
    collegeCriteriaPercentage: Number(raw.collegeCriteriaPercentage ?? raw.targetPercentage ?? 75),
    targetPercentage: Number(raw.targetPercentage ?? 75),
    workingDays: workingDays.length > 0 ? workingDays : [1, 2, 3, 4, 5],
    semesterStartDate: asString(raw.semesterStartDate),
    semesterEndDate: asString(raw.semesterEndDate),
    ...(typeof raw.academicYearEndDate === 'string'
      ? { academicYearEndDate: raw.academicYearEndDate }
      : {}),
    ...(typeof raw.avatarColor === 'string' ? { avatarColor: raw.avatarColor } : {}),
    onboardingCompleted: Boolean(raw.onboardingCompleted ?? true),
  };
}

function normalizeSubjects(
  rawList: Array<Record<string, unknown> & { id: string }>
): Subject[] {
  return rawList.map((raw) => {
    const initialAttended = asNonNegInt(raw.initialAttended, 0);
    const initialTotal = Math.max(initialAttended, asNonNegInt(raw.initialTotal, initialAttended));
    const loggedAttended = asNonNegInt(raw.loggedAttended, 0);
    const loggedTotal = Math.max(loggedAttended, asNonNegInt(raw.loggedTotal, loggedAttended));
    return {
      id: raw.id,
      name: asString(raw.name, 'Subject'),
      code: asString(raw.code),
      color: asString(raw.color, '#D7193F'),
      ...(typeof raw.faculty === 'string' && raw.faculty.trim()
        ? { faculty: raw.faculty.trim() }
        : {}),
      initialAttended,
      initialTotal,
      loggedAttended,
      loggedTotal,
    };
  });
}

function normalizeSlots(
  rawList: Array<Record<string, unknown> & { id: string }>
): TimetableSlot[] {
  return rawList
    .map((raw) => {
      const dowNum = Number(raw.dayOfWeek);
      const dayOfWeek: DayOfWeek =
        Number.isInteger(dowNum) && dowNum >= 0 && dowNum <= 6
          ? (dowNum as DayOfWeek)
          : 1;
      return {
        id: raw.id,
        subjectId: asString(raw.subjectId),
        dayOfWeek,
        startTime: asString(raw.startTime, '09:00'),
        endTime: asString(raw.endTime, '10:00'),
        ...(typeof raw.room === 'string' && raw.room.trim()
          ? { room: raw.room.trim() }
          : {}),
        ...(typeof raw.faculty === 'string' && raw.faculty.trim()
          ? { faculty: raw.faculty.trim() }
          : {}),
        active: raw.active === undefined ? true : Boolean(raw.active),
      };
    })
    .filter((s) => Boolean(s.subjectId));
}

function normalizeLogs(
  rawList: Array<Record<string, unknown> & { id: string }>
): AttendanceRecord[] {
  return rawList
    .map((raw) => ({
      id: raw.id,
      subjectId: asString(raw.subjectId),
      subjectName: asString(raw.subjectName, 'Class'),
      slotId: asString(raw.slotId),
      date: asString(raw.date),
      startTime: asString(raw.startTime, '09:00'),
      endTime: asString(raw.endTime, '10:00'),
      ...(typeof raw.room === 'string' && raw.room.trim()
        ? { room: raw.room.trim() }
        : {}),
      ...(typeof raw.faculty === 'string' && raw.faculty.trim()
        ? { faculty: raw.faculty.trim() }
        : {}),
      status: normalizeStatus(raw.status),
    }))
    .filter((l) => Boolean(l.subjectId) && /^\d{4}-\d{2}-\d{2}$/.test(l.date))
    .sort((a, b) =>
      b.date === a.date ? b.startTime.localeCompare(a.startTime) : b.date.localeCompare(a.date)
    );
}

/**
 * Queries all student collections from Firestore via `fetchDatabase(uid)` and falls back
 * cleanly to synced session state if offline or unavailable.
 */
export async function fetchStudentDatabaseSnapshot(params: {
  uid: string;
  fetchDatabase: (uid: string) => Promise<RawDatabaseExport>;
  fallback: {
    profile: StudentProfile | null;
    subjects: Subject[];
    slots: TimetableSlot[];
    logs: AttendanceRecord[];
  };
  now?: Date;
}): Promise<StudentDatabaseSnapshot> {
  const now = params.now ?? new Date();
  if (params.uid) {
    try {
      const exported = await params.fetchDatabase(params.uid);
      const profile = normalizeProfileDoc(exported.profile) ?? params.fallback.profile;
      const subjects = normalizeSubjects(exported.subjects);
      const slots = normalizeSlots(exported.timetable);
      const logs = normalizeLogs(exported.attendance);
      return {
        profile,
        subjects: subjects.length > 0 || !params.fallback.subjects.length ? subjects : params.fallback.subjects,
        slots: slots.length > 0 || !params.fallback.slots.length ? slots : params.fallback.slots,
        logs: logs.length > 0 || !params.fallback.logs.length ? logs : params.fallback.logs,
        source: 'firestore',
        fetchedAt: now,
        counts: {
          subjects: subjects.length,
          slots: slots.length,
          logs: logs.length,
        },
      };
    } catch {
      // Fall back to already-subscribed real-time session snapshot
    }
  }

  return {
    profile: params.fallback.profile,
    subjects: params.fallback.subjects,
    slots: params.fallback.slots,
    logs: params.fallback.logs,
    source: 'session',
    fetchedAt: now,
    counts: {
      subjects: params.fallback.subjects.length,
      slots: params.fallback.slots.length,
      logs: params.fallback.logs.length,
    },
  };
}

function fmtPct(pct: number | null): string {
  return pct === null ? '—' : `${pct.toFixed(1)}%`;
}

function cleanText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9%\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildAcronym(name: string): string {
  const words = cleanText(name)
    .split(' ')
    .filter((w) => w.length > 0 && w !== 'and' && w !== 'of' && w !== 'in');
  if (words.length < 2) return '';
  return words.map((w) => w[0]).join('');
}

function resolveMentionedSubject(
  query: string,
  subjects: Subject[],
  lastSubjectId?: string
): Subject | null {
  if (subjects.length === 0) return null;
  const qWords = new Set(query.split(' ').filter(Boolean));

  let best: { subject: Subject; score: number } | null = null;
  for (const sub of subjects) {
    const subName = cleanText(sub.name);
    const subCode = cleanText(sub.code);
    const acronym = buildAcronym(sub.name);
    let score = 0;

    if (subName && query.includes(subName)) {
      score += 100 + subName.length;
    }
    if (subCode && (qWords.has(subCode) || (subCode.length >= 3 && query.includes(subCode)))) {
      score += 90;
    }
    if (acronym && acronym.length >= 2 && qWords.has(acronym)) {
      score += 75;
    }

    const tokens = subName.split(' ').filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
    for (const tok of tokens) {
      if (qWords.has(tok)) {
        score += 35 + tok.length;
      } else if (tok.length >= 4 && query.includes(tok)) {
        score += 20;
      }
    }

    if (score > 0 && (!best || score > best.score)) {
      best = { subject: sub, score };
    }
  }

  if (best) return best.subject;

  if (
    lastSubjectId &&
    /\b(it|its|that|this|uska|uski|uske|usme|iska|iske|isme)\b/.test(query)
  ) {
    return subjects.find((s) => s.id === lastSubjectId) ?? null;
  }

  return null;
}

function extractCustomPercentage(query: string): number | null {
  const match = /\b(\d{1,3}(?:\.\d+)?)\s*%|\b(?:reach|target|goal|get|for|to)\s+(\d{1,3})\b/.exec(
    query
  );
  if (!match) return null;
  const raw = Number(match[1] ?? match[2]);
  if (!Number.isFinite(raw) || raw < 1 || raw > 100) return null;
  return raw;
}

function summarizeSubjectLine(item: SubjectAttendanceSummary): string {
  const status =
    item.total === 0
      ? 'No classes conducted yet'
      : item.meetsTarget
        ? `${item.maxSafeNow === Number.POSITIVE_INFINITY ? 'Unlimited' : item.maxSafeNow} safe bunk(s)`
        : item.reachable
          ? `need ${item.classesNeeded} class(es)`
          : '100% unreachable';
  return `• **${item.subject.name}**${item.subject.code ? ` (${item.subject.code})` : ''}: ${fmtPct(item.percentage)} (${item.attended}/${item.total}) — ${status}`;
}

/**
 * Answers student questions accurately using live fetched database records and AttendX's
 * attendance, timetable, leave planner, and analytics engines.
 */
export function answerStudentQuestion(params: {
  question: string;
  snapshot: StudentDatabaseSnapshot;
  now?: Date;
  lastSubjectId?: string;
}): AssistantReply {
  const now = params.now ?? new Date();
  const q = cleanText(params.question);
  const { profile, subjects, slots, logs } = params.snapshot;
  const firstName = profile?.displayName?.trim().split(/\s+/)[0] || 'there';

  if (!profile) {
    return {
      text: `Hi ${firstName}! Your AttendX profile hasn't finished onboarding yet. Complete onboarding first so I can read your subjects, timetable, and attendance records.`,
      metrics: [{ label: 'Status', value: 'Setup pending', tone: 'warn' }],
      suggestions: ['Complete profile setup'],
    };
  }

  const targetPct = profile.targetPercentage;
  const todayKey = formatLocalDateKey(now);
  const todayLogs = logs.filter((l) => l.date === todayKey);
  const validSubjectIds = new Set(subjects.map((s) => s.id));
  const todayLoggedSlotIds = new Set(todayLogs.map((l) => l.slotId));

  const overallRemaining = computeRemainingCounts({
    slots,
    now,
    semesterEndDate: profile.semesterEndDate,
    academicYearEndDate: profile.academicYearEndDate,
    todayLoggedSlotIds,
    validSubjectIds,
    workingDays: profile.workingDays,
  });

  const overall = summarizeOverallAttendance({
    subjects,
    targetPct,
    remainingToday: overallRemaining.remainingToday,
    remainingSemester: overallRemaining.remainingSemester,
    remainingYear: overallRemaining.remainingYear,
  });

  const subjectSummaries = subjects.map((subject) => {
    const rem = computeRemainingCounts({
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
      remainingToday: rem.remainingToday,
      remainingSemester: rem.remainingSemester,
      remainingYear: rem.remainingYear,
    });
  });

  const analytics = computeAnalyticsBundle({
    profile,
    subjects,
    slots,
    logs,
    todayLogs,
    now,
  });

  const classTiming = getCurrentAndNextClass({
    slots,
    subjects,
    now,
    workingDays: profile.workingDays,
  });

  const matchedSubject = resolveMentionedSubject(q, subjects, params.lastSubjectId);
  const matchedSummary = matchedSubject
    ? subjectSummaries.find((s) => s.subject.id === matchedSubject.id) ?? null
    : null;
  const rememberedId = matchedSubject?.id ?? params.lastSubjectId;

  const baseOverallChips: AssistantMetricChip[] = [
    {
      label: 'Overall',
      value: fmtPct(overall.percentage),
      tone: overall.total === 0 ? 'neutral' : overall.meetsTarget ? 'safe' : 'risk',
    },
    { label: 'Conducted', value: `${overall.attended}/${overall.total}`, tone: 'neutral' },
    {
      label: overall.meetsTarget ? 'Safe Bunks' : 'Need',
      value: overall.meetsTarget
        ? overall.maxSafeNow === Number.POSITIVE_INFINITY
          ? 'All'
          : `${overall.maxSafeNow}`
        : overall.reachable
          ? `${overall.classesNeeded} cls`
          : '—',
      tone: overall.meetsTarget ? 'safe' : 'warn',
    },
  ];

  // 0. Actionable 1-Tap Commands (Mark today's attendance / Holiday / Add Subject)
  const addSubjectMatch =
    /^(?:please\s+)?add\s+(?:a\s+)?(?:new\s+)?subject\s+(?:called\s+|named\s+)?([a-z0-9 &+-]{2,60}?)(?:\s*[[(]([a-z0-9-]+)[\])])?[.!?]?$/i.exec(
      params.question.trim()
    );
  if (addSubjectMatch) {
    const newName = addSubjectMatch[1].trim();
    const newCode = (addSubjectMatch[2] ?? '').trim().toUpperCase();
    const already = subjects.find(
      (s) => s.name.trim().toLowerCase() === newName.toLowerCase()
    );
    if (already) {
      return {
        text: `**${already.name}** is already in your subjects list!`,
        metrics: [{ label: 'Subject', value: already.name, tone: 'safe' }],
        suggestions: [`Attendance in ${already.name}?`, 'Show all subjects'],
        matchedSubjectId: already.id,
      };
    }
    return {
      text: `Ready to add **${newName}**${newCode ? ` (${newCode})` : ''} to your subjects. Tap to confirm!`,
      metrics: [{ label: 'New Subject', value: newName, tone: 'neutral' }],
      suggestions: ['Show all subjects', "Today's timetable"],
      action: {
        type: 'add_subject',
        label: `Confirm: Add "${newName}"`,
        name: newName,
        code: newCode,
      },
    };
  }

  const isActionPrompt =
    /\b(mark|set|karo|krdo|kr do|laga do|lagado)\b/.test(q) &&
    !/\b(what if|suppose|how|when|which|show|kya hoga|agar|kitn[aei])\b/.test(q);
  if (isActionPrompt) {
    const wantsPresent = /\b(present|attended|attend|p)\b/.test(q);
    const wantsAbsent = /\b(absent|missed|bunk|skip)\b/.test(q);
    const wantsCancel = /\b(cancel|cancelled|holiday|chutti|off)\b/.test(q);
    const targetStatus: AttendanceStatus | null = wantsPresent
      ? 'attended'
      : wantsAbsent
        ? 'absent'
        : wantsCancel
          ? 'cancelled'
          : null;

    if (targetStatus) {
      const targetDate = /\byesterday\b/.test(q) ? addLocalDays(now, -1) : now;
      const dateKey = formatLocalDateKey(targetDate);
      const dayTitle = /\byesterday\b/.test(q) ? 'Yesterday' : 'Today';
      const dateLogs = logs.filter((l) => l.date === dateKey);
      const daySchedule = getTodaySchedule(slots, subjects, dateLogs, targetDate);

      if (matchedSubject) {
        const subjectSlots = daySchedule.filter((item) => item.subject.id === matchedSubject.id);
        if (subjectSlots.length === 0) {
          return {
            text: `No **${matchedSubject.name}** class is scheduled for ${dayTitle.toLowerCase()} (${dateKey}).`,
            metrics: [{ label: matchedSubject.name, value: '0 slots', tone: 'neutral' }],
            suggestions: ["Show today's timetable", 'Mark all classes present today'],
            matchedSubjectId: matchedSubject.id,
          };
        }
        const statusWord =
          targetStatus === 'attended'
            ? 'Present'
            : targetStatus === 'absent'
              ? 'Absent'
              : 'Cancelled';
        return {
          text: `Ready to mark **${subjectSlots.length}** **${matchedSubject.name}** class(es) for **${dayTitle.toLowerCase()}** (${dateKey}) as **${statusWord}**. Tap to confirm:`,
          metrics: [
            { label: matchedSubject.name, value: statusWord, tone: targetStatus === 'attended' ? 'safe' : 'warn' },
            { label: 'Slots', value: `${subjectSlots.length}`, tone: 'neutral' },
          ],
          suggestions: ['Overall attendance status', "Today's timetable"],
          matchedSubjectId: matchedSubject.id,
          action: {
            type: 'mark_subject',
            label: `Confirm: Mark ${matchedSubject.name} ${statusWord}`,
            dateKey,
            subjectId: matchedSubject.id,
            subjectName: matchedSubject.name,
            status: targetStatus,
            items: subjectSlots.map((item) => ({
              slot: item.slot,
              subjectName: item.subject.name,
              currentStatus: item.status,
            })),
          },
        };
      }

      if (/\b(all|every|full|sari|sabhi|sab|today|aaj|yesterday|holiday)\b/.test(q)) {
        const pending = daySchedule.filter((item) => item.status !== targetStatus);
        if (daySchedule.length === 0) {
          return {
            text: `No classes are scheduled for ${dayTitle.toLowerCase()} (${dateKey}).`,
            metrics: [{ label: dayTitle, value: '0 classes', tone: 'safe' }],
            suggestions: ['Show weekly timetable', 'Overall attendance'],
            matchedSubjectId: rememberedId,
          };
        }
        if (pending.length === 0) {
          return {
            text: `All ${daySchedule.length} scheduled class(es) for ${dayTitle.toLowerCase()} are already marked as **${targetStatus}**!`,
            metrics: baseOverallChips,
            suggestions: ['Overall attendance', 'Safe bunks remaining?'],
            matchedSubjectId: rememberedId,
          };
        }
        const statusWord =
          targetStatus === 'attended'
            ? 'Present'
            : targetStatus === 'absent'
              ? 'Absent'
              : 'Cancelled';
        return {
          text: `Ready to mark **${pending.length}** class(es) for **${dayTitle.toLowerCase()}** (${dateKey}) as **${statusWord}** (${pending
            .map((p) => p.subject.name)
            .join(', ')}). Tap confirm below:`,
          metrics: [
            { label: `${dayTitle} Classes`, value: `${pending.length}`, tone: 'neutral' },
            { label: 'Action', value: statusWord, tone: targetStatus === 'attended' ? 'safe' : 'warn' },
          ],
          suggestions: ['Overall attendance', "Today's timetable"],
          matchedSubjectId: rememberedId,
          action: {
            type: 'mark_day',
            label: `Confirm: Mark ${pending.length} Class(es) ${statusWord}`,
            dateKey,
            status: targetStatus,
            items: pending.map((item) => ({
              slot: item.slot,
              subjectName: item.subject.name,
              currentStatus: item.status,
            })),
          },
        };
      }
    }
  }

  // 1. What-If Bunk / Attend / Leave Simulation
  const missNumMatch = /\b(?:miss|bunk|skip|chutti|absent)\s+(?:next\s+)?(\d+)\b/.exec(q);
  const attendNumMatch = /\b(?:attend|present|join|lagau)\s+(?:next\s+)?(\d+)\b/.exec(q);
  const isLeaveOrWhatIf =
    /\b(what if|suppose|simulate|agar|kya hoga|if i|if we)\b/.test(q) ||
    Boolean(missNumMatch || attendNumMatch) ||
    (/\b(miss|bunk|skip|leave|chutti)\b/.test(q) &&
      /\b(day|week|tomorrow|today|aaj|kal|din)\b/.test(q));

  if (isLeaveOrWhatIf && subjects.length > 0) {
    const scopeName = matchedSummary ? matchedSummary.subject.name : 'Overall Attendance';
    const baseAtt = matchedSummary ? matchedSummary.attended : overall.attended;
    const baseTot = matchedSummary ? matchedSummary.total : overall.total;

    if (attendNumMatch) {
      const count = Math.min(200, Math.max(1, Number(attendNumMatch[1])));
      const sim = simulateBunkScenario({
        attended: baseAtt,
        total: baseTot,
        targetPct,
        deltaAttended: count,
        deltaConducted: count,
      });
      return {
        text:
          `If you attend the next **${count}** ${matchedSummary ? `${scopeName} ` : ''}class(es):\n` +
          `• **Attendance:** ${fmtPct(sim.beforePct)} → **${fmtPct(sim.afterPct)}** (${sim.afterAttended}/${sim.afterTotal})\n` +
          `• **Status:** ${
            sim.meetsTargetAfter
              ? `Safe! At/above ${targetPct}% (${sim.safeBunksAfter} safe bunks available)`
              : sim.reachableAfter
                ? `Still need ${sim.classesNeededAfter} more class(es) to reach ${targetPct}%`
                : `100% target cannot be reached`
          }`,
        metrics: [
          { label: scopeName, value: fmtPct(sim.afterPct), tone: sim.meetsTargetAfter ? 'safe' : 'warn' },
          { label: 'After Count', value: `${sim.afterAttended}/${sim.afterTotal}`, tone: 'neutral' },
          {
            label: 'Change',
            value: sim.deltaPct === null ? '—' : `${sim.deltaPct >= 0 ? '+' : ''}${sim.deltaPct.toFixed(1)}%`,
            tone: 'safe',
          },
        ],
        suggestions: ['Miss 2 classes instead?', `How many classes to reach ${targetPct}%?`, 'Show all subjects'],
        matchedSubjectId: rememberedId,
      };
    }

    if (/\b(tomorrow|kal|today|aaj)\b/.test(q) && !missNumMatch && !/\bweek\b/.test(q)) {
      const targetDate = /\b(tomorrow|kal)\b/.test(q) ? addLocalDays(now, 1) : now;
      const dateKey = formatLocalDateKey(targetDate);
      const dayTitle = /\b(tomorrow|kal)\b/.test(q) ? 'Tomorrow' : 'Today';

      if (!matchedSummary) {
        const leave = simulateLeaveImpact({
          fromDate: dateKey,
          toDate: dateKey,
          assumeAttendUntilLeave: false,
          subjects,
          slots,
          todayLogs,
          now,
          collegeCriteriaPct: targetPct,
          semesterEndDate: profile.semesterEndDate,
          workingDays: profile.workingDays,
        });

        if (leave.missedDuringLeave === 0) {
          return {
            text: `You have **0 upcoming classes** scheduled for ${dayTitle.toLowerCase()} (${dateKey}), so taking off won't lower your **${fmtPct(overall.percentage)}** attendance!`,
            metrics: baseOverallChips,
            suggestions: ["Show tomorrow's timetable", 'Miss 1 complete week?', 'Weekly report'],
            matchedSubjectId: rememberedId,
          };
        }

        return {
          text:
            `Missing **${dayTitle.toLowerCase()}** (${dateKey}) means skipping **${leave.missedDuringLeave}** scheduled class(es):\n` +
            `• **Overall:** ${fmtPct(overall.percentage)} → **${fmtPct(leave.postLeavePct)}** (${leave.postLeaveAttended}/${leave.postLeaveTotal})\n` +
            `• **Verdict:** ${
              leave.safeAfterLeave
                ? `Safe — you still stay at/above your ${targetPct}% target!`
                : leave.reachable
                  ? `Drops below ${targetPct}%. You'll need **${leave.classesToRecover}** class(es) afterwards to recover${
                      leave.recoveryDateKey ? ` (by ${leave.recoveryDateKey})` : ''
                    }.`
                  : `Below target (100% unreachable).`
            }`,
          metrics: [
            { label: `${dayTitle} Skipped`, value: `${leave.missedDuringLeave} cls`, tone: 'neutral' },
            {
              label: 'Projected',
              value: fmtPct(leave.postLeavePct),
              tone: leave.safeAfterLeave ? 'safe' : 'risk',
            },
            {
              label: leave.safeAfterLeave ? 'Status' : 'Recovery',
              value: leave.safeAfterLeave ? 'Safe' : `${leave.classesToRecover} cls`,
              tone: leave.safeAfterLeave ? 'safe' : 'warn',
            },
          ],
          suggestions: ["What's on tomorrow's timetable?", 'Miss next 2 classes?', 'Safe bunks by subject'],
          matchedSubjectId: rememberedId,
        };
      }
    }

    const dayOrWeekCounts = countClassesInDayOrWeek({
      slots,
      subjects,
      workingDays: profile.workingDays,
      now,
      subjectId: matchedSummary?.subject.id,
    });

    let missCount = 1;
    let label = '1 class';
    if (missNumMatch) {
      missCount = Math.min(200, Math.max(1, Number(missNumMatch[1])));
      label = `${missCount} class(es)`;
    } else if (/\b(week|hafta)\b/.test(q)) {
      missCount = Math.max(1, dayOrWeekCounts.classesPerWeek);
      label = `1 full week (${missCount} classes)`;
    } else if (/\b(day|din|complete day)\b/.test(q)) {
      missCount = Math.max(1, dayOrWeekCounts.classesPerDay);
      label = `1 full day (${missCount} classes)`;
    }

    const sim = simulateBunkScenario({
      attended: baseAtt,
      total: baseTot,
      targetPct,
      deltaAttended: 0,
      deltaConducted: missCount,
    });

    return {
      text:
        `If you miss **${label}**${matchedSummary ? ` in **${scopeName}**` : ''}:\n` +
        `• **Attendance:** ${fmtPct(sim.beforePct)} → **${fmtPct(sim.afterPct)}** (${sim.afterAttended}/${sim.afterTotal})\n` +
        `• **Impact:** ${
          sim.meetsTargetAfter
            ? `Still safe at/above ${targetPct}% (${sim.safeBunksAfter === Number.POSITIVE_INFINITY ? 'unlimited' : sim.safeBunksAfter} safe bunks left afterwards).`
            : sim.reachableAfter
              ? `Drops below ${targetPct}% — you'll need **${sim.classesNeededAfter}** consecutive class(es) to recover.`
              : `100% target cannot be reached afterwards.`
        }`,
      metrics: [
        { label: scopeName, value: fmtPct(sim.afterPct), tone: sim.meetsTargetAfter ? 'safe' : 'risk' },
        {
          label: 'Drop',
          value: sim.deltaPct === null ? '—' : `${sim.deltaPct.toFixed(1)}%`,
          tone: 'warn',
        },
        {
          label: sim.meetsTargetAfter ? 'Bunks Left' : 'Need',
          value: sim.meetsTargetAfter ? `${sim.safeBunksAfter}` : `${sim.classesNeededAfter} cls`,
          tone: sim.meetsTargetAfter ? 'safe' : 'risk',
        },
      ],
      suggestions: ['Attend next 5 classes?', 'Check safe bunk budget', 'Show lowest subject'],
      matchedSubjectId: rememberedId,
    };
  }

  // 2. Faculty / Room Queries
  if (/\b(faculty|teacher|prof|professor|sir|maam|mam|teaches|room|classroom|hall|lab|where is)\b/.test(q)) {
    if (matchedSubject) {
      const subSlots = slots.filter((s) => s.subjectId === matchedSubject.id && s.active);
      const faculties = Array.from(
        new Set(
          [matchedSubject.faculty, ...subSlots.map((s) => s.faculty)].filter(
            (v): v is string => Boolean(v && v.trim())
          )
        )
      );
      const rooms = Array.from(
        new Set(subSlots.map((s) => s.room).filter((v): v is string => Boolean(v && v.trim())))
      );
      const schedLines = subSlots
        .slice(0, 4)
        .map(
          (s) =>
            `• ${DAY_NAMES[s.dayOfWeek]} ${formatTime12h(s.startTime)}–${formatTime12h(s.endTime)}${
              s.room ? ` (${s.room})` : ''
            }`
        )
        .join('\n');

      return {
        text:
          `Details for **${matchedSubject.name}**:\n` +
          `• **Faculty:** ${faculties.length ? faculties.join(', ') : 'Not specified in timetable'}\n` +
          `• **Room(s):** ${rooms.length ? rooms.join(', ') : 'Not specified'}\n` +
          (schedLines ? `**Weekly Slots:**\n${schedLines}` : 'No active weekly slots assigned.'),
        metrics: [
          { label: 'Weekly Slots', value: `${subSlots.length}`, tone: 'neutral' },
          { label: 'Room', value: rooms[0] ?? 'Not set', tone: 'neutral' },
        ],
        suggestions: [`Attendance in ${matchedSubject.name}?`, 'Show today timetable', 'Next class?'],
        matchedSubjectId: rememberedId,
      };
    }
  }

  // 3. Timetable / Schedule / Current & Next Class Queries
  const dayMatch = DAY_KEYWORD_PATTERNS.find((p) => p.re.test(q));
  if (
    dayMatch ||
    /\b(next class|current class|live class|upcoming|today|tomorrow|yesterday|timetable|schedule|aaj|kal|kaunsi class|kaunsa class)\b/.test(q)
  ) {
    if (/\b(next|current|live|ongoing|abhi|right now|upcoming)\b/.test(q) && !dayMatch && !/\b(tomorrow|kal|weekly|full week)\b/.test(q)) {
      if (classTiming.current || classTiming.next) {
        const cur = classTiming.current;
        const nxt = classTiming.next;
        const lines: string[] = [];
        const chips: AssistantMetricChip[] = [];

        if (cur) {
          lines.push(
            `**Live Right Now:** ${cur.subject.name} (${formatTime12h(cur.slot.startTime)}–${formatTime12h(
              cur.slot.endTime
            )}${cur.slot.room ? ` • Room ${cur.slot.room}` : ''}) — **${cur.minutesLeft}m remaining**.`
          );
          chips.push({ label: 'Live Class', value: `${cur.minutesLeft}m left`, tone: 'safe' });
        }
        if (nxt) {
          lines.push(
            `**Next Scheduled Class:** ${nxt.subject.name} — ${nxt.countdownLabel} (${formatTime12h(
              nxt.slot.startTime
            )}–${formatTime12h(nxt.slot.endTime)}${nxt.slot.room ? ` • ${nxt.slot.room}` : ''}).`
          );
          chips.push({ label: 'Next Class', value: nxt.countdownLabel, tone: 'neutral' });
        }

        return {
          text: lines.join('\n'),
          metrics: chips,
          suggestions: ["Today's full timetable", "Tomorrow's classes", 'Can I miss tomorrow?'],
          matchedSubjectId: (cur?.subject.id ?? nxt?.subject.id) || rememberedId,
        };
      }
      return {
        text: 'You have no classes scheduled right now or in the next 7 days.',
        metrics: [{ label: 'Active Slots', value: `${slots.filter((s) => s.active).length}`, tone: 'neutral' }],
        suggestions: ['Show weekly timetable', 'Overall attendance status'],
        matchedSubjectId: rememberedId,
      };
    }

    if (/\b(week|weekly|all days|full)\b/.test(q) && !dayMatch) {
      const weekly = getWeeklyScheduleByDay(slots, subjects);
      const nonEmptyDays = ([1, 2, 3, 4, 5, 6, 0] as DayOfWeek[])
        .map((dow) => {
          const items = weekly[dow];
          if (items.length === 0) return null;
          const summary = items
            .map((e) => `${formatTime12h(e.slot.startTime)} ${e.subject.name}`)
            .join(', ');
          return `• **${DAY_NAMES[dow]} (${items.length}):** ${summary}`;
        })
        .filter((line): line is string => Boolean(line));

      return {
        text:
          nonEmptyDays.length > 0
            ? `Your weekly timetable (**${slots.filter((s) => s.active).length}** classes/week):\n${nonEmptyDays.join('\n')}`
            : 'No classes added to your timetable yet.',
        metrics: [
          { label: 'Active Slots', value: `${slots.filter((s) => s.active).length}/wk`, tone: 'neutral' },
          { label: 'Working Days', value: `${profile.workingDays.length} days`, tone: 'neutral' },
        ],
        suggestions: ["Today's classes", "Tomorrow's classes", 'How many classes can I bunk?'],
        matchedSubjectId: rememberedId,
      };
    }

    let targetDate = now;
    let label = 'Today';
    if (dayMatch) {
      const curDow = now.getDay();
      const diff = (dayMatch.day - curDow + 7) % 7;
      targetDate = addLocalDays(now, diff);
      label = diff === 0 ? `Today (${DAY_NAMES[dayMatch.day]})` : DAY_NAMES[dayMatch.day];
    } else if (/\b(tomorrow|kal)\b/.test(q)) {
      targetDate = addLocalDays(now, 1);
      label = `Tomorrow (${DAY_NAMES[targetDate.getDay() as DayOfWeek]})`;
    } else if (/\byesterday\b/.test(q)) {
      targetDate = addLocalDays(now, -1);
      label = `Yesterday (${DAY_NAMES[targetDate.getDay() as DayOfWeek]})`;
    } else {
      label = `Today (${DAY_NAMES[now.getDay() as DayOfWeek]})`;
    }

    const targetKey = formatLocalDateKey(targetDate);
    const dayLogs = logs.filter((l) => l.date === targetKey);
    const items = getTodaySchedule(slots, subjects, dayLogs, targetDate);
    const isHoliday = !profile.workingDays.includes(targetDate.getDay() as DayOfWeek);

    if (items.length === 0) {
      return {
        text: `No classes scheduled for **${label}** (${targetKey})${
          isHoliday ? ' — configured as a holiday in your working days' : ''
        }.`,
        metrics: [{ label: label.split(' ')[0], value: '0 classes', tone: 'safe' }],
        suggestions: ['Show weekly timetable', 'What is my next class?', 'Overall attendance'],
        matchedSubjectId: rememberedId,
      };
    }

    const lines = items.map((item) => {
      const statusBadge =
        item.status === 'attended'
          ? ' • Present'
          : item.status === 'absent'
            ? ' • Absent'
            : item.status === 'cancelled'
              ? ' • Cancelled'
              : '';
      return `• **${formatTime12h(item.slot.startTime)}–${formatTime12h(item.slot.endTime)}** — ${
        item.subject.name
      }${item.slot.room ? ` (${item.slot.room})` : ''}${statusBadge}`;
    });

    return {
      text: `**${label} (${targetKey})** — ${items.length} class(es):\n${lines.join('\n')}`,
      metrics: [
        { label: 'Classes', value: `${items.length}`, tone: 'neutral' },
        {
          label: 'Marked',
          value: `${items.filter((i) => i.status !== null).length}/${items.length}`,
          tone: 'safe',
        },
      ],
      suggestions: ['Can I miss tomorrow?', 'Safe bunks remaining?', 'Overall attendance'],
      matchedSubjectId: rememberedId,
    };
  }

  // 4. Target / Recovery Query (supports custom % like 80%, 85% or profile target)
  const customPct = extractCustomPercentage(q);
  if (
    /\b(reach|recover|recovery|need|needed|required|chahiye|karne ke liye|kab tak|when will)\b/.test(
      q
    ) ||
    customPct !== null
  ) {
    const goal = customPct ?? targetPct;
    const scopeName = matchedSummary ? matchedSummary.subject.name : 'Overall Attendance';
    const att = matchedSummary ? matchedSummary.attended : overall.attended;
    const tot = matchedSummary ? matchedSummary.total : overall.total;
    const pct = tot === 0 ? null : (att / tot) * 100;
    const needRes = classesNeededToReachTarget(att, tot, goal);
    const reach =
      needRes.reachable && needRes.needed > 0
        ? estimateTargetReachDate({
            slots,
            now,
            classesNeeded: needRes.needed,
            todayLoggedSlotIds,
            semesterEndDate: profile.semesterEndDate,
            subjectId: matchedSummary?.subject.id,
            validSubjectIds,
            workingDays: profile.workingDays,
          })
        : null;

    if (tot === 0) {
      return {
        text: `No classes conducted yet for **${scopeName}**. Attend your next class to start above **${goal}%**!`,
        metrics: [{ label: 'Goal', value: `${goal}%`, tone: 'neutral' }],
        suggestions: ["Show today's timetable", 'Profile details'],
        matchedSubjectId: rememberedId,
      };
    }

    if (needRes.needed === 0) {
      const simBunk = simulateBunkScenario({
        attended: att,
        total: tot,
        targetPct: goal,
        deltaAttended: 0,
        deltaConducted: 0,
      });
      return {
        text:
          `You already meet **${goal}%** in **${scopeName}** at **${fmtPct(pct)}** (${att}/${tot})!\n` +
          `• You can still miss **${
            simBunk.safeBunksAfter === Number.POSITIVE_INFINITY
              ? 'unlimited'
              : simBunk.safeBunksAfter
          }** class(es) and stay at/above ${goal}%.`,
        metrics: [
          { label: scopeName, value: fmtPct(pct), tone: 'safe' },
          { label: `Safe @ ${goal}%`, value: `${simBunk.safeBunksAfter} cls`, tone: 'safe' },
        ],
        suggestions: ['What if I miss 3 classes?', 'Show all subjects', 'Weekly report'],
        matchedSubjectId: rememberedId,
      };
    }

    return {
      text: needRes.reachable
        ? `To reach **${goal}%** in **${scopeName}** (currently **${fmtPct(pct)}**, ${att}/${tot}):\n` +
          `• Attend **${needRes.needed}** consecutive class(es) without missing.\n` +
          (reach
            ? `• **Estimated Date:** ${reach.date.toLocaleDateString(undefined, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
              })}${reach.withinSemester ? ' (within semester)' : ' (beyond semester end date)'}.`
            : '')
        : `A **${goal}%** target in **${scopeName}** is unreachable now because ${tot - att} class(es) have already been missed.`,
      metrics: [
        { label: scopeName, value: fmtPct(pct), tone: 'risk' },
        {
          label: `Need @ ${goal}%`,
          value: needRes.reachable ? `${needRes.needed} cls` : 'Unreachable',
          tone: 'warn',
        },
        ...(reach ? [{ label: 'Est. Date', value: reach.dateKey, tone: 'neutral' as const }] : []),
      ],
      suggestions: ['What if I attend next 5 classes?', 'Show at-risk subjects', "Today's timetable"],
      matchedSubjectId: rememberedId,
    };
  }

  // 5. Safe Bunks Query
  if (/\b(bunk|bunks|skip|chutti|safe)\b/.test(q) && !/\b(risk|below|lowest)\b/.test(q)) {
    if (matchedSummary) {
      return {
        text:
          `**${matchedSummary.subject.name}** bunk budget (${targetPct}% target):\n` +
          `• **Current:** ${fmtPct(matchedSummary.percentage)} (${matchedSummary.attended}/${matchedSummary.total})\n` +
          `• **Safe Bunks Now:** ${
            matchedSummary.maxSafeNow === Number.POSITIVE_INFINITY
              ? 'All upcoming classes'
              : `${matchedSummary.maxSafeNow} class(es)`
          }\n` +
          `• **Remaining Semester Classes:** ${matchedSummary.remainingSemester} (${matchedSummary.semesterBunkBudget} projected semester budget)`,
        metrics: [
          { label: matchedSummary.subject.name, value: fmtPct(matchedSummary.percentage), tone: matchedSummary.meetsTarget ? 'safe' : 'risk' },
          {
            label: 'Safe Bunks',
            value: matchedSummary.maxSafeNow === Number.POSITIVE_INFINITY ? 'All' : `${matchedSummary.maxSafeNow}`,
            tone: matchedSummary.meetsTarget ? 'safe' : 'warn',
          },
        ],
        suggestions: [
          `Miss 2 classes in ${matchedSummary.subject.name}?`,
          `Next class for ${matchedSummary.subject.name}`,
          'Overall safe bunks',
        ],
        matchedSubjectId: rememberedId,
      };
    }

    const perSub = subjectSummaries
      .slice()
      .sort((a, b) => b.maxSafeNow - a.maxSafeNow)
      .slice(0, 5)
      .map(summarizeSubjectLine)
      .join('\n');

    return {
      text:
        `Overall safe-bunk status at **${targetPct}%** target:\n` +
        `• **Safe Bunks Right Now:** ${
          overall.maxSafeNow === Number.POSITIVE_INFINITY ? 'Unlimited' : `${overall.maxSafeNow} class(es)`
        } (${overall.safeToday} today)\n` +
        `• **Semester Projected Budget:** ${overall.semesterBunkBudget} across ${overall.remainingSemester} remaining scheduled class(es)\n` +
        (perSub ? `\n**By Subject:**\n${perSub}` : ''),
      metrics: baseOverallChips,
      suggestions: ['What if I miss tomorrow?', 'Which subject has lowest attendance?', 'Weekly report'],
      matchedSubjectId: rememberedId,
    };
  }

  // 6. History / Absent / Cancelled / Analytics (Weekly, Monthly, Projections)
  if (
    /\b(history|absent|missed|cancel|cancelled|recent|last|log|logs|trend|weekly|monthly|month|projection|semester)\b/.test(
      q
    )
  ) {
    const scopedLogs = matchedSubject
      ? logs.filter((l) => l.subjectId === matchedSubject.id)
      : logs;

    if (/\b(weekly|week|monthly|month|projection|trend|breakdown)\b/.test(q)) {
      const monthLines = analytics.monthlySeries
        .slice(-4)
        .map((m) => `• **${m.label}:** ${m.attended}/${m.conducted} (${fmtPct(m.percentage)})`)
        .join('\n');

      return {
        text:
          `Summary across **${analytics.breakdown.conducted}** conducted & **${analytics.breakdown.cancelled}** cancelled classes:\n` +
          `• **This Week:** ${analytics.currentWeekSummary.attended}/${analytics.currentWeekSummary.conducted} (${fmtPct(analytics.currentWeekSummary.percentage)})\n` +
          `• **Semester Projections (${analytics.projections.remainingClasses} left):** Best Case **${fmtPct(analytics.projections.projectedBestPct)}**, Current Pace **${fmtPct(analytics.projections.projectedCurrentPacePct)}**\n` +
          (monthLines ? `\n**Monthly Summary:**\n${monthLines}` : ''),
        metrics: [
          { label: 'This Week', value: fmtPct(analytics.currentWeekSummary.percentage), tone: 'neutral' },
          { label: 'Best Case', value: fmtPct(analytics.projections.projectedBestPct), tone: 'safe' },
          { label: 'Current Pace', value: fmtPct(analytics.projections.projectedCurrentPacePct), tone: 'neutral' },
        ],
        suggestions: ['Show missed class history', 'Which subject needs attention?', 'Overall attendance'],
        matchedSubjectId: rememberedId,
      };
    }

    const filterAbsent = /\b(absent|missed|bunked)\b/.test(q);
    const filterCancel = /\b(cancel|cancelled)\b/.test(q);
    const relevant = scopedLogs.filter((l) =>
      filterAbsent ? l.status === 'absent' : filterCancel ? l.status === 'cancelled' : true
    );

    if (relevant.length === 0) {
      return {
        text: `No matching ${
          filterAbsent ? 'absent' : filterCancel ? 'cancelled' : 'attendance'
        } records found${matchedSubject ? ` for ${matchedSubject.name}` : ''}.`,
        metrics: [
          { label: 'Total Logs', value: `${scopedLogs.length}`, tone: 'neutral' },
          { label: 'Attended', value: `${overall.attended}/${overall.total}`, tone: 'safe' },
        ],
        suggestions: ["Show today's classes", 'Weekly analytics report', 'All subjects'],
        matchedSubjectId: rememberedId,
      };
    }

    const recentLines = relevant
      .slice(0, 6)
      .map(
        (l) =>
          `• **${l.date}** (${formatTime12h(l.startTime)}) — ${l.subjectName}: **${l.status.toUpperCase()}**`
      )
      .join('\n');

    return {
      text: `Found **${relevant.length}** matching record(s)${
        matchedSubject ? ` for **${matchedSubject.name}**` : ''
      } (latest shown):\n${recentLines}`,
      metrics: [
        { label: 'Matching Logs', value: `${relevant.length}`, tone: 'neutral' },
        { label: 'Missed Total', value: `${matchedSummary ? matchedSummary.missed : overall.missed}`, tone: 'warn' },
      ],
      suggestions: ['Show weekly & monthly analytics', 'How many classes can I bunk?'],
      matchedSubjectId: rememberedId,
    };
  }

  // 7. Subject Ranking / Risk / All Subjects Queries
  if (
    /\b(lowest|worst|kam|minimum|highest|best|top|zyada|at risk|risk|below|danger|all subjects|every subject|list subjects|subjects)\b/.test(
      q
    )
  ) {
    if (subjectSummaries.length === 0) {
      return {
        text: 'No subjects added yet. Add your subjects in **Timetable** to start tracking!',
        metrics: [{ label: 'Subjects', value: '0', tone: 'warn' }],
        suggestions: ["Show my profile details"],
      };
    }

    const withPct = subjectSummaries
      .slice()
      .sort((a, b) => (a.percentage ?? 999) - (b.percentage ?? 999));

    if (/\b(highest|best|top|zyada)\b/.test(q)) {
      const desc = subjectSummaries
        .slice()
        .sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1));
      const top = desc[0];
      return {
        text: `Your highest attendance subject is **${top.subject.name}** at **${fmtPct(top.percentage)}** (${top.attended}/${top.total}).\n\n${desc
          .slice(0, 5)
          .map(summarizeSubjectLine)
          .join('\n')}`,
        metrics: [
          { label: 'Top Subject', value: top.subject.name, tone: 'safe' },
          { label: 'Score', value: fmtPct(top.percentage), tone: 'safe' },
        ],
        suggestions: ['Which subject has lowest attendance?', 'How many classes can I bunk?'],
        matchedSubjectId: top.subject.id,
      };
    }

    if (/\b(lowest|worst|kam|minimum|risk|below|danger)\b/.test(q)) {
      const atRisk = withPct.filter((s) => s.total > 0 && !s.meetsTarget);
      if (atRisk.length > 0) {
        return {
          text:
            `You have **${atRisk.length}** subject(s) below your **${targetPct}%** target (lowest first):\n` +
            atRisk.map(summarizeSubjectLine).join('\n'),
          metrics: [
            { label: 'At Risk', value: `${atRisk.length}`, tone: 'risk' },
            { label: 'Lowest', value: `${withPct[0].subject.name} (${fmtPct(withPct[0].percentage)})`, tone: 'risk' },
          ],
          suggestions: [
            `Recovery plan for ${withPct[0].subject.name}`,
            'Overall recovery plan',
            'Show all subjects',
          ],
          matchedSubjectId: withPct[0].subject.id,
        };
      }
      const lowest = withPct[0];
      return {
        text: `Great news! All subjects meet your **${targetPct}%** target. The lowest is **${lowest.subject.name}** at **${fmtPct(lowest.percentage)}** (${lowest.attended}/${lowest.total}).`,
        metrics: baseOverallChips,
        suggestions: ['Safe bunks remaining?', "Today's timetable", 'Weekly analytics'],
        matchedSubjectId: lowest.subject.id,
      };
    }

    return {
      text: `All **${subjectSummaries.length}** subject(s):\n${subjectSummaries
        .map(summarizeSubjectLine)
        .join('\n')}`,
      metrics: baseOverallChips,
      suggestions: ['Which subject needs attention?', 'What if I miss tomorrow?', 'Next class?'],
      matchedSubjectId: rememberedId,
    };
  }

  // 8. Profile / Academic Details Query
  if (/\b(profile|college|university|branch|course|semester|session|working day|holiday|target)\b/.test(q) && !matchedSubject) {
    const dayStr = profile.workingDays.map((d) => DAY_NAMES[d].slice(0, 3)).join(', ');
    return {
      text:
        `**Your Profile:**\n` +
        `• **Name:** ${profile.displayName}\n` +
        `• **College:** ${profile.collegeName} (${profile.course} — ${profile.branch})\n` +
        `• **Semester:** ${profile.semesterLabel} (${profile.academicSession})\n` +
        `• **Attendance Target:** ${profile.targetPercentage}%\n` +
        `• **Working Days:** ${dayStr} (${profile.semesterStartDate} to ${profile.semesterEndDate})`,
      metrics: [
        { label: 'Target', value: `${profile.targetPercentage}%`, tone: 'neutral' },
        { label: 'Subjects', value: `${subjects.length}`, tone: 'neutral' },
        { label: 'Slots/wk', value: `${slots.filter((s) => s.active).length}`, tone: 'neutral' },
      ],
      suggestions: ['Overall attendance status', "Today's timetable", 'All subjects summary'],
      matchedSubjectId: rememberedId,
    };
  }

  // 9. Matched Subject Directly (e.g. user asks "Data Structures" or "How is CS201?")
  if (matchedSummary) {
    const initialPart =
      matchedSummary.subject.initialTotal > 0
        ? ` (includes ${matchedSummary.subject.initialAttended}/${matchedSummary.subject.initialTotal} initial + ${matchedSummary.subject.loggedAttended}/${matchedSummary.subject.loggedTotal} logged)`
        : '';
    return {
      text:
        `**${matchedSummary.subject.name}**${
          matchedSummary.subject.code ? ` (${matchedSummary.subject.code})` : ''
        }:\n` +
        `• **Attendance:** **${fmtPct(matchedSummary.percentage)}** — ${matchedSummary.attended}/${
          matchedSummary.total
        } attended${initialPart}\n` +
        `• **Status:** ${
          matchedSummary.total === 0
            ? 'No classes conducted yet'
            : matchedSummary.meetsTarget
              ? `Safe! ${
                  matchedSummary.maxSafeNow === Number.POSITIVE_INFINITY
                    ? 'Unlimited'
                    : matchedSummary.maxSafeNow
                } safe bunk(s) remaining`
              : matchedSummary.reachable
                ? `At Risk — attend next ${matchedSummary.classesNeeded} consecutive class(es) to reach ${targetPct}%`
                : '100% unreachable'
        }`,
      metrics: [
        {
          label: 'Attendance',
          value: fmtPct(matchedSummary.percentage),
          tone:
            matchedSummary.total === 0
              ? 'neutral'
              : matchedSummary.meetsTarget
                ? 'safe'
                : 'risk',
        },
        { label: 'Attended', value: `${matchedSummary.attended}/${matchedSummary.total}`, tone: 'neutral' },
        {
          label: matchedSummary.meetsTarget ? 'Safe Bunks' : 'Need',
          value: matchedSummary.meetsTarget
            ? `${matchedSummary.maxSafeNow}`
            : `${matchedSummary.classesNeeded} cls`,
          tone: matchedSummary.meetsTarget ? 'safe' : 'warn',
        },
      ],
      suggestions: [
        `Miss 2 classes in ${matchedSummary.subject.name}?`,
        `Who teaches ${matchedSummary.subject.name}?`,
        `Missed logs for ${matchedSummary.subject.name}`,
      ],
      matchedSubjectId: matchedSummary.subject.id,
    };
  }

  // 10. Overall Status / Greeting / Intelligent Overview Fallback
  const totalSummary =
    overall.total === 0
      ? `Hi ${firstName}! You have **${subjects.length}** subject(s) and **${slots.filter((s) => s.active).length}** weekly classes set up. Mark your first class to see live stats!`
      : `Hi ${firstName}! Your **overall attendance is ${fmtPct(overall.percentage)}** (${
          overall.attended
        }/${overall.total} conducted, ${overall.missed} missed).\n• ${
          overall.meetsTarget
            ? `You're **Safe** above ${targetPct}% with **${
                overall.maxSafeNow === Number.POSITIVE_INFINITY ? 'unlimited' : overall.maxSafeNow
              }** safe bunk(s) available right now.`
            : overall.reachable
              ? `You're **below ${targetPct}%** — attend **${overall.classesNeeded}** consecutive class(es) to recover.`
              : `100% target cannot be reached with ${overall.missed} missed classes.`
        }${
          classTiming.next
            ? `\n• **Next Class:** ${classTiming.next.subject.name} (${classTiming.next.countdownLabel}).`
            : ''
        }`;

  return {
    text: totalSummary,
    metrics: baseOverallChips,
    suggestions: [
      'How many classes can I bunk?',
      'Which subject has lowest attendance?',
      "What's on today's timetable?",
      'What if I miss tomorrow?',
    ],
    matchedSubjectId: rememberedId,
  };
}

export function getInitialBotGreeting(
  snapshot: StudentDatabaseSnapshot,
  now: Date = new Date()
): AssistantReply {
  return answerStudentQuestion({
    question: 'overall attendance status',
    snapshot,
    now,
  });
}

export function summarizeCountsLine(snapshot: StudentDatabaseSnapshot): string {
  const { subjects, slots, logs } = snapshot.counts;
  const prefix = snapshot.source === 'firestore' ? 'Live' : 'Saved';
  return `${prefix} • ${subjects} subject${subjects === 1 ? '' : 's'} • ${slots} class${
    slots === 1 ? '' : 'es'
  } • ${logs} record${logs === 1 ? '' : 's'}`;
}
