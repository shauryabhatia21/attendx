import {
  addLocalDays,
  buildLocalDateTime,
  formatLocalDateKey,
  formatTime12h,
} from '../../lib/timetable';
import type {
  DayOfWeek,
  ScheduledReminder,
  Subject,
  TimetableSlot,
  UserSettings,
} from '../../types/domain';

export type Clock = () => Date;

export type NotificationPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported';

export interface ImmediateNotificationPayload {
  title: string;
  body: string;
  tag?: string;
}

export interface NotificationAdapter {
  readonly platform: 'web' | 'capacitor';
  getPermissionState(): Promise<NotificationPermissionState>;
  requestPermission(): Promise<NotificationPermissionState>;
  scheduleMany(reminders: ScheduledReminder[], now?: Date): Promise<void>;
  cancelAllAttendX(): Promise<void>;
  sendImmediate?(payload: ImmediateNotificationPayload): Promise<void>;
  dispose?(): void;
}

export interface ComputeRemindersParams {
  slots: TimetableSlot[];
  subjects: Subject[];
  settings: UserSettings;
  now: Date;
  windowDays?: number;
  workingDays?: readonly DayOfWeek[];
  cancelledTags?: ReadonlySet<string>;
}

export interface SchedulerSyncParams {
  slots: TimetableSlot[];
  subjects: Subject[];
  settings: UserSettings;
  windowDays?: number;
  workingDays?: readonly DayOfWeek[];
  cancelledTags?: ReadonlySet<string>;
}

/**
 * Deterministic positive 31-bit integer ID in [1, 2147483647] derived from tag
 * so Android LocalNotifications accepts it safely without collisions.
 */
export function hashReminderId(tag: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < tag.length; i += 1) {
    hash ^= tag.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const positive31Bit = hash & 0x7fffffff;
  return positive31Bit === 0 ? 1 : positive31Bit;
}

export function normalizeLeadMinutes(rawLeadMinutes: number): number {
  if (!Number.isFinite(rawLeadMinutes)) {
    return 10;
  }
  const rounded = Math.round(rawLeadMinutes);
  return Math.min(60, Math.max(1, rounded));
}

