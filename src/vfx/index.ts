/**
 * CONTRACT (owned by helium-vfx; replace stub bodies, keep exported signatures).
 * Transparent Three.js overlay canvas for skill VFX. pointer-events:none, must never block HUD.
 */
import type { ElementType } from '../types/battle';

export type VfxVariant = 'default' | 'barrier' | 'glaive' | 'heal' | 'buff' | 'debuff';
export interface VfxPoint { x: number; y: number } // CSS px relative to host element top-left

export interface VfxCastOptions {
  element: ElementType;
  variant?: VfxVariant;
  from: VfxPoint;
  to: VfxPoint;
  /** Total travel+burst duration in ms (default ~700). */
  durationMs?: number;
  /** Fired once at the moment the projectile reaches the target (burst starts). */
  onImpact?: () => void;
  onDone?: () => void;
}

export interface VfxController {
  cast(opts: VfxCastOptions): void;
  resize(): void;
  setQuality(q: 'high' | 'low'): void;
  destroy(): void;
}

export function createVfx(host: HTMLElement): VfxController {
  void host;
  return { cast(o) { o.onImpact?.(); o.onDone?.(); }, resize() {}, setQuality() {}, destroy() {} };
}
