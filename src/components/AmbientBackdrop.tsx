import type { CSSProperties } from 'react';

interface AmbientBackdropProps {
  variant?: 'auth' | 'onboarding' | 'app';
  zClassName?: string;
}

/**
 * Domain-authentic ambient background combining a timetable grid lattice,
 * rotating circular attendance arcs (echoing the 75% safe threshold ring),
 * and calm atmospheric depth. Strictly pointer-events-none and aria-hidden.
 */
export function AmbientBackdrop({
  variant = 'app',
  zClassName = 'z-0',
}: AmbientBackdropProps) {
  const isHero = variant === 'auth' || variant === 'onboarding';

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 overflow-hidden select-none ${zClassName}`}
    >
      {/* Matching Warm Canvas Wash & Atmospheric Radial Depth (Crimson + Champagne Gold + Rose) */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(120% 70% at 10% -10%, var(--primary-soft) 0%, transparent 55%), radial-gradient(95% 65% at 95% 0%, var(--accent-gold-soft) 0%, transparent 58%)',
        }}
      />
      <div
        className="animate-ambient-drift absolute -top-40 -right-28 h-[520px] w-[520px] rounded-full blur-[88px]"
        style={{
          background:
            'radial-gradient(circle, var(--ambient-aura-1) 0%, transparent 72%)',
        }}
      />
      <div
        className="animate-ambient-drift absolute -bottom-44 -left-28 h-[540px] w-[540px] rounded-full blur-[92px]"
        style={
          {
            background:
              'radial-gradient(circle, var(--ambient-aura-2) 0%, transparent 72%)',
            animationDelay: '-8s',
          } as CSSProperties
        }
      />
      <div
        className="animate-ambient-drift absolute top-1/3 left-1/4 h-[380px] w-[380px] rounded-full blur-[84px]"
        style={
          {
            background:
              'radial-gradient(circle, var(--ambient-aura-3) 0%, transparent 72%)',
            animationDelay: '-15s',
          } as CSSProperties
        }
      />

      {/* Soft Architectural Dot Lattice */}
      <div className="attendx-grid-pattern absolute inset-0 opacity-75 dark:opacity-65" />

      {/* Futuristic Horizon Telemetry Sweep */}
      <div className="animate-scan-beam pointer-events-none absolute inset-x-0 top-0 opacity-45 dark:opacity-65">
        <div className="attendx-holo-beam" />
      </div>

      {/* Subtle Corner Attendance Ring Orbitals */}
      <svg
        viewBox="0 0 600 600"
        className={`absolute ${
          isHero
            ? '-top-36 -right-32 h-[480px] w-[480px] opacity-40 sm:-top-28 sm:-right-28 sm:h-[580px] sm:w-[580px] sm:opacity-50'
            : '-top-40 right-0 h-[400px] w-[400px] opacity-25'
        }`}
        fill="none"
      >
        <g className="animate-orbit-slow" style={{ transformOrigin: '300px 300px' }}>
          <circle
            cx="300"
            cy="300"
            r="235"
            stroke="var(--border-subtle)"
            strokeWidth="1"
            strokeDasharray="5 10"
            className="animate-dash-stream"
          />
          <circle
            cx="300"
            cy="300"
            r="235"
            stroke="var(--primary)"
            strokeOpacity="0.22"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray="240 1240"
          />
          <circle cx="300" cy="65" r="4" fill="var(--primary)" fillOpacity="0.48" />
        </g>

        <g className="animate-orbit-reverse" style={{ transformOrigin: '300px 300px' }}>
          <circle
            cx="300"
            cy="300"
            r="170"
            stroke="var(--border-subtle)"
            strokeWidth="1"
            strokeDasharray="3 8"
            className="animate-dash-stream"
          />
          <circle
            cx="300"
            cy="300"
            r="170"
            stroke="var(--accent-gold)"
            strokeOpacity="0.24"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeDasharray="170 920"
          />
          <circle cx="470" cy="300" r="3.2" fill="var(--accent-gold)" fillOpacity="0.48" />
        </g>
      </svg>

      {/* Secondary Hero Floating Schedule Pill Silhouettes */}
      {isHero ? (
        <div className="hidden lg:block">
          <div className="animate-float-slow absolute bottom-24 left-12 flex items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/65 px-3.5 py-2 opacity-65 backdrop-blur-xs">
            <span className="h-2 w-2 rounded-full bg-[var(--status-safe)]" />
            <span className="tabular-nums text-[11px] font-bold text-[var(--text-secondary)]">
              78% • On Track
            </span>
          </div>
          <div
            className="animate-float-slow absolute top-32 left-10 flex items-center gap-2 rounded-2xl border border-[var(--accent-gold-border)] bg-[var(--bg-surface)]/65 px-3.5 py-2 opacity-60 backdrop-blur-xs"
            style={{ animationDelay: '-3.5s' }}
          >
            <span className="h-2 w-2 rounded-full bg-[var(--accent-gold)]" />
            <span className="tabular-nums text-[11px] font-bold text-[var(--text-secondary)]">
              Reminder • 10m before class
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
