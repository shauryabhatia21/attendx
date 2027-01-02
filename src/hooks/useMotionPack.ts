import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function shouldSnapNumberImmediately(): boolean {
  if (prefersReducedMotion()) return true;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return true;
  return import.meta.env?.MODE === 'test';
}

export function triggerHaptic(kind: 'tap' | 'tab' | 'success' | 'warning' = 'tap') {
  if (shouldSnapNumberImmediately()) return;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    const pattern =
      kind === 'success'
        ? [10, 26, 14]
        : kind === 'warning'
          ? [14, 28, 12]
          : kind === 'tab'
            ? 8
            : 6;
    navigator.vibrate(pattern);
  } catch {
    // Ignore restricted haptic contexts
  }
}

function supportsFinePointerHover(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function spawnTouchRipple(host: HTMLElement, clientX: number, clientY: number) {
  if (typeof document === 'undefined' || prefersReducedMotion()) return;
  if (host.dataset.noRipple === 'true') return;
  if (host.hasAttribute('disabled') || host.getAttribute('aria-disabled') === 'true') return;

  const rect = host.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return;

  const computed = window.getComputedStyle(host);
  if (computed.position === 'static') {
    host.style.position = 'relative';
  }

  // Keep badges mounted outside the button unclipped by scoping overflow to an inner clip layer.
  let layer = host.querySelector(':scope > .ax-ripple-clip') as HTMLElement | null;
  if (!layer) {
    layer = document.createElement('span');
    layer.className = 'ax-ripple-clip';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.position = 'absolute';
    layer.style.inset = '0';
    layer.style.borderRadius = computed.borderRadius || 'inherit';
    layer.style.overflow = 'hidden';
    layer.style.pointerEvents = 'none';
    layer.style.zIndex = '0';
    host.appendChild(layer);
  }

  // Limit concurrent waves per control so rapid taps stay crisp.
  while (layer.childElementCount >= 3 && layer.firstElementChild) {
    layer.firstElementChild.remove();
  }

  const wave = document.createElement('span');
  wave.className = 'ax-ripple-wave';
  const size = Math.max(rect.width, rect.height, 44) * 1.15;
  const x = clientX > 0 ? clientX - rect.left : rect.width / 2;
  const y = clientY > 0 ? clientY - rect.top : rect.height / 2;

  wave.style.width = `${size}px`;
  wave.style.height = `${size}px`;
  wave.style.left = `${x}px`;
  wave.style.top = `${y}px`;
  layer.appendChild(wave);

  window.setTimeout(() => {
    wave.remove();
  }, 560);
}

const CELEBRATION_COLORS = ['#10B981', '#D7193F', '#F5C97B', '#34D399', '#FB7185', '#FFFFFF'];

function spawnCelebrationSparks(host: HTMLElement, clientX: number, clientY: number) {
  if (typeof document === 'undefined' || shouldSnapNumberImmediately()) return;
  const rect = host.getBoundingClientRect();
  if (!rect || rect.width <= 0) return;

  const originX = clientX > 0 ? clientX : rect.left + rect.width / 2;
  const originY = clientY > 0 ? clientY : rect.top + rect.height / 2;

  for (let i = 0; i < 6; i += 1) {
    const dot = document.createElement('span');
    dot.setAttribute('aria-hidden', 'true');
    dot.className = `ax500-celebrate-particle ax500-celebrate-p${i}`;
    dot.style.left = `${originX}px`;
    dot.style.top = `${originY}px`;
    dot.style.backgroundColor = CELEBRATION_COLORS[i % CELEBRATION_COLORS.length];
    document.body.appendChild(dot);
    window.setTimeout(() => dot.remove(), 620);
  }
}

export function triggerCelebrationBurst(anchor?: HTMLElement | null) {
  if (typeof document === 'undefined' || shouldSnapNumberImmediately()) return;
  const rect = anchor?.getBoundingClientRect();
  const originX = rect && rect.width > 0 ? rect.left + rect.width / 2 : window.innerWidth / 2;
  const originY = rect && rect.height > 0 ? rect.top + rect.height / 2 : Math.min(220, window.innerHeight * 0.25);

  const count = 14;
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + ((i % 2) * 0.16);
    const dist = 42 + (i % 4) * 18;
    const tx = Math.cos(angle) * dist;
    const ty = Math.sin(angle) * dist - 14;
    const size = i % 3 === 0 ? 7 : 5;

    const dot = document.createElement('span');
    dot.setAttribute('aria-hidden', 'true');
    dot.className = 'ax-flag-confetti-dot';
    dot.style.left = `${originX}px`;
    dot.style.top = `${originY}px`;
    dot.style.width = `${size}px`;
    dot.style.height = i % 2 === 0 ? `${size}px` : `${size + 3}px`;
    dot.style.backgroundColor = CELEBRATION_COLORS[i % CELEBRATION_COLORS.length];
    dot.style.setProperty('--ax-tx', `${tx.toFixed(1)}px`);
    dot.style.setProperty('--ax-ty', `${ty.toFixed(1)}px`);
    dot.style.setProperty('--ax-rot', `${(i % 2 === 0 ? 1 : -1) * (90 + i * 24)}deg`);
    document.body.appendChild(dot);
    window.setTimeout(() => dot.remove(), 800);
  }
}