export function computeScheduledReminders(
  params: ComputeRemindersParams
): ScheduledReminder[] {
  const { slots, subjects, settings, now, workingDays } = params;
  if (!settings.enabled) {
    return [];
  }

  const leadMinutes = normalizeLeadMinutes(settings.leadMinutes);
  const windowDays = Math.max(1, Math.floor(params.windowDays ?? 1));
  const nowMs = now.getTime();
  const workingSet = workingDays?.length ? new Set<DayOfWeek>(workingDays) : null;

  const subjectById = new Map<string, Subject>();
  for (const subject of subjects) {
    subjectById.set(subject.id, subject);
  }

  const activeSlots = slots.filter(
    (slot) =>
      slot.active &&
      subjectById.has(slot.subjectId) &&
      (!workingSet || workingSet.has(slot.dayOfWeek))
  );

  const reminders: ScheduledReminder[] = [];

  for (let offset = 0; offset < windowDays; offset += 1) {
    const targetDate = addLocalDays(now, offset);
    const dateKey = formatLocalDateKey(targetDate);
    const targetDow = targetDate.getDay() as DayOfWeek;

    if (settings.classRemindersEnabled && activeSlots.length > 0) {
      for (const slot of activeSlots) {
        if (slot.dayOfWeek !== targetDow) {
          continue;
        }
        const subject = subjectById.get(slot.subjectId);
        if (!subject) continue;

        let slotStart: Date;
        try {
          slotStart = buildLocalDateTime(dateKey, slot.startTime);
        } catch {
          continue;
        }

        const triggerAt = new Date(slotStart.getTime() - leadMinutes * 60_000);
        if (triggerAt.getTime() <= nowMs) {
          continue;
        }

        const tag = `${dateKey}__${slot.id}`;
        if (params.cancelledTags?.has(tag)) {
          continue;
        }
        const timeLabel = formatTime12h(slot.startTime);
        const roomSuffix = slot.room?.trim() ? ` • ${slot.room.trim()}` : '';

        reminders.push({
          id: hashReminderId(tag),
          tag,
          kind: 'pre_class',
          title: `Class in ${leadMinutes} mins`,
          body: `${subject.name} starts at ${timeLabel}${roomSuffix}`,
          triggerAt,
          dateKey,
          slotId: slot.id,
          subjectId: subject.id,
          subjectName: subject.name,
          startTime: slot.startTime,
          ...(slot.room?.trim() ? { room: slot.room.trim() } : {}),
        });
      }
    }

    if (settings.dailySummaryEnabled) {
      try {
        const summaryTime = settings.dailySummaryTime || '20:00';
        const summaryTrigger = buildLocalDateTime(dateKey, summaryTime);
        if (summaryTrigger.getTime() > nowMs) {
          const tag = `${dateKey}__daily_summary`;
          reminders.push({
            id: hashReminderId(tag),
            tag,
            kind: 'daily_summary',
            title: 'AttendX Daily Summary',
            body: 'Review today’s marked classes and check your safe bunk budget.',
            triggerAt: summaryTrigger,
            dateKey,
            slotId: 'daily_summary',
            subjectId: 'daily_summary',
            subjectName: 'Daily Summary',
            startTime: summaryTime,
          });
        }
      } catch {
        // Skip invalid summary time
      }
    }

    if (settings.weeklyReportEnabled && targetDow === 0) {
      try {
        const weeklyTrigger = buildLocalDateTime(dateKey, '18:00');
        if (weeklyTrigger.getTime() > nowMs) {
          const tag = `${dateKey}__weekly_report`;
          reminders.push({
            id: hashReminderId(tag),
            tag,
            kind: 'weekly_report',
            title: 'AttendX Weekly Report Ready',
            body: 'Open Analytics to review your weekly attendance trend and semester outlook.',
            triggerAt: weeklyTrigger,
            dateKey,
            slotId: 'weekly_report',
            subjectId: 'weekly_report',
            subjectName: 'Weekly Report',
            startTime: '18:00',
          });
        }
      } catch {
        // Skip invalid weekly trigger
      }
    }
  }

  reminders.sort((a, b) => {
    const timeDiff = a.triggerAt.getTime() - b.triggerAt.getTime();
    if (timeDiff !== 0) return timeDiff;
    const startCmp = a.startTime.localeCompare(b.startTime);
    if (startCmp !== 0) return startCmp;
    return a.slotId.localeCompare(b.slotId);
  });

  return reminders;
}

export class NotificationScheduler {
  private readonly adapter: NotificationAdapter;
  private readonly clock: Clock;
  private syncQueue: Promise<unknown> = Promise.resolve();
  private disposed = false;

  constructor(adapter: NotificationAdapter, clock: Clock = () => new Date()) {
    this.adapter = adapter;
    this.clock = clock;
  }

  async getPermissionState(): Promise<NotificationPermissionState> {
    return this.adapter.getPermissionState();
  }

  async requestPermission(): Promise<NotificationPermissionState> {
    return this.adapter.requestPermission();
  }

  sync(params: SchedulerSyncParams): Promise<ScheduledReminder[]> {
    const run = this.syncQueue
      .catch(() => undefined)
      .then(async (): Promise<ScheduledReminder[]> => {
        if (this.disposed) {
          return [];
        }

        const now = this.clock();
        await this.adapter.cancelAllAttendX();

        if (this.disposed || !params.settings.enabled) {
          return [];
        }

        const reminders = computeScheduledReminders({
          slots: params.slots,
          subjects: params.subjects,
          settings: params.settings,
          now,
          windowDays: params.windowDays,
          workingDays: params.workingDays,
          cancelledTags: params.cancelledTags,
        });

        if (reminders.length > 0 && !this.disposed) {
          await this.adapter.scheduleMany(reminders, now);
        }

        return this.disposed ? [] : reminders;
      });

    this.syncQueue = run;
    return run;
  }

  async sendImmediate(payload: ImmediateNotificationPayload): Promise<void> {
    if (this.adapter.sendImmediate) {
      await this.adapter.sendImmediate(payload);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.adapter.dispose?.();
  }
}
