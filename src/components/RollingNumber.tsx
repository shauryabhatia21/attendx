import { useEffect, useState } from 'react';
import { shouldSnapNumberImmediately } from '../hooks/useMotionPack';

interface RollingNumberProps {
  value: number | null;
  decimals?: number;
  suffix?: string;
  placeholder?: string;
  className?: string;
  testId?: string;
  animateOnMount?: boolean;
}

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/**
 * Pure GPU vertical odometer / slot-roll display for KPI percentages.
 * Falls back to immediate deterministic text in JSDOM tests and reduced-motion mode.
 */
export function RollingNumber({
  value,
  decimals = 0,
  suffix = '%',
  placeholder = '—',
  className = '',
  testId,
  animateOnMount = true,
}: RollingNumberProps) {
  const snapImmediate = shouldSnapNumberImmediately();
  const targetVal = value === null || !Number.isFinite(value) ? null : value;

  const [mountedReady, setMountedReady] = useState(() => !animateOnMount || snapImmediate);

  useEffect(() => {
    if (mountedReady) return;
    const id = window.requestAnimationFrame(() => {
      setMountedReady(true);
    });
    return () => window.cancelAnimationFrame(id);
  }, [mountedReady]);

  if (targetVal === null) {
    return (
      <span data-testid={testId} className={className}>
        {placeholder}
      </span>
    );
  }

  const formatted =
    decimals === 0 ? `${Math.round(targetVal)}${suffix}` : `${targetVal.toFixed(decimals)}${suffix}`;

  if (snapImmediate) {
    return (
      <span data-testid={testId} className={className}>
        {formatted}
      </span>
    );
  }

  // On initial paint before mount rAF, seed numeric digits at 0 so first render smoothly rolls up.
  const chars = formatted.split('');

  return (
    <span data-testid={testId} aria-label={formatted} className={`inline-flex items-baseline ${className}`}>
      <span className="sr-only">{formatted}</span>
      <span aria-hidden="true" className="inline-flex items-baseline">
        {chars.map((char, idx) => {
          const digit = char >= '0' && char <= '9' ? Number(char) : null;
          if (digit === null) {
            return (
              <span key={`sym_${idx}`} className="inline-block leading-[1em]">
                {char}
              </span>
            );
          }
          const displayedDigit = mountedReady ? digit : 0;
          return (
            <span
              key={`dig_${idx}_${chars.length}`}
              className="relative inline-block h-[1em] overflow-hidden align-bottom leading-[1em]"
            >
              <span className="invisible block leading-[1em]">8</span>
              <span
                className="ax-flag-odometer-track absolute top-0 left-0 flex w-full flex-col"
                style={{
                  transform: `translate3d(0, -${displayedDigit * 10}%, 0)`,
                  transitionDelay: `${idx * 32}ms`,
                }}
              >
                {DIGITS.map((d) => (
                  <span
                    key={d}
                    className="flex h-[1em] w-full items-center justify-center leading-[1em]"
                  >
                    {d}
                  </span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
