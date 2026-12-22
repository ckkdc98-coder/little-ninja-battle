import type { StatusEffectType } from '../types/battle';

const EMOJI_RE = /[\p{Extended_Pictographic}\uFE0F\u200D]/gu;

/** `[第3回合] ...` -> `[Round 3] ...`; `[開場] ...` -> `[Round 0] ...`; strips any emoji. */
export function formatLogLine(raw: string): string {
  let s = raw.replace(EMOJI_RE, '').replace(/\s{2,}/g, ' ').replace(/\s+([，。！？、；：])/g, '$1').trim();
  s = s.replace(/^\[第\s*(\d+)\s*回合\]/, '[Round $1]');
  s = s.replace(/^\[開場\]/, '[Round 0]');
  if (!/^\[Round \d+\]/.test(s)) s = `[Round 0] ${s}`;
  return s;
}

/**
 * Offsets for floating damage numbers so simultaneous ones never overlap.
 * `activeCount` = how many numbers are currently alive on the same target.
 */
export function staggerOffset(activeCount: number): { dx: number; dy: number; delayMs: number } {
  const slot = Math.max(0, activeCount);
  const col = slot % 3; // 0,1,2 -> centre, left, right
  const dx = [0, -78, 78][col];
  const dy = -Math.floor(slot / 3) * 44 - (col === 0 ? 0 : 16);
  return { dx, dy, delayMs: slot * 200 };
}

/** skill-icons2 cell used to draw each status effect icon (no emoji). */
export const STATUS_ICON_INDEX: Record<StatusEffectType, number> = {
  burn: 2,
  poison: 13,
  bleed: 19,
  regen: 12,
  stun: 23,
  freeze: 5,
  seal: 15,
  atk_up: 1,
  def_down: 18,
  haste: 21,
  slow: 20,
  dodge_up: 17,
  block_up: 3,
  crit_up: 0,
  drunk: 13,
  daze: 6,
  weak: 23,
  invincible: 3,
  double_chakra: 20,
  five_elem_seal: 15,
  dead_demon: 16,
  clay_bomb: 2,
  death_mirage: 14,
  bloodboil: 1,
  sunset: 0,
  mist_hide: 4,
  thundercloud: 22,
  eight_gates: 19,
  cursed_seal: 18,
  snared: 8,
  charm: 16,
};

export function clampPct(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
}