/**
 * Installs lightweight global delegated tap-ripples (all devices),
 * Present-mark celebratory sparks, haptic taps, and
 * subtle 2.5D card spotlight/tilt (desktop fine pointer only).
 */
export function useAttendxGlobalMotion() {
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const onPointerDown = (event: PointerEvent) => {
      if (event.button && event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const host = target.closest(
        'button, a[href], [role="button"], .attendx-pill-cta, .attendx-ai-cta, .ax-tap-ripple'
      ) as HTMLElement | null;
      if (!host) return;
      spawnTouchRipple(host, event.clientX, event.clientY);

      const aria = (host.getAttribute('aria-label') || '').toLowerCase();
      const isPresentToggle =
        (aria.includes('attended') || aria.includes('1 present')) &&
        host.getAttribute('aria-pressed') !== 'true';
      if (isPresentToggle) {
        spawnCelebrationSparks(host, event.clientX, event.clientY);
        triggerHaptic('success');
      } else if (host.getAttribute('aria-current') !== 'page' && host.closest('[aria-label="Mobile navigation"]')) {
        triggerHaptic('tab');
      }
    };

    document.addEventListener('pointerdown', onPointerDown, { passive: true });

    let activeTiltCard: HTMLElement | null = null;
    let rafId = 0;

    const resetTiltCard = (card: HTMLElement | null) => {
      if (!card) return;
      card.style.removeProperty('--ax-mx');
      card.style.removeProperty('--ax-my');
      card.style.removeProperty('transform');
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!supportsFinePointerHover() || prefersReducedMotion()) return;
      const target = event.target as HTMLElement | null;
      const card = target?.closest('.ax-tilt-surface') as HTMLElement | null;

      if (activeTiltCard && activeTiltCard !== card) {
        resetTiltCard(activeTiltCard);
      }
      activeTiltCard = card;
      if (!card) return;

      const clientX = event.clientX;
      const clientY = event.clientY;
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        const rect = card.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const px = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        const py = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
        const rotY = (px - 0.5) * 3.2;
        const rotX = (0.5 - py) * 3.2;
        card.style.setProperty('--ax-mx', `${(px * 100).toFixed(1)}%`);
        card.style.setProperty('--ax-my', `${(py * 100).toFixed(1)}%`);
        card.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translate3d(0, -1px, 0)`;
      });
    };

    const onPointerOut = (event: PointerEvent) => {
      if (!activeTiltCard) return;
      const related = event.relatedTarget as Node | null;
      if (!related || !activeTiltCard.contains(related)) {
        resetTiltCard(activeTiltCard);
        activeTiltCard = null;
      }
    };

    if (supportsFinePointerHover()) {
      document.addEventListener('pointermove', onPointerMove, { passive: true });
      document.addEventListener('pointerout', onPointerOut, { passive: true });
    }

    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerout', onPointerOut);
      if (rafId) window.cancelAnimationFrame(rafId);
      resetTiltCard(activeTiltCard);
    };
  }, []);
}

/**
 * Smoothly interpolates numeric KPI changes after initial render while keeping
 * initial output deterministic for SSR and JSDOM unit checks.
 */
export function useAnimatedNumber(target: number, durationMs = 560, decimals = 0): number {
  const safeTarget = Number.isFinite(target) ? target : 0;
  const [display, setDisplay] = useState<number>(safeTarget);
  const currentRef = useRef<number>(safeTarget);
  const mountedRef = useRef(false);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      return;
    }

    if (
      durationMs <= 0 ||
      shouldSnapNumberImmediately() ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      return;
    }

    const startValue = currentRef.current;
    const delta = safeTarget - startValue;
    if (Math.abs(delta) < 0.0001) {
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      return;
    }

    let rafId = 0;
    const startAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const factor = Math.pow(10, decimals);

    const step = (now: number) => {
      const elapsed = now - startAt;
      const progress = Math.min(1, Math.max(0, elapsed / durationMs));
      const eased = 1 - Math.pow(1 - progress, 4);
      const next = Math.round((startValue + delta * eased) * factor) / factor;
      currentRef.current = next;
      setDisplay(next);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRef.current = safeTarget;
        setDisplay(safeTarget);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [safeTarget, durationMs, decimals]);

  return display;
}

/**
 * Observes when a container enters the viewport to trigger `.ax-reveal-visible`.
 */
export function useScrollReveal<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      return true;
    }
    return prefersReducedMotion();
  });

  useEffect(() => {
    const node = ref.current;
    if (!node || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.08 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  return { ref, visible };
}

/**
 * Enables native iOS/Android-style downward drag-to-dismiss on modal/sheet headers
 * without hijacking scrollable body regions or interactive header buttons.
 */
export function useBottomSheetDrag(onClose: () => void, disabled = false) {
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startTime: number;
    active: boolean;
  } | null>(null);

  const reset = useCallback(() => {
    dragStateRef.current = null;
    setIsDragging(false);
    setDragY(0);
  }, []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (disabled || (event.button && event.button !== 0)) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('button, a, input, select, textarea, [role="button"]')) {
        return;
      }
      const pid = event.pointerId ?? 0;
      dragStateRef.current = {
        pointerId: pid,
        startY: event.clientY ?? 0,
        startTime: Date.now(),
        active: true,
      };
      try {
        event.currentTarget.setPointerCapture(pid);
      } catch {
        // Ignore if pointer capture is unsupported in test environments
      }
      setIsDragging(true);
    },
    [disabled]
  );

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const state = dragStateRef.current;
    const pid = event.pointerId ?? 0;
    if (!state || !state.active || state.pointerId !== pid) return;
    const rawDy = (event.clientY ?? 0) - state.startY;
    // Allow subtle elastic pull up, linear downward drag
    const nextDy = rawDy < 0 ? Math.max(-14, rawDy * 0.18) : Math.min(340, rawDy);
    setDragY(nextDy);
  }, []);

  const finishDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>, cancelled = false) => {
      const state = dragStateRef.current;
      const pid = event.pointerId ?? 0;
      if (!state || state.pointerId !== pid) return;
      const dy = (event.clientY ?? 0) - state.startY;
      const elapsedMs = Math.max(16, Date.now() - state.startTime);
      const velocity = dy / elapsedMs;

      try {
        if (event.currentTarget.hasPointerCapture(pid)) {
          event.currentTarget.releasePointerCapture(pid);
        }
      } catch {
        // Ignore
      }

      if (!cancelled && (dy > 90 || (dy > 36 && velocity > 0.55))) {
        reset();
        triggerHaptic('tap');
        onClose();
        return;
      }
      reset();
    },
    [onClose, reset]
  );

  const sheetStyle: CSSProperties | undefined =
    dragY !== 0 || isDragging
      ? {
          transform: `translate3d(0, ${dragY.toFixed(1)}px, 0)`,
          transition: isDragging ? 'none' : 'transform 340ms cubic-bezier(0.16, 1, 0.3, 1)',
        }
      : undefined;

  return {
    isDragging,
    sheetStyle,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (e: ReactPointerEvent<HTMLElement>) => finishDrag(e, false),
      onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => finishDrag(e, true),
    },
  };
}
