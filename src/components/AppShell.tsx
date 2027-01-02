import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  BellRing,
  Calculator,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Database,
  Home,
  LayoutDashboard,
  LogOut,
  Moon,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { ScheduledReminder, StudentProfile, ThemeMode } from '../types/domain';
import { AmbientBackdrop } from './AmbientBackdrop';
import { AttendXAiLogo, AttendXLogo, BrandFooter } from './AttendXLogo';
import { InstallAppButton } from './InstallAppButton';
import { ProfileAvatarBadge } from './ProfileAvatar';
import {
  AVATAR_CHARACTERS,
  AVATAR_COLORS,
  type AppTab,
  type AvatarStyleId,
  type ToastMessage,
} from './uiTypes';

interface AppShellProps {
  profile: StudentProfile | null;
  isAdmin?: boolean;
  adminConsoleOnly?: boolean;
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onSignOut: () => void;
  authBusy?: boolean;
  isDark: boolean;
  onToggleTheme: (next: ThemeMode) => void;
  reminders: ScheduledReminder[];
  onDismissReminder: (tag: string) => void;
  toasts: ToastMessage[];
  onDismissToast: (id: string) => void;
  onOpenAiChat?: () => void;
  onUpdateAvatarColor?: (hex: string) => Promise<void>;
  onUpdateAvatarStyle?: (style: AvatarStyleId) => Promise<void>;
  children: ReactNode;
}

const DESKTOP_NAV: ReadonlyArray<{
  id: AppTab;
  label: string;
  mobileLabel: string;
  icon: typeof LayoutDashboard;
  mobileIcon: typeof Home;
  adminOnly?: boolean;
}> = [
    { id: 'home', label: 'Dashboard', mobileLabel: 'Home', icon: LayoutDashboard, mobileIcon: Home },
    { id: 'bunk', label: 'Safe Bunk', mobileLabel: 'Safe Bunk', icon: Calculator, mobileIcon: Calculator },
    { id: 'timetable', label: 'Timetable', mobileLabel: 'Timetable', icon: CalendarDays, mobileIcon: CalendarDays },
    { id: 'analytics', label: 'Analytics', mobileLabel: 'Analytics', icon: BarChart3, mobileIcon: BarChart3 },
    { id: 'backend', label: 'Backend', mobileLabel: 'Backend', icon: Database, mobileIcon: Database, adminOnly: true },
    { id: 'settings', label: 'Settings', mobileLabel: 'Settings', icon: Settings, mobileIcon: Settings },
  ];

function avatarStyleStorageKey(uid: string): string {
  return `attendx_avatar_style_${uid}`;
}

function readStoredAvatarStyle(uid?: string): AvatarStyleId {
  if (!uid || typeof window === 'undefined' || !window.localStorage) return 'boy-1';
  try {
    const raw = window.localStorage.getItem(avatarStyleStorageKey(uid));
    if (AVATAR_CHARACTERS.some((opt) => opt.id === raw)) {
      return raw as AvatarStyleId;
    }
  } catch {
    // Ignore storage read failures in private mode
  }
  return 'boy-1';
}

function saveStoredAvatarStyle(uid: string, style: AvatarStyleId): void {
  if (!uid || typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(avatarStyleStorageKey(uid), style);
  } catch {
    // Ignore storage quota failures
  }
}

