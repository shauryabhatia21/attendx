import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { AmbientBackdrop } from './components/AmbientBackdrop';
import { AnalyticsView } from './components/AnalyticsView';
import { AppShell } from './components/AppShell';
import { AttendXLogo, BrandFooter } from './components/AttendXLogo';
import { AuthScreen } from './components/AuthScreen';
import { BunkCalculatorCard } from './components/BunkCalculatorCard';
import { DashboardView } from './components/DashboardView';
import { OnboardingWizard } from './components/OnboardingWizard';
import { OtpVerificationScreen } from './components/OtpVerificationScreen';
import { SettingsView } from './components/SettingsView';
import { SkeletonCard } from './components/SkeletonCard';
import { TimetableView } from './components/TimetableView';
import { useAttendxGlobalMotion } from './hooks/useMotionPack';

function lazyModalWithRetry<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>
) {
  return lazy(() =>
    loader().catch(async () => {
      await new Promise((r) => setTimeout(r, 250));
      return loader();
    })
  );
}

const BackendDashboardView = lazyModalWithRetry(() =>
  import('./components/BackendDashboardView').then((m) => ({ default: m.BackendDashboardView }))
);
const AiChatbotModal = lazyModalWithRetry(() =>
  import('./components/AiChatbotModal').then((m) => ({ default: m.AiChatbotModal }))
);
const HistoryView = lazyModalWithRetry(() =>
  import('./components/HistoryView').then((m) => ({ default: m.HistoryView }))
);

class ViewErrorBoundary extends Component<
  { fallbackTitle?: string; onReset?: () => void; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="attendx-card space-y-3 p-6 text-center">
          <p className="font-display text-base font-extrabold text-[var(--text-primary)]">
            {this.props.fallbackTitle ?? 'Something needs a quick refresh'}
          </p>
          <p className="text-xs text-[var(--text-secondary)]">
            A new update was just published. Reload to view this screen cleanly.
          </p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onReset?.();
              }}
              className="rounded-full border border-[var(--border-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-primary)]"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="attendx-pill-cta px-4 py-2 text-xs font-bold"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
import {
  SUBJECT_COLORS,
  type AppDependencies,
  type AppTab,
  type AttendanceRepo,
  type OptimisticToggleHandler,
  type ToastMessage,
} from './components/uiTypes';
import type { AssistantAction } from './services/chatbot/attendanceAssistant';
import { useAuth } from './hooks/useAuth';
import { useClassReminders } from './hooks/useClassReminders';
import { useNetworkClock } from './hooks/useNetworkClock';
import { useTheme } from './hooks/useTheme';
import { summarizeOverallAttendance } from './lib/attendanceMath';
import {
  addLocalDays,
  formatLocalDateKey,
  getTodaySchedule,
  parseLocalDateKey,
} from './lib/timetable';
import {
  DEFAULT_USER_SETTINGS,
  addSubject,
  addTimetableSlot,
  checkOtpBackendHealth,
  checkSystemHealth,
  clearSetupDraft,
  deleteAdminTrackedUser,
  deleteAllUserData,
  deleteSubject,
  deleteTimetableSlot,
  deleteTrackedUserDirectoryEntry,
  deleteTrackedUserFirestoreRecordsAsAdmin,
  exportAllUserData,
  fetchAttendanceHistoryPage,
  fetchAdminFirebaseOverview,
  readStoredAdminSession,
  resetSemesterData,
  saveOnboardingSetup,
  saveSetupDraft,
  saveUserSettings,
  subscribeAdminLoginEvents,
  subscribeAdminUserDirectory,
  subscribeAttendanceLogsByDate,
  subscribeProfile,
  subscribeSemesterAttendanceLogs,
  subscribeSettings,
  subscribeSetupDraft,
  subscribeSubjects,
  subscribeTimetable,
  syncTrackedProfileMetadata,
  toggleOrSetAttendance,
  updateProfile,
  updateSubject,
  updateTimetableSlot,
  type AdminFirebaseOverviewResult,
  type DetailedHealthCheckResult,
  type LoginActivityEvent,
  type OnboardingSetupInput,
  type OnboardingSubjectDraft,
  type OtpBackendHealthStatus,
  type TrackedUserAccount,
} from './services/firebase';
import type {
  AttendanceRecord,
  AttendanceStatus,
  AvatarStyleId,
  DayOfWeek,
  ProfileUpdateInput,
  ScheduledReminder,
  SetupDraftData,
  StudentProfile,
  Subject,
  SubjectInput,
  ThemeMode,
  TimetableSlot,
  TimetableSlotInput,
  UserSettings,
  UserSettingsInput,
} from './types/domain';

const defaultRepo: AttendanceRepo = {
  subscribeProfile,
  subscribeSubjects,
  subscribeTimetable,
  subscribeAttendanceLogsByDate,
  subscribeSemesterAttendanceLogs,
  subscribeSettings,
  subscribeSetupDraft,
  saveSetupDraft,
  clearSetupDraft,
  saveOnboardingSetup,
  updateProfile,
  addSubject,
  updateSubject,
  deleteSubject,
  addTimetableSlot,
  updateTimetableSlot,
  deleteTimetableSlot,
  toggleOrSetAttendance,
  fetchAttendanceHistoryPage,
  saveUserSettings,
  resetSemesterData,
  exportAllUserData,
  deleteAllUserData,
};

interface OptimisticOp {
  opId: string;
  logId: string;
  subjectId: string;
  subjectName: string;
  slotId: string;
  date: string;
  startTime: string;
  endTime: string;
  room?: string;
  faculty?: string;
  nextStatus: AttendanceStatus | null;
  deltaAttended: number;
  deltaTotal: number;
}

interface UndoEntry {
  slot: Pick<TimetableSlot, 'id' | 'subjectId' | 'startTime' | 'endTime' | 'room' | 'faculty'>;
  subjectName: string;
  dateKey: string;
  previousStatus: AttendanceStatus | null;
}

function statusContribution(status: AttendanceStatus | null): {
  attended: number;
  total: number;
} {
  if (status === 'attended') return { attended: 1, total: 1 };
  if (status === 'absent') return { attended: 0, total: 1 };
  return { attended: 0, total: 0 };
}

function applyOptimisticLogs(
  baseLogs: AttendanceRecord[],
  dateKey: string,
  ops: OptimisticOp[]
): AttendanceRecord[] {
  const relevant = ops.filter((op) => op.date === dateKey);
  if (relevant.length === 0) return baseLogs;

  const bySlotId = new Map<string, AttendanceRecord>();
  for (const log of baseLogs) {
    bySlotId.set(log.slotId, log);
  }

  for (const op of relevant) {
    if (op.nextStatus === null) {
      bySlotId.delete(op.slotId);
    } else {
      bySlotId.set(op.slotId, {
        id: op.logId,
        subjectId: op.subjectId,
        subjectName: op.subjectName,
        slotId: op.slotId,
        date: op.date,
        startTime: op.startTime,
        endTime: op.endTime,
        ...(op.room ? { room: op.room } : {}),
        ...(op.faculty ? { faculty: op.faculty } : {}),
        status: op.nextStatus,
      });
    }
  }

  return Array.from(bySlotId.values()).sort((a, b) =>
    a.startTime.localeCompare(b.startTime)
  );
}

