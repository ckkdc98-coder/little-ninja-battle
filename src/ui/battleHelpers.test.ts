import { describe, expect, it } from 'vitest';
import { clampPct, formatLogLine, staggerOffset, STATUS_ICON_INDEX } from './battleHelpers';
import { ALL_STATUSES } from '../engine/constants';

describe('battle helpers', () => {
  it('formats log lines as [Round N] and strips emoji', () => {
    expect(formatLogLine('[第3回合] 影刃 使用 烈焰斬 🔥，造成 120 傷害')).toBe('[Round 3] 影刃 使用 烈焰斬，造成 120 傷害');
    expect(formatLogLine('[開場] 戰鬥開始！')).toBe('[Round 0] 戰鬥開始！');
    expect(formatLogLine('雙方倒下')).toMatch(/^\[Round \d+\]/);
  });
  it('staggers simultaneous damage numbers into unique positions and times', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 9; i++) {
      const o = staggerOffset(i);
      seen.add(`${o.dx},${o.dy}`);
    }
    expect(seen.size).toBe(9);
    expect(staggerOffset(3).delayMs).toBeGreaterThan(staggerOffset(1).delayMs);
  });
  it('keeps numbers on the same row at least one text-width apart', () => {
    const w = 76; // widest crit number ~ 76px
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      expect(Math.abs(staggerOffset(i).dx - staggerOffset(j).dx)).toBeGreaterThanOrEqual(w);
    }
    expect(Math.abs(staggerOffset(0).dy - staggerOffset(3).dy)).toBeGreaterThanOrEqual(40);
  });
  it('has a unique skill-icon cell for every status', () => {
    const idx = ALL_STATUSES.map((s) => STATUS_ICON_INDEX[s]);
    expect(idx.every((n) => Number.isInteger(n) && n >= 0 && n < 24)).toBe(true);
    expect(new Set(idx).size).toBe(ALL_STATUSES.length);
  });
  it('clamps percentages', () => {
    expect(clampPct(140)).toBe(100);
    expect(clampPct(NaN)).toBe(0);
  });
});
