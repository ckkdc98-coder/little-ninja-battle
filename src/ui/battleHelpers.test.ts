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
  it('maps every status to a valid skill-icon cell with broad coverage', () => {
    const idx = ALL_STATUSES.map((s) => STATUS_ICON_INDEX[s]);
    expect(idx.every((n) => Number.isInteger(n) && n >= 0 && n < 24)).toBe(true);
    // 31 authentic statuses share the 24-tile Grok sheet (skill-icons2.jpg), so strict 1:1 uniqueness is impossible; require at least 18 distinct tiles.
    expect(new Set(idx).size).toBeGreaterThanOrEqual(18);
  });
  it('formats new authentic battle event log lines as [Round 0] / [Round N]', () => {
    expect(formatLogLine('[開場] 影刃 進入【落日】結界')).toBe('[Round 0] 影刃 進入【落日】結界');
    expect(formatLogLine('[第4回合] 影刃 使用 創造再生，逆轉死劫復活並回復 320 點生命！')).toBe(
      '[Round 4] 影刃 使用 創造再生，逆轉死劫復活並回復 320 點生命！',
    );
    expect(formatLogLine('[第6回合] 敵人 身上的【起爆黏土】引爆，造成 410 點爆炸傷害！')).toBe(
      '[Round 6] 敵人 身上的【起爆黏土】引爆，造成 410 點爆炸傷害！',
    );
    expect(formatLogLine('[第7回合] 雷雲劈落擊中 敵人，造成 120 點雷擊傷害')).toBe(
      '[Round 7] 雷雲劈落擊中 敵人，造成 120 點雷擊傷害',
    );
    expect(formatLogLine('[第8回合] 影刃 承受 螺旋丸 反噬，損失 95 點生命')).toBe(
      '[Round 8] 影刃 承受 螺旋丸 反噬，損失 95 點生命',
    );
    expect(formatLogLine('[第9回合] 影刃 使用 土流壁，反射造成 150 點傷害')).toBe(
      '[Round 9] 影刃 使用 土流壁，反射造成 150 點傷害',
    );
  });
  it('clamps percentages', () => {
    expect(clampPct(140)).toBe(100);
    expect(clampPct(NaN)).toBe(0);
  });
});
