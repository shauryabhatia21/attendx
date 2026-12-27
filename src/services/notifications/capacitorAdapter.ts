import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import {
  LocalNotifications,
  type LocalNotificationSchema,
} from '@capacitor/local-notifications';
import { PushNotifications } from '@capacitor/push-notifications';
import { logger } from '../../lib/logger';
import type { ScheduledReminder, UserSettings } from '../../types/domain';
import {
  hashReminderId,
  type Clock,
  type ImmediateNotificationPayload,
  type NotificationAdapter,
  type NotificationPermissionState,
} from './scheduler';

export const ATTENDX_CHANNEL_ID = 'attendx_classes';

function mapCapacitorPermission(value: string | undefined): NotificationPermissionState {
  if (value === 'granted') return 'granted';
  if (value === 'denied') return 'denied';
  if (value === 'prompt' || value === 'prompt-with-rationale') return 'prompt';
  return 'unsupported';
}

function isAttendXExtra(extra: unknown): boolean {
  if (!extra || typeof extra !== 'object') {
    return false;
  }
  const record = extra as Record<string, unknown>;
  return record.source === 'attendx' || typeof record.attendXTag === 'string';
}

export class CapacitorNotificationAdapter implements NotificationAdapter {
  readonly platform = 'capacitor' as const;

  private readonly knownIds = new Set<number>();
  private readonly pushListeners: PluginListenerHandle[] = [];
  private readonly clock: Clock;
  private channelInitialized = false;
  private pushRegistered = false;

  constructor(clock: Clock = () => new Date()) {
    this.clock = clock;
  }

  async getPermissionState(): Promise<NotificationPermissionState> {
    try {
      const status = await LocalNotifications.checkPermissions();
      return mapCapacitorPermission(status.display);
    } catch (error) {
      logger.warn('notifications.capacitor.check_permissions_failed', { error });
      return 'unsupported';
    }
  }

  async requestPermission(): Promise<NotificationPermissionState> {
    try {
      const status = await LocalNotifications.requestPermissions();
      return mapCapacitorPermission(status.display);
    } catch (error) {
      logger.warn('notifications.capacitor.request_permissions_failed', { error });
      return 'unsupported';
    }
  }

  async cancelAllAttendX(): Promise<void> {
    try {
      const pending = await LocalNotifications.getPending();
      const idsToCancel = new Set<number>();

      for (const item of pending.notifications) {
        if (isAttendXExtra(item.extra) || this.knownIds.has(item.id)) {
          idsToCancel.add(item.id);
        }
      }

      if (idsToCancel.size > 0) {
        await LocalNotifications.cancel({
          notifications: Array.from(idsToCancel, (id) => ({ id })),
        });
      }
      this.knownIds.clear();
    } catch (error) {
      logger.warn('notifications.capacitor.cancel_failed', { error });
    }
  }

  async scheduleMany(reminders: ScheduledReminder[], nowOverride?: Date): Promise<void> {
    if (reminders.length === 0) {
      return;
    }

    await this.ensureChannel();
    const nowMs = (nowOverride ?? this.clock()).getTime();

    const notifications: LocalNotificationSchema[] = [];
    for (const reminder of reminders) {
      if (reminder.triggerAt.getTime() <= nowMs) {
        continue;
      }
      notifications.push({
        id: reminder.id,
        title: reminder.title,
        body: reminder.body,
        channelId: ATTENDX_CHANNEL_ID,
        autoCancel: true,
        schedule: {
          at: reminder.triggerAt,
          allowWhileIdle: true,
        },
        extra: {
          source: 'attendx',
          attendXTag: reminder.tag,
          kind: reminder.kind,
          subjectId: reminder.subjectId,
          slotId: reminder.slotId,
          dateKey: reminder.dateKey,
        },
      });
      this.knownIds.add(reminder.id);
    }

    if (notifications.length === 0) {
      return;
    }

    await LocalNotifications.schedule({ notifications });
  }

  async sendImmediate(payload: ImmediateNotificationPayload): Promise<void> {
    await this.ensureChannel();
    const now = this.clock();
    const tag = payload.tag ?? `test__${now.getTime()}`;
    const id = hashReminderId(tag);
    this.knownIds.add(id);

    await LocalNotifications.schedule({
      notifications: [
        {
          id,
          title: payload.title,
          body: payload.body,
          channelId: ATTENDX_CHANNEL_ID,
          autoCancel: true,
          schedule: {
            at: new Date(now.getTime() + 1000),
            allowWhileIdle: true,
          },
          extra: {
            source: 'attendx',
            attendXTag: tag,
          },
        },
      ],
    });
  }

  async registerPushIfEnabled(
    settings: UserSettings,
    onToken?: (token: string) => void
  ): Promise<void> {
    if (!settings.pushEnabled || !Capacitor.isNativePlatform()) {
      return;
    }
    if (this.pushRegistered) {
      return;
    }

    try {
      const current = await PushNotifications.checkPermissions();
      const status =
        current.receive === 'granted'
          ? current
          : await PushNotifications.requestPermissions();

      if (status.receive !== 'granted') {
        logger.warn('notifications.capacitor.push_permission_denied', {
          receive: status.receive,
        });
        return;
      }

      await this.clearPushListeners();

      const regHandle = await PushNotifications.addListener('registration', (token) => {
        logger.info('notifications.capacitor.push_registered', {
          hasToken: Boolean(token?.value),
        });
        if (token?.value) {
          onToken?.(token.value);
        }
      });

      const errHandle = await PushNotifications.addListener('registrationError', (err) => {
        logger.warn('notifications.capacitor.push_registration_error', {
          error: err?.error ?? 'Unknown registration error',
        });
      });

      this.pushListeners.push(regHandle, errHandle);
      await PushNotifications.register();
      this.pushRegistered = true;
    } catch (error) {
      logger.warn('notifications.capacitor.push_unavailable', { error });
    }
  }

  dispose(): void {
    void this.clearPushListeners();
    this.pushRegistered = false;
  }

  private async ensureChannel(): Promise<void> {
    if (this.channelInitialized) {
      return;
    }
    try {
      if (Capacitor.getPlatform() === 'android') {
        await LocalNotifications.createChannel({
          id: ATTENDX_CHANNEL_ID,
          name: 'AttendX Reminders & Alerts',
          description: 'Pre-class reminders, attendance alerts, and reports from AttendX',
          importance: 4,
          visibility: 1,
          vibration: true,
        });
      }
      this.channelInitialized = true;
    } catch (error) {
      logger.warn('notifications.capacitor.channel_init_failed', { error });
    }
  }

  private async clearPushListeners(): Promise<void> {
    while (this.pushListeners.length > 0) {
      const handle = this.pushListeners.pop();
      try {
        await handle?.remove();
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}
