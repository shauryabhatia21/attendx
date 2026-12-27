import { describe, expect, it } from 'vitest';
import {
  calculatePercentage,
  calculateSafeBunks,
  classesNeededToReachTarget,
  computeAttendanceMetrics,
  getSubjectTotals,
  normalizeAttendanceInputs,
  normalizeCounts,
  normalizeRemainingCount,
  normalizeTargetPercentage,
  simulateBunkScenario,
  summarizeOverallAttendance,
  summarizeSubjectAttendance,
} from '../../src/lib/attendanceMath';
import type { Subject } from '../../src/types/domain';

describe('attendanceMath — normalization & percentage', () => {
  it('normalizes target percentages, counts, and remaining counts safely', () => {
    expect(normalizeTargetPercentage(75)).toEqual({ safeTarget: 75, T10: 750 });
    expect(normalizeTargetPercentage(75.56)).toEqual({ safeTarget: 75.6, T10: 756 });
    expect(normalizeTargetPercentage(-10)).toEqual({ safeTarget: 0, T10: 0 });
    expect(normalizeTargetPercentage(120)).toEqual({ safeTarget: 100, T10: 1000 });
    expect(normalizeTargetPercentage(Number.NaN)).toEqual({ safeTarget: 75, T10: 750 });

    expect(normalizeCounts(-3, 5)).toEqual({ attended: 0, total: 5 });
    expect(normalizeCounts(8, 5)).toEqual({ attended: 8, total: 8 });
    expect(normalizeRemainingCount(-4)).toBe(0);
    expect(normalizeAttendanceInputs(10, 8, 105)).toEqual({
      safeTarget: 100,
      T10: 1000,
      attended: 10,
      total: 10,
    });
  });

  it('returns null percentage when total is 0 and exact percentage otherwise', () => {
    expect(calculatePercentage(0, 0)).toBeNull();
    expect(calculatePercentage(15, 20)).toBe(75);
    expect(calculatePercentage(29, 40)).toBe(72.5);
    expect(
      getSubjectTotals({
        initialAttended: 10,
        initialTotal: 12,
        loggedAttended: 5,
        loggedTotal: 8,
      })
    ).toEqual({ attended: 15, total: 20 });
  });
});

describe('attendanceMath — classesNeededToReachTarget & calculateSafeBunks', () => {
  it.each([
    { attended: 15, total: 20, target: 75, expected: { needed: 0, reachable: true } },
    { attended: 14, total: 20, target: 75, expected: { needed: 4, reachable: true } },
    { attended: 29, total: 40, target: 72.5, expected: { needed: 0, reachable: true } },
    { attended: 29, total: 40, target: 75, expected: { needed: 4, reachable: true } },
    { attended: 0, total: 0, target: 75, expected: { needed: 1, reachable: true } },
    { attended: 0, total: 10, target: 0, expected: { needed: 0, reachable: true } },
    { attended: 9, total: 10, target: 100, expected: { needed: Number.POSITIVE_INFINITY, reachable: false } },
  ])(
    'classesNeededToReachTarget($attended, $total, $target) -> $expected',
    ({ attended, total, target, expected }) => {
      expect(classesNeededToReachTarget(attended, total, target)).toEqual(expected);
    }
  );

  it('computes exact safe bunks matching floor((attended/target) - total)', () => {
    const at75 = calculateSafeBunks({
      attended: 15,
      total: 20,
      targetPct: 75,
      remainingToday: 2,
      remainingSemester: 20,
      remainingYear: 40,
    });
    expect(at75.maxSafeNow).toBe(0);
    expect(at75.safeToday).toBe(0);
    expect(at75.semesterBunkBudget).toBe(5);

    const at80 = calculateSafeBunks({
      attended: 16,
      total: 20,
      targetPct: 75,
      remainingToday: 3,
      remainingSemester: 10,
      remainingYear: 20,
    });
    expect(at80.maxSafeNow).toBe(1);
    expect(at80.safeToday).toBe(1);
  });

  it('computes overall and subject summaries', () => {
    const subjects: Subject[] = [
      {
        id: 's1',
        name: 'Algorithms',
        code: 'CS301',
        color: '#D7193F',
        initialAttended: 16,
        initialTotal: 20,
        loggedAttended: 0,
        loggedTotal: 0,
      },
      {
        id: 's2',
        name: 'Math',
        code: 'MA201',
        color: '#2563EB',
        initialAttended: 14,
        initialTotal: 20,
        loggedAttended: 0,
        loggedTotal: 0,
      },
    ];

    const sub1 = summarizeSubjectAttendance({
      subject: subjects[0],
      targetPct: 75,
      remainingToday: 1,
      remainingSemester: 10,
      remainingYear: 20,
    });
    expect(sub1.percentage).toBe(80);
    expect(sub1.missed).toBe(4);
    expect(sub1.maxSafeNow).toBe(1);

    const overall = summarizeOverallAttendance({
      subjects,
      targetPct: 75,
      remainingToday: 2,
      remainingSemester: 20,
      remainingYear: 40,
    });
    expect(overall.attended).toBe(30);
    expect(overall.total).toBe(40);
    expect(overall.missed).toBe(10);
    expect(overall.percentage).toBe(75);
    expect(overall.meetsTarget).toBe(true);

    const empty = computeAttendanceMetrics({
      attended: 0,
      total: 0,
      targetPct: 75,
      remainingToday: 1,
      remainingSemester: 10,
      remainingYear: 20,
    });
    expect(empty.percentage).toBeNull();
    expect(empty.meetsTarget).toBe(false);
  });
});

describe('attendanceMath — simulateBunkScenario', () => {
  it('simulates missing 1/2/5 classes and attending next 5/10 classes accurately', () => {
    // Base: 39 / 50 = 78.0%, target 75%
    const miss1 = simulateBunkScenario({
      attended: 39,
      total: 50,
      targetPct: 75,
      deltaAttended: 0,
      deltaConducted: 1,
    });
    expect(miss1.afterAttended).toBe(39);
    expect(miss1.afterTotal).toBe(51);
    expect(miss1.afterPct).toBeCloseTo(76.47, 1);
    expect(miss1.meetsTargetAfter).toBe(true);
    expect(miss1.safeBunksAfter).toBe(1); // 39/52 = 75.0%

    const miss5 = simulateBunkScenario({
      attended: 39,
      total: 50,
      targetPct: 75,
      deltaAttended: 0,
      deltaConducted: 5,
    });
    expect(miss5.afterTotal).toBe(55);
    expect(miss5.afterPct).toBeCloseTo(70.91, 1);
    expect(miss5.meetsTargetAfter).toBe(false);
    expect(miss5.classesNeededAfter).toBe(9); // (39+9)/(55+9) = 48/64 = 75%

    const attend5 = simulateBunkScenario({
      attended: 39,
      total: 50,
      targetPct: 75,
      deltaAttended: 5,
      deltaConducted: 5,
    });
    expect(attend5.afterAttended).toBe(44);
    expect(attend5.afterTotal).toBe(55);
    expect(attend5.afterPct).toBe(80);
    expect(attend5.meetsTargetAfter).toBe(true);
    expect(attend5.safeBunksAfter).toBe(3); // 44/58 = 75.86%
  });
});
