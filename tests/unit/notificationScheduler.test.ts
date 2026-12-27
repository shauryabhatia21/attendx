import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ATTENDX_CHANNEL_ID,
  CapacitorNotificationAdapter,
  NotificationScheduler,
  WebNotificationAdapter,
  computeScheduledReminders,
  hashReminderId,
  type NotificationAdapter,
} from '../../src/services/notifications';
import type { Subject, TimetableSlot, UserSettings } from '../../src/types/domain';

const {
  mockIsNativePlatform,
  mockGetPlatform,
  mockLocalCheckPermissions,
  mockLocalRequestPermissions,
  mockLocalGetPending,
  mockLocalCancel,
  mockLocalSchedule,
  mockLocalCreateChannel,
  mockPushCheckPermissions,
  mockPushRequestPermissions,
  mockPushAddListener,
  mockPushRegister,
} = vi.hoisted(() => ({
  mockIsNativePlatform: vi.fn(() => true),
  mockGetPlatform: vi.fn(() => 'android'),
  mockLocalCheckPermissions: vi.fn(async () => ({ display: 'granted' })),
  mockLocalRequestPermissions: vi.fn(async () => ({ display: 'granted' })),
  mockLocalGetPending: vi.fn(async () => ({
    notifications: [] as Array<{ id: number; extra?: unknown }>,
  })),
  mockLocalCancel: vi.fn(async () => undefined),
  mockLocalSchedule: vi.fn(async () => undefined),
  mockLocalCreateChannel: vi.fn(async () => undefined),
  mockPushCheckPermissions: vi.fn(async () => ({ receive: 'granted' })),
  mockPushRequestPermissions: vi.fn(async () => ({ receive: 'granted' })),
  mockPushAddListener: vi.fn(async () => ({ remove: vi.fn(async () => undefined) })),
  mockPushRegister: vi.fn(async () => undefined),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: mockIsNativePlatform,
    getPlatform: mockGetPlatform,
  },
}));

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: mockLocalCheckPermissions,
    requestPermissions: mockLocalRequestPermissions,
    getPending: mockLocalGetPending,
    cancel: mockLocalCancel,
    schedule: mockLocalSchedule,
    createChannel: mockLocalCreateChannel,
  },
}));

vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: {
    checkPermissions: mockPushCheckPermissions,
    requestPermissions: mockPushRequestPermissions,
    addListener: mockPushAddListener,
    register: mockPushRegister,
  },
}));

const SUBJECTS: Subject[] = [
  {
    id: 'sub-ds',
    name: 'Data Structures',
    code: 'CS201',
    color: '#D7193F',
    initialAttended: 0,
    initialTotal: 0,
    loggedAttended: 0,
    loggedTotal: 0,
  },
];

const DEFAULT_SETTINGS: UserSettings = {
  theme: 'system',
  enabled: true,
  leadMinutes: 10,
  classRemindersEnabled: true,
  attendanceAlertsEnabled: true,
  dailySummaryEnabled: true,
  dailySummaryTime: '20:00',
  weeklyReportEnabled: true,
  webEnabled: true,
  mobileLocalEnabled: true,
  pushEnabled: false,
  fcmToken: null,
};

