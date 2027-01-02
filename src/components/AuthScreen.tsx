import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Eye,
  EyeOff,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
  Timer,
  Zap,
} from 'lucide-react';
import type { UseAuthState } from '../hooks/useAuth';
import type { OtpChallengeState } from '../services/firebase';
import type { ThemeMode } from '../types/domain';
import { AmbientBackdrop } from './AmbientBackdrop';
import { AttendXLogo, BrandFooter } from './AttendXLogo';
import { InstallAppButton } from './InstallAppButton';

interface AuthScreenProps {
  auth: UseAuthState;
  isDark: boolean;
  onToggleTheme: (next: ThemeMode) => void;
}

function formatTimerMMSS(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function AuthScreen({ auth, isDark, onToggleTheme }: AuthScreenProps) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState<string | null>(null);

  // Forgot-password 6-digit OTP state
  const [resetChallenge, setResetChallenge] = useState<OtpChallengeState | null>(null);
  const [resetDigits, setResetDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resetNowMs, setResetNowMs] = useState(() => Date.now());
  const [allowLinkFallback, setAllowLinkFallback] = useState(false);
  const resetDigitRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (mode !== 'reset' || !resetChallenge) return;
    const timer = window.setInterval(() => setResetNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [mode, resetChallenge]);

  const resetOtpCode = resetDigits.join('');
  const resetExpirySec = resetChallenge
    ? Math.max(0, Math.ceil((new Date(resetChallenge.expiresAt).getTime() - resetNowMs) / 1000))
    : 0;
  const resetCooldownSec = resetChallenge
    ? Math.max(
        0,
        Math.ceil(
          (resetChallenge.sentAtMs + resetChallenge.cooldownSeconds * 1000 - resetNowMs) / 1000
        )
      )
    : 0;

  const visibleError = localError ?? auth.error;

  function resetForgotPasswordState() {
    setResetChallenge(null);
    setResetDigits(['', '', '', '', '', '']);
    setNewPassword('');
    setConfirmNewPassword('');
    setAllowLinkFallback(false);
  }

  function updateResetDigit(index: number, rawValue: string) {
    setLocalError(null);
    auth.clearError();
    const cleaned = rawValue.replace(/\D/g, '');
    if (!cleaned) {
      setResetDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }
    if (cleaned.length > 1) {
      const next = ['', '', '', '', '', ''];
      for (let i = 0; i < 6; i += 1) {
        next[i] = cleaned[i] ?? '';
      }
      setResetDigits(next);
      resetDigitRefs.current[Math.min(5, cleaned.length - 1)]?.focus();
      return;
    }
    setResetDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });
    if (index < 5) {
      resetDigitRefs.current[index + 1]?.focus();
    }
  }

  function handleResetDigitKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Backspace' && !resetDigits[index] && index > 0) {
      setLocalError(null);
      setResetDigits((prev) => {
        const next = [...prev];
        next[index - 1] = '';
        return next;
      });
      resetDigitRefs.current[index - 1]?.focus();
      event.preventDefault();
    } else if (event.key === 'ArrowLeft' && index > 0) {
      resetDigitRefs.current[index - 1]?.focus();
      event.preventDefault();
    } else if (event.key === 'ArrowRight' && index < 5) {
      resetDigitRefs.current[index + 1]?.focus();
      event.preventDefault();
    }
  }

  function handleResetDigitPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '');
    if (!pasted) return;
    event.preventDefault();
    setLocalError(null);
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < 6; i += 1) {
      next[i] = pasted[i] ?? '';
    }
    setResetDigits(next);
    resetDigitRefs.current[Math.min(5, pasted.length - 1)]?.focus();
  }

  async function requestPasswordResetOtp() {
    setLocalError(null);
    setResetSent(null);
    setAllowLinkFallback(false);
    auth.clearError();
    if (!email.trim()) {
      setLocalError('Please enter your email address.');
      return;
    }
    if (!auth.sendPasswordResetOtp) {
      await auth.sendPasswordReset(email);
      setResetSent('Password reset instructions sent to your email.');
      return;
    }
    try {
      const challenge = await auth.sendPasswordResetOtp(email);
      setResetChallenge(challenge);
      setResetNowMs(Date.now());
      setResetDigits(['', '', '', '', '', '']);
      setResetSent(
        `6-digit OTP sent to ${challenge.maskedEmail || email.trim().toLowerCase()}.`
      );
      window.setTimeout(() => resetDigitRefs.current[0]?.focus(), 50);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const code = (err as { code?: string })?.code ?? '';
      if (
        code === 'FIREBASE_ADMIN_NOT_CONFIGURED' ||
        /FIREBASE_SERVICE_ACCOUNT_JSON/i.test(msg)
      ) {
        setAllowLinkFallback(true);
      }
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);
    setResetSent(null);
    auth.clearError();

    if (!auth.configured) {
      setLocalError('Sign-in is not ready right now. Please try again later.');
      return;
    }

    if (!email.trim()) {
      setLocalError('Please enter your email address.');
      return;
    }

    if (mode === 'reset') {
      if (!resetChallenge) {
        await requestPasswordResetOtp();
        return;
      }
      if (resetOtpCode.length !== 6) {
        setLocalError('Please enter the 6-digit OTP code sent to your email.');
        return;
      }
      if (resetExpirySec <= 0) {
        setLocalError('OTP code expired. Please resend a fresh 6-digit OTP.');
        return;
      }
      if (newPassword.length < 6) {
        setLocalError('New password must be at least 6 characters.');
        return;
      }
      if (newPassword !== confirmNewPassword) {
        setLocalError('Passwords do not match.');
        return;
      }

      try {
        const res = await auth.confirmPasswordResetWithOtp?.({
          email,
          otp: resetOtpCode,
          newPassword,
          challengeToken: resetChallenge.challengeToken,
        });
        resetForgotPasswordState();
        setPassword('');
        setMode('signin');
        setResetSent(
          res?.message || 'Password updated successfully. Sign in with your new password.'
        );
      } catch {
        // Error surfaced in auth.error
      }
      return;
    }

    if (password.length < 6) {
      setLocalError('Password must be at least 6 characters.');
      return;
    }

    try {
      if (mode === 'signup') {
        await auth.signUp(email, password, displayName);
      } else {
        await auth.signIn(email, password);
      }
    } catch {
      // Error surfaced in auth.error
    }
  }

  async function handleGoogle() {
    setLocalError(null);
    setResetSent(null);
    auth.clearError();
    if (!auth.configured) {
      setLocalError('Sign-in is not ready right now. Please try again later.');
      return;
    }
    try {
      await auth.signInGoogle();
    } catch {
      // Error surfaced in auth.error
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <AmbientBackdrop variant="auth" />

      <header className="relative z-20 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/82 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <div className="shrink-0 transition-transform duration-300 hover:scale-105">
              <AttendXLogo size={32} className="sm:h-[38px] sm:w-[38px]" />
            </div>
            <div className="min-w-0">
              <span className="font-display block text-lg leading-tight font-extrabold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                AttendX
              </span>
              <p className="truncate text-[10px] font-medium text-[var(--text-secondary)] sm:text-xs">
                Track. Plan. Stay Safe.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <InstallAppButton />

            <div
              role="group"
              aria-label="Theme toggle"
              className="flex shrink-0 items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 shadow-xs sm:p-1"
            >
              <button
                type="button"
                onClick={() => onToggleTheme('light')}
                aria-pressed={!isDark}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold transition-all duration-200 sm:gap-1.5 sm:px-3.5 sm:py-1.5 sm:text-xs ${
                  !isDark
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Sun className={`h-3.5 w-3.5 ${!isDark ? 'ax500-sun-spin' : ''}`} aria-hidden="true" />
                <span>Light</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleTheme('dark')}
                aria-pressed={isDark}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold transition-all duration-200 sm:gap-1.5 sm:px-3.5 sm:py-1.5 sm:text-xs ${
                  isDark
                    ? 'bg-[var(--primary)] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Moon className={`h-3.5 w-3.5 ${isDark ? 'ax500-moon-swing' : ''}`} aria-hidden="true" />
                <span>Dark</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 content-start gap-6 px-4 pt-5 pb-8 sm:gap-8 sm:px-6 sm:py-10 lg:grid-cols-12 lg:content-center lg:gap-x-12 lg:gap-y-6">
        <section className="space-y-3 sm:space-y-4 lg:col-span-6 lg:col-start-1 lg:row-start-1 lg:self-end">
          <div className="ax-brand-badge-levitate inline-flex items-center gap-2 rounded-full border border-[var(--primary-border)] bg-[var(--primary-soft)] px-3 py-1 text-[11px] font-bold text-[var(--primary)] sm:px-3.5 sm:py-1.5 sm:text-xs">
            <Sparkles className="ax-ai-sparkle-1 h-3.5 w-3.5" aria-hidden="true" />
            <span>Built for College Attendance Precision</span>
          </div>

          <h1
            className="animate-stagger font-display text-[32px] leading-[1.1] font-extrabold tracking-tight text-[var(--text-primary)] sm:text-5xl"
            style={{ '--stagger': 1 } as CSSProperties}
          >
            Your College Attendance,{' '}
            <span className="attendx-text-holo underline decoration-[var(--primary)] decoration-2 underline-offset-4 sm:underline-offset-6">
              Simplified.
            </span>
          </h1>
        </section>

        <section className="animate-page-enter lg:col-span-6 lg:col-start-7 lg:row-start-1 lg:row-span-2 lg:self-center">
          <div className="attendx-card attendx-holo-card ax-tilt-surface ax-enter-card-cascade mx-auto w-full max-w-md p-5 sm:p-8">
            {!auth.configured ? (
              <div
                role="alert"
                className="mb-5 rounded-2xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] p-4 text-xs text-[var(--text-primary)]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary)]"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-bold">Sign-In Unavailable</p>
                    <p className="text-[var(--text-secondary)]">
                      Account login and backup are not ready right now. Please try again later.
                    </p>
                  </div>
                </div>
              </div>
            ) : null}

            {mode !== 'reset' ? (
              <div className="mb-4 flex rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1 sm:mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setLocalError(null);
                    setResetSent(null);
                    auth.clearError();
                  }}
                  className={`flex-1 rounded-full py-2.5 text-sm font-bold transition-all duration-200 ${
                    mode === 'signin'
                      ? 'bg-[var(--primary)] text-white shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setLocalError(null);
                    setResetSent(null);
                    auth.clearError();
                  }}
                  className={`flex-1 rounded-full py-2.5 text-sm font-bold transition-all duration-200 ${
                    mode === 'signup'
                      ? 'bg-[var(--primary)] text-white shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Create Account
                </button>
              </div>
            ) : null}

            <h2 className="font-display text-2xl font-extrabold text-[var(--text-primary)]">
              {mode === 'signin'
                ? 'Welcome back'
                : mode === 'signup'
                  ? 'Create your account'
                  : 'Reset password'}
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {mode === 'signin'
                ? 'Sign in with your email and password.'
                : mode === 'signup'
                  ? 'Start tracking your semester attendance with AttendX.'
                  : resetChallenge
                    ? 'Enter the 6-digit OTP from your email and choose a new password.'
                    : 'Enter your account email to receive a 6-digit password reset OTP.'}
            </p>

            {visibleError ? (
              <div
                role="alert"
                className="animate-fade-slide mt-4 space-y-2 rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3.5 py-2.5 text-xs font-semibold text-[var(--primary)]"
              >
                <p>{visibleError}</p>
                {mode === 'reset' && allowLinkFallback ? (
                  <button
                    type="button"
                    disabled={auth.busy}
                    onClick={() => {
                      setLocalError(null);
                      auth.clearError();
                      void auth
                        .sendPasswordReset(email)
                        .then(() => {
                          setAllowLinkFallback(false);
                          setResetSent('Password reset email link sent as fallback.');
                        })
                        .catch(() => {});
                    }}
                    className="inline-flex items-center rounded-full border border-[var(--primary)] bg-[var(--bg-surface)] px-3 py-1 text-[11px] font-bold text-[var(--primary)] hover:bg-[var(--primary-soft)]"
                  >
                    Send reset link via Firebase instead
                  </button>
                ) : null}
              </div>
            ) : null}

            {resetSent ? (
              <div
                role="status"
                className="animate-fade-slide mt-4 rounded-xl border border-[var(--status-safe)]/30 bg-[var(--status-safe-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--status-safe)]"
              >
                {resetSent}
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 sm:mt-5 sm:space-y-4" noValidate>
              {mode === 'signup' ? (
                <div className="animate-fade-slide">
                  <label
                    htmlFor="auth-name"
                    className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]"
                  >
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    placeholder="e.g. Shaurya Bhatia"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="attendx-input w-full rounded-2xl px-4 py-2.5 text-sm"
                  />
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="auth-email"
                  className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]"
                >
                  Email Address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  name="username"
                  autoComplete="username"
                  required
                  readOnly={mode === 'reset' && Boolean(resetChallenge)}
                  placeholder="student@college.edu"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="attendx-input w-full rounded-2xl px-4 py-2.5 text-sm"
                />
              </div>

              {mode === 'reset' && resetChallenge ? (
                <div className="animate-fade-slide space-y-3.5">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label
                        htmlFor="reset-otp-digit-0"
                        className="text-xs font-semibold text-[var(--text-primary)]"
                      >
                        6-Digit Verification OTP
                      </label>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${
                          resetExpirySec <= 60
                            ? 'text-[var(--primary)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        <Timer className="h-3 w-3" aria-hidden="true" />
                        {resetExpirySec > 0
                          ? `Expires ${formatTimerMMSS(resetExpirySec)}`
                          : 'OTP expired'}
                      </span>
                    </div>
                    <div
                      className="grid grid-cols-6 gap-2"
                      onPaste={handleResetDigitPaste}
                    >
                      {resetDigits.map((digit, index) => (
                        <input
                          key={index}
                          id={`reset-otp-digit-${index}`}
                          ref={(el) => {
                            resetDigitRefs.current[index] = el;
                          }}
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={6}
                          aria-label={`Reset OTP digit ${index + 1} of 6`}
                          value={digit}
                          disabled={auth.busy}
                          onChange={(e) => updateResetDigit(index, e.target.value)}
                          onKeyDown={(e) => handleResetDigitKeyDown(index, e)}
                          className="attendx-input h-11 w-full rounded-xl text-center text-lg font-extrabold tabular-nums"
                        />
                      ))}
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px]">
                      <button
                        type="button"
                        onClick={() => resetForgotPasswordState()}
                        className="font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        Change email
                      </button>
                      <button
                        type="button"
                        disabled={auth.busy || resetCooldownSec > 0}
                        onClick={() => void requestPasswordResetOtp()}
                        className="inline-flex items-center gap-1 font-bold text-[var(--primary)] disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${auth.busy ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        {resetCooldownSec > 0
                          ? `Resend in ${resetCooldownSec}s`
                          : 'Resend 6-digit OTP'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reset-new-password"
                      className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]"
                    >
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        id="reset-new-password"
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        placeholder="At least 6 characters"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="attendx-input w-full rounded-2xl py-2.5 pr-11 pl-4 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword((prev) => !prev)}
                        aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                        className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1 text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                      >
                        {showNewPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="reset-confirm-password"
                      className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]"
                    >
                      Confirm New Password
                    </label>
                    <input
                      id="reset-confirm-password"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      placeholder="Re-enter new password"
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      className="attendx-input w-full rounded-2xl px-4 py-2.5 text-sm"
                    />
                  </div>
                </div>
              ) : null}

              {mode !== 'reset' ? (
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label
                      htmlFor="auth-password"
                      className="block text-xs font-semibold text-[var(--text-primary)]"
                    >
                      Password
                    </label>
                    {mode === 'signin' ? (
                      <button
                        type="button"
                        onClick={() => {
                          resetForgotPasswordState();
                          setMode('reset');
                          setLocalError(null);
                          setResetSent(null);
                          auth.clearError();
                        }}
                        className="text-xs font-semibold text-[var(--primary)] hover:underline"
                      >
                        Forgot password?
                      </button>
                    ) : null}
                  </div>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      required
                      placeholder="At least 6 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="attendx-input w-full rounded-2xl py-2.5 pr-11 pl-4 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1 text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              ) : null}

              <button
                type="submit"
                disabled={auth.busy}
                className="attendx-pill-cta inline-flex min-h-[46px] w-full items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold disabled:opacity-60"
              >
                <span>
                  {auth.busy
                    ? 'Please wait...'
                    : mode === 'signin'
                      ? 'Sign In'
                      : mode === 'signup'
                        ? 'Create Account'
                        : resetChallenge
                          ? 'Verify OTP & Update Password'
                          : 'Send 6-Digit OTP'}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>

              {mode === 'signup' ? (
                <p className="text-center text-[11px] font-medium text-[var(--text-secondary)]">
                  New accounts verify via a 6-digit Email OTP code.
                </p>
              ) : null}
            </form>

            {mode === 'reset' ? (
              <button
                type="button"
                onClick={() => {
                  resetForgotPasswordState();
                  setMode('signin');
                  setLocalError(null);
                  setResetSent(null);
                }}
                className="mt-4 w-full text-center text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Back to Sign In
              </button>
            ) : (
              <>
                <div className="my-4 flex items-center gap-3 text-xs font-medium text-[var(--text-secondary)] sm:my-5">
                  <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                  <span>or</span>
                  <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                </div>

                <button
                  type="button"
                  onClick={handleGoogle}
                  disabled={auth.busy}
                  className="ax30-google-glint inline-flex min-h-[46px] w-full items-center justify-center gap-2.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[var(--bg-subtle)] active:scale-[0.98] disabled:opacity-60"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.14 7.21 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.03 14.02A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.38.38-2.02V6.84H1.03A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.03 5.16l4-3.14z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.85c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.86 1.03 6.84l4 3.14C6.01 7.04 8.76 4.85 12 4.85z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </button>
              </>
            )}
          </div>
        </section>

        <section className="space-y-5 lg:col-span-6 lg:col-start-1 lg:row-start-2 lg:self-start">
          <p
            className="animate-stagger max-w-lg text-[15px] leading-[1.6] font-normal text-[var(--text-secondary)]"
            style={{ '--stagger': 2 } as CSSProperties}
          >
            Track daily classes in one tap, simulate safe bunks before skipping, analyze weekly
            and monthly trends, and get automatic 10-minute reminders.
          </p>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            {[
              {
                icon: BarChart3,
                title: 'Track Attendance',
                desc: 'Live subject & overall scores',
                iconStyle: 'bg-[var(--primary-soft)] text-[var(--primary)]',
                delay: 3,
              },
              {
                icon: ShieldCheck,
                title: 'Plan Safe Bunks',
                desc: 'Exact safe skips & recovery plan',
                iconStyle: 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]',
                delay: 4,
              },
              {
                icon: Zap,
                title: 'Stay on Track',
                desc: '10-min alerts & weekly reports',
                iconStyle: 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]',
                delay: 5,
              },
            ].map((feature) => {
              const Icon = feature.icon;
              return (
                <div
                  key={feature.title}
                  className="attendx-card attendx-card-hover ax20-card-wave flex flex-col items-start gap-2.5 p-4"
                  style={{ animationDelay: `${feature.delay * 55}ms` }}
                >
                  <div className={`flex h-10 w-10 items-center justify-center rounded-2xl ${feature.iconStyle}`}>
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <p className="font-display text-base font-bold tracking-tight text-[var(--text-primary)]">
                    {feature.title}
                  </p>
                  <p className="text-[13px] leading-snug font-medium text-[var(--text-secondary)]">
                    {feature.desc}
                  </p>
                </div>
              );
            })}
          </div>

          <div
            className="attendx-card attendx-hero-surface ax20-hero-shimmer-streak ax20-card-wave relative overflow-hidden rounded-3xl p-6 shadow-md"
            style={{ animationDelay: '320ms' }}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-12 -right-12 h-36 w-36 rounded-full opacity-40 blur-2xl"
              style={{
                background: 'radial-gradient(circle, var(--primary-soft) 0%, transparent 70%)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-12 -left-10 h-32 w-32 rounded-full opacity-35 blur-2xl"
              style={{
                background: 'radial-gradient(circle, var(--accent-gold-soft) 0%, transparent 72%)',
              }}
            />
            <div className="relative flex items-center justify-between gap-4">
              <div>
                <p className="font-display text-xl font-extrabold tracking-tight text-[var(--text-primary)]">
                  AttendX
                </p>
                <p className="mt-1.5 text-[15px] font-medium italic text-[var(--text-primary)]">
                  Because every class counts.
                </p>
                <p className="mt-2 text-xs font-medium text-[var(--text-secondary)]">
                  Designed &amp; Created by Shaurya Bhatia
                </p>
              </div>
              <div className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xs sm:flex">
                <AttendXLogo size={30} />
              </div>
            </div>
          </div>
        </section>
      </main>

      <div className="relative z-10 hidden lg:block">
        <BrandFooter />
      </div>
    </div>
  );
}
