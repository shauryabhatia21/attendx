import { logger } from '../../lib/logger';
import { formatLocalDateKey, formatLocalHHmm } from '../../lib/timetable';
import type { ScheduledReminder } from '../../types/domain';
import {
  hashReminderId,
  type Clock,
  type ImmediateNotificationPayload,
  type NotificationAdapter,
  type NotificationPermissionState,
} from './scheduler';

const MAX_TIMEOUT_MS = 2_147_483_647;

export interface WebNotificationAdapterOptions {
  onInAppReminder?: (reminder: ScheduledReminder) => void;
  clock?: Clock;
  emitInAppWhenGranted?: boolean;
}

function isWebNotificationSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.Notification !== 'undefined';
}

export class WebNotificationAdapter implements NotificationAdapter {
  readonly platform = 'web' as const;

  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly clock: Clock;
  private readonly onInAppReminder?: (reminder: ScheduledReminder) => void;
  private readonly emitInAppWhenGranted: boolean;
  private disposed = false;

  constructor(options: WebNotificationAdapterOptions = {}) {
    this.onInAppReminder = options.onInAppReminder;
    this.clock = options.clock ?? (() => new Date());
    this.emitInAppWhenGranted = options.emitInAppWhenGranted ?? true;
  }

  async getPermissionState(): Promise<NotificationPermissionState> {
    if (!isWebNotificationSupported()) {
      return 'unsupported';
    }
    const perm = window.Notification.permission;
    if (perm === 'granted') return 'granted';
    if (perm === 'denied') return 'denied';
    return 'prompt';
  }

  async requestPermission(): Promise<NotificationPermissionState> {
    if (!isWebNotificationSupported()) {
      return 'unsupported';
    }
    try {
      const result = await window.Notification.requestPermission();
      if (result === 'granted') return 'granted';
      if (result === 'denied') return 'denied';
      return 'prompt';
    } catch (error) {
      logger.warn('notifications.web.request_permission_failed', { error });
      return this.getPermissionState();
    }
  }

  async scheduleMany(reminders: ScheduledReminder[], nowOverride?: Date): Promise<void> {
    await this.cancelAllAttendX();
    if (this.disposed) {
      return;
    }

    const nowMs = (nowOverride ?? this.clock()).getTime();
    for (const reminder of reminders) {
      const delayMs = reminder.triggerAt.getTime() - nowMs;
      if (delayMs <= 0) {
        continue;
      }
      this.scheduleChunkedTimeout(delayMs, () => {
        void this.deliverReminder(reminder);
      });
    }
  }

  async cancelAllAttendX(): Promise<void> {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  async sendImmediate(payload: ImmediateNotificationPayload): Promise<void> {
    const now = this.clock();
    const tag = payload.tag ?? `test__${now.getTime()}`;
    const syntheticReminder: ScheduledReminder = {
      id: hashReminderId(tag),
      tag,
      kind: 'alert',
      title: payload.title,
      body: payload.body,
      triggerAt: now,
      dateKey: formatLocalDateKey(now),
      slotId: 'alert',
      subjectId: 'alert',
      subjectName: payload.title,
      startTime: formatLocalHHmm(now),
    };
    await this.deliverReminder(syntheticReminder);
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  private scheduleChunkedTimeout(remainingMs: number, callback: () => void): void {
    if (this.disposed) {
      return;
    }
    const chunkMs = Math.min(remainingMs, MAX_TIMEOUT_MS);
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.disposed) {
        return;
      }
      const nextRemaining = remainingMs - chunkMs;
      if (nextRemaining > 0) {
        this.scheduleChunkedTimeout(nextRemaining, callback);
      } else {
        callback();
      }
    }, chunkMs);

    this.timers.add(timer);
  }

  private async deliverReminder(reminder: ScheduledReminder): Promise<void> {
    if (this.disposed) {
      return;
    }

    const permission = await this.getPermissionState();
    let deliveredNativeWeb = false;

    if (permission === 'granted') {
      deliveredNativeWeb = await this.showBrowserNotification(
        reminder.title,
        reminder.body,
        reminder.tag
      );
    }

    if (!deliveredNativeWeb || this.emitInAppWhenGranted) {
      this.onInAppReminder?.(reminder);
    }
  }

  private async showBrowserNotification(
    title: string,
    body: string,
    tag: string
  ): Promise<boolean> {
    if (!isWebNotificationSupported() || window.Notification.permission !== 'granted') {
      return false;
    }

    if (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      navigator.serviceWorker?.controller
    ) {
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration?.showNotification) {
          await registration.showNotification(title, {
            body,
            tag,
            icon: '/assets/attendx-emblem.svg',
          });
          return true;
        }
      } catch (error) {
        logger.debug('notifications.web.sw_fallback_to_window', { error });
      }
    }

    try {
      new window.Notification(title, { body, tag });
      return true;
    } catch (error) {
      logger.warn('notifications.web.display_failed', { error, tag });
      return false;
    }
  }
}
