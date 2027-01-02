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
      {/* Calm Warm Canvas Wash & Animated Atmospheric Radial Depth (GPU-composited) */}
      <div
        className="ax-bg-mesh-pan absolute inset-0"
        style={{
          background:
            'radial-gradient(120% 70% at 10% -10%, var(--primary-soft) 0%, transparent 55%), radial-gradient(95% 65% at 95% 0%, var(--accent-gold-soft) 0%, transparent 58%)',
        }}
      />
      <div
        className="ax-bg-orb-1 absolute -top-36 -right-24 h-[440px] w-[440px] rounded-full blur-[72px]"
        style={{
          background:
            'radial-gradient(circle, var(--ambient-aura-1) 0%, transparent 72%)',
        }}
      />
      <div
        className="ax-bg-orb-2 absolute -bottom-40 -left-24 h-[460px] w-[460px] rounded-full blur-[76px]"
        style={{
          background:
            'radial-gradient(circle, var(--ambient-aura-2) 0%, transparent 72%)',
        }}
      />
      {isHero ? (
        <div
          className="ax-bg-orb-3 absolute top-1/3 left-1/2 h-[320px] w-[320px] -translate-x-1/2 rounded-full blur-[68px]"
          style={{
            background:
              'radial-gradient(circle, var(--primary-soft) 0%, transparent 70%)',
          }}
        />
      ) : null}

      {/* Diagonal Soft Light Beams */}
      <div
        className="ax-bg-beam-a absolute -top-24 left-1/4 h-[520px] w-44 rounded-full opacity-35 blur-3xl"
        style={{
          background:
            'linear-gradient(180deg, var(--primary-soft) 0%, transparent 82%)',
        }}
      />
      {isHero ? (
        <div
          className="ax-bg-beam-b absolute top-10 right-1/4 h-[460px] w-36 rounded-full opacity-30 blur-3xl"
          style={{
            background:
              'linear-gradient(180deg, var(--accent-gold-soft) 0%, transparent 85%)',
          }}
        />
      ) : null}

      {/* Soft Architectural Dot Lattice */}
      <div className="attendx-grid-pattern ax-bg-grid-drift absolute inset-0 opacity-65 dark:opacity-55" />

      {/* Gentle Horizon Wave Accent */}
      <svg
        viewBox="0 0 1440 160"
        preserveAspectRatio="none"
        className="ax-bg-wave-1 absolute inset-x-0 bottom-0 h-28 w-[108%] max-w-none opacity-40 dark:opacity-25"
        fill="none"
      >
        <path
          d="M0 96C240 48 480 132 720 88C960 44 1200 120 1440 72V160H0V96Z"
          fill="var(--primary-soft)"
        />
      </svg>

      {/* Subtle Corner Attendance Ring Orbitals + Rising Academic Particles (hero Auth / Onboarding) */}
      {isHero ? (
        <>
          <svg
            viewBox="0 0 600 600"
            className="absolute -top-36 -right-32 h-[480px] w-[480px] opacity-35 sm:-top-28 sm:-right-28 sm:h-[580px] sm:w-[580px] sm:opacity-45"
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
              />
              <circle
                cx="300"
                cy="300"
                r="235"
                stroke="var(--primary)"
                strokeOpacity="0.2"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeDasharray="240 1240"
              />
              <circle cx="300" cy="65" r="4" fill="var(--primary)" fillOpacity="0.42" />
            </g>

            <g className="animate-orbit-reverse" style={{ transformOrigin: '300px 300px' }}>
              <circle
                cx="300"
                cy="300"
                r="170"
                stroke="var(--border-subtle)"
                strokeWidth="1"
                strokeDasharray="3 8"
              />
              <circle
                cx="300"
                cy="300"
                r="170"
                stroke="var(--accent-gold)"
                strokeOpacity="0.22"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeDasharray="170 920"
              />
              <circle cx="470" cy="300" r="3.2" fill="var(--accent-gold)" fillOpacity="0.42" />
            </g>
          </svg>

          {/* Subtle Floating Particles & Constellation Micro-Nodes */}
          <span className="ax-bg-particle-1 absolute bottom-28 left-[14%] h-2 w-2 rounded-full bg-[var(--primary)]/35" />
          <span className="ax-bg-particle-2 absolute top-40 right-[18%] h-2.5 w-2.5 rounded-full bg-[var(--accent-gold)]/35" />
          <span className="ax-bg-particle-3 absolute bottom-44 right-[26%] h-1.5 w-1.5 rounded-full bg-[var(--status-safe)]/35" />
          <span className="ax-bg-constellation-1 absolute top-28 left-[28%] hidden h-1.5 w-1.5 rounded-full bg-[var(--primary)]/40 sm:block" />
          <span className="ax-bg-constellation-2 absolute bottom-32 left-[42%] hidden h-2 w-2 rounded-full bg-[var(--accent-gold)]/35 sm:block" />
        </>
      ) : null}

      {/* Secondary Hero Floating Schedule Pill Silhouettes */}
      {isHero ? (
        <div className="hidden lg:block">
          <div className="ax-bg-badge-a absolute bottom-24 left-12 flex items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 px-3.5 py-2 opacity-75 backdrop-blur-xs">
            <span className="h-2 w-2 rounded-full bg-[var(--status-safe)]" />
            <span className="tabular-nums text-[11px] font-bold text-[var(--text-secondary)]">
              78% • On Track
            </span>
          </div>
          <div
            className="ax-bg-badge-b absolute top-32 left-10 flex items-center gap-2 rounded-2xl border border-[var(--accent-gold-border)] bg-[var(--bg-surface)]/75 px-3.5 py-2 opacity-70 backdrop-blur-xs"
          >
            <span className="h-2 w-2 rounded-full bg-[var(--accent-gold)]" />
            <span className="tabular-nums text-[11px] font-bold text-[var(--text-secondary)]">
              Reminder • 10m before class
            </span>
          </div>
          <div
            className="ax-bg-badge-c absolute right-14 bottom-28 flex items-center gap-2 rounded-2xl border border-[var(--primary-border)] bg-[var(--bg-surface)]/75 px-3.5 py-2 opacity-70 backdrop-blur-xs"
          >
            <span className="h-2 w-2 rounded-full bg-[var(--primary)]" />
            <span className="tabular-nums text-[11px] font-bold text-[var(--text-secondary)]">
              Safe Bunk Buffer Ready
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
