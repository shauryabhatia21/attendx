import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { ArrowLeft, KeyRound, MailCheck, RefreshCw, ShieldCheck, Timer } from 'lucide-react';
import type { OtpChallengeState, OtpFlowMode } from '../services/firebase/otpService';

interface OtpVerificationScreenProps {
  email: string;
  displayName?: string | null;
  mode: OtpFlowMode;
  channel?: 'code' | 'firebase-link';
  linkSent?: boolean;
  sending: boolean;
  verifying: boolean;
  challenge: OtpChallengeState | null;
  error: string | null;
  onSendOtp: () => Promise<void>;
  onVerifyOtp: (otp: string) => Promise<void>;
  onSendVerificationLink?: () => Promise<void>;
  onCheckVerificationLink?: () => Promise<void>;
  onCancel: () => Promise<void>;
  onClearError: () => void;
}

function formatSecondsMMSS(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function OtpVerificationScreen({
  email,
  displayName,
  mode,
  channel = 'code',
  linkSent = false,
  sending,
  verifying,
  challenge,
  error,
  onSendOtp,
  onVerifyOtp,
  onSendVerificationLink,
  onCheckVerificationLink,
  onCancel,
  onClearError,
}: OtpVerificationScreenProps) {
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const autoSentForEmailRef = useRef<string | null>(null);

  useEffect(() => {
    setDigits(['', '', '', '', '', '']);
    autoSentForEmailRef.current = null;
  }, [email]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!email || sending || error) return;
    if (channel === 'code' && challenge) return;
    if (channel === 'firebase-link' && linkSent) return;
    const key = `${channel}:${mode}:${email}`;
    if (autoSentForEmailRef.current === key) return;
    autoSentForEmailRef.current = key;
    if (channel === 'firebase-link' && onSendVerificationLink) {
      void onSendVerificationLink();
    } else {
      void onSendOtp();
    }
  }, [email, mode, channel, linkSent, challenge, sending, error, onSendOtp, onSendVerificationLink]);

  useEffect(() => {
    inputRefs.current[0]?.focus();
  }, [challenge?.challengeToken]);

  const code = digits.join('');
  const expiryRemainingSec = challenge
    ? Math.max(0, Math.ceil((new Date(challenge.expiresAt).getTime() - nowMs) / 1000))
    : 0;
  const cooldownRemainingSec = challenge
    ? Math.max(
        0,
        Math.ceil((challenge.sentAtMs + challenge.cooldownSeconds * 1000 - nowMs) / 1000)
      )
    : 0;

  const updateDigit = (index: number, rawValue: string) => {
    onClearError();
    const cleaned = rawValue.replace(/\D/g, '');
    if (!cleaned) {
      setDigits((prev) => {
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
      setDigits(next);
      const focusIdx = Math.min(5, cleaned.length - 1);
      inputRefs.current[focusIdx]?.focus();
      return;
    }

    setDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });
    if (index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && !digits[index] && index > 0) {
      onClearError();
      setDigits((prev) => {
        const next = [...prev];
        next[index - 1] = '';
        return next;
      });
      inputRefs.current[index - 1]?.focus();
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowRight' && index < 5) {
      inputRefs.current[index + 1]?.focus();
      event.preventDefault();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '');
    if (!pasted) return;
    event.preventDefault();
    onClearError();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < 6; i += 1) {
      next[i] = pasted[i] ?? '';
    }
    setDigits(next);
    const focusIdx = Math.min(5, pasted.length - 1);
    inputRefs.current[focusIdx]?.focus();
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (code.length !== 6 || !challenge || verifying || expiryRemainingSec <= 0) return;
    await onVerifyOtp(code);
  };

  const handleResend = async () => {
    onClearError();
    setDigits(['', '', '', '', '', '']);
    await onSendOtp();
  };

  return (
    <div className="min-h-screen w-full px-4 py-8 sm:py-12 flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="w-full max-w-md attendx-card p-6 sm:p-8 shadow-xl">
        <div className="flex items-center justify-between gap-3 mb-6">
          <button
            type="button"
            onClick={() => void onCancel()}
            disabled={verifying}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Sign In
          </button>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-[var(--primary-soft)] text-[var(--primary)]">
            <ShieldCheck className="w-3.5 h-3.5" />
            {mode === 'signup' ? 'New Account OTP' : '2FA Email OTP'}
          </span>
        </div>

        <div className="flex items-center gap-3.5 mb-5">
          <div className="w-12 h-12 rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0">
            <MailCheck className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              Verify your email
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] truncate">
              {displayName ? `${displayName} · ` : ''}
              {email}
            </p>
          </div>
        </div>

        <div className="rounded-2xl p-3.5 mb-5 border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
          {channel === 'firebase-link' ? (
            sending ? (
              <span className="inline-flex items-center gap-2 font-medium text-[var(--text-primary)]">
                <RefreshCw className="w-4 h-4 animate-spin text-[var(--primary)]" />
                Sending free verification email to {email}...
              </span>
            ) : (
              <span>
                We sent a free verification email to{' '}
                <strong className="text-[var(--text-primary)]">{email}</strong>. Open the link in
                your inbox (check Spam once if needed), then tap{' '}
                <strong className="text-[var(--text-primary)]">Verify &amp; Continue</strong>.
              </span>
            )
          ) : sending && !challenge ? (
            <span className="inline-flex items-center gap-2 font-medium text-[var(--text-primary)]">
              <RefreshCw className="w-4 h-4 animate-spin text-[var(--primary)]" />
              Sending your 6-digit verification code to {email}...
            </span>
          ) : challenge ? (
            <span>
              We sent a 6-digit verification code to{' '}
              <strong className="text-[var(--text-primary)]">
                {challenge.maskedEmail || email}
              </strong>
              . Enter it below to unlock your AttendX session.
            </span>
          ) : (
            <span>
              Request your 6-digit verification code for{' '}
              <strong className="text-[var(--text-primary)]">{email}</strong>.
            </span>
          )}
        </div>

        {error ? (
          <div
            role="alert"
            className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-3.5 py-3 text-xs sm:text-sm font-medium text-red-600 dark:text-red-300"
          >
            {error}
          </div>
        ) : null}

        {channel === 'firebase-link' ? (
          <div className="space-y-4">
            <button
              type="button"
              disabled={verifying || sending}
              onClick={() => void onCheckVerificationLink?.()}
              className="w-full h-12 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed transition shadow-sm"
            >
              <KeyRound className="w-4 h-4" />
              {verifying ? 'Checking verification...' : 'Verify & Continue'}
            </button>
            <div className="pt-2 flex items-center justify-between gap-3 text-xs">
              <span className="text-[var(--text-secondary)]">Didn&apos;t get the link?</span>
              <button
                type="button"
                disabled={sending || verifying}
                onClick={() => {
                  onClearError();
                  void onSendVerificationLink?.();
                }}
                className="inline-flex items-center gap-1.5 font-semibold text-[var(--primary)] disabled:text-[var(--text-secondary)]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${sending ? 'animate-spin' : ''}`} />
                {sending ? 'Sending...' : 'Resend verification email'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label
                    htmlFor="attendx-otp-digit-0"
                    className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
                  >
                    6-Digit Verification Code
                  </label>
                  {challenge ? (
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${
                        expiryRemainingSec <= 60
                          ? 'text-[var(--primary)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      <Timer className="w-3.5 h-3.5" />
                      {expiryRemainingSec > 0
                        ? `Expires ${formatSecondsMMSS(expiryRemainingSec)}`
                        : 'Code expired'}
                    </span>
                  ) : null}
                </div>

                <div className="grid grid-cols-6 gap-2 sm:gap-2.5">
                  {digits.map((digit, index) => (
                    <input
                      key={index}
                      id={`attendx-otp-digit-${index}`}
                      ref={(el) => {
                        inputRefs.current[index] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete={index === 0 ? 'one-time-code' : 'off'}
                      aria-label={`Digit ${index + 1} of 6`}
                      value={digit}
                      onChange={(e) => updateDigit(index, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(index, e)}
                      onPaste={handlePaste}
                      disabled={verifying}
                      className="h-12 sm:h-14 w-full text-center text-lg sm:text-xl font-bold tabular-nums rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary-soft)] transition"
                    />
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={
                  verifying ||
                  sending ||
                  !challenge ||
                  code.length !== 6 ||
                  expiryRemainingSec <= 0
                }
                className="w-full h-12 rounded-2xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed transition shadow-sm"
              >
                <KeyRound className="w-4 h-4" />
                {verifying ? 'Verifying OTP...' : 'Verify & Continue'}
              </button>
            </form>

            <div className="mt-5 pt-4 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3 text-xs">
              <span className="text-[var(--text-secondary)]">Didn&apos;t receive the email?</span>
              <button
                type="button"
                onClick={() => void handleResend()}
                disabled={sending || verifying || (Boolean(challenge) && cooldownRemainingSec > 0)}
                className="inline-flex items-center gap-1.5 font-semibold text-[var(--primary)] disabled:text-[var(--text-secondary)] disabled:cursor-not-allowed"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${sending ? 'animate-spin' : ''}`} />
                {sending
                  ? 'Sending...'
                  : challenge && cooldownRemainingSec > 0
                    ? `Resend in ${cooldownRemainingSec}s`
                    : 'Resend 6-digit OTP'}
              </button>
            </div>
          </>
        )}

        <p className="mt-5 text-center text-[11px] text-[var(--text-secondary)]">
          AttendX · Track. Plan. Stay Safe. · Designed &amp; Created by Shaurya Bhatia
        </p>
      </div>
    </div>
  );
}
