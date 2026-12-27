import { useState, type CSSProperties, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Eye,
  EyeOff,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Zap,
} from 'lucide-react';
import type { UseAuthState } from '../hooks/useAuth';
import type { ThemeMode } from '../types/domain';
import { AmbientBackdrop } from './AmbientBackdrop';
import { AttendXLogo, BrandFooter } from './AttendXLogo';
import { InstallAppButton } from './InstallAppButton';

interface AuthScreenProps {
  auth: UseAuthState;
  isDark: boolean;
  onToggleTheme: (next: ThemeMode) => void;
}

export function AuthScreen({ auth, isDark, onToggleTheme }: AuthScreenProps) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState<string | null>(null);

  const visibleError = localError ?? auth.error;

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
      try {
        await auth.sendPasswordReset(email);
        setResetSent('Password reset link sent to your email.');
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
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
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
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Dark</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 content-start gap-6 px-4 pt-5 pb-8 sm:gap-8 sm:px-6 sm:py-10 lg:grid-cols-12 lg:content-center lg:gap-x-12 lg:gap-y-6">
        <section className="space-y-3 sm:space-y-4 lg:col-span-6 lg:col-start-1 lg:row-start-1 lg:self-end">
          <div className="animate-fade-slide inline-flex items-center gap-2 rounded-full border border-[var(--primary-border)] bg-[var(--primary-soft)] px-3 py-1 text-[11px] font-bold text-[var(--primary)] sm:px-3.5 sm:py-1.5 sm:text-xs">
            <Sparkles className="animate-sparkle-twinkle h-3.5 w-3.5" aria-hidden="true" />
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
          <div className="attendx-card attendx-holo-card mx-auto w-full max-w-md p-5 sm:p-8">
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
                ? 'Sign in to check your classes and safe bunks.'
                : mode === 'signup'
                  ? 'Start tracking your semester attendance with AttendX.'
                  : 'Enter your email and we will send a password reset link.'}
            </p>

            {visibleError ? (
              <div
                role="alert"
                className="animate-fade-slide mt-4 rounded-xl border border-[var(--primary-border)] bg-[var(--bg-banner-tint)] px-3.5 py-2.5 text-xs font-semibold text-[var(--primary)]"
              >
                {visibleError}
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
                  placeholder="student@college.edu"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="attendx-input w-full rounded-2xl px-4 py-2.5 text-sm"
                />
              </div>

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
                          setMode('reset');
                          setLocalError(null);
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
                        : 'Send Reset Link'}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>

              {mode !== 'reset' ? (
                <p className="text-center text-[11px] font-medium text-[var(--text-secondary)]">
                  6-digit Email OTP verification applies to email sign-in &amp; sign-up.
                </p>
              ) : null}
            </form>

            {mode === 'reset' ? (
              <button
                type="button"
                onClick={() => {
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
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[var(--bg-subtle)] active:scale-[0.98] disabled:opacity-60"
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
                  className="attendx-card attendx-card-hover animate-stagger flex flex-col items-start gap-2.5 p-4"
                  style={{ '--stagger': feature.delay } as CSSProperties}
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
            className="animate-stagger relative overflow-hidden rounded-3xl border border-white/10 bg-[#14161D] p-6 text-white shadow-xl"
            style={{ '--stagger': 6 } as CSSProperties}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-12 -right-12 h-36 w-36 rounded-full opacity-45 blur-2xl"
              style={{
                background: 'radial-gradient(circle, #E51D45 0%, transparent 70%)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-12 -left-10 h-32 w-32 rounded-full opacity-35 blur-2xl"
              style={{
                background: 'radial-gradient(circle, #E5B466 0%, transparent 72%)',
              }}
            />
            <div className="relative flex items-center justify-between gap-4">
              <div>
                <p className="font-display text-xl font-extrabold tracking-tight text-white">
                  AttendX
                </p>
                <p className="mt-1.5 text-[15px] font-medium italic text-neutral-200">
                  Because every class counts.
                </p>
                <p className="mt-2 text-xs font-medium text-neutral-300/85">
                  Designed &amp; Created by Shaurya Bhatia
                </p>
              </div>
              <div className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] sm:flex">
                <AttendXLogo size={30} />
              </div>
            </div>
          </div>
        </section>
      </main>

      <div className="relative z-10">
        <BrandFooter />
      </div>
    </div>
  );
}
