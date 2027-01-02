import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ThemeMode } from '../types/domain';
import { shouldSnapNumberImmediately, triggerHaptic } from './useMotionPack';

const STORAGE_KEY = 'attendx_theme';

let lastThemeTapPoint: { x: number; y: number } | null = null;
let pointerTrackerAttached = false;

function ensurePointerTracker() {
  if (pointerTrackerAttached || typeof window === 'undefined') return;
  pointerTrackerAttached = true;
  window.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      if (e.clientX > 0 || e.clientY > 0) {
        lastThemeTapPoint = { x: e.clientX, y: e.clientY };
      }
    },
    { passive: true, capture: true }
  );
}

function readStoredTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') {
      return val;
    }
  } catch {
    // Ignore storage errors
  }
  return 'light';
}

function resolveIsDark(mode: ThemeMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

function applyThemeToDocument(mode: ThemeMode): boolean {
  const isDark = resolveIsDark(mode);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    const meta = document.getElementById('attendx-theme-color');
    if (meta) {
      meta.setAttribute('content', isDark ? '#101113' : '#F7F3EB');
    }
  }
  return isDark;
}

export function useTheme(syncedTheme?: ThemeMode) {
  const [theme, setThemeState] = useState<ThemeMode>(() => readStoredTheme());
  const [isDark, setIsDark] = useState<boolean>(() => resolveIsDark(readStoredTheme()));
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  useEffect(() => {
    ensurePointerTracker();
  }, []);

  // Sync from persisted user settings when loaded from Firebase
  useEffect(() => {
    if (syncedTheme && (syncedTheme === 'light' || syncedTheme === 'dark' || syncedTheme === 'system')) {
      setThemeState(syncedTheme);
      try {
        localStorage.setItem(STORAGE_KEY, syncedTheme);
      } catch {
        // Ignore storage error
      }
      setIsDark(applyThemeToDocument(syncedTheme));
    }
  }, [syncedTheme]);

  useEffect(() => {
    setIsDark(applyThemeToDocument(theme));
    if (theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      setIsDark(applyThemeToDocument('system'));
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode) => {
    const commit = () => {
      setThemeState(next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore storage error
      }
      setIsDark(applyThemeToDocument(next));
    };

    const nextIsDark = resolveIsDark(next);
    const docWithTransition =
      typeof document !== 'undefined'
        ? (document as Document & {
            startViewTransition?: (cb: () => void) => { ready: Promise<void> };
          })
        : null;

    if (
      nextIsDark !== isDarkRef.current &&
      !shouldSnapNumberImmediately() &&
      docWithTransition &&
      typeof docWithTransition.startViewTransition === 'function' &&
      typeof window !== 'undefined'
    ) {
      triggerHaptic('tap');
      const x = lastThemeTapPoint?.x ?? window.innerWidth / 2;
      const y = lastThemeTapPoint?.y ?? 48;
      const maxRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      );

      try {
        const transition = docWithTransition.startViewTransition(() => {
          flushSync(commit);
        });
        void transition.ready
          .then(() => {
            document.documentElement.animate(
              {
                clipPath: [
                  `circle(0px at ${x}px ${y}px)`,
                  `circle(${Math.ceil(maxRadius)}px at ${x}px ${y}px)`,
                ],
              },
              {
                duration: 460,
                easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
                pseudoElement: '::view-transition-new(root)',
              }
            );
          })
          .catch(() => {});
        return;
      } catch {
        // Fall through to synchronous update
      }
    }

    commit();
  }, []);

  return { theme, isDark, setTheme };
}
