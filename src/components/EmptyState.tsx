import type { ReactNode } from 'react';

interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({ title, description, action, compact = false }: EmptyStateProps) {
  return (
    <div
      className={`attendx-card ax-enter-fade-up ax-tilt-surface flex flex-col items-center justify-center text-center ${compact ? 'px-4 py-5 sm:px-5 sm:py-7' : 'px-5 py-9 sm:px-6 sm:py-10'
        }`}
    >
      <div className={compact ? 'mb-2.5 w-28 sm:mb-3 sm:w-36' : 'mb-4 w-44 sm:w-48'}>
        {/* Theme-adaptive calendar illustration (harmonizes in both Light & Dark themes) */}
        <svg
          viewBox="0 0 240 160"
          fill="none"
          aria-hidden="true"
          className="h-auto w-full rounded-2xl"
        >
          <rect
            x="16"
            y="16"
            width="208"
            height="128"
            rx="24"
            fill="var(--bg-banner-tint)"
          />
          <circle cx="192" cy="36" r="22" fill="var(--accent-gold)" fillOpacity="0.14" />
          <rect
            x="58"
            y="32"
            width="124"
            height="96"
            rx="18"
            fill="var(--bg-surface)"
            stroke="var(--primary-border)"
            strokeWidth="2"
          />
          <rect x="58" y="32" width="124" height="28" rx="18" fill="var(--primary)" />
          <rect x="58" y="46" width="124" height="14" fill="var(--primary)" />
          <rect x="82" y="23" width="8" height="18" rx="4" fill="var(--text-primary)" />
          <rect x="150" y="23" width="8" height="18" rx="4" fill="var(--text-primary)" />
          <g className="ax-time-empty-bob">
            <circle
              cx="120"
              cy="91"
              r="19"
              fill="var(--primary)"
              fillOpacity="0.14"
            />
            <path
              d="M111 91L117.5 97.5L130 85"
              stroke="var(--primary)"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      </div>
      <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-[var(--text-secondary)]">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
