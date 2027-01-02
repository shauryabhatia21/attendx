interface AttendXLogoProps {
  size?: number;
  className?: string;
}

export function AttendXLogo({ size = 40, className = '' }: AttendXLogoProps) {
  return (
    <span className={`attendx-emblem-holo ax-brand-shield ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 120 120"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M60 8L18 24.5V56.5C18 83.2 35.9 106.8 60 114C84.1 106.8 102 83.2 102 56.5V24.5L60 8Z"
          fill="#D7193F"
        />
        <rect x="35" y="37" width="50" height="46" rx="10" fill="#FFFFFF" />
        <rect x="44" y="30" width="7" height="14" rx="3.5" fill="#FFFFFF" />
        <rect x="69" y="30" width="7" height="14" rx="3.5" fill="#FFFFFF" />
        <path d="M35 49H85" stroke="#D7193F" strokeWidth="4" />
        <path
          d="M47 64L56 73L74 55"
          stroke="#D7193F"
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="ax-brand-check"
        />
      </svg>
    </span>
  );
}

interface AttendXAiLogoProps {
  size?: number;
  className?: string;
}

/**
 * Custom AttendX AI companion emblem (sculpted visor bot with neural crown).
 * Uses `fillRule="evenodd"` and `currentColor` so it stays razor-sharp at
 * 16px–28px across Light/Dark headers, companion orbs, and chat avatars.
 */
export function AttendXAiLogo({ size = 24, className = '' }: AttendXAiLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {/* Top neural antenna node */}
      <circle cx="20" cy="4.8" r="2.7" fill="currentColor" />
      <rect x="18.7" y="6.6" width="2.6" height="4.8" rx="1.3" fill="currentColor" />

      {/* Side acoustic pods */}
      <rect x="3.2" y="17.4" width="2.8" height="8" rx="1.4" fill="currentColor" opacity="0.88" />
      <rect x="34" y="17.4" width="2.8" height="8" rx="1.4" fill="currentColor" opacity="0.88" />

      {/* Sculpted head frame with capsule visor cutout */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M16 10.5H24A9.5 9.5 0 0 1 33.5 20V23A9.5 9.5 0 0 1 24 32.5H16A9.5 9.5 0 0 1 6.5 23V20A9.5 9.5 0 0 1 16 10.5ZM16.7 15.2H23.3A6.2 6.2 0 0 1 23.3 27.6H16.7A6.2 6.2 0 0 1 16.7 15.2Z"
        fill="currentColor"
      />

      {/* Centered twin expressive smart eyes */}
      <rect x="14.4" y="18.8" width="3.3" height="5.2" rx="1.65" fill="currentColor" className="ax-ai-eye-blink" />
      <rect x="22.3" y="18.8" width="3.3" height="5.2" rx="1.65" fill="currentColor" className="ax-ai-eye-blink" />
    </svg>
  );
}

export function BrandFooter() {
  return (
    <footer className="ax-enter-fade-up mt-10 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 py-5 text-center sm:flex-row sm:px-6 sm:text-left">
        <div className="flex items-center gap-2.5">
          <AttendXLogo size={26} />
          <span className="font-display text-sm font-extrabold text-[var(--text-primary)]">
            AttendX
          </span>
          <span className="text-xs text-[var(--text-secondary)]">
            Track. Plan. Stay Safe.
          </span>
        </div>
        <p className="text-xs font-medium text-[var(--text-secondary)]">
          Designed &amp; Created by{' '}
          <span className="font-semibold text-[var(--text-primary)]">Shaurya Bhatia</span>
        </p>
      </div>
    </footer>
  );
}
