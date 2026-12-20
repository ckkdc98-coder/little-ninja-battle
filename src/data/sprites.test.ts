import { describe, expect, it } from 'vitest';
import { enemySheetKey, frameAt, NATIVE_FACING } from './sprites';
import { SPRITE_META } from './spriteMeta';
import { ENEMIES } from './enemies';

describe('sprites', () => {
  it('has 4x4 fighter sheets and a 4x2 pet sheet', () => {
    for (const k of ['hero', 'enemy1', 'enemy2', 'enemy3'] as const) {
      expect(SPRITE_META[k].cols).toBe(4);
      expect(SPRITE_META[k].rows).toBe(4);
    }
    expect(SPRITE_META.pet.cols).toBe(4);
    expect(SPRITE_META.pet.rows).toBe(2);
  });
  it('idle loops through 4 frames on row 0; attack plays once on row 1', () => {
    expect(frameAt('hero', 'idle', 0).row).toBe(0);
    expect(frameAt('hero', 'idle', 100).finished).toBe(false);
    const cols = new Set([0, 0.2, 0.4, 0.6].map((t) => frameAt('hero', 'idle', t).col));
    expect(cols.size).toBeGreaterThan(1);
    expect(frameAt('hero', 'attack', 0).row).toBe(1);
    expect(frameAt('hero', 'attack', 5).finished).toBe(true);
    expect(frameAt('hero', 'hit', 0).row).toBe(2);
    expect(frameAt('hero', 'skill', 0).row).toBe(3);
    expect(frameAt('pet', 'attack', 0).row).toBe(1);
  });
  it('maps each enemy to its own sheet and sets native facings', () => {
    const keys = ENEMIES.map((e) => enemySheetKey(e.id));
    expect(new Set(keys).size).toBe(ENEMIES.length);
    expect(NATIVE_FACING.hero).toBe('right');
    expect(NATIVE_FACING.enemy1).toBe('left');
  });
});
