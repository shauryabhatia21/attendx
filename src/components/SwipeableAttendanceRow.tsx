import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { shouldSnapNumberImmediately, triggerHaptic } from '../hooks/useMotionPack';
import type { AttendanceStatus } from '../types/domain';

interface SwipeableAttendanceRowProps {
  testId?: string;
  style?: CSSProperties;
  rowClassName: string;
  onSwipeMark: (target: AttendanceStatus) => void;
  children: ReactNode;
}

const SWIPE_COMMIT_PX = 68;
const MAX_PULL_PX = 104;

/**
 * Adds horizontal swipe-to-mark gestures (right = Present, left = Absent)
 * while yielding cleanly to vertical page scrolling and direct button taps.
 */
export function SwipeableAttendanceRow({
  testId,
  style,
  rowClassName,
  onSwipeMark,
  children,
}: SwipeableAttendanceRowProps) {
  const [dragX, setDragX] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    locked: 'horizontal' | 'vertical' | null;
    thresholdHapticFired: boolean;
  } | null>(null);

  const resetSwipe = () => {
    gestureRef.current = null;
    setSwiping(false);
    setDragX(0);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (shouldSnapNumberImmediately()) return;
    if (event.button && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea')) return;

    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      locked: null,
      thresholdHapticFired: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== event.pointerId) return;

    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;

    if (!g.locked) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) >= Math.abs(dx)) {
        g.locked = 'vertical';
        gestureRef.current = null;
        return;
      }
      g.locked = 'horizontal';
      setSwiping(true);
    }

    if (g.locked !== 'horizontal') return;
    const damped =
      Math.abs(dx) <= SWIPE_COMMIT_PX
        ? dx
        : Math.sign(dx) * (SWIPE_COMMIT_PX + (Math.abs(dx) - SWIPE_COMMIT_PX) * 0.42);
    const clamped = Math.max(-MAX_PULL_PX, Math.min(MAX_PULL_PX, damped));
    setDragX(clamped);

    if (!g.thresholdHapticFired && Math.abs(dx) >= SWIPE_COMMIT_PX) {
      g.thresholdHapticFired = true;
      triggerHaptic('tap');
    } else if (g.thresholdHapticFired && Math.abs(dx) < SWIPE_COMMIT_PX) {
      g.thresholdHapticFired = false;
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== event.pointerId) return;
    const dx = event.clientX - g.startX;
    const wasHorizontal = g.locked === 'horizontal';
    resetSwipe();

    if (!cancelled && wasHorizontal) {
      if (dx >= SWIPE_COMMIT_PX) {
        triggerHaptic('success');
        onSwipeMark('attended');
      } else if (dx <= -SWIPE_COMMIT_PX) {
        triggerHaptic('warning');
        onSwipeMark('absent');
      }
    }
  };

  const showRightReveal = dragX > 8;
  const showLeftReveal = dragX < -8;
  const readyCommit = Math.abs(dragX) >= SWIPE_COMMIT_PX;

  return (
    <div
      data-testid={testId}
      style={style}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => handlePointerEnd(e, false)}
      onPointerCancel={(e) => handlePointerEnd(e, true)}
      className="relative overflow-hidden rounded-[20px] touch-pan-y"
    >
      {/* Underlying Swipe Action Reveal Layer (hidden unless actively dragged) */}
      {showRightReveal || showLeftReveal ? (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 flex items-center justify-between px-4 transition-colors duration-150 ${
            showRightReveal
              ? readyCommit
                ? 'bg-[var(--status-safe)] text-white'
                : 'bg-[var(--status-safe-soft)] text-[var(--status-safe)]'
              : readyCommit
                ? 'bg-[var(--status-risk)] text-white'
                : 'bg-[var(--status-risk-soft)] text-[var(--status-risk)]'
          }`}
        >
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-extrabold transition-opacity ${
              showRightReveal ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <Check className="h-4 w-4" />
            <span>{readyCommit ? 'Release for Present' : 'Swipe Present'}</span>
          </span>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-extrabold transition-opacity ${
              showLeftReveal ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <span>{readyCommit ? 'Release for Absent' : 'Swipe Absent'}</span>
            <X className="h-4 w-4" />
          </span>
        </div>
      ) : null}

      {/* Foreground Interactive Class Row */}
      <div
        className={rowClassName}
        style={
          dragX !== 0 || swiping
            ? {
                transform: `translate3d(${dragX.toFixed(1)}px, 0, 0)`,
                transition: swiping ? 'none' : 'transform 340ms cubic-bezier(0.16, 1, 0.3, 1)',
              }
            : {
                transition: 'transform 340ms cubic-bezier(0.16, 1, 0.3, 1)',
              }
        }
      >
        {children}
      </div>
    </div>
  );
}
