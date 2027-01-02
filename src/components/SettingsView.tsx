import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Download,
  Info,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sun,
  User,
  X,
} from 'lucide-react';
import { validateProfileInput, validateUserSettingsInput } from '../lib/validation';
import type { DetailedHealthCheckResult } from '../services/firebase';
import type { NotificationPermissionState } from '../services/notifications';
import type {
  DayOfWeek,
  ProfileUpdateInput,
  ScheduledReminder,
  StudentProfile,
  ThemeMode,
  UserSettings,
  UserSettingsInput,
} from '../types/domain';
import { AttendXLogo } from './AttendXLogo';
import { DAY_OPTIONS } from './uiTypes';

interface SettingsViewProps {
  profile: StudentProfile;
  isAdmin?: boolean;
  settings: UserSettings;
  theme: ThemeMode;
  onChangeTheme: (next: ThemeMode) => void;
  permissionState: NotificationPermissionState;
  scheduledCount: number;
  nextReminder: ScheduledReminder | null;
  isNative: boolean;
  onUpdateProfile: (input: ProfileUpdateInput) => Promise<void>;
  onSaveSettings: (input: UserSettingsInput) => Promise<void>;
  onRequestPermission: () => Promise<NotificationPermissionState>;
  onSendTestNotification: () => Promise<void>;
  onOpenTimetable: () => void;
  onExportData: () => Promise<unknown>;
  onResetSemester: () => Promise<{ clearedLogs: number }>;
  onSendPasswordReset: (email: string) => Promise<void>;
  onChangePassword: (currentPwd: string, nextPwd: string) => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  onSignOut: () => void;
  checkHealth: (options?: { timeoutMs?: number }) => Promise<DetailedHealthCheckResult>;
}

type ModalKind = 'profile' | 'account' | 'privacy' | 'about' | null;