export function App({
  repo = defaultRepo,
  authHook = useAuth,
  clock,
  checkHealth = checkSystemHealth,
  checkOtpHealth = checkOtpBackendHealth,
  checkAdminOverview,
  adminTracking,
  initialTab,
  initialTheme,
}: AppDependencies = {}) {
  useAttendxGlobalMotion();
  const auth = authHook();
  const uid = auth.user?.uid ?? '';
  const activeUid = uid && !auth.otpRequired ? uid : '';
  const { clock: effectiveClock, isNetworkSynced } = useNetworkClock(clock);
  const hasExplicitInitialTab = initialTab !== undefined;

  const [activeTab, setActiveTab] = useState<AppTab>(initialTab ?? 'home');
  const [tabDirection, setTabDirection] = useState<'none' | 'forward' | 'backward'>('none');
  const selectTabWithMotion = useCallback(
    (nextTab: AppTab) => {
      const order: AppTab[] = ['home', 'bunk', 'timetable', 'analytics', 'backend', 'settings'];
      const curIdx = order.indexOf(activeTab);
      const nextIdx = order.indexOf(nextTab);
      if (curIdx >= 0 && nextIdx >= 0 && nextIdx !== curIdx) {
        setTabDirection(nextIdx > curIdx ? 'forward' : 'backward');
      } else {
        setTabDirection('none');
      }
      setActiveTab(nextTab);
    },
    [activeTab]
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [aiChatOpen, setAiChatOpen] = useState(false);

  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState<boolean>(Boolean(activeUid));
  const [profileLoadedUid, setProfileLoadedUid] = useState<string | null>(null);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);
  const [profileRetryNonce, setProfileRetryNonce] = useState(0);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectsLoading, setSubjectsLoading] = useState<boolean>(Boolean(activeUid));
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState<boolean>(Boolean(activeUid));
  const [setupDraft, setSetupDraft] = useState<SetupDraftData | null>(null);
  const [settings, setSettings] = useState<UserSettings>({
    ...DEFAULT_USER_SETTINGS,
    ...(initialTheme ? { theme: initialTheme } : {}),
  });

  const [trackedUsers, setTrackedUsers] = useState<TrackedUserAccount[]>(
    adminTracking?.users ?? []
  );
  const [loginEvents, setLoginEvents] = useState<LoginActivityEvent[]>(
    adminTracking?.events ?? []
  );
  const [adminTrackingLoading, setAdminTrackingLoading] = useState<boolean>(false);
  const [adminTrackingError, setAdminTrackingError] = useState<string | null>(null);
  const [adminSystemHealth, setAdminSystemHealth] = useState<DetailedHealthCheckResult | null>(
    null
  );
  const [adminOtpHealth, setAdminOtpHealth] = useState<OtpBackendHealthStatus | null>(null);
  const [adminOverview, setAdminOverview] = useState<AdminFirebaseOverviewResult | null>(null);
  const [adminCheckingHealth, setAdminCheckingHealth] = useState<boolean>(false);
  const [deletedUserIds, setDeletedUserIds] = useState<string[]>([]);

  const isAdminUser = Boolean(auth.isAdmin || profile?.role === 'admin');
  const isProfileLoading =
    Boolean(uid) && uid !== 'admin_shaurya' && (profileLoading || profileLoadedUid !== uid);
  const effectiveOnboardingCompleted = Boolean(
    profile && (profile.onboardingCompleted || subjects.length > 0 || slots.length > 0)
  );
  const adminConsoleOnly =
    isAdminUser && !isProfileLoading && (!profile || !effectiveOnboardingCompleted);
  const effectiveActiveTab: AppTab = adminConsoleOnly
    ? 'backend'
    : activeTab === 'backend' && !isAdminUser
      ? 'home'
      : activeTab;

  const authUserRef = useRef(auth.user);
  authUserRef.current = auth.user;

  const sawUnauthedOrPendingRef = useRef<boolean>(!uid || Boolean(auth.otpRequired));
  useEffect(() => {
    if (!uid || auth.otpRequired) {
      sawUnauthedOrPendingRef.current = true;
      return;
    }
    const adminNeedsOnboardingBypass =
      !isProfileLoading && (!profile || !effectiveOnboardingCompleted);
    if (
      isAdminUser &&
      !hasExplicitInitialTab &&
      (sawUnauthedOrPendingRef.current || adminNeedsOnboardingBypass)
    ) {
      sawUnauthedOrPendingRef.current = false;
      setActiveTab('backend');
    } else if (uid && !auth.otpRequired) {
      sawUnauthedOrPendingRef.current = false;
    }
  }, [
    uid,
    auth.otpRequired,
    isAdminUser,
    hasExplicitInitialTab,
    isProfileLoading,
    profile,
    effectiveOnboardingCompleted,
  ]);

  const { theme, isDark, setTheme } = useTheme(uid ? settings.theme : initialTheme);

  const todayKey = formatLocalDateKey(effectiveClock());
  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);
  const prevTodayKeyRef = useRef<string>(todayKey);

  useEffect(() => {
    const prevToday = prevTodayKeyRef.current;
    if (prevToday !== todayKey) {
      prevTodayKeyRef.current = todayKey;
      setSelectedDateKey((current) => (current === prevToday ? todayKey : current));
    }
  }, [todayKey]);
  const [todayLogs, setTodayLogs] = useState<AttendanceRecord[]>([]);
  const [selectedDateLogs, setSelectedDateLogs] = useState<AttendanceRecord[]>([]);
  const [semesterLogs, setSemesterLogs] = useState<AttendanceRecord[]>([]);

  const [optimisticOps, setOptimisticOps] = useState<OptimisticOp[]>([]);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [bannerReminders, setBannerReminders] = useState<ScheduledReminder[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const pushToast = useCallback(
    (
      tone: ToastMessage['tone'],
      message: string,
      options?: { undoLabel?: string; onUndo?: () => void }
    ) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [
        ...prev.slice(-3),
        { id, tone, message, undoLabel: options?.undoLabel, onUndo: options?.onUndo },
      ]);
      const timer = setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4500);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const dismissReminder = useCallback((tag: string) => {
    setBannerReminders((prev) => prev.filter((item) => item.tag !== tag));
  }, []);

  useEffect(() => {
    if (!activeUid) {
      setProfile(null);
      setProfileLoading(false);
      setProfileLoadedUid(null);
      setProfileLoadError(null);
      setSubjects([]);
      setSubjectsLoading(false);
      setSlots([]);
      setSlotsLoading(false);
      setSetupDraft(null);
      setSettings({ ...DEFAULT_USER_SETTINGS });
      setTodayLogs([]);
      setSelectedDateLogs([]);
      setSemesterLogs([]);
      setOptimisticOps([]);
      setUndoStack([]);
      setBannerReminders([]);
      return;
    }

    if (activeUid === 'admin_shaurya') {
      setProfile(null);
      setProfileLoading(false);
      setProfileLoadedUid(activeUid);
      setProfileLoadError(null);
      setSubjects([]);
      setSubjectsLoading(false);
      setSlots([]);
      setSlotsLoading(false);
      setSetupDraft(null);
      return;
    }

    setProfileLoading(true);
    setProfileLoadError(null);
    setSubjectsLoading(true);
    setSlotsLoading(true);

    const unsubProfile = repo.subscribeProfile(
      activeUid,
      (nextProfile) => {
        setProfile(nextProfile);
        setProfileLoadError(null);
        setProfileLoadedUid(activeUid);
        setProfileLoading(false);
      },
      (err) => {
        setProfileLoadedUid(activeUid);
        setProfileLoadError(err.message || 'Unable to load student profile.');
        setProfileLoading(false);
        if (!isAdminUser) {
          pushToast('error', err.message || 'Unable to load student profile.');
        }
      }
    );

    const unsubSubjects = repo.subscribeSubjects(
      activeUid,
      (nextSubjects) => {
        setSubjects(nextSubjects);
        setSubjectsLoading(false);
      },
      (err) => {
        setSubjectsLoading(false);
        if (!isAdminUser) {
          pushToast('error', err.message || 'Unable to load subjects.');
        }
      }
    );

    const unsubTimetable = repo.subscribeTimetable(
      activeUid,
      (nextSlots) => {
        setSlots(nextSlots);
        setSlotsLoading(false);
      },
      (err) => {
        setSlotsLoading(false);
        if (!isAdminUser) {
          pushToast('error', err.message || 'Unable to load timetable.');
        }
      }
    );

    const unsubSettings = repo.subscribeSettings(activeUid, (nextSettings) => {
      setSettings(nextSettings);
    });

    const unsubDraft = repo.subscribeSetupDraft?.(activeUid, (nextDraft) => {
      setSetupDraft(nextDraft);
    });

    return () => {
      unsubProfile();
      unsubSubjects();
      unsubTimetable();
      unsubSettings();
      unsubDraft?.();
    };
  }, [activeUid, repo, pushToast, isAdminUser, profileRetryNonce]);

  // Self-heal legacy or partially migrated accounts that already have profile & subjects in DB
  useEffect(() => {
    if (!activeUid || !profile || profile.onboardingCompleted) return;
    if (subjects.length === 0 && slots.length === 0) return;
    void repo
      .updateProfile(activeUid, {
        displayName: profile.displayName,
        collegeName: profile.collegeName,
        course: profile.course,
        branch: profile.branch,
        semesterLabel: profile.semesterLabel,
        academicSession: profile.academicSession,
        collegeCriteriaPercentage: profile.collegeCriteriaPercentage,
        targetPercentage: profile.targetPercentage,
        workingDays: profile.workingDays,
        semesterStartDate: profile.semesterStartDate,
        semesterEndDate: profile.semesterEndDate,
        ...(profile.academicYearEndDate
          ? { academicYearEndDate: profile.academicYearEndDate }
          : {}),
        ...(profile.avatarColor ? { avatarColor: profile.avatarColor } : {}),
        ...(profile.avatarStyle ? { avatarStyle: profile.avatarStyle } : {}),
        onboardingCompleted: true,
      })
      .catch(() => {});
  }, [activeUid, profile, subjects.length, slots.length, repo]);

  const refreshAdminDiagnostics = useCallback(async () => {
    setAdminCheckingHealth(true);
    try {
      const storedAdmin = readStoredAdminSession();
      const currentUser = authUserRef.current;
      const idToken =
        currentUser && typeof currentUser.getIdToken === 'function'
          ? await currentUser.getIdToken().catch(() => undefined)
          : undefined;
      const shouldFetchOverview = Boolean(checkAdminOverview || !adminTracking);
      const overviewLoader = checkAdminOverview ?? fetchAdminFirebaseOverview;

      const [sysResult, otpResult, overviewResult] = await Promise.all([
        checkHealth({ timeoutMs: 4000 }).catch(() => null),
        checkOtpHealth().catch(() => null),
        shouldFetchOverview
          ? overviewLoader({
              adminToken: storedAdmin?.adminToken,
              idToken,
            }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (sysResult) setAdminSystemHealth(sysResult);
      if (otpResult) setAdminOtpHealth(otpResult);
      if (overviewResult) setAdminOverview(overviewResult);
    } finally {
      setAdminCheckingHealth(false);
    }
  }, [checkHealth, checkOtpHealth, checkAdminOverview, adminTracking]);

  useEffect(() => {
    if (!uid || auth.otpRequired || !isAdminUser) {
      if (!adminTracking) {
        setTrackedUsers([]);
        setLoginEvents([]);
      }
      setAdminOverview(null);
      setAdminTrackingLoading(false);
      setAdminTrackingError(null);
      return;
    }

    if (adminTracking) {
      setTrackedUsers(adminTracking.users);
      setLoginEvents(adminTracking.events);
      setAdminTrackingLoading(false);
      return;
    }

    if (uid === 'admin_shaurya') {
      // Fallback admin sessions without a Firebase client token rely on /api/admin/overview.
      setAdminTrackingLoading(false);
      setAdminTrackingError(null);
      return;
    }

    setAdminTrackingLoading(true);
    setAdminTrackingError(null);

    const unsubUsers = subscribeAdminUserDirectory(
      (users) => {
        setTrackedUsers(users);
        setAdminTrackingLoading(false);
      },
      (err) => {
        setAdminTrackingLoading(false);
        setAdminTrackingError(err.message);
      }
    );

    const unsubEvents = subscribeAdminLoginEvents(
      (events) => {
        setLoginEvents(events);
      },
      (err) => {
        setAdminTrackingError(err.message);
      }
    );

    return () => {
      unsubUsers();
      unsubEvents();
    };
  }, [uid, auth.otpRequired, isAdminUser, adminTracking]);

  const mergedTrackedUsers = useMemo(() => {
    const deletedSet = new Set(deletedUserIds);
    const byUid = new Map<string, TrackedUserAccount>();
    for (const user of adminOverview?.users ?? []) {
      if (!deletedSet.has(user.uid)) byUid.set(user.uid, user);
    }
    for (const user of trackedUsers) {
      if (deletedSet.has(user.uid)) continue;
      const existing = byUid.get(user.uid);
      if (!existing) {
        byUid.set(user.uid, user);
      } else {
        byUid.set(user.uid, {
          ...existing,
          ...user,
          role: existing.role === 'admin' || user.role === 'admin' ? 'admin' : 'student',
          emailVerified: existing.emailVerified || user.emailVerified,
          onboardingCompleted: existing.onboardingCompleted || user.onboardingCompleted,
          loginCount: Math.max(existing.loginCount, user.loginCount),
          lastLoginAt:
            existing.lastLoginAt > user.lastLoginAt ? existing.lastLoginAt : user.lastLoginAt,
        });
      }
    }
    return Array.from(byUid.values()).sort((a, b) =>
      b.lastLoginAt.localeCompare(a.lastLoginAt)
    );
  }, [adminOverview, trackedUsers, deletedUserIds]);

  const mergedLoginEvents = useMemo(() => {
    const deletedSet = new Set(deletedUserIds);
    const byKey = new Map<string, LoginActivityEvent>();
    for (const evt of adminOverview?.events ?? []) {
      if (!deletedSet.has(evt.uid)) byKey.set(evt.id, evt);
    }
    for (const evt of loginEvents) {
      if (!deletedSet.has(evt.uid)) byKey.set(evt.id, evt);
    }
    return Array.from(byKey.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [adminOverview, loginEvents, deletedUserIds]);

  const handleDeleteTrackedUser = useCallback(
    async (targetUser: TrackedUserAccount) => {
      if (targetUser.role === 'admin' || targetUser.uid === 'admin_shaurya') {
        throw new Error('Admin account cannot be deleted from this panel.');
      }
      const storedAdmin = readStoredAdminSession();
      const currentUser = authUserRef.current;
      const idToken =
        currentUser && typeof currentUser.getIdToken === 'function'
          ? await currentUser.getIdToken().catch(() => undefined)
          : undefined;

      const serverRes = await deleteAdminTrackedUser({
        uid: targetUser.uid,
        email: targetUser.email,
        adminToken: storedAdmin?.adminToken,
        idToken,
      });

      let deletedOnlyFirestore = false;
      if (!serverRes.ok) {
        if (
          serverRes.code === 'FIREBASE_ADMIN_NOT_CONFIGURED' &&
          uid &&
          uid !== 'admin_shaurya'
        ) {
          await deleteTrackedUserFirestoreRecordsAsAdmin(targetUser.uid);
          deletedOnlyFirestore = true;
        } else {
          throw new Error(serverRes.error || 'Unable to delete user account.');
        }
      }

      setDeletedUserIds((prev) =>
        prev.includes(targetUser.uid) ? prev : [...prev, targetUser.uid]
      );
      setTrackedUsers((prev) => prev.filter((u) => u.uid !== targetUser.uid));
      setLoginEvents((prev) => prev.filter((evt) => evt.uid !== targetUser.uid));
      setAdminOverview((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.filter((u) => u.uid !== targetUser.uid),
              events: prev.events.filter((evt) => evt.uid !== targetUser.uid),
            }
          : null
      );

      pushToast(
        deletedOnlyFirestore ? 'info' : 'success',
        deletedOnlyFirestore
          ? `Removed ${targetUser.email} from Firestore directory. Add FIREBASE_SERVICE_ACCOUNT_JSON to Vercel to delete Auth login too.`
          : `Deleted ${targetUser.email} permanently.`
      );
      void refreshAdminDiagnostics();
    },
    [uid, pushToast, refreshAdminDiagnostics]
  );

  const effectiveAdminError = adminOverview?.firebaseAdminConnected ? null : adminTrackingError;

  useEffect(() => {
    if (isAdminUser && effectiveActiveTab === 'backend' && !auth.otpRequired) {
      void refreshAdminDiagnostics();
    }
  }, [isAdminUser, effectiveActiveTab, auth.otpRequired, refreshAdminDiagnostics]);

  useEffect(() => {
    if (!activeUid) {
      setTodayLogs([]);
      return;
    }
    return repo.subscribeAttendanceLogsByDate(activeUid, todayKey, (logs) => {
      setTodayLogs(logs);
    });
  }, [activeUid, todayKey, repo]);

  useEffect(() => {
    setSelectedDateLogs([]);
    if (!activeUid || selectedDateKey === todayKey) return;
    return repo.subscribeAttendanceLogsByDate(activeUid, selectedDateKey, (logs) => {
      setSelectedDateLogs(logs);
    });
  }, [activeUid, selectedDateKey, todayKey, repo]);

  useEffect(() => {
    if (!activeUid) {
      setSemesterLogs([]);
      return;
    }
    return repo.subscribeSemesterAttendanceLogs(
      activeUid,
      profile?.semesterStartDate,
      (logs) => {
        setSemesterLogs(logs);
      }
    );
  }, [activeUid, profile?.semesterStartDate, repo]);

  const effectiveSubjects = useMemo(() => {
    if (optimisticOps.length === 0) return subjects;
    const deltaBySubject = new Map<string, { attended: number; total: number }>();
    for (const op of optimisticOps) {
      const current = deltaBySubject.get(op.subjectId) ?? { attended: 0, total: 0 };
      current.attended += op.deltaAttended;
      current.total += op.deltaTotal;
      deltaBySubject.set(op.subjectId, current);
    }

    return subjects.map((subject) => {
      const delta = deltaBySubject.get(subject.id);
      if (!delta) return subject;
      const nextAttended = Math.max(0, subject.loggedAttended + delta.attended);
      const nextTotal = Math.max(nextAttended, subject.loggedTotal + delta.total);
      return {
        ...subject,
        loggedAttended: nextAttended,
        loggedTotal: nextTotal,
      };
    });
  }, [subjects, optimisticOps]);

  const effectiveTodayLogs = useMemo(
    () => applyOptimisticLogs(todayLogs, todayKey, optimisticOps),
    [todayLogs, todayKey, optimisticOps]
  );

  const effectiveSelectedDateLogs = useMemo(() => {
    const base = selectedDateKey === todayKey ? todayLogs : selectedDateLogs;
    return applyOptimisticLogs(base, selectedDateKey, optimisticOps);
  }, [selectedDateKey, todayKey, todayLogs, selectedDateLogs, optimisticOps]);

  const handleInAppReminder = useCallback((reminder: ScheduledReminder) => {
    setBannerReminders((prev) => {
      if (prev.some((item) => item.tag === reminder.tag)) return prev;
      return [reminder, ...prev].slice(0, 3);
    });
  }, []);

  const handlePushToken = useCallback(
    (token: string) => {
      if (!uid || settings.fcmToken === token) return;
      void repo.saveUserSettings(uid, {
        ...settings,
        fcmToken: token,
      });
    },
    [uid, settings, repo]
  );

  const cancelledReminderTags = useMemo(() => {
    const tags = new Set<string>();
    for (const log of semesterLogs) {
      if (log.status === 'cancelled') {
        tags.add(`${log.date}__${log.slotId}`);
      }
    }
    for (const log of effectiveTodayLogs) {
      if (log.status === 'cancelled') {
        tags.add(`${log.date}__${log.slotId}`);
      }
    }
    return tags;
  }, [semesterLogs, effectiveTodayLogs]);

  const reminders = useClassReminders({
    slots,
    subjects: effectiveSubjects,
    settings,
    workingDays: profile?.workingDays,
    cancelledTags: cancelledReminderTags,
    enabled: Boolean(uid && profile?.onboardingCompleted),
    onInAppReminder: handleInAppReminder,
    onPushToken: handlePushToken,
    clock: effectiveClock,
  });

  // Below-target & Recovery transition alerts (Section 7)
  const prevMeetsTargetRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!uid || !profile?.onboardingCompleted || !settings.attendanceAlertsEnabled) {
      prevMeetsTargetRef.current = null;
      return;
    }

    const summary = summarizeOverallAttendance({
      subjects: effectiveSubjects,
      targetPct: profile.targetPercentage,
      remainingToday: 0,
      remainingSemester: 0,
      remainingYear: 0,
    });

    if (summary.total === 0) {
      prevMeetsTargetRef.current = null;
      return;
    }

    const prev = prevMeetsTargetRef.current;
    if (prev !== null && prev !== summary.meetsTarget) {
      if (!summary.meetsTarget) {
        void reminders.notifyImmediate(
          'Attendance Below Target',
          `Your overall attendance dropped to ${summary.percentage?.toFixed(1)}% (target ${profile.targetPercentage}%). Attend ${summary.classesNeeded} class(es) to recover.`
        );
      } else {
        void reminders.notifyImmediate(
          'Attendance Recovered!',
          `Great job! Your attendance is back at ${summary.percentage?.toFixed(1)}%, meeting your ${profile.targetPercentage}% target.`
        );
      }
    }
    prevMeetsTargetRef.current = summary.meetsTarget;
  }, [
    uid,
    profile?.onboardingCompleted,
    profile?.targetPercentage,
    settings.attendanceAlertsEnabled,
    effectiveSubjects,
    reminders,
  ]);

  const handleToggleAttendance: OptimisticToggleHandler = useCallback(
    async (slot, subjectName, dateKey, action, currentStatus) => {
      if (!uid) return;

      const nextStatus: AttendanceStatus | null =
        action === 'toggle'
          ? currentStatus === 'attended'
            ? null
            : 'attended'
          : action;

      const prevContrib = statusContribution(currentStatus);
      const nextContrib = statusContribution(nextStatus);
      const deltaAttended = nextContrib.attended - prevContrib.attended;
      const deltaTotal = nextContrib.total - prevContrib.total;

      const opId = `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const op: OptimisticOp = {
        opId,
        logId: `${dateKey}__${slot.id}`,
        subjectId: slot.subjectId,
        subjectName,
        slotId: slot.id,
        date: dateKey,
        startTime: slot.startTime,
        endTime: slot.endTime,
        room: slot.room,
        faculty: slot.faculty,
        nextStatus,
        deltaAttended,
        deltaTotal,
      };

      setOptimisticOps((prev) => [...prev, op]);

      try {
        const res = await repo.toggleOrSetAttendance({
          uid,
          slot,
          subjectName,
          date: dateKey,
          action,
        });

        setUndoStack((prev) => [
          ...prev.slice(-9),
          { slot, subjectName, dateKey, previousStatus: res.prevStatus },
        ]);
      } catch (err) {
        pushToast(
          'error',
          err instanceof Error
            ? `Could not save attendance: ${err.message}`
            : 'Could not save attendance. Changes were rolled back.'
        );
      } finally {
        setOptimisticOps((prev) => prev.filter((item) => item.opId !== opId));
      }
    },
    [uid, repo, pushToast]
  );

  const handleUndoLastAttendance = useCallback(async () => {
    if (!uid || undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    try {
      await repo.toggleOrSetAttendance({
        uid,
        slot: last.slot,
        subjectName: last.subjectName,
        date: last.dateKey,
        action: last.previousStatus,
      });
      pushToast('info', `Undid attendance change for ${last.subjectName}.`);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Unable to undo attendance change.'
      );
    }
  }, [uid, undoStack, repo, pushToast]);

  const handleHistoryInlineUpdate = useCallback(
    async (log: AttendanceRecord, nextStatus: AttendanceStatus | null) => {
      if (!uid) return;
      try {
        await repo.toggleOrSetAttendance({
          uid,
          slot: {
            id: log.slotId,
            subjectId: log.subjectId,
            startTime: log.startTime,
            endTime: log.endTime,
            room: log.room,
            faculty: log.faculty,
          },
          subjectName: log.subjectName,
          date: log.date,
          action: nextStatus,
        });
        pushToast('success', 'Attendance record updated.');
      } catch (err) {
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Unable to update attendance record.'
        );
        throw err;
      }
    },
    [uid, repo, pushToast]
  );

  const handleThemeToggle = useCallback(
    (nextTheme: ThemeMode) => {
      setTheme(nextTheme);
      if (activeUid && activeUid !== 'admin_shaurya') {
        void repo
          .saveUserSettings(activeUid, {
            ...DEFAULT_USER_SETTINGS,
            ...settings,
            theme: nextTheme,
          })
          .catch(() => {});
      }
    },
    [setTheme, activeUid, repo, settings]
  );

  const handleCompleteOnboarding = useCallback(
    async (payload: OnboardingSetupInput) => {
      await repo.saveOnboardingSetup({
        ...payload,
        settings: { ...DEFAULT_USER_SETTINGS, ...settings, theme },
      });
      void syncTrackedProfileMetadata({
        uid: payload.uid,
        displayName: payload.profile.displayName,
        collegeName: payload.profile.collegeName,
        course: payload.profile.course,
        semesterLabel: payload.profile.semesterLabel,
        onboardingCompleted: true,
      }).catch(() => {});
      pushToast(
        'success',
        payload.subjects.length > 0
          ? 'Welcome to AttendX! Your timetable is ready.'
          : 'Profile saved! Open Timetable anytime to set up your schedule.'
      );
    },
    [repo, settings, theme, pushToast]
  );

  const handleSaveSetupDraft = useCallback(
    async (draft: SetupDraftData) => {
      if (!activeUid) return;
      setSetupDraft(draft);
      await repo.saveSetupDraft?.(activeUid, draft);
    },
    [activeUid, repo]
  );

  const handleDoItLaterTimetable = useCallback(
    async (draft: SetupDraftData) => {
      if (!activeUid) return;
      setSetupDraft(draft);
      await repo.saveSetupDraft?.(activeUid, draft);
      setActiveTab('home');
      pushToast('info', 'Progress saved! Re-open Timetable anytime to finish.');
    },
    [activeUid, repo, pushToast]
  );

  const handleCompleteGuidedTimetable = useCallback(
    async (result: { subjects: OnboardingSubjectDraft[]; workingDays: DayOfWeek[] }) => {
      if (!activeUid || !profile) return;
      await repo.saveOnboardingSetup({
        uid: activeUid,
        email: authUserRef.current?.email ?? profile.email ?? '',
        profile: {
          displayName: profile.displayName,
          collegeName: profile.collegeName,
          course: profile.course,
          branch: profile.branch,
          semesterLabel: profile.semesterLabel,
          academicSession: profile.academicSession,
          collegeCriteriaPercentage: profile.collegeCriteriaPercentage,
          targetPercentage: profile.targetPercentage,
          workingDays: result.workingDays,
          semesterStartDate: profile.semesterStartDate,
          semesterEndDate: profile.semesterEndDate,
          ...(profile.academicYearEndDate
            ? { academicYearEndDate: profile.academicYearEndDate }
            : {}),
          ...(profile.avatarColor ? { avatarColor: profile.avatarColor } : {}),
          ...(profile.avatarStyle ? { avatarStyle: profile.avatarStyle } : {}),
          onboardingCompleted: true,
        },
        subjects: result.subjects,
        settings: { ...DEFAULT_USER_SETTINGS, ...settings, theme },
      });
      await repo.clearSetupDraft?.(activeUid);
      setSetupDraft(null);
      void syncTrackedProfileMetadata({
        uid: activeUid,
        displayName: profile.displayName,
        collegeName: profile.collegeName,
        course: profile.course,
        semesterLabel: profile.semesterLabel,
        onboardingCompleted: true,
      }).catch(() => {});
      pushToast('success', 'Weekly timetable saved! All subjects & alerts are active.');
    },
    [activeUid, profile, repo, settings, theme, pushToast]
  );

  const handleAddSubject = useCallback(
    async (input: SubjectInput) => {
      if (!uid) return undefined;
      const created = await repo.addSubject(uid, input);
      pushToast('success', `Added "${input.name}".`);
      return created;
    },
    [uid, repo, pushToast]
  );

  const handleUpdateSubject = useCallback(
    async (subjectId: string, input: SubjectInput) => {
      if (!uid) return;
      await repo.updateSubject(uid, subjectId, input);
      pushToast('success', `Updated "${input.name}".`);
    },
    [uid, repo, pushToast]
  );

  const handleDeleteSubject = useCallback(
    async (subjectId: string) => {
      if (!uid) return 0;
      try {
        const deletedSlots = await repo.deleteSubject(uid, subjectId);
        pushToast(
          'info',
          deletedSlots > 0
            ? `Subject deleted along with ${deletedSlots} timetable slot(s).`
            : 'Subject deleted.'
        );
        return deletedSlots;
      } catch (err) {
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Unable to delete subject.'
        );
        throw err;
      }
    },
    [uid, repo, pushToast]
  );

  const handleAddSlot = useCallback(
    async (input: TimetableSlotInput) => {
      if (!uid) return;
      await repo.addTimetableSlot(uid, input);
      pushToast('success', 'Class slot added.');
    },
    [uid, repo, pushToast]
  );

  const handleUpdateSlot = useCallback(
    async (slotId: string, input: TimetableSlotInput) => {
      if (!uid) return;
      await repo.updateTimetableSlot(uid, slotId, input);
      pushToast('success', 'Class slot updated.');
    },
    [uid, repo, pushToast]
  );

  const handleDeleteSlot = useCallback(
    async (slotId: string) => {
      if (!uid) return;
      try {
        await repo.deleteTimetableSlot(uid, slotId);
        pushToast('info', 'Class slot removed.');
      } catch (err) {
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Unable to remove class slot.'
        );
        throw err;
      }
    },
    [uid, repo, pushToast]
  );

  const handleUpdateProfile = useCallback(
    async (input: ProfileUpdateInput) => {
      if (!uid) return;
      await repo.updateProfile(uid, { ...input, onboardingCompleted: true });
      void syncTrackedProfileMetadata({
        uid,
        displayName: input.displayName,
        collegeName: input.collegeName,
        course: input.course,
        semesterLabel: input.semesterLabel,
        onboardingCompleted: true,
      }).catch(() => {});
      pushToast('success', 'Profile & target updated.');
    },
    [uid, repo, pushToast]
  );

  const handleUpdateProfileFields = useCallback(
    async (patch: Partial<ProfileUpdateInput>, toastMessage: string) => {
      if (!uid || !profile) return;
      await repo.updateProfile(uid, {
        displayName: profile.displayName,
        collegeName: profile.collegeName,
        course: profile.course,
        branch: profile.branch,
        semesterLabel: profile.semesterLabel,
        academicSession: profile.academicSession,
        collegeCriteriaPercentage: profile.collegeCriteriaPercentage,
        targetPercentage: profile.targetPercentage,
        workingDays: profile.workingDays,
        semesterStartDate: profile.semesterStartDate,
        semesterEndDate: profile.semesterEndDate,
        ...(profile.academicYearEndDate
          ? { academicYearEndDate: profile.academicYearEndDate }
          : {}),
        ...(profile.avatarColor ? { avatarColor: profile.avatarColor } : {}),
        ...(profile.avatarStyle ? { avatarStyle: profile.avatarStyle } : {}),
        onboardingCompleted: true,
        ...patch,
      });
      pushToast('success', toastMessage);
    },
    [uid, profile, repo, pushToast]
  );

  const handleUpdateAvatarColor = useCallback(
    (avatarColor: string) => handleUpdateProfileFields({ avatarColor }, 'Avatar color updated.'),
    [handleUpdateProfileFields]
  );

  const handleUpdateAvatarStyle = useCallback(
    (avatarStyle: AvatarStyleId) => handleUpdateProfileFields({ avatarStyle }, 'Avatar updated.'),
    [handleUpdateProfileFields]
  );

  const handleSaveSettings = useCallback(
    async (input: UserSettingsInput) => {
      if (!uid) return;
      await repo.saveUserSettings(uid, {
        ...input,
        fcmToken: input.fcmToken ?? settings.fcmToken ?? null,
        timeZone: input.timeZone || settings.timeZone,
      });
      pushToast('success', 'Settings saved.');
    },
    [uid, repo, settings.fcmToken, settings.timeZone, pushToast]
  );

  const handleResetSemester = useCallback(async () => {
    if (!uid) return { clearedLogs: 0 };
    try {
      const result = await repo.resetSemesterData(uid);
      pushToast('info', `Cleared ${result.clearedLogs} attendance record(s).`);
      return result;
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Unable to reset semester attendance.'
      );
      throw err;
    }
  }, [uid, repo, pushToast]);

  const handleDeleteAccount = useCallback(async () => {
    if (!uid) return;
    await deleteTrackedUserDirectoryEntry(uid).catch(() => {});
    await repo.deleteAllUserData(uid);
    await auth.deleteAuthUser();
  }, [uid, repo, auth]);

  const handleNotifyError = useCallback(
    (msg: string) => {
      pushToast('error', msg);
    },
    [pushToast]
  );

  const handleMarkDateRange = useCallback(
    async (
      fromDate: string,
      toDate: string,
      status: AttendanceStatus,
      onlyUnlogged = true
    ): Promise<number> => {
      if (!uid || !profile) return 0;
      const workingSet = new Set(profile.workingDays);
      let cur = parseLocalDateKey(fromDate);
      const end = parseLocalDateKey(toDate);
      let updatedCount = 0;
      let guard = 0;

      while (cur <= end && guard < 62) {
        if (workingSet.has(cur.getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6)) {
          const dateKey = formatLocalDateKey(cur);
          const dateLogs = semesterLogs.filter((l) => l.date === dateKey);
          const items = getTodaySchedule(slots, effectiveSubjects, dateLogs, cur);
          for (const item of items) {
            if (!onlyUnlogged || item.status === null) {
              if (item.status !== status) {
                await repo.toggleOrSetAttendance({
                  uid,
                  slot: item.slot,
                  subjectName: item.subject.name,
                  date: dateKey,
                  action: status,
                });
                updatedCount += 1;
              }
            }
          }
        }
        cur = addLocalDays(cur, 1);
        guard += 1;
      }

      const label =
        status === 'attended'
          ? 'Present'
          : status === 'absent'
            ? 'Absent'
            : 'Cancelled/Holiday';
      pushToast(
        updatedCount > 0 ? 'success' : 'info',
        updatedCount > 0
          ? `Marked ${updatedCount} scheduled class(es) as ${label}.`
          : 'No matching classes needed updating in that date range.'
      );
      return updatedCount;
    },
    [uid, profile, semesterLogs, slots, effectiveSubjects, repo, pushToast]
  );

  const handleMarkHolidayRange = useCallback(
    (fromDate: string, toDate: string) => handleMarkDateRange(fromDate, toDate, 'cancelled', true),
    [handleMarkDateRange]
  );

  const handleExecuteAiAction = useCallback(
    async (action: AssistantAction): Promise<string> => {
      if (!uid) throw new Error('Please sign in first.');
      if (action.type === 'add_subject') {
        const created = await repo.addSubject(uid, {
          name: action.name,
          code: action.code,
          color: SUBJECT_COLORS[effectiveSubjects.length % SUBJECT_COLORS.length],
          initialAttended: 0,
          initialTotal: 0,
        });
        pushToast('success', `Added "${created.name}".`);
        return `Added **${created.name}** to your subjects.`;
      }

      for (const item of action.items) {
        await repo.toggleOrSetAttendance({
          uid,
          slot: item.slot,
          subjectName: item.subjectName,
          date: action.dateKey,
          action: action.status,
        });
      }
      const statusLabel =
        action.status === 'attended'
          ? 'Present'
          : action.status === 'absent'
            ? 'Absent'
            : 'Cancelled';
      pushToast('success', `Marked ${action.items.length} class(es) ${statusLabel}.`);
      return `Done! Marked **${action.items.length}** class(es) on **${action.dateKey}** as **${statusLabel}**.`;
    },
    [uid, repo, effectiveSubjects.length, pushToast]
  );

  if (auth.loading) {
    return (
      <div className="relative flex min-h-dvh flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <AmbientBackdrop variant="app" />
        <header className="relative z-10 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/82 px-4 py-3.5 backdrop-blur-xl sm:px-6">
          <div className="mx-auto flex max-w-6xl items-center gap-3">
            <AttendXLogo size={36} />
            <div>
              <span className="font-display text-lg font-extrabold">AttendX</span>
              <p className="text-xs text-[var(--text-secondary)]">Track. Plan. Stay Safe.</p>
            </div>
          </div>
        </header>
        <main className="relative z-10 mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-8 sm:px-6">
          <SkeletonCard variant="hero" />
          <SkeletonCard variant="schedule" count={3} />
        </main>
        <div className="relative z-10">
          <BrandFooter />
        </div>
      </div>
    );
  }

  if (!auth.user) {
    return <AuthScreen auth={auth} isDark={isDark} onToggleTheme={handleThemeToggle} />;
  }

  if (auth.otpRequired) {
    return (
      <OtpVerificationScreen
        email={auth.user.email ?? ''}
        displayName={auth.user.displayName}
        mode={auth.otpMode ?? 'signin'}
        sending={Boolean(auth.otpSending)}
        verifying={Boolean(auth.otpVerifying)}
        challenge={auth.otpChallenge ?? null}
        error={auth.otpError ?? null}
        onSendOtp={() => (auth.sendLoginOtp ? auth.sendLoginOtp() : Promise.resolve())}
        onVerifyOtp={(otp) =>
          auth.verifyLoginOtp ? auth.verifyLoginOtp(otp) : Promise.resolve()
        }
        onCancel={() => auth.signOut()}
        onClearError={() => auth.clearOtpError?.()}
      />
    );
  }

  if (isProfileLoading) {
    return (
      <AppShell
        profile={null}
        isAdmin={isAdminUser}
        adminConsoleOnly={isAdminUser}
        activeTab={effectiveActiveTab}
        onSelectTab={setActiveTab}
        onSignOut={() => void auth.signOut()}
        authBusy={auth.busy}
        isDark={isDark}
        onToggleTheme={handleThemeToggle}
        reminders={bannerReminders}
        onDismissReminder={dismissReminder}
        toasts={toasts}
        onDismissToast={dismissToast}
      >
        <div className="space-y-6">
          <SkeletonCard variant="hero" />
          <SkeletonCard variant="schedule" count={3} />
        </div>
      </AppShell>
    );
  }

  if (profileLoadError && !profile && !isAdminUser) {
    return (
      <div className="relative flex min-h-dvh flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 text-center text-[var(--text-primary)]">
        <AmbientBackdrop variant="app" />
        <div className="attendx-card relative z-10 w-full max-w-md space-y-4 p-6">
          <AttendXLogo size={40} className="mx-auto" />
          <h1 className="font-display text-xl font-extrabold">Unable to Load Your Profile</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            {profileLoadError}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => setProfileRetryNonce((n) => n + 1)}
              className="attendx-pill-cta px-5 py-2 text-xs font-bold"
            >
              Retry Connection
            </button>
            <button
              type="button"
              onClick={() => void auth.signOut()}
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2 text-xs font-bold text-[var(--text-primary)]"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!isAdminUser && (!profile || !effectiveOnboardingCompleted)) {
    return (
      <OnboardingWizard
        uid={auth.user.uid}
        email={auth.user.email ?? ''}
        initialDisplayName={auth.pendingDisplayName || auth.user.displayName || ''}
        setupDraft={setupDraft}
        onSaveSetupDraft={handleSaveSetupDraft}
        isDark={isDark}
        onToggleTheme={handleThemeToggle}
        onComplete={handleCompleteOnboarding}
        onSignOut={() => void auth.signOut()}
        clock={effectiveClock}
      />
    );
  }

  const dataLoading = subjectsLoading || slotsLoading;
  const studentSetupIncomplete = !profile || !effectiveOnboardingCompleted;

  if (isAdminUser && studentSetupIncomplete && effectiveActiveTab !== 'backend') {
    return (
      <OnboardingWizard
        uid={auth.user.uid}
        email={auth.user.email ?? ''}
        initialDisplayName={auth.pendingDisplayName || auth.user.displayName || ''}
        setupDraft={setupDraft}
        onSaveSetupDraft={handleSaveSetupDraft}
        isDark={isDark}
        onToggleTheme={handleThemeToggle}
        onComplete={handleCompleteOnboarding}
        onSignOut={() => void auth.signOut()}
        clock={effectiveClock}
      />
    );
  }

  return (
    <AppShell
      profile={profile}
      isAdmin={isAdminUser}
      adminConsoleOnly={adminConsoleOnly}
      activeTab={effectiveActiveTab}
      onSelectTab={selectTabWithMotion}
      onSignOut={() => void auth.signOut()}
      authBusy={auth.busy}
      isDark={isDark}
      onToggleTheme={handleThemeToggle}
      reminders={adminConsoleOnly ? [] : bannerReminders}
      onDismissReminder={dismissReminder}
      toasts={toasts}
      onDismissToast={dismissToast}
      onOpenAiChat={adminConsoleOnly || studentSetupIncomplete ? undefined : () => setAiChatOpen(true)}
      onUpdateAvatarColor={handleUpdateAvatarColor}
      onUpdateAvatarStyle={handleUpdateAvatarStyle}
    >
      <ViewErrorBoundary
        key={effectiveActiveTab}
        fallbackTitle="Unable to display this tab"
        onReset={() => selectTabWithMotion(isAdminUser ? 'backend' : 'home')}
      >
        <div
          className={
            tabDirection === 'forward'
              ? 'ax-flag-page-forward'
              : tabDirection === 'backward'
                ? 'ax-flag-page-backward'
                : 'animate-page-enter'
          }
        >
          {profile && effectiveActiveTab === 'home' ? (
            <DashboardView
              profile={profile}
              subjects={effectiveSubjects}
              slots={slots}
              semesterLogs={semesterLogs}
              todayLogs={effectiveTodayLogs}
              selectedDateLogs={effectiveSelectedDateLogs}
              selectedDateKey={selectedDateKey}
              onSelectDateKey={setSelectedDateKey}
              onToggleAttendance={handleToggleAttendance}
              onUndoLastAttendance={handleUndoLastAttendance}
              canUndo={undoStack.length > 0}
              onOpenTimetable={() => selectTabWithMotion('timetable')}
              onOpenAnalytics={() => selectTabWithMotion('analytics')}
              onOpenBunkCalc={() => selectTabWithMotion('bunk')}
              onOpenHistory={() => setHistoryOpen(true)}
              onUpdateSubject={handleUpdateSubject}
              onMarkDateRange={handleMarkDateRange}
              setupDraftSummary={
                setupDraft && subjects.length === 0 && slots.length === 0
                  ? {
                      subjectCount: setupDraft.subjectCount,
                      completedDaysCount: setupDraft.completedDays.length,
                    }
                  : null
              }
              isDateSynced={isNetworkSynced}
              loading={dataLoading}
              clock={effectiveClock}
            />
          ) : null}

          {profile && effectiveActiveTab === 'timetable' ? (
            <TimetableView
              profile={profile}
              subjects={effectiveSubjects}
              slots={slots}
              loading={dataLoading}
              setupDraft={setupDraft}
              onSaveSetupDraft={handleSaveSetupDraft}
              onDoItLaterSetup={handleDoItLaterTimetable}
              onCompleteGuidedSetup={handleCompleteGuidedTimetable}
              onAddSubject={handleAddSubject}
              onUpdateSubject={handleUpdateSubject}
              onDeleteSubject={handleDeleteSubject}
              onAddSlot={handleAddSlot}
              onUpdateSlot={handleUpdateSlot}
              onDeleteSlot={handleDeleteSlot}
              onMarkHolidayRange={handleMarkHolidayRange}
              clock={effectiveClock}
            />
          ) : null}

          {profile && effectiveActiveTab === 'bunk' ? (
            <BunkCalculatorCard
              profile={profile}
              subjects={effectiveSubjects}
              slots={slots}
              todayLogs={effectiveTodayLogs}
              onUpdateSubject={handleUpdateSubject}
              clock={effectiveClock}
            />
          ) : null}

          {profile && effectiveActiveTab === 'analytics' ? (
            <AnalyticsView
              profile={profile}
              subjects={effectiveSubjects}
              slots={slots}
              semesterLogs={semesterLogs}
              todayLogs={effectiveTodayLogs}
              onOpenHistory={() => setHistoryOpen(true)}
              onUpdateSubject={handleUpdateSubject}
              clock={effectiveClock}
            />
          ) : null}

          {isAdminUser && effectiveActiveTab === 'backend' ? (
            <Suspense fallback={<SkeletonCard variant="analytics" />}>
              <BackendDashboardView
                trackedUsers={mergedTrackedUsers}
                loginEvents={mergedLoginEvents}
                loading={adminTrackingLoading}
                error={effectiveAdminError}
                systemHealth={adminSystemHealth}
                checkingHealth={adminCheckingHealth}
                otpHealth={adminOtpHealth}
                adminOverview={adminOverview}
                onRefreshDiagnostics={() => void refreshAdminDiagnostics()}
                onDeleteUser={handleDeleteTrackedUser}
              />
            </Suspense>
          ) : null}

          {profile && effectiveActiveTab === 'settings' ? (
            <SettingsView
              profile={profile}
              isAdmin={Boolean(auth.isAdmin || profile.role === 'admin')}
              settings={settings}
              theme={theme}
              onChangeTheme={setTheme}
              permissionState={reminders.permissionState}
              scheduledCount={reminders.scheduledCount}
              nextReminder={reminders.nextReminder}
              isNative={reminders.isNative}
              onUpdateProfile={handleUpdateProfile}
              onSaveSettings={handleSaveSettings}
              onRequestPermission={reminders.requestPermissions}
              onSendTestNotification={reminders.sendTestNotification}
              onOpenTimetable={() => selectTabWithMotion('timetable')}
              onExportData={() => repo.exportAllUserData(uid)}
              onResetSemester={handleResetSemester}
              onSendPasswordReset={auth.sendPasswordReset}
              onChangePassword={auth.changePassword}
              onDeleteAccount={handleDeleteAccount}
              onSignOut={() => void auth.signOut()}
              checkHealth={checkHealth}
            />
          ) : null}
        </div>
      </ViewErrorBoundary>

      {historyOpen && !adminConsoleOnly ? (
        <ViewErrorBoundary onReset={() => setHistoryOpen(false)}>
          <Suspense fallback={null}>
            <HistoryView
              open={historyOpen}
              onClose={() => setHistoryOpen(false)}
              uid={uid}
              subjects={effectiveSubjects}
              fetchHistoryPage={repo.fetchAttendanceHistoryPage}
              onUpdateLogStatus={handleHistoryInlineUpdate}
              onNotifyError={handleNotifyError}
            />
          </Suspense>
        </ViewErrorBoundary>
      ) : null}

      {aiChatOpen && !adminConsoleOnly ? (
        <ViewErrorBoundary onReset={() => setAiChatOpen(false)}>
          <Suspense fallback={null}>
            <AiChatbotModal
              open={aiChatOpen}
              onClose={() => setAiChatOpen(false)}
              uid={uid}
              fetchDatabase={repo.exportAllUserData}
              fallbackData={{
                profile,
                subjects: effectiveSubjects,
                slots,
                logs: semesterLogs,
              }}
              onExecuteAction={handleExecuteAiAction}
              clock={effectiveClock}
            />
          </Suspense>
        </ViewErrorBoundary>
      ) : null}
    </AppShell>
  );
}

export default App;
