import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { logger } from '../lib/logger';
import { registerWebPushMessaging } from '../services/firebase';
import {
  CapacitorNotificationAdapter,
  NotificationScheduler,
  WebNotificationAdapter,
  type Clock,
  type NotificationPermissionState,
} from '../services/notifications';
import type {
  DayOfWeek,
  ScheduledReminder,
  Subject,
  TimetableSlot,
  UserSettings,
} from '../types/domain';

export interface UseClassRemindersOptions {
  slots: TimetableSlot[];
  subjects: Subject[];
  settings: UserSettings;
  workingDays?: readonly DayOfWeek[];
  cancelledTags?: ReadonlySet<string>;
  enabled?: boolean;
  onInAppReminder?: (reminder: ScheduledReminder) => void;
  onPushToken?: (token: string) => void;
  clock?: Clock;
}

export interface UseClassRemindersResult {
  permissionState: NotificationPermissionState;
  scheduledCount: number;
  scheduledReminders: ScheduledReminder[];
  nextReminder: ScheduledReminder | null;
  isNative: boolean;
  requestPermissions: () => Promise<NotificationPermissionState>;
  sendTestNotification: () => Promise<void>;
  notifyImmediate: (title: string, body: string, tag?: string) => Promise<void>;
  rescheduleNow: () => Promise<ScheduledReminder[]>;
}

function getMsUntilNextLocalMidnight(now: Date): number {
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    1,
    0
  );
  return Math.max(1000, nextMidnight.getTime() - now.getTime());
}

export function useClassReminders(
  options: UseClassRemindersOptions
): UseClassRemindersResult {
  const {
    slots,
    subjects,
    settings,
    workingDays,
    cancelledTags,
    enabled = true,
    onInAppReminder,
    onPushToken,
    clock = () => new Date(),
  } = options;

  const isNative = Capacitor.isNativePlatform();
  const windowDays = isNative ? 7 : 2;

  const onInAppReminderRef = useRef(onInAppReminder);
  const onPushTokenRef = useRef(onPushToken);
  const clockRef = useRef(clock);

  useEffect(() => {
    onInAppReminderRef.current = onInAppReminder;
  }, [onInAppReminder]);

  useEffect(() => {
    onPushTokenRef.current = onPushToken;
  }, [onPushToken]);

  useEffect(() => {
    clockRef.current = clock;
  }, [clock]);

  const { scheduler, capacitorAdapter } = useMemo(() => {
    const getNow = () => clockRef.current();
    if (isNative) {
      const cap = new CapacitorNotificationAdapter(getNow);
      return {
        scheduler: new NotificationScheduler(cap, getNow),
        capacitorAdapter: cap,
      };
    }
    const web = new WebNotificationAdapter({
      clock: getNow,
      onInAppReminder: (reminder) => onInAppReminderRef.current?.(reminder),
    });
    return {
      scheduler: new NotificationScheduler(web, getNow),
      capacitorAdapter: null,
    };
  }, [isNative]);

  const [permissionState, setPermissionState] = useState<NotificationPermissionState>('prompt');
  const [scheduledReminders, setScheduledReminders] = useState<ScheduledReminder[]>([]);

  const syncSequenceRef = useRef(0);

  const effectiveEnabled =
    enabled &&
    settings.enabled &&
    (isNative ? settings.mobileLocalEnabled : settings.webEnabled);

  const effectiveSettings = useMemo<UserSettings>(
    () => ({
      ...settings,
      enabled: effectiveEnabled,
    }),
    [settings, effectiveEnabled]
  );

  const rescheduleNow = useCallback(async (): Promise<ScheduledReminder[]> => {
    const seq = ++syncSequenceRef.current;
    try {
      const result = await scheduler.sync({
        slots,
        subjects,
        settings: effectiveSettings,
        windowDays,
        workingDays,
        cancelledTags,
      });

      if (seq === syncSequenceRef.current) {
        setScheduledReminders(result);
      }
      return result;
    } catch (error) {
      logger.warn('notifications.hook.reschedule_failed', { error });
      if (seq === syncSequenceRef.current) {
        setScheduledReminders([]);
      }
      return [];
    }
  }, [scheduler, slots, subjects, effectiveSettings, windowDays, workingDays, cancelledTags]);

  const requestPermissions = useCallback(async (): Promise<NotificationPermissionState> => {
    const nextState = await scheduler.requestPermission();
    setPermissionState(nextState);
    if (nextState === 'granted') {
      await rescheduleNow();
    }
    return nextState;
  }, [scheduler, rescheduleNow]);

  const notifyImmediate = useCallback(
    async (title: string, body: string, tag?: string): Promise<void> => {
      await scheduler.sendImmediate({
        title,
        body,
        tag: tag ?? `attendx_alert_${Date.now()}`,
      });
    },
    [scheduler]
  );

  const sendTestNotification = useCallback(async (): Promise<void> => {
    const lead = effectiveSettings.leadMinutes || 10;
    await notifyImmediate(
      `Class in ${lead} mins`,
      'AttendX reminder check • Your next class starts shortly',
      `attendx_test_${Date.now()}`
    );
  }, [notifyImmediate, effectiveSettings.leadMinutes]);

  useEffect(() => {
    let active = true;
    void scheduler.getPermissionState().then((state) => {
      if (active) {
        setPermissionState(state);
      }
    });
    return () => {
      active = false;
      scheduler.dispose();
    };
  }, [scheduler]);

  useEffect(() => {
    clockRef.current = clock;
    void rescheduleNow();
  }, [clock, rescheduleNow]);

  useEffect(() => {
    if (!enabled || !settings.enabled || !settings.pushEnabled) {
      return;
    }
    if (capacitorAdapter) {
      void capacitorAdapter.registerPushIfEnabled(settings, (token) => {
        onPushTokenRef.current?.(token);
      });
      return;
    }
    if (permissionState === 'granted') {
      void registerWebPushMessaging((payload) => {
        void scheduler.sendImmediate({
          title: payload.title,
          body: payload.body,
          tag: payload.tag,
        });
      }).then((token) => {
        if (token) {
          onPushTokenRef.current?.(token);
        }
      });
    }
  }, [capacitorAdapter, enabled, settings, permissionState, scheduler]);

  useEffect(() => {
    let rolloverTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const armMidnightTimer = () => {
      const delayMs = getMsUntilNextLocalMidnight(clockRef.current());
      rolloverTimer = setTimeout(() => {
        if (cancelled) return;
        void rescheduleNow().finally(() => {
          if (!cancelled) {
            armMidnightTimer();
          }
        });
      }, delayMs);
    };

    armMidnightTimer();

    return () => {
      cancelled = true;
      if (rolloverTimer !== undefined) {
        clearTimeout(rolloverTimer);
      }
    };
  }, [clock, rescheduleNow]);

  const preClassNext = scheduledReminders.find((r) => r.kind === 'pre_class') ?? null;

  return {
    permissionState,
    scheduledCount: scheduledReminders.length,
    scheduledReminders,
    nextReminder: preClassNext ?? scheduledReminders[0] ?? null,
    isNative,
    requestPermissions,
    sendTestNotification,
    notifyImmediate,
    rescheduleNow,
  };
}