export function SettingsView({
  profile,
  isAdmin = false,
  settings,
  theme,
  onChangeTheme,
  permissionState,
  scheduledCount,
  nextReminder,
  isNative,
  onUpdateProfile,
  onSaveSettings,
  onRequestPermission,
  onSendTestNotification,
  onOpenTimetable,
  onExportData,
  onResetSemester,
  onSendPasswordReset,
  onChangePassword,
  onDeleteAccount,
  onSignOut,
  checkHealth,
}: SettingsViewProps) {
  const [modal, setModal] = useState<ModalKind>(null);

  // Notification toggles (live persist on toggle + explicit save)
  const [classRemindersEnabled, setClassRemindersEnabled] = useState(
    settings.classRemindersEnabled
  );
  const [attendanceAlertsEnabled, setAttendanceAlertsEnabled] = useState(
    settings.attendanceAlertsEnabled
  );
  const [dailySummaryEnabled, setDailySummaryEnabled] = useState(
    settings.dailySummaryEnabled
  );
  const [dailySummaryTime, setDailySummaryTime] = useState(settings.dailySummaryTime);
  const [weeklyReportEnabled, setWeeklyReportEnabled] = useState(
    settings.weeklyReportEnabled
  );
  const [leadMinutes, setLeadMinutes] = useState(String(settings.leadMinutes));
  const [pushEnabled, setPushEnabled] = useState(settings.pushEnabled);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSavedNotice, setSettingsSavedNotice] = useState<string | null>(null);

  // Profile editor state
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [collegeName, setCollegeName] = useState(profile.collegeName);
  const [course, setCourse] = useState(profile.course);
  const [branch, setBranch] = useState(profile.branch);
  const [semesterLabel, setSemesterLabel] = useState(profile.semesterLabel);
  const [academicSession, setAcademicSession] = useState(profile.academicSession);
  const [targetPercentage, setTargetPercentage] = useState(String(profile.targetPercentage));
  const [workingDays, setWorkingDays] = useState<DayOfWeek[]>(profile.workingDays);
  const [semesterStartDate, setSemesterStartDate] = useState(profile.semesterStartDate);
  const [semesterEndDate, setSemesterEndDate] = useState(profile.semesterEndDate);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);

  // Account management state
  const [curPassword, setCurPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [accountMsg, setAccountMsg] = useState<string | null>(null);
  const [accountErr, setAccountErr] = useState<string | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  // Diagnostics
  const [health, setHealth] = useState<DetailedHealthCheckResult | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);

  useEffect(() => {
    setDisplayName(profile.displayName);
    setCollegeName(profile.collegeName);
    setCourse(profile.course);
    setBranch(profile.branch);
    setSemesterLabel(profile.semesterLabel);
    setAcademicSession(profile.academicSession);
    setTargetPercentage(String(profile.targetPercentage));
    setWorkingDays(profile.workingDays);
    setSemesterStartDate(profile.semesterStartDate);
    setSemesterEndDate(profile.semesterEndDate);
  }, [profile]);

  useEffect(() => {
    setClassRemindersEnabled(settings.classRemindersEnabled);
    setAttendanceAlertsEnabled(settings.attendanceAlertsEnabled);
    setDailySummaryEnabled(settings.dailySummaryEnabled);
    setDailySummaryTime(settings.dailySummaryTime);
    setWeeklyReportEnabled(settings.weeklyReportEnabled);
    setLeadMinutes(String(settings.leadMinutes));
    setPushEnabled(settings.pushEnabled);
  }, [settings]);

  const runHealthCheck = useCallback(async () => {
    setHealthLoading(true);
    try {
      const result = await checkHealth({ timeoutMs: 5000 });
      setHealth(result);
    } finally {
      setHealthLoading(false);
    }
  }, [checkHealth]);

  useEffect(() => {
    if (!isAdmin) return;
    void runHealthCheck();
  }, [isAdmin, runHealthCheck]);

  async function persistSettings(overrides: Partial<UserSettingsInput> = {}) {
    const payload: UserSettingsInput = {
      theme,
      enabled: true,
      leadMinutes: Number(leadMinutes || 10),
      classRemindersEnabled,
      attendanceAlertsEnabled,
      dailySummaryEnabled,
      dailySummaryTime,
      weeklyReportEnabled,
      webEnabled: true,
      mobileLocalEnabled: true,
      pushEnabled,
      fcmToken: settings.fcmToken ?? null,
      ...(settings.timeZone ? { timeZone: settings.timeZone } : {}),
      ...overrides,
    };

    const check = validateUserSettingsInput(payload);
    if (!check.ok || !check.data) {
      setSettingsError(Object.values(check.errors)[0] ?? 'Invalid settings.');
      return;
    }

    setSettingsError(null);
    setSettingsSavedNotice(null);
    setSettingsSaving(true);
    try {
      await onSaveSettings(check.data);
      setSettingsSavedNotice('Saved to database');
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSettingsSaving(false);
    }
  }

  function handleThemeSelect(next: ThemeMode) {
    onChangeTheme(next);
    void persistSettings({ theme: next });
  }

  async function handleSaveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload: ProfileUpdateInput = {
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
      ...(profile.academicYearEndDate
        ? { academicYearEndDate: profile.academicYearEndDate }
        : {}),
      ...(profile.avatarColor ? { avatarColor: profile.avatarColor } : {}),
      ...(profile.avatarStyle ? { avatarStyle: profile.avatarStyle } : {}),
      onboardingCompleted: true,
    };

    const check = validateProfileInput(payload);
    if (!check.ok || !check.data) {
      setProfileError(Object.values(check.errors)[0] ?? 'Check profile fields.');
      return;
    }

    setProfileError(null);
    setProfileSaving(true);
    try {
      await onUpdateProfile(check.data);
      setModal(null);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleExport() {
    setAccountErr(null);
    setAccountBusy(true);
    try {
      const data = await onExportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendx-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setAccountMsg('Backup downloaded.');
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function handlePasswordChange(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setAccountErr(null);
    setAccountMsg(null);
    setAccountBusy(true);
    try {
      await onChangePassword(curPassword, newPassword);
      setCurPassword('');
      setNewPassword('');
      setAccountMsg('Password updated successfully.');
    } catch (err) {
      setAccountErr(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setAccountBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4 sm:space-y-6">
      {/* Appearance Card matching reference Settings screen */}
      <section aria-label="Appearance settings" className="attendx-card ax100-set-section p-4 sm:p-6">
        <h2 className="font-display text-[17px] font-extrabold text-[var(--text-primary)] sm:text-lg">
          Appearance
        </h2>
        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
          Light, Dark, or match your device setting.
        </p>

        <div
          role="radiogroup"
          aria-label="Theme preference"
          className="mt-4 grid grid-cols-3 gap-2 rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-1.5"
        >
          {(
            [
              { id: 'light', label: 'Light', icon: Sun },
              { id: 'dark', label: 'Dark', icon: Moon },
              { id: 'system', label: 'System', icon: Monitor },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = theme === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleThemeSelect(item.id)}
                className={`attendx-press ax-hover-lift flex items-center justify-center gap-2 rounded-2xl py-2.5 text-xs font-bold transition ${
                  active
                    ? 'ax30-theme-active bg-[var(--primary)] text-white shadow-sm shadow-[var(--primary-glow)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Notifications Card matching reference toggles */}
      <section aria-label="Notifications settings" className="attendx-card ax-tilt-surface p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="ax-micro-tag flex h-9 w-9 items-center justify-center rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)]">
              <Bell className="ax-time-bell-chime h-4 w-4" aria-hidden="true" />
            </div>
            <h2 className="font-display text-[17px] font-extrabold text-[var(--text-primary)] sm:text-lg">
              Notifications
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-[var(--bg-subtle)] px-3 py-1 text-[11px] font-bold capitalize text-[var(--text-secondary)]">
              Permission: {permissionState}
            </span>
            {permissionState !== 'granted' ? (
              <button
                type="button"
                onClick={() => void onRequestPermission()}
                className="rounded-full border border-[var(--primary-border)] bg-[var(--primary-soft)] px-3 py-1 text-[11px] font-bold text-[var(--primary)] transition hover:bg-[var(--primary)] hover:text-white"
              >
                Enable Notification Access
              </button>
            ) : null}
          </div>
        </div>

        {settingsError ? (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3 py-2 text-xs font-bold text-[var(--primary)]"
          >
            {settingsError}
          </div>
        ) : null}

        <div className="ax-micro-divider mt-4 divide-y divide-[var(--border-subtle)]">
          {[
            {
              label: 'Class Reminders',
              desc: `${leadMinutes} minutes before every scheduled class`,
              checked: classRemindersEnabled,
              onToggle: (val: boolean) => {
                setClassRemindersEnabled(val);
                if (val && permissionState === 'default') {
                  void onRequestPermission();
                }
                void persistSettings({ classRemindersEnabled: val });
              },
            },
            {
              label: 'Attendance Alerts',
              desc: 'Alert when attendance drops below or recovers to target',
              checked: attendanceAlertsEnabled,
              onToggle: (val: boolean) => {
                setAttendanceAlertsEnabled(val);
                if (val && permissionState === 'default') {
                  void onRequestPermission();
                }
                void persistSettings({ attendanceAlertsEnabled: val });
              },
            },
            {
              label: 'Daily Summary',
              desc: `Daily recap scheduled at ${dailySummaryTime}`,
              checked: dailySummaryEnabled,
              onToggle: (val: boolean) => {
                setDailySummaryEnabled(val);
                if (val && permissionState === 'default') {
                  void onRequestPermission();
                }
                void persistSettings({ dailySummaryEnabled: val });
              },
            },
            {
              label: 'Weekly Report',
              desc: 'Sunday evening weekly attendance & projection summary',
              checked: weeklyReportEnabled,
              onToggle: (val: boolean) => {
                setWeeklyReportEnabled(val);
                if (val && permissionState === 'default') {
                  void onRequestPermission();
                }
                void persistSettings({ weeklyReportEnabled: val });
              },
            },
            {
              label: 'Push Notifications',
              desc: 'Get reminders even when the app is closed',
              checked: pushEnabled,
              onToggle: (val: boolean) => {
                setPushEnabled(val);
                void persistSettings({ pushEnabled: val });
              },
            },
          ].map((row) => (
            <label
              key={row.label}
              className="flex cursor-pointer items-center justify-between gap-4 py-3.5 first:pt-1"
            >
              <div>
                <p className="text-sm font-bold text-[var(--text-primary)]">{row.label}</p>
                <p className="text-xs text-[var(--text-secondary)]">{row.desc}</p>
              </div>
              <span className="relative inline-flex shrink-0 items-center">
                <input
                  type="checkbox"
                  checked={row.checked}
                  onChange={(e) => row.onToggle(e.target.checked)}
                  className="sr-only"
                />
                <span aria-hidden="true" className="attendx-switch-track">
                  <span className="attendx-switch-thumb" />
                </span>
              </span>
            </label>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-[var(--border-subtle)] pt-4 sm:gap-3">
          <div>
            <label
              htmlFor="set-lead-minutes"
              className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
            >
              Lead Time (Min)
            </label>
            <input
              id="set-lead-minutes"
              type="number"
              min={1}
              max={60}
              value={leadMinutes}
              onChange={(e) => setLeadMinutes(e.target.value)}
              onBlur={() => {
                const parsed = Number(leadMinutes);
                if (
                  Number.isInteger(parsed) &&
                  parsed >= 1 &&
                  parsed <= 60 &&
                  parsed !== settings.leadMinutes
                ) {
                  void persistSettings({ leadMinutes: parsed });
                }
              }}
              className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm sm:w-32"
            />
          </div>
          <div>
            <label
              htmlFor="set-summary-time"
              className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
            >
              Daily Summary
            </label>
            <input
              id="set-summary-time"
              type="time"
              value={dailySummaryTime}
              onChange={(e) => setDailySummaryTime(e.target.value)}
              onBlur={() => {
                if (
                  dailySummaryTime &&
                  dailySummaryTime !== settings.dailySummaryTime
                ) {
                  void persistSettings({ dailySummaryTime });
                }
              }}
              className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm sm:w-36"
            />
          </div>
        </div>

        {isAdmin ? (
          <div className="mt-4 rounded-xl bg-[var(--bg-subtle)]/70 p-3 text-xs text-[var(--text-secondary)]">
            <p className="font-bold text-[var(--text-primary)]">
              Active queue ({isNative ? 'Android' : 'Web'}): {scheduledCount} upcoming reminder(s)
            </p>
            <p className="mt-0.5">
              {nextReminder ? `Next: ${nextReminder.body}` : 'No upcoming reminders today.'}
            </p>
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={settingsSaving}
            onClick={() => void persistSettings()}
            className="attendx-pill-cta px-4 py-2 text-xs font-bold disabled:opacity-60"
          >
            {settingsSaving ? 'Saving...' : 'Save Timing'}
          </button>
          {settingsSavedNotice ? (
            <span className="text-xs font-semibold text-[var(--status-safe)]">
              {settingsSavedNotice}
            </span>
          ) : null}
          {isAdmin ? (
            <button
              type="button"
              onClick={() => void onSendTestNotification()}
              className="rounded-full bg-[var(--primary-soft)] px-4 py-2 text-xs font-bold text-[var(--primary)]"
            >
              Send Test Reminder
            </button>
          ) : null}
        </div>
      </section>

      {/* Menu Rows matching reference Settings screen */}
      <section aria-label="Account and app menu" className="attendx-card divide-y divide-[var(--border-subtle)] overflow-hidden">
        {[
          {
            label: 'Profile & Attendance Target',
            sub: `${profile.displayName} • ${profile.collegeName} • ${profile.targetPercentage}% target`,
            icon: User,
            onClick: () => setModal('profile'),
          },
          {
            label: 'Timetable & Subject Management',
            sub: 'Edit weekly classes, rooms & subjects',
            icon: CalendarDays,
            onClick: onOpenTimetable,
          },
          {
            label: 'Account Management',
            sub: 'Password, backup, reset & account removal',
            icon: ShieldAlert,
            onClick: () => {
              setAccountErr(null);
              setAccountMsg(null);
              setModal('account');
            },
          },
          {
            label: 'Privacy Policy',
            sub: 'How AttendX protects your records',
            icon: Shield,
            onClick: () => setModal('privacy'),
          },
          {
            label: 'About AttendX',
            sub: 'AttendX • Track. Plan. Stay Safe.',
            icon: Info,
            onClick: () => setModal('about'),
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[var(--bg-subtle)]/55 sm:px-5 sm:py-4"
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <Icon
                  className="h-5 w-5 shrink-0 text-[var(--text-primary)] opacity-85"
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-[15px] font-medium text-[var(--text-primary)]">
                    {item.label}
                  </p>
                  <p className="truncate text-xs text-[var(--text-secondary)]">{item.sub}</p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-secondary)] opacity-75" aria-hidden="true" />
            </button>
          );
        })}

        <button
          type="button"
          onClick={onSignOut}
          className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left text-[var(--status-risk)] transition hover:bg-[var(--status-risk-soft)]/45 sm:px-5 sm:py-4"
        >
          <div className="flex items-center gap-3.5">
            <LogOut className="h-5 w-5 shrink-0" strokeWidth={1.85} aria-hidden="true" />
            <span className="text-[15px] font-medium">Logout</span>
          </div>
          <ChevronRight className="h-4 w-4 opacity-75" aria-hidden="true" />
        </button>
      </section>

      {/* Admin-Only Diagnostics Card */}
      {isAdmin ? (
        <section aria-label="System health and diagnostics" className="attendx-card p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
              <h2 className="font-display text-base font-extrabold text-[var(--text-primary)]">
                App Status
              </h2>
              <span className="rounded-full bg-[var(--accent-gold-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent-gold)]">
                Admin Only
              </span>
            </div>
            <button
              type="button"
              onClick={() => void runHealthCheck()}
              disabled={healthLoading}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${healthLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Check</span>
            </button>
          </div>

          {health ? (
            <div className="mt-3 space-y-3">
              <div
                className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-bold ${
                  health.ok
                    ? 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
                    : 'bg-[var(--bg-banner-tint)] text-[var(--primary)]'
                }`}
              >
                {health.ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{health.detail}</span>
              </div>
              <dl className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                <div className="rounded-xl bg-[var(--bg-subtle)]/70 p-2.5">
                  <dt className="text-[var(--text-secondary)]">Service</dt>
                  <dd className="font-bold text-[var(--text-primary)]">
                    {health.service} v{health.version}
                  </dd>
                </div>
                <div className="rounded-xl bg-[var(--bg-subtle)]/70 p-2.5">
                  <dt className="text-[var(--text-secondary)]">Account</dt>
                  <dd className="font-bold text-[var(--text-primary)]">
                    {health.authReady ? 'Ready' : 'Not Ready'}
                  </dd>
                </div>
                <div className="rounded-xl bg-[var(--bg-subtle)]/70 p-2.5">
                  <dt className="text-[var(--text-secondary)]">Data</dt>
                  <dd className="font-bold text-[var(--text-primary)]">
                    {health.firestoreReachable ? 'Connected' : 'Offline'}
                  </dd>
                </div>
                <div className="rounded-xl bg-[var(--bg-subtle)]/70 p-2.5">
                  <dt className="text-[var(--text-secondary)]">Speed</dt>
                  <dd className="tabular-nums font-bold text-[var(--text-primary)]">
                    {health.latencyMs !== null ? `${health.latencyMs} ms` : '—'}
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Profile Editor Modal */}
      {modal === 'profile' ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit profile and target"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in max-h-[90dvh] w-full max-w-lg overflow-y-auto p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                Edit Profile &amp; Target
              </h2>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="Close profile dialog"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {profileError ? (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3 py-2 text-xs font-bold text-[var(--primary)]"
              >
                {profileError}
              </div>
            ) : null}

            <form onSubmit={handleSaveProfile} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="set-name" className="mb-1 block text-xs font-semibold">
                    Full Name *
                  </label>
                  <input
                    id="set-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="set-college" className="mb-1 block text-xs font-semibold">
                    College Name *
                  </label>
                  <input
                    id="set-college"
                    type="text"
                    value={collegeName}
                    onChange={(e) => setCollegeName(e.target.value)}
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="set-course" className="mb-1 block text-xs font-semibold">
                    Course *
                  </label>
                  <input
                    id="set-course"
                    type="text"
                    value={course}
                    onChange={(e) => setCourse(e.target.value)}
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="set-branch" className="mb-1 block text-xs font-semibold">
                    Branch *
                  </label>
                  <input
                    id="set-branch"
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="set-semester" className="mb-1 block text-xs font-semibold">
                    Semester *
                  </label>
                  <input
                    id="set-semester"
                    type="text"
                    value={semesterLabel}
                    onChange={(e) => setSemesterLabel(e.target.value)}
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="set-session" className="mb-1 block text-xs font-semibold">
                    Academic Session *
                  </label>
                  <input
                    id="set-session"
                    type="text"
                    value={academicSession}
                    onChange={(e) => setAcademicSession(e.target.value)}
                    className="attendx-input w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="set-target" className="mb-1 block text-xs font-semibold">
                    Attendance Target % *
                  </label>
                  <input
                    id="set-target"
                    type="number"
                    min={0}
                    max={100}
                    value={targetPercentage}
                    onChange={(e) => setTargetPercentage(e.target.value)}
                    className="attendx-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="set-sem-start" className="mb-1 block text-xs font-semibold">
                      Sem Start
                    </label>
                    <input
                      id="set-sem-start"
                      type="date"
                      value={semesterStartDate}
                      onChange={(e) => setSemesterStartDate(e.target.value)}
                      className="attendx-input tabular-nums w-full rounded-xl px-2 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="set-sem-end" className="mb-1 block text-xs font-semibold">
                      Sem End
                    </label>
                    <input
                      id="set-sem-end"
                      type="date"
                      value={semesterEndDate}
                      onChange={(e) => setSemesterEndDate(e.target.value)}
                      className="attendx-input tabular-nums w-full rounded-xl px-2 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold">Working Days</p>
                <div className="flex flex-wrap gap-1.5">
                  {DAY_OPTIONS.map((d) => {
                    const active = workingDays.includes(d.value);
                    return (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() =>
                          setWorkingDays((prev) =>
                            prev.includes(d.value)
                              ? prev.length > 1
                                ? prev.filter((x) => x !== d.value)
                                : prev
                              : [...prev, d.value]
                          )
                        }
                        className={`rounded-full px-3 py-1 text-xs font-bold ${
                          active
                            ? 'bg-[var(--primary)] text-white'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {d.short}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="attendx-pill-cta px-5 py-2 text-xs font-bold disabled:opacity-60"
                >
                  {profileSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Account Management Modal */}
      {modal === 'account' ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Account management"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in max-h-[90dvh] w-full max-w-md space-y-3.5 overflow-y-auto p-5 sm:space-y-4 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                Account Management
              </h2>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="Close account dialog"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="rounded-xl bg-[var(--bg-subtle)] p-3 text-xs">
              <p className="font-bold text-[var(--text-primary)]">{profile.displayName}</p>
              <p className="text-[var(--text-secondary)]">{profile.email}</p>
            </div>

            {accountErr ? (
              <p
                role="alert"
                className="rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3 py-2 text-xs font-bold text-[var(--primary)]"
              >
                {accountErr}
              </p>
            ) : null}
            {accountMsg ? (
              <p
                role="status"
                className="rounded-xl bg-[var(--status-safe-soft)] px-3 py-2 text-xs font-bold text-[var(--status-safe)]"
              >
                {accountMsg}
              </p>
            ) : null}

            <form onSubmit={handlePasswordChange} className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
              <p className="text-xs font-bold text-[var(--text-primary)]">Change Password</p>
              <input
                type="password"
                placeholder="Current password"
                value={curPassword}
                onChange={(e) => setCurPassword(e.target.value)}
                className="attendx-input w-full rounded-xl px-3 py-2 text-xs"
              />
              <input
                type="password"
                placeholder="New password (min 6 chars)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="attendx-input w-full rounded-xl px-3 py-2 text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={accountBusy}
                  className="attendx-pill-cta px-4 py-2 text-xs font-bold disabled:opacity-60"
                >
                  Update Password
                </button>
                <button
                  type="button"
                  disabled={accountBusy}
                  onClick={() => {
                    setAccountErr(null);
                    void onSendPasswordReset(profile.email)
                      .then(() => setAccountMsg('Password reset email sent.'))
                      .catch((e) =>
                        setAccountErr(e instanceof Error ? e.message : 'Unable to send reset.')
                      );
                  }}
                  className="rounded-full border border-[var(--border-subtle)] px-3.5 py-2 text-xs font-bold"
                >
                  Send Reset Email
                </button>
              </div>
            </form>

            <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
              <button
                type="button"
                disabled={accountBusy}
                onClick={() => void handleExport()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-xs font-bold"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download Attendance Backup</span>
              </button>

              {!confirmResetOpen ? (
                <button
                  type="button"
                  onClick={() => setConfirmResetOpen(true)}
                  className="w-full rounded-xl border border-[var(--border-subtle)] px-4 py-2.5 text-xs font-bold text-[var(--text-primary)]"
                >
                  Reset Semester Logs
                </button>
              ) : (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--primary-border)] p-3">
                  <span className="text-xs font-bold">Clear all attendance logs?</span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmResetOpen(false)}
                      className="rounded-full border px-3 py-1 text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={accountBusy}
                      onClick={() => {
                        setAccountBusy(true);
                        void onResetSemester()
                          .then((res) => {
                            setConfirmResetOpen(false);
                            setAccountMsg(`Cleared ${res.clearedLogs} log(s).`);
                          })
                          .catch((e) =>
                            setAccountErr(
                              e instanceof Error ? e.message : 'Unable to reset semester.'
                            )
                          )
                          .finally(() => setAccountBusy(false));
                      }}
                      className="attendx-pill-cta px-3 py-1 text-xs font-bold"
                    >
                      Confirm Reset
                    </button>
                  </div>
                </div>
              )}

              {!confirmDeleteOpen ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="w-full rounded-xl bg-[var(--primary-soft)] px-4 py-2.5 text-xs font-bold text-[var(--primary)]"
                >
                  Delete Account Permanently
                </button>
              ) : (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--primary)] bg-[var(--bg-banner-tint)] p-3">
                  <span className="text-xs font-bold text-[var(--primary)]">
                    Delete account &amp; all data?
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="rounded-full border px-3 py-1 text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={accountBusy}
                      onClick={() => {
                        setAccountBusy(true);
                        void onDeleteAccount()
                          .catch((e) =>
                            setAccountErr(
                              e instanceof Error ? e.message : 'Delete account failed.'
                            )
                          )
                          .finally(() => setAccountBusy(false));
                      }}
                      className="attendx-pill-cta px-3 py-1 text-xs font-bold"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Privacy Policy Modal */}
      {modal === 'privacy' ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Privacy Policy"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in max-h-[90dvh] w-full max-w-md space-y-3 overflow-y-auto p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                Privacy Policy
              </h2>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="Close privacy policy"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              <p>
                AttendX keeps your profile, subjects, timetable, and attendance records private to
                your account.
              </p>
              <p>
                No other student can view, edit, or delete your attendance data.
              </p>
              <p>
                Notification preferences are only used to send class reminders, target alerts, and
                summaries. You can download your backup or delete your account anytime in Account
                Management.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* About AttendX Modal matching Section 14 */}
      {modal === 'about' ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="About AttendX"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in max-h-[90dvh] w-full max-w-sm space-y-3.5 overflow-y-auto p-5 text-center sm:space-y-4 sm:p-6">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="Close about dialog"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-col items-center gap-2">
              <AttendXLogo size={56} />
              <h2 className="font-display text-2xl font-extrabold text-[var(--text-primary)]">
                AttendX
              </h2>
              <p className="text-sm font-semibold text-[var(--primary)]">
                Track. Plan. Stay Safe.
              </p>
              <p className="mt-2 text-xs font-medium text-[var(--text-secondary)]">
                Designed &amp; Created by{' '}
                <strong className="text-[var(--text-primary)]">Shaurya Bhatia</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModal(null)}
              className="attendx-pill-cta w-full py-2.5 text-xs font-bold"
            >
              Done
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
