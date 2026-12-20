import { describe, expect, it } from 'vitest';
import { ALL_ELEMENTS } from '../engine/constants';
import { IMPACT_FRACTION, resolveVfxKind, scaleParticleCount } from './index';

describe('vfx kind mapping', () => {
  it('maps the named elements to the required effects', () => {
    expect(resolveVfxKind('fire')).toBe('fireball');
    expect(resolveVfxKind('lightning')).toBe('lightning');
    expect(resolveVfxKind('wind')).toBe('vortex');
    expect(resolveVfxKind('water')).toBe('tidal');
    expect(resolveVfxKind('medical')).toBe('heal');
    expect(resolveVfxKind('ninjutsu_tool')).toBe('glaive');
    expect(resolveVfxKind('water', 'barrier')).toBe('barrier');
    expect(resolveVfxKind('fire', 'heal')).toBe('heal');
  });
  it('gives every element an effect with an impact fraction, and the 10 elements use >= 9 distinct kinds', () => {
    const kinds = ALL_ELEMENTS.map((e) => resolveVfxKind(e));
    for (const k of kinds) expect(IMPACT_FRACTION[k]).toBeGreaterThan(0);
    expect(new Set(kinds).size).toBeGreaterThanOrEqual(9);
    expect(resolveVfxKind('earth')).not.toBe(resolveVfxKind('seal'));
    expect(resolveVfxKind('genjutsu')).not.toBe(resolveVfxKind('taijutsu'));
  });
  it('halves particle counts in low quality', () => {
    expect(scaleParticleCount(80, 'high')).toBe(80);
    expect(scaleParticleCount(80, 'low')).toBe(40);
    expect(scaleParticleCount(1, 'low')).toBe(1);
  });
});
