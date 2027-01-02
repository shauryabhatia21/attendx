import { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Download,
  Mail,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { AdminFirebaseOverviewResult } from '../services/firebase/adminAuthService';
import type { OtpBackendHealthStatus } from '../services/firebase/otpService';
import type {
  LoginActivityEvent,
  TrackedUserAccount,
} from '../services/firebase/trackingRepo';
import type { DetailedHealthCheckResult } from '../services/firebase';

interface BackendDashboardViewProps {
  trackedUsers: TrackedUserAccount[];
  loginEvents: LoginActivityEvent[];
  loading: boolean;
  error: string | null;
  systemHealth: DetailedHealthCheckResult | null;
  checkingHealth: boolean;
  otpHealth: OtpBackendHealthStatus | null;
  adminOverview?: AdminFirebaseOverviewResult | null;
  onRefreshDiagnostics: () => void;
  onDeleteUser?: (user: TrackedUserAccount) => Promise<void>;
}

type UserFilter = 'all' | 'verified' | 'pending' | 'email_otp' | 'google';
type BackendSubView = 'users' | 'events';

function formatTimestamp(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function escapeCsvCell(value: string | number | boolean | undefined): string {
  const str = String(value ?? '');
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function isUnregisteredUser(user: TrackedUserAccount): boolean {
  return !user.emailVerified && user.authProvider !== 'google';
}

function formatEventLabel(eventType: LoginActivityEvent['eventType']): {
  label: string;
  tone: string;
} {
  switch (eventType) {
    case 'otp_verified':
      return {
        label: 'OTP Verified Login',
        tone: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    case 'google_login':
      return {
        label: 'Google Sign-In',
        tone: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      };
    case 'signup_otp_pending':
      return {
        label: 'Signup · OTP Pending',
        tone: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      };
    case 'login_otp_pending':
      return {
        label: 'Login · OTP Pending',
        tone: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      };
  }
}

export function BackendDashboardView({
  trackedUsers,
  loginEvents,
  loading,
  error,
  systemHealth,
  checkingHealth,
  otpHealth,
  adminOverview = null,
  onRefreshDiagnostics,
  onDeleteUser,
}: BackendDashboardViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [filter, setFilter] = useState<UserFilter>('all');
  const [subView, setSubView] = useState<BackendSubView>('users');
  const [pendingDeleteUser, setPendingDeleteUser] = useState<TrackedUserAccount | null>(null);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openDeleteDialog = (targetUser: TrackedUserAccount) => {
    setDeleteError(null);
    setPendingDeleteUser(targetUser);
  };

  const confirmDeleteUser = async () => {
    if (!pendingDeleteUser || !onDeleteUser) return;
    setDeleteError(null);
    setDeletingUid(pendingDeleteUser.uid);
    try {
      await onDeleteUser(pendingDeleteUser);
      setPendingDeleteUser(null);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Unable to delete this user right now.'
      );
    } finally {
      setDeletingUid(null);
    }
  };

  const stats = useMemo(() => {
    const totalUsers = trackedUsers.length;
    const verifiedUsers = trackedUsers.filter((u) => u.emailVerified).length;
    const pendingUsers = trackedUsers.filter((u) => u.lastLoginStatus === 'otp_pending').length;
    const totalLogins = trackedUsers.reduce((sum, u) => sum + (Number(u.loginCount) || 0), 0);
    return { totalUsers, verifiedUsers, pendingUsers, totalLogins };
  }, [trackedUsers]);

  const filteredUsers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return trackedUsers.filter((user) => {
      const unregistered = isUnregisteredUser(user);
      if (filter === 'verified' && !user.emailVerified) return false;
      if (filter === 'pending' && user.lastLoginStatus !== 'otp_pending' && !unregistered) {
        return false;
      }
      if (filter === 'email_otp' && user.authProvider !== 'email_otp') return false;
      if (filter === 'google' && user.authProvider !== 'google') return false;
      if (!q) return true;
      const visibleName = (unregistered ? 'Not Registered User' : user.displayName).toLowerCase();
      return (
        user.email.toLowerCase().includes(q) ||
        visibleName.includes(q) ||
        (!unregistered && (user.collegeName ?? '').toLowerCase().includes(q)) ||
        user.uid.toLowerCase().includes(q)
      );
    });
  }, [trackedUsers, searchTerm, filter]);

  const filteredEvents = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return loginEvents;
    return loginEvents.filter(
      (evt) =>
        evt.email.toLowerCase().includes(q) ||
        evt.displayName.toLowerCase().includes(q) ||
        evt.eventType.toLowerCase().includes(q) ||
        (evt.userAgentSummary ?? '').toLowerCase().includes(q)
    );
  }, [loginEvents, searchTerm]);

  const handleExportCsv = () => {
    const headers = [
      'UID',
      'Name',
      'Email',
      'Auth Provider',
      'Email Verified',
      'Login Status',
      'Role',
      'Login Count',
      'Onboarding Completed',
      'College',
      'Course',
      'Semester',
      'Platform',
      'Client',
      'First Login',
      'Last Login',
    ];
    const rows = filteredUsers.map((u) => {
      const unregistered = isUnregisteredUser(u);
      return [
        u.uid,
        unregistered ? 'Not Registered User' : u.displayName,
        u.email,
        u.authProvider,
        u.emailVerified,
        unregistered ? 'not_registered_user' : u.lastLoginStatus,
        u.role,
        u.loginCount,
        unregistered ? false : u.onboardingCompleted,
        unregistered ? '' : (u.collegeName ?? ''),
        unregistered ? '' : (u.course ?? ''),
        unregistered ? '' : (u.semesterLabel ?? ''),
        u.lastPlatform,
        u.userAgentSummary ?? '',
        u.firstLoginAt,
        u.lastLoginAt,
      ]
        .map(escapeCsvCell)
        .join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `attendx-users-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 pb-6">
      <section className="attendx-card p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-[var(--primary-soft)] text-[var(--primary)] mb-2">
              <ShieldCheck className="w-3.5 h-3.5" />
              Admin-Only Backend Dashboard
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
              User Emails &amp; Login Activity
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-1">
              Live directory of every signed-up and logged-in user, OTP verification status, and session timestamps.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRefreshDiagnostics}
              disabled={checkingHealth}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-xs font-semibold hover:border-[var(--primary)] transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
              Refresh Status
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredUsers.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-xs font-semibold disabled:opacity-50 transition"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
          <div className="ax-polish-admin-card rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Tracked Users</span>
              <Users className="w-4 h-4 text-[var(--primary)]" />
            </div>
            <p className="text-2xl font-bold tabular-nums mt-1">{stats.totalUsers}</p>
          </div>
          <div className="ax-polish-admin-card ax-stagger-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Registered Users</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            </div>
            <p className="text-2xl font-bold tabular-nums mt-1">{stats.verifiedUsers}</p>
          </div>
          <div className="ax-polish-admin-card ax-stagger-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Total Logins</span>
              <Activity className="w-4 h-4 text-sky-500" />
            </div>
            <p className="text-2xl font-bold tabular-nums mt-1">{stats.totalLogins}</p>
          </div>
          <div className="ax-polish-admin-card ax-stagger-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Not Registered</span>
              <Clock className="w-4 h-4 text-amber-500" />
            </div>
            <p className="text-2xl font-bold tabular-nums mt-1">{stats.pendingUsers}</p>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="attendx-card p-4">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <Mail className="w-4 h-4 text-[var(--primary)]" />
              Email OTP Delivery Service
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                otpHealth?.configured && otpHealth?.universalDelivery !== false
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              {otpHealth?.configured
                ? otpHealth.universalDelivery === false
                  ? 'Resend Sandbox Only'
                  : 'Configured'
                : 'Needs Env Setup'}
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {otpHealth?.configured
              ? otpHealth.universalDelivery === false
                ? 'Resend onboarding@resend.dev only delivers 6-digit OTPs to the Resend owner email. Add GMAIL_USER + GMAIL_APP_PASSWORD or BREVO_API_KEY + BREVO_SENDER_EMAIL in Vercel for free all-email 6-digit OTP delivery.'
                : `Active provider: ${otpHealth.provider} (Sign-Up & Forgot-Password OTP), HMAC signing secret, and Firebase check ready.`
              : otpHealth?.missing.length
                ? `Missing: ${otpHealth.missing.join(', ')}`
                : 'Checking /api/otp/send configuration...'}
          </p>
        </div>

        <div className="attendx-card p-4">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <Server className="w-4 h-4 text-[var(--primary)]" />
              Firebase &amp; Firestore Sync
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                systemHealth?.ok
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              {systemHealth
                ? `${systemHealth.ok ? 'OK' : 'DEGRADED'}${
                    systemHealth.latencyMs !== null ? ` (${systemHealth.latencyMs}ms)` : ''
                  }`
                : 'Checking'}
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {systemHealth?.detail ??
              'Live listener attached to accountDirectory and loginEvents.'}
          </p>
        </div>

        <div className="attendx-card p-4">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <ShieldCheck className="w-4 h-4 text-[var(--primary)]" />
              Firebase Admin Directory API
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                adminOverview?.firebaseAdminConnected
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              {adminOverview
                ? adminOverview.firebaseAdminConnected
                  ? 'Connected'
                  : 'Service Key Needed'
                : 'Client Rules Mode'}
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {adminOverview?.firebaseAdminConnected
              ? `Auth users: ${adminOverview.authUserCount} • Directory docs: ${adminOverview.firestoreDirectoryCount}${adminOverview.projectId ? ` (${adminOverview.projectId})` : ''}${adminOverview.warning ? ` • ${adminOverview.warning}` : ''}`
              : adminOverview
                ? `Add FIREBASE_SERVICE_ACCOUNT_JSON to .env.local & Vercel to list every Firebase Auth user directly. Missing: ${adminOverview.missing.join(', ') || 'FIREBASE_SERVICE_ACCOUNT_JSON'}.`
                : 'Reading accountDirectory and loginEvents via active Firebase session.'}
          </p>
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="attendx-card p-4 border-red-500/30 bg-red-500/10 text-xs sm:text-sm font-medium text-red-600 dark:text-red-300 space-y-1.5"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
          {/permission|insufficient/i.test(error) ? (
            <p className="pl-6.5 text-[11px] text-[var(--text-secondary)]">
              Live cross-user directory reads require deploying updated{' '}
              <code>firestore.rules</code> to Firebase project <code>attendx-14a0c</code> and
              granting the Firebase Auth <code>role: &apos;admin&apos;</code> claim (via{' '}
              <code>scripts/set-admin-claim.mjs</code> or signing in once with verified admin email).
            </p>
          ) : null}
        </div>
      ) : null}

      <section className="attendx-card p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex rounded-2xl p-1 bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] self-start">
            <button
              type="button"
              onClick={() => setSubView('users')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                subView === 'users'
                  ? 'bg-[var(--primary)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Registered Users ({filteredUsers.length})
            </button>
            <button
              type="button"
              onClick={() => setSubView('events')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                subView === 'events'
                  ? 'bg-[var(--primary)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Login History ({filteredEvents.length})
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search email, name, college..."
              aria-label="Search tracked users and login history"
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs sm:text-sm focus:outline-none focus:border-[var(--primary)]"
            />
          </div>
        </div>

        {subView === 'users' ? (
          <>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['all', 'All Users'],
                  ['verified', 'Verified'],
                  ['pending', 'OTP Pending'],
                  ['email_otp', 'Email + OTP'],
                  ['google', 'Google'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                    filter === key
                      ? 'bg-[var(--primary-soft)] border-[var(--primary)] text-[var(--primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {loading ? (
              <p className="text-sm text-[var(--text-secondary)] py-6 text-center">
                Loading tracked accounts...
              </p>
            ) : filteredUsers.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)] py-8 text-center">
                No tracked accounts match the current filter.
              </p>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)] uppercase tracking-wider text-[11px]">
                        <th className="py-2.5 pr-3">User &amp; Email</th>
                        <th className="py-2.5 px-3">Method &amp; OTP</th>
                        <th className="py-2.5 px-3">Logins</th>
                        <th className="py-2.5 px-3">College &amp; Setup</th>
                        <th className="py-2.5 px-3">Platform</th>
                        <th className="py-2.5 px-3">Last Login</th>
                        {onDeleteUser ? <th className="py-2.5 pl-3 text-right">Actions</th> : null}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {filteredUsers.map((user) => {
                        const unregistered = isUnregisteredUser(user);
                        const canDelete = Boolean(onDeleteUser) && user.role !== 'admin';
                        return (
                          <tr key={user.uid} className="hover:bg-[var(--bg-surface-2)]/70">
                            <td className="py-3 pr-3">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-sm text-[var(--text-primary)]">
                                  {unregistered ? 'Not Registered User' : user.displayName}
                                </span>
                                {user.role === 'admin' ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--primary-soft)] text-[var(--primary)]">
                                    ADMIN
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[var(--text-secondary)]">{user.email}</div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-medium">
                                {user.authProvider === 'google'
                                  ? 'Google OAuth'
                                  : unregistered
                                    ? 'Email (Signup OTP Pending)'
                                    : user.otpVerifiedAt
                                      ? 'Email + Password (OTP Verified)'
                                      : 'Email + Password'}
                              </div>
                              <span
                                className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  user.lastLoginStatus === 'verified'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {unregistered
                                  ? 'Not Registered User'
                                  : user.lastLoginStatus === 'verified'
                                    ? 'Verified'
                                    : 'OTP Pending'}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-semibold tabular-nums">
                              {user.loginCount}
                            </td>
                            <td className="py-3 px-3">
                              <div>
                                {unregistered
                                  ? 'Not Registered User'
                                  : user.collegeName || 'Profile not finished'}
                              </div>
                              <div className="text-[var(--text-secondary)]">
                                {unregistered
                                  ? 'OTP pending — no backend details'
                                  : user.onboardingCompleted
                                    ? 'Onboarding done'
                                    : 'Onboarding pending'}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="capitalize">{user.lastPlatform}</div>
                              <div className="text-[var(--text-secondary)]">
                                {user.userAgentSummary || '—'}
                              </div>
                            </td>
                            <td className="py-3 px-3 tabular-nums">
                              <div>{formatTimestamp(user.lastLoginAt)}</div>
                              <div className="text-[var(--text-secondary)]">
                                Joined {formatTimestamp(user.firstLoginAt)}
                              </div>
                            </td>
                            {onDeleteUser ? (
                              <td className="py-3 pl-3 text-right">
                                {canDelete ? (
                                  <button
                                    type="button"
                                    onClick={() => openDeleteDialog(user)}
                                    disabled={deletingUid === user.uid}
                                    aria-label={`Delete user ${user.email}`}
                                    className="inline-flex items-center gap-1 rounded-xl border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-bold text-red-600 transition hover:bg-red-500 hover:text-white disabled:opacity-50 dark:text-red-300"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Delete</span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                                    Protected
                                  </span>
                                )}
                              </td>
                            ) : null}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 gap-3 md:hidden">
                  {filteredUsers.map((user) => {
                    const unregistered = isUnregisteredUser(user);
                    const canDelete = Boolean(onDeleteUser) && user.role !== 'admin';
                    return (
                      <div
                        key={user.uid}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-sm truncate">
                              {unregistered ? 'Not Registered User' : user.displayName}
                            </div>
                            <div className="text-[var(--text-secondary)] truncate">{user.email}</div>
                          </div>
                          <span
                            className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              user.lastLoginStatus === 'verified'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {unregistered
                              ? 'Not Registered User'
                              : user.lastLoginStatus === 'verified'
                                ? 'Verified'
                                : 'OTP Pending'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--text-secondary)]">
                          <span>{user.authProvider === 'google' ? 'Google' : 'Email'}</span>
                          <span>· {user.loginCount} login(s)</span>
                          <span>· {user.lastPlatform}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-[11px] text-[var(--text-secondary)]">
                            Last login: {formatTimestamp(user.lastLoginAt)}
                          </span>
                          {canDelete ? (
                            <button
                              type="button"
                              onClick={() => openDeleteDialog(user)}
                              disabled={deletingUid === user.uid}
                              aria-label={`Delete user ${user.email}`}
                              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-bold text-red-600 transition hover:bg-red-500 hover:text-white disabled:opacity-50 dark:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </>
        ) : filteredEvents.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)] py-8 text-center">
            No login events recorded yet.
          </p>
        ) : (
          <div className="space-y-2.5">
            {filteredEvents.map((evt) => {
              const badge = formatEventLabel(evt.eventType);
              return (
                <div
                  key={evt.id}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm">{evt.displayName}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.tone}`}>
                        {badge.label}
                      </span>
                    </div>
                    <div className="text-[var(--text-secondary)] truncate">{evt.email}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)] shrink-0">
                    <span className="inline-flex items-center gap-1 capitalize">
                      <Smartphone className="w-3.5 h-3.5" />
                      {evt.platform}
                      {evt.userAgentSummary ? ` (${evt.userAgentSummary})` : ''}
                    </span>
                    <span className="tabular-nums font-medium text-[var(--text-primary)]">
                      {formatTimestamp(evt.createdAt)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {pendingDeleteUser ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-user-modal-title"
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
        >
          <div className="attendx-card animate-modal-in w-full max-w-md space-y-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="delete-user-modal-title"
                  className="font-display text-lg font-extrabold text-[var(--text-primary)]"
                >
                  Delete User Account?
                </h3>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  This permanently removes their login account, profile, timetable, attendance records, and directory history.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !deletingUid && setPendingDeleteUser(null)}
                aria-label="Close delete user confirmation"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3.5 text-xs space-y-1">
              <p className="font-bold text-sm text-[var(--text-primary)]">
                {isUnregisteredUser(pendingDeleteUser)
                  ? 'Not Registered User'
                  : pendingDeleteUser.displayName}
              </p>
              <p className="text-[var(--text-secondary)]">{pendingDeleteUser.email}</p>
              <p className="font-mono text-[11px] text-[var(--text-secondary)]">
                UID: {pendingDeleteUser.uid}
              </p>
            </div>

            {deleteError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-semibold text-red-600 dark:text-red-300"
              >
                {deleteError}
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={deletingUid !== null}
                onClick={() => setPendingDeleteUser(null)}
                className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-bold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingUid !== null}
                onClick={() => void confirmDeleteUser()}
                className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {deletingUid ? 'Deleting...' : 'Delete User Permanently'}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