describe('notificationScheduler — AttendX pre-class, daily, and weekly alerts', () => {
  it('generates deterministic 31-bit IDs and computes 10-min pre-class + daily + weekly reminders', () => {
    expect(hashReminderId('2026-04-06__slot-1')).toBeGreaterThanOrEqual(1);
    expect(hashReminderId('2026-04-06__slot-1')).toBeLessThanOrEqual(2_147_483_647);

    // Monday 2026-04-06 08:30 -> 7-day window includes Sunday 2026-04-12 weekly report
    const now = new Date(2026, 3, 6, 8, 30, 0, 0);
    const slots: TimetableSlot[] = [
      {
        id: 'slot-ds',
        subjectId: 'sub-ds',
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:00',
        room: 'B-201',
        active: true,
      },
    ];

    const reminders = computeScheduledReminders({
      slots,
      subjects: SUBJECTS,
      settings: DEFAULT_SETTINGS,
      now,
      windowDays: 7,
      workingDays: [1, 2, 3, 4, 5],
    });

    expect(reminders[0]).toMatchObject({
      kind: 'pre_class',
      title: 'Class in 10 mins',
      body: 'Data Structures starts at 9:00 AM • B-201',
    });
    expect(reminders.some((r) => r.kind === 'daily_summary')).toBe(true);
    expect(reminders.some((r) => r.kind === 'weekly_report')).toBe(true);
  });

  it('serializes overlapping sync calls safely', async () => {
    let pending: string[] = [];
    let call = 0;
    const adapter: NotificationAdapter = {
      platform: 'capacitor',
      getPermissionState: async () => 'granted',
      requestPermission: async () => 'granted',
      cancelAllAttendX: async () => {
        await new Promise((r) => setTimeout(r, 10));
        pending = [];
      },
      scheduleMany: async (reminders) => {
        call += 1;
        await new Promise((r) => setTimeout(r, call === 1 ? 40 : 5));
        pending.push(...reminders.map((r) => r.slotId));
      },
    };

    const now = new Date(2026, 3, 6, 8, 0, 0, 0);
    const scheduler = new NotificationScheduler(adapter, () => now);
    await Promise.all([
      scheduler.sync({
        slots: [{ id: 'old', subjectId: 'sub-ds', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', active: true }],
        subjects: SUBJECTS,
        settings: { ...DEFAULT_SETTINGS, dailySummaryEnabled: false, weeklyReportEnabled: false },
        windowDays: 1,
      }),
      scheduler.sync({
        slots: [{ id: 'new', subjectId: 'sub-ds', dayOfWeek: 1, startTime: '11:00', endTime: '12:00', active: true }],
        subjects: SUBJECTS,
        settings: { ...DEFAULT_SETTINGS, dailySummaryEnabled: false, weeklyReportEnabled: false },
        windowDays: 1,
      }),
    ]);

    expect(pending).toEqual(['new']);
  });
});

describe('WebNotificationAdapter & CapacitorNotificationAdapter', () => {
  const originalNotification = window.Notification;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      writable: true,
      value: originalNotification,
    });
  });

  it('fires Web Notification at 10-min pre-class mark and triggers in-app fallback', async () => {
    const mockCtor = vi.fn();
    Object.defineProperty(mockCtor, 'permission', { configurable: true, get: () => 'granted' });
    Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: mockCtor });

    const now = new Date(2026, 3, 6, 8, 30, 0, 0);
    vi.setSystemTime(now);
    const onInApp = vi.fn();
    const adapter = new WebNotificationAdapter({ clock: () => new Date(), onInAppReminder: onInApp });

    const reminders = computeScheduledReminders({
      slots: [{ id: 'slot-1', subjectId: 'sub-ds', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', active: true }],
      subjects: SUBJECTS,
      settings: { ...DEFAULT_SETTINGS, dailySummaryEnabled: false, weeklyReportEnabled: false },
      now,
      windowDays: 1,
    });

    await adapter.scheduleMany(reminders, now);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(mockCtor).toHaveBeenCalledTimes(1);
    expect(onInApp).toHaveBeenCalledTimes(1);
  });

  it('cancels existing AttendX notifications and schedules on attendx_classes channel on Android', async () => {
    vi.useRealTimers();
    mockLocalGetPending.mockResolvedValue({
      notifications: [
        { id: 101, extra: { source: 'attendx', attendXTag: 'old' } },
        { id: 202, extra: { source: 'other' } },
      ],
    });
    const now = new Date(2026, 3, 6, 8, 30, 0, 0);
    const adapter = new CapacitorNotificationAdapter(() => now);
    const scheduler = new NotificationScheduler(adapter, () => now);

    await scheduler.sync({
      slots: [{ id: 'slot-ds', subjectId: 'sub-ds', dayOfWeek: 1, startTime: '09:00', endTime: '10:00', room: 'B-201', active: true }],
      subjects: SUBJECTS,
      settings: { ...DEFAULT_SETTINGS, dailySummaryEnabled: false, weeklyReportEnabled: false },
      windowDays: 7,
    });

    expect(mockLocalCancel).toHaveBeenCalledWith({ notifications: [{ id: 101 }] });
    expect(mockLocalCreateChannel).toHaveBeenCalledWith(
      expect.objectContaining({ id: ATTENDX_CHANNEL_ID })
    );
    expect(mockLocalSchedule).toHaveBeenCalledTimes(1);

    // Guarded push registration does not throw if google-services.json is absent
    mockPushRegister.mockRejectedValueOnce(new Error('Missing google-services.json'));
    await expect(
      adapter.registerPushIfEnabled({ ...DEFAULT_SETTINGS, pushEnabled: true })
    ).resolves.toBeUndefined();
  });
});
