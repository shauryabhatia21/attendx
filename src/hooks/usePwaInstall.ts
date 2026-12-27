import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

export type PwaPlatformKind = 'ios' | 'android' | 'desktop';
export type PwaInstallOutcome = 'accepted' | 'dismissed' | 'manual';

export interface UsePwaInstallResult {
  isInstalled: boolean;
  canNativePrompt: boolean;
  platform: PwaPlatformKind;
  isSecureContext: boolean;
  promptInstall: () => Promise<PwaInstallOutcome>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedFlag = false;
let listenersAttached = false;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  for (const cb of subscribers) {
    cb();
  }
}

function isBeforeInstallPromptEvent(event: Event): event is BeforeInstallPromptEvent {
  return (
    typeof (event as Partial<BeforeInstallPromptEvent>).prompt === 'function' &&
    'userChoice' in event
  );
}

function detectStandalone(): boolean {
  if (Capacitor.isNativePlatform()) {
    return true;
  }
  if (typeof window === 'undefined') {
    return false;
  }
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) {
    return true;
  }
  if (typeof window.matchMedia === 'function') {
    if (window.matchMedia('(display-mode: standalone)').matches) {
      return true;
    }
    if (window.matchMedia('(display-mode: minimal-ui)').matches) {
      return true;
    }
  }
  return false;
}

export function detectPwaPlatform(): PwaPlatformKind {
  if (typeof navigator === 'undefined') {
    return 'desktop';
  }
  const ua = navigator.userAgent || '';
  const isTouchMac =
    navigator.platform === 'MacIntel' && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/i.test(ua) || isTouchMac) {
    return 'ios';
  }
  if (/Android/i.test(ua)) {
    return 'android';
  }
  return 'desktop';
}

function ensureGlobalListeners() {
  if (listenersAttached || typeof window === 'undefined') {
    return;
  }
  listenersAttached = true;

  window.addEventListener('beforeinstallprompt', (event) => {
    if (!isBeforeInstallPromptEvent(event)) {
      return;
    }
    event.preventDefault();
    deferredPrompt = event;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedFlag = true;
    notifySubscribers();
  });
}

ensureGlobalListeners();

export function registerPwaServiceWorker(): void {
  if (typeof window === 'undefined' || Capacitor.isNativePlatform()) {
    return;
  }
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    return;
  }
  const register = () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Non-fatal: manual shortcut fallback remains available
    });
  };
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}

export function __resetPwaInstallForTest(): void {
  deferredPrompt = null;
  installedFlag = false;
  notifySubscribers();
}

export function usePwaInstall(): UsePwaInstallResult {
  const [, setRevision] = useState(0);

  useEffect(() => {
    ensureGlobalListeners();
    const bump = () => setRevision((r) => r + 1);
    subscribers.add(bump);

    const mediaQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;

    if (mediaQuery && typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', bump);
    }

    return () => {
      subscribers.delete(bump);
      if (mediaQuery && typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', bump);
      }
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<PwaInstallOutcome> => {
    const promptEvent = deferredPrompt;
    if (!promptEvent) {
      return 'manual';
    }

    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      deferredPrompt = null;
      if (choice.outcome === 'accepted') {
        installedFlag = true;
      }
      notifySubscribers();
      return choice.outcome;
    } catch {
      return 'manual';
    }
  }, []);

  const isInstalled = installedFlag || detectStandalone();
  const isSecureContext =
    typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;

  return {
    isInstalled,
    canNativePrompt: Boolean(deferredPrompt),
    platform: detectPwaPlatform(),
    isSecureContext,
    promptInstall,
  };
}
