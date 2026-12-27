import { useCallback, useEffect, useState } from 'react';
import type { ThemeMode } from '../types/domain';

const STORAGE_KEY = 'attendx_theme';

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
    setThemeState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage error
    }
    setIsDark(applyThemeToDocument(next));
  }, []);

  return { theme, isDark, setTheme };
}
