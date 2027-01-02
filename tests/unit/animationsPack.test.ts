import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  triggerHaptic,
  useAnimatedNumber,
  useAttendxGlobalMotion,
  useBottomSheetDrag,
} from '../../src/hooks/useMotionPack';
import { RollingNumber } from '../../src/components/RollingNumber';

function MotionHarness({ value }: { value: number }) {
  useAttendxGlobalMotion();
  const animated = useAnimatedNumber(value, 300, 1);
  return createElement(
    'div',
    null,
    createElement('span', { 'data-testid': 'animated-val' }, String(animated)),
    createElement('button', { type: 'button', 'data-testid': 'ripple-btn' }, 'Tap Me')
  );
}

function SheetDragHarness({ onClose }: { onClose: () => void }) {
  const { sheetStyle, handleProps } = useBottomSheetDrag(onClose);
  return createElement(
    'div',
    { 'data-testid': 'sheet-box', style: sheetStyle },
    createElement('div', { 'data-testid': 'sheet-handle', ...handleProps }, 'Handle')
  );
}

describe('AttendX 1,310+ Animation Pack & Percentage Font', () => {
  it('defines 260 core + 160 minor + 210 polish + 22 showcase + 104 extended + 510 noticeable + 32 signature keyframes', () => {
    const coreCss = readFileSync(resolve(process.cwd(), 'src/styles/animations250.css'), 'utf8');
    const minorCss = readFileSync(resolve(process.cwd(), 'src/styles/animationsMinor150.css'), 'utf8');
    const plusCss = readFileSync(resolve(process.cwd(), 'src/styles/animationsPlus200.css'), 'utf8');
    const showcaseCss = readFileSync(resolve(process.cwd(), 'src/styles/showcaseMotion20.css'), 'utf8');
    const showcase100Css = readFileSync(resolve(process.cwd(), 'src/styles/showcaseMotion100.css'), 'utf8');
    const motion500Css = readFileSync(resolve(process.cwd(), 'src/styles/showcaseMotion500.css'), 'utf8');
    const motion30Css = readFileSync(resolve(process.cwd(), 'src/styles/showcaseMotion30.css'), 'utf8');
    const interactiveCss = readFileSync(resolve(process.cwd(), 'src/styles/interactiveMotion.css'), 'utf8');
    const baseCss = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');

    expect(baseCss).toContain("@import './styles/animations250.css';");
    expect(baseCss).toContain("@import './styles/animationsMinor150.css';");
    expect(baseCss).toContain("@import './styles/animationsPlus200.css';");
    expect(baseCss).toContain("@import './styles/showcaseMotion20.css';");
    expect(baseCss).toContain("@import './styles/showcaseMotion100.css';");
    expect(baseCss).toContain("@import './styles/showcaseMotion500.css';");
    expect(baseCss).toContain("@import './styles/showcaseMotion30.css';");
    expect(baseCss).toContain("@import './styles/interactiveMotion.css';");
    expect(baseCss).toContain('.attendx-pct-num');

    const extractNames = (css: string) =>
      Array.from(
        css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/g)
      ).map((m) => m[1]);

    const coreNames = extractNames(coreCss);
    const minorNames = extractNames(minorCss);
    const plusNames = extractNames(plusCss);
    const showcaseNames = extractNames(showcaseCss);
    const showcase100Names = extractNames(showcase100Css);
    const motion500Names = extractNames(motion500Css);
    const motion30Names = extractNames(motion30Css);
    const baseNames = extractNames(baseCss);

    const uniqueCore = new Set(coreNames);
    const uniqueMinor = new Set(minorNames);
    const uniquePlus = new Set(plusNames);
    const uniqueShowcase = new Set(showcaseNames);
    const uniqueShowcase100 = new Set(showcase100Names);
    const uniqueMotion500 = new Set(motion500Names);
    const uniqueMotion30 = new Set(motion30Names);
    const uniqueAdded = new Set([
      ...coreNames,
      ...minorNames,
      ...plusNames,
      ...showcaseNames,
      ...showcase100Names,
      ...motion500Names,
      ...motion30Names,
    ]);
    const uniqueAll = new Set([...uniqueAdded, ...baseNames]);

    expect(coreNames.length).toBeGreaterThanOrEqual(250);
    expect(uniqueCore.size).toBe(coreNames.length);
    expect(minorNames.length).toBeGreaterThanOrEqual(150);
    expect(uniqueMinor.size).toBe(minorNames.length);
    expect(plusNames.length).toBeGreaterThanOrEqual(200);
    expect(uniquePlus.size).toBe(plusNames.length);
    expect(showcaseNames.length).toBeGreaterThanOrEqual(20);
    expect(uniqueShowcase.size).toBe(showcaseNames.length);
    expect(showcase100Names.length).toBeGreaterThanOrEqual(100);
    expect(uniqueShowcase100.size).toBe(showcase100Names.length);
    expect(motion500Names.length).toBeGreaterThanOrEqual(500);
    expect(uniqueMotion500.size).toBe(motion500Names.length);
    expect(motion30Names.length).toBeGreaterThanOrEqual(30);
    expect(uniqueMotion30.size).toBe(motion30Names.length);
    expect(uniqueAdded.size).toBeGreaterThanOrEqual(1290);
    expect(uniqueAll.size).toBeGreaterThanOrEqual(1310);

    const categories = [
      'ax-enter-',
      'ax-brand-',
      'ax-mark-',
      'ax-gauge-',
      'ax-time-',
      'ax-ai-',
      'ax-chart-',
      'ax-ui-',
      'ax-bg-',
      'ax-nav-',
    ];
    for (const prefix of categories) {
      const count = coreNames.filter((name) => name.startsWith(prefix)).length;
      expect(count).toBeGreaterThanOrEqual(25);
    }

    expect(minorNames.every((name) => name.startsWith('ax-micro-'))).toBe(true);
    expect(plusNames.every((name) => name.startsWith('ax-polish-'))).toBe(true);
    expect(showcaseNames.every((name) => name.startsWith('ax20-'))).toBe(true);
    expect(showcase100Names.every((name) => name.startsWith('ax100-'))).toBe(true);
    expect(motion500Names.every((name) => name.startsWith('ax500-'))).toBe(true);
    expect(motion30Names.every((name) => name.startsWith('ax30-'))).toBe(true);
    expect(coreCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(minorCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(plusCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(showcaseCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(showcase100Css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(motion500Css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(motion30Css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(interactiveCss).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('mounts global motion listeners cleanly and renders deterministic initial values', () => {
    render(createElement(MotionHarness, { value: 78.5 }));
    expect(screen.getByTestId('animated-val').textContent).toBe('78.5');

    const btn = screen.getByTestId('ripple-btn');
    expect(() => fireEvent.pointerDown(btn, { button: 0, clientX: 12, clientY: 12 })).not.toThrow();
    expect(() => triggerHaptic('success')).not.toThrow();
  });

  it('renders RollingNumber deterministically and triggers bottom sheet drag dismiss past threshold', () => {
    const { rerender } = render(
      createElement(RollingNumber, { value: 78.4, decimals: 0, testId: 'roll-kpi' })
    );
    expect(screen.getByTestId('roll-kpi').textContent).toBe('78%');
    rerender(createElement(RollingNumber, { value: 82.6, decimals: 1, testId: 'roll-kpi' }));
    expect(screen.getByTestId('roll-kpi').textContent).toBe('82.6%');

    const onClose = vi.fn();
    render(createElement(SheetDragHarness, { onClose }));
    const handle = screen.getByTestId('sheet-handle');
    const dispatchMousePointer = (type: string, clientY: number) =>
      fireEvent(handle, Object.assign(new MouseEvent(type, { bubbles: true, clientY }), { pointerId: 1 }));
    dispatchMousePointer('pointerdown', 40);
    dispatchMousePointer('pointermove', 160);
    dispatchMousePointer('pointerup', 160);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