export function AppShell({
  profile,
  isAdmin = false,
  adminConsoleOnly = false,
  activeTab,
  onSelectTab,
  onSignOut,
  authBusy = false,
  isDark,
  onToggleTheme,
  reminders,
  onDismissReminder,
  toasts,
  onDismissToast,
  onOpenAiChat,
  onUpdateAvatarColor,
  onUpdateAvatarStyle,
  children,
}: AppShellProps) {
  const firstName = profile?.displayName?.trim().split(/\s+/)[0] || 'Student';
  const visibleDesktopNav = adminConsoleOnly
    ? DESKTOP_NAV.filter((item) => item.id === 'backend')
    : DESKTOP_NAV.filter((item) => !item.adminOnly || isAdmin);
  // Bottom taskbar omits Settings so it lives inside the top-right Avatar (SB) menu.
  const visibleMobileNav = adminConsoleOnly
    ? visibleDesktopNav
    : visibleDesktopNav.filter((item) => item.id !== 'settings');
  const activeTabTitle =
    visibleDesktopNav.find((item) => item.id === activeTab)?.label ??
    (adminConsoleOnly ? 'Backend' : 'Dashboard');
  const mobileHeaderTitle =
    activeTab === 'home' && profile ? `Hi, ${firstName}` : activeTabTitle;
  const isLongMobileTitle = mobileHeaderTitle.length > 11;

  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [avatarStyleOverride, setAvatarStyleOverride] = useState<{
    uid: string;
    style: AvatarStyleId;
  } | null>(null);
  const [pendingAvatarColor, setPendingAvatarColor] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);

  const activeAvatarStyle: AvatarStyleId =
    avatarStyleOverride && avatarStyleOverride.uid === profile?.uid
      ? avatarStyleOverride.style
      : profile?.avatarStyle ?? readStoredAvatarStyle(profile?.uid);
  const activeAvatarColor = pendingAvatarColor ?? profile?.avatarColor ?? '#D7193F';

  useEffect(() => {
    if (!avatarMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setAvatarMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAvatarMenuOpen(false);
        triggerBtnRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [avatarMenuOpen]);

  useEffect(() => {
    if (profile?.uid && profile.avatarStyle) {
      saveStoredAvatarStyle(profile.uid, profile.avatarStyle);
    }
  }, [profile?.uid, profile?.avatarStyle]);

  async function handleSelectAvatarStyle(style: AvatarStyleId) {
    if (!profile) return;
    saveStoredAvatarStyle(profile.uid, style);
    setAvatarStyleOverride({ uid: profile.uid, style });
    try {
      await onUpdateAvatarStyle?.(style);
    } catch {
      // Error surfaced via parent toast while keeping local preview intact
    }
  }

  async function handleSelectAvatarColor(hex: string) {
    if (!profile) return;
    setPendingAvatarColor(hex);
    try {
      await onUpdateAvatarColor?.(hex);
    } catch {
      // Error surfaced via parent toast
    } finally {
      setPendingAvatarColor(null);
    }
  }

  return (
    <div className="relative z-0 flex min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <AmbientBackdrop variant="app" zClassName="-z-10" />

      {/* Desktop Left Sidebar */}
      <aside className="relative z-20 hidden border-r border-white/[0.08] bg-[var(--sidebar-bg)] text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:justify-between lg:p-5">
        <div className="space-y-8">
          <div className="flex items-center gap-3 px-2 pt-1">
            <div className="ax-brand-shield transition-transform duration-300 hover:scale-105">
              <AttendXLogo size={38} />
            </div>
            <div>
              <span className="font-display text-lg font-extrabold tracking-tight text-white">
                AttendX
              </span>
              <p className="text-[11px] font-medium text-neutral-400">
                Track. Plan. Stay Safe.
              </p>
            </div>
          </div>

          <nav aria-label="Primary navigation" className="space-y-1.5">
            {visibleDesktopNav.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`ax-hover-lift group relative flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-sm transition-all duration-200 ${isActive
                    ? 'ax-nav-tab-active bg-[var(--primary)] font-semibold text-white shadow-sm'
                    : 'font-medium text-neutral-400 hover:bg-white/[0.07] hover:text-white'
                    }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 transition-transform duration-200 ${isActive ? 'ax-nav-icon-pop scale-105' : 'group-hover:translate-x-0.5'
                      }`}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 border-t border-white/10 pt-4">
          {profile && !adminConsoleOnly ? (
            <button
              type="button"
              onClick={() => onSelectTab('settings')}
              className="flex w-full items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2.5 text-left transition hover:bg-white/[0.08]"
            >
              <ProfileAvatarBadge
                color={activeAvatarColor}
                styleId={activeAvatarStyle}
                className="h-9 w-9"
              />
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-white">{profile.displayName}</p>
                <p className="truncate text-[11px] text-neutral-400">
                  {profile.semesterLabel} • {profile.targetPercentage}% goal
                </p>
              </div>
            </button>
          ) : null}

          <button
            type="button"
            onClick={onSignOut}
            disabled={authBusy}
            className="flex w-full items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-medium text-neutral-300 transition hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area (no z-index trap so z-50 modals cleanly cover fixed navbars) */}
      <div className="flex min-w-0 flex-1 flex-col pb-28 lg:pb-0">
        {/* Top Bar (Desktop header & Mobile greeting bar) */}
        <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 backdrop-blur-xl">
          <div className="mx-auto flex min-h-[60px] max-w-6xl items-center justify-between gap-1.5 px-2.5 py-2.5 sm:min-h-[76px] sm:gap-3 sm:px-6 sm:py-4.5 lg:px-8">
            {/* Mobile Title (Clean single-line greeting sized cleanly to fit without truncation) */}
            <div className="ax30-greeting-wave flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5 lg:hidden">
              <AttendXLogo size={28} className="shrink-0 sm:h-[34px] sm:w-[34px]" />
              <h1
                className={`font-display whitespace-nowrap leading-tight font-extrabold tracking-tight text-[var(--text-primary)] ${
                  isLongMobileTitle
                    ? 'text-[15px] min-[360px]:text-[16px] min-[390px]:text-[17.5px] sm:text-[20px]'
                    : 'text-[16.5px] min-[355px]:text-[18px] min-[390px]:text-[19.5px] sm:text-[21px]'
                }`}
              >
                {mobileHeaderTitle}
              </h1>
            </div>

            {/* Desktop Page Title */}
            <div className="hidden lg:block">
              <h1 className="font-display text-2xl font-extrabold text-[var(--text-primary)]">
                {activeTabTitle}
              </h1>
              {profile && !adminConsoleOnly ? (
                <p className="mt-0.5 text-xs font-medium text-[var(--text-secondary)]">
                  {profile.collegeName} • {profile.semesterLabel} • Target {profile.targetPercentage}%
                </p>
              ) : adminConsoleOnly ? (
                <p className="mt-0.5 text-xs font-medium text-[var(--text-secondary)]">
                  Admin Backend Console
                </p>
              ) : null}
            </div>

            {/* Right Controls: Download + Theme Toggle Pill + Profile Avatar */}
            <div className="flex shrink-0 items-center gap-1 sm:gap-2.5">
              {!adminConsoleOnly ? <InstallAppButton /> : null}

              <div
                role="group"
                aria-label="Quick theme toggle"
                className="flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 shadow-xs sm:p-1"
              >
                <button
                  type="button"
                  onClick={() => onToggleTheme('light')}
                  aria-label="Switch to Light theme"
                  aria-pressed={!isDark}
                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-1.5 text-xs font-semibold transition-all duration-200 sm:px-2.5 ${!isDark
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                >
                  <Sun className={`h-3.5 w-3.5 ${!isDark ? 'ax500-sun-spin' : ''}`} aria-hidden="true" />
                  <span className="hidden sm:inline">Light</span>
                </button>
                <button
                  type="button"
                  onClick={() => onToggleTheme('dark')}
                  aria-label="Switch to Dark theme"
                  aria-pressed={isDark}
                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-1.5 text-xs font-semibold transition-all duration-200 sm:px-2.5 ${isDark
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                >
                  <Moon className={`h-3.5 w-3.5 ${isDark ? 'ax500-moon-swing' : ''}`} aria-hidden="true" />
                  <span className="hidden sm:inline">Dark</span>
                </button>
              </div>

              {adminConsoleOnly ? (
                <button
                  type="button"
                  onClick={onSignOut}
                  disabled={authBusy}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] shadow-xs transition hover:border-[var(--primary)] hover:text-[var(--primary)] disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Logout</span>
                </button>
              ) : profile ? (
                <div ref={menuContainerRef} className="relative">
                  <button
                    ref={triggerBtnRef}
                    type="button"
                    onClick={() => setAvatarMenuOpen((prev) => !prev)}
                    aria-haspopup="menu"
                    aria-expanded={avatarMenuOpen}
                    aria-label={`Account and avatar menu for ${profile.displayName}`}
                    className={`flex items-center gap-2 rounded-full border p-0.5 shadow-xs transition-all duration-200 hover:-translate-y-0.5 sm:py-1 sm:pr-3 sm:pl-1 ${avatarMenuOpen || activeTab === 'settings'
                      ? 'border-[var(--primary-border)] bg-[var(--bg-surface)] ring-2 ring-[var(--primary)]/25'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                      }`}
                  >
                    <ProfileAvatarBadge
                      color={activeAvatarColor}
                      styleId={activeAvatarStyle}
                      className="ax-ui-avatar-ring h-[26px] w-[26px] sm:h-9 sm:w-9"
                    />
                    <span className="hidden text-xs font-semibold text-[var(--text-primary)] sm:inline">
                      {firstName}
                    </span>
                  </button>

                  {avatarMenuOpen ? (
                    <div
                      role="menu"
                      aria-label="Profile avatar and settings menu"
                      className="attendx-card animate-modal-in absolute top-full right-0 z-50 mt-2 max-h-[calc(100dvh-5.5rem)] w-[min(19.5rem,calc(100vw-1.5rem))] overflow-y-auto p-3.5 shadow-2xl sm:p-4"
                    >
                      <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] pb-3.5">
                        <ProfileAvatarBadge
                          color={activeAvatarColor}
                          styleId={activeAvatarStyle}
                          className="h-12 w-12 shadow-sm"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-display truncate text-sm font-extrabold text-[var(--text-primary)]">
                            {profile.displayName}
                          </p>
                          <p className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
                            {profile.email || `${profile.semesterLabel} • ${profile.targetPercentage}% goal`}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-3 border-b border-[var(--border-subtle)] py-3.5">
                        <span className="block text-[11px] font-bold tracking-wide text-[var(--text-secondary)] uppercase">
                          Choose Avatar
                        </span>

                        <div
                          role="group"
                          aria-label="Avatar style options"
                          className="grid grid-cols-4 gap-2"
                        >
                          {AVATAR_CHARACTERS.map((opt) => {
                            const isSelected = activeAvatarStyle === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => void handleSelectAvatarStyle(opt.id)}
                                aria-pressed={isSelected}
                                aria-label={opt.accessibleLabel}
                                className={`flex items-center justify-center rounded-full p-1 transition-all active:scale-95 ${isSelected
                                  ? 'bg-[var(--primary-soft)] ring-2 ring-[var(--primary)] shadow-xs'
                                  : 'hover:bg-[var(--bg-subtle)]'
                                  }`}
                              >
                                <ProfileAvatarBadge
                                  color={activeAvatarColor}
                                  styleId={opt.id}
                                  className="h-11 w-11"
                                />
                              </button>
                            );
                          })}
                        </div>

                        <div
                          role="group"
                          aria-label="Avatar color options"
                          className="flex items-center justify-between gap-1.5 pt-0.5"
                        >
                          {AVATAR_COLORS.map((hex) => {
                            const isSelected =
                              activeAvatarColor.toUpperCase() === hex.toUpperCase();
                            return (
                              <button
                                key={hex}
                                type="button"
                                onClick={() => void handleSelectAvatarColor(hex)}
                                aria-pressed={isSelected}
                                aria-label={`Avatar color ${hex}`}
                                className={`flex h-6 w-6 items-center justify-center rounded-full border border-white/25 transition-transform hover:scale-110 ${isSelected
                                  ? 'ring-2 ring-[var(--text-primary)] ring-offset-2 ring-offset-[var(--bg-surface)]'
                                  : ''
                                  }`}
                                style={{ backgroundColor: hex }}
                              >
                                {isSelected ? (
                                  <Check className="h-3 w-3 stroke-[3] text-white" aria-hidden="true" />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1 pt-2.5">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAvatarMenuOpen(false);
                            onSelectTab('settings');
                          }}
                          className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-left transition ${activeTab === 'settings'
                            ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                            }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-[var(--primary)]">
                              <Settings className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <span>
                              <span className="font-display block text-xs font-extrabold">
                                Settings
                              </span>
                              <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
                                Profile, target &amp; alerts
                              </span>
                            </span>
                          </span>
                          <ChevronRight className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          disabled={authBusy}
                          onClick={() => {
                            setAvatarMenuOpen(false);
                            onSignOut();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-bold text-[var(--primary)] transition hover:bg-[var(--primary-soft)]/70 disabled:opacity-50"
                        >
                          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--primary-soft)]">
                            <LogOut className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span>Logout</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : isAdmin ? (
                <button
                  type="button"
                  onClick={onSignOut}
                  disabled={authBusy}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--primary-border)] bg-[var(--primary-soft)] px-3 py-1.5 text-xs font-bold text-[var(--primary)] transition hover:opacity-90 disabled:opacity-50 lg:hidden"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Logout</span>
                </button>
              ) : null}
            </div>
          </div>
        </header>

        {/* In-App Reminders Banner */}
        {reminders.length > 0 ? (
          <div
            aria-live="polite"
            role="status"
            className="mx-auto mt-3 w-full max-w-6xl space-y-2 px-4 sm:px-6 lg:px-8"
          >
            {reminders.map((reminder) => (
              <div
                key={reminder.tag}
                className="animate-fade-slide flex items-center justify-between gap-3 rounded-2xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-4 py-3 shadow-sm backdrop-blur-xs"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[var(--primary)] text-white shadow-xs">
                    <BellRing className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="font-display text-sm font-bold text-[var(--text-primary)]">
                      {reminder.title}
                    </p>
                    <p className="text-xs font-medium text-[var(--text-secondary)]">
                      {reminder.body}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDismissReminder(reminder.tag)}
                  aria-label={`Dismiss reminder ${reminder.subjectName}`}
                  className="rounded-full p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {/* Toast Stack */}
        {toasts.length > 0 ? (
          <div
            aria-live="polite"
            role="status"
            className="pointer-events-none fixed right-4 bottom-[calc(8.75rem+env(safe-area-inset-bottom,0px))] z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2 lg:bottom-24"
          >
            {toasts.map((toast) => {
              const toneClasses =
                toast.tone === 'error'
                  ? 'border-[var(--primary)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  : toast.tone === 'success'
                    ? 'border-[var(--primary-border)] bg-[#14161D] text-white dark:bg-[#1E212B]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]';
              return (
                <div
                  key={toast.id}
                  className={`pointer-events-auto ax-ui-toast-in relative flex items-center justify-between gap-3 overflow-hidden rounded-[20px] border px-4 py-3 text-sm font-medium shadow-xl ${toneClasses}`}
                >
                  <span
                    aria-hidden="true"
                    className="ax20-toast-progress absolute inset-x-0 bottom-0 h-[2.5px] bg-[var(--primary)]"
                  />
                  {toast.tone === 'success' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34D399]" aria-hidden="true" />
                  ) : null}
                  <span className="flex-1">{toast.message}</span>
                  {toast.onUndo ? (
                    <button
                      type="button"
                      onClick={() => {
                        toast.onUndo?.();
                        onDismissToast(toast.id);
                      }}
                      className="rounded-full bg-[var(--primary)] px-3 py-1 text-xs font-bold text-white hover:opacity-90"
                    >
                      {toast.undoLabel || 'Undo'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onDismissToast(toast.id)}
                    aria-label="Dismiss notification"
                    className="rounded-md p-1 opacity-75 hover:opacity-100"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}

        {/* Main Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-3.5 sm:px-6 sm:py-6 lg:px-8">
          {children}
        </main>

        <div className="hidden lg:block">
          <BrandFooter />
        </div>
      </div>

      {/* Floating Right-Side AI Companion Orb */}
      {onOpenAiChat && !adminConsoleOnly ? (
        <button
          type="button"
          onClick={onOpenAiChat}
          aria-label="Ask AttendX AI"
          title="Chat with AttendX AI"
          className="attendx-ai-cta ax20-ai-orb ax-nav-fab-dock fixed right-3.5 bottom-[calc(5.35rem+env(safe-area-inset-bottom,0px))] z-40 inline-flex h-12 w-12 shrink-0 items-center justify-center ring-2 ring-white/30 shadow-xl lg:right-6 lg:bottom-6 lg:w-auto lg:gap-2 lg:pr-4 lg:pl-3"
        >
          <span
            aria-hidden="true"
            className="ax100-ai-halo pointer-events-none absolute -inset-1 rounded-full border border-dashed border-[#F5C97B]/55"
          />
          <span className="relative flex h-7 w-7 shrink-0 items-center justify-center text-white">
            <AttendXAiLogo size={26} />
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--primary)] bg-[#34D399]"
            />
          </span>
          <span className="hidden text-xs font-extrabold whitespace-nowrap lg:inline">
            AttendX AI
          </span>
        </button>
      ) : null}

      {/* Floating Frosted Pill Mobile Bottom Dock */}
      {(() => {
        const mobileSlotCount = adminConsoleOnly ? 2 : visibleMobileNav.length;
        const activeMobileIdx = visibleMobileNav.findIndex((item) => item.id === activeTab);
        return (
          <nav
            aria-label="Mobile navigation"
            className={`attendx-mobile-dock fixed inset-x-2.5 bottom-[max(0.45rem,env(safe-area-inset-bottom,0px))] z-30 grid ${
              adminConsoleOnly
                ? 'grid-cols-2'
                : visibleMobileNav.length >= 5
                  ? 'grid-cols-5'
                  : 'grid-cols-4'
            } rounded-[24px] border border-[var(--border-subtle)] px-1 py-1.5 lg:hidden`}
          >
            {mobileSlotCount > 0 && activeMobileIdx >= 0 ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-1 inset-y-1.5 flex"
              >
                <div
                  className="ax-flag-dock-slider flex h-full flex-col items-center pt-0"
                  style={{
                    width: `${100 / mobileSlotCount}%`,
                    transform: `translate3d(${activeMobileIdx * 100}%, 0, 0)`,
                  }}
                >
                  <span className="h-[3px] w-6 rounded-full bg-[var(--primary)] shadow-[0_2px_8px_var(--primary)]" />
                  <span className="mt-1 flex h-7 w-11 rounded-full bg-[var(--primary-soft)] shadow-xs" />
                </div>
              </div>
            ) : null}
            {visibleMobileNav.map((item) => {
              const Icon = item.mobileIcon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`font-display relative z-10 flex min-h-[54px] flex-col items-center justify-center gap-1 px-0.5 py-1 text-[10.5px] leading-tight tracking-[-0.01em] transition-colors duration-200 sm:text-[11px] ${isActive
                    ? 'font-bold text-[var(--primary)]'
                    : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                >
                  <span
                    className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${isActive ? 'ax20-nav-bounce' : ''}`}
                  >
                    <Icon
                      className="h-[18px] w-[18px]"
                      aria-hidden="true"
                    />
                  </span>
                  <span className="max-w-full truncate">{item.mobileLabel}</span>
                </button>
              );
            })}
            {adminConsoleOnly ? (
              <button
                type="button"
                onClick={onSignOut}
                disabled={authBusy}
                className="font-display relative z-10 flex min-h-[54px] flex-col items-center justify-center gap-1 px-0.5 py-1 text-[10.5px] leading-tight tracking-[-0.01em] font-medium text-[var(--text-secondary)] transition-colors duration-200 hover:text-[var(--primary)] disabled:opacity-50 sm:text-[11px]"
              >
                <span className="flex h-7 w-11 items-center justify-center rounded-full">
                  <LogOut className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <span className="max-w-full truncate">Logout</span>
              </button>
            ) : null}
          </nav>
        );
      })()}
    </div>
  );
}
