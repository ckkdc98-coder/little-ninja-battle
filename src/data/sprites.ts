/**
 * Frame-animated spritesheet fighters.
 * Atlases are transparent PNGs derived from the Grok storyboard sheets by scripts/build_sprites.py:
 * hero/enemy1-3 = 4x4 (rows: idle, attack, hit, skill), pet = 4x2 (row0 idle, row1 run/attack).
 */
import { SPRITE_META } from './spriteMeta';

export type SheetKey = 'hero' | 'enemy1' | 'enemy2' | 'enemy3' | 'pet';
export type SpriteAnim = 'idle' | 'attack' | 'hit' | 'skill' | 'death' | 'run';
export type Facing = 'left' | 'right';

export interface SpriteController {
  /** Root element; position/transform it freely (dash, shake). Bottom-center anchored by the caller. */
  readonly el: HTMLElement;
  play(anim: SpriteAnim, opts?: { onDone?: () => void; speed?: number }): void;
  setFacing(facing: Facing): void;
  destroy(): void;
}

/** Native facing of the artwork in each sheet. */
export const NATIVE_FACING: Record<SheetKey, Facing> = {
  hero: 'right',
  enemy1: 'left',
  enemy2: 'left',
  enemy3: 'left',
  pet: 'right',
};

interface AnimDef {
  row: number;
  fps: number;
  loop: boolean;
}

export const FIGHTER_ANIMS: Record<Exclude<SpriteAnim, 'death'>, AnimDef> = {
  idle: { row: 0, fps: 6, loop: true },
  attack: { row: 1, fps: 11, loop: false },
  hit: { row: 2, fps: 10, loop: false },
  skill: { row: 3, fps: 9, loop: false },
  run: { row: 1, fps: 12, loop: true },
};
export const PET_ANIMS: Record<Exclude<SpriteAnim, 'death'>, AnimDef> = {
  idle: { row: 0, fps: 5, loop: true },
  attack: { row: 1, fps: 10, loop: false },
  hit: { row: 0, fps: 8, loop: false },
  skill: { row: 1, fps: 8, loop: false },
  run: { row: 1, fps: 12, loop: true },
};

/** Pure helper: which (col,row) a given animation shows at elapsed time (seconds). */
export function frameAt(
  key: SheetKey,
  anim: Exclude<SpriteAnim, 'death'>,
  elapsedSec: number,
  speed = 1,
): { col: number; row: number; finished: boolean } {
  const defs = key === 'pet' ? PET_ANIMS : FIGHTER_ANIMS;
  const def = defs[anim];
  const cols = SPRITE_META[key].cols;
  const idx = Math.floor(Math.max(0, elapsedSec) * def.fps * speed);
  if (def.loop) return { col: idx % cols, row: def.row, finished: false };
  return { col: Math.min(idx, cols - 1), row: def.row, finished: idx >= cols };
}

const PRELOADED = new Map<SheetKey, Promise<void>>();
export function preloadSheet(key: SheetKey): Promise<void> {
  let p = PRELOADED.get(key);
  if (!p) {
    p = new Promise<void>((resolve) => {
      if (typeof Image === 'undefined') return resolve();
      const img = new Image();
      img.onload = () => resolve();
      img.onerror = () => resolve();
      img.src = SPRITE_META[key].file;
    });
    PRELOADED.set(key, p);
  }
  return p;
}

export function mountSprite(
  host: HTMLElement,
  key: SheetKey,
  opts: { facing: Facing; height?: number },
): SpriteController {
  const meta = SPRITE_META[key];
  const height = opts.height ?? 160;
  const scale = height / meta.frameH;
  const w = Math.round(meta.frameW * scale);

  const el = document.createElement('div');
  el.className = `spr spr-${key}`;
  el.style.width = `${w}px`;
  el.style.height = `${height}px`;
  const body = document.createElement('div');
  body.className = 'spr-body';
  body.style.cssText = `width:100%;height:100%;background-image:url('${meta.file}');background-repeat:no-repeat;` +
    `background-size:${meta.cols * w}px ${meta.rows * height}px;transform-origin:50% 100%;` +
    `transition:opacity .6s ease, transform .6s ease;`;
  el.appendChild(body);
  host.appendChild(el);

  let facing: Facing = opts.facing;
  let dead = false;
  let timer = 0;
  let current: Exclude<SpriteAnim, 'death'> = 'idle';
  let start = 0;
  let speed = 1;
  let onDone: (() => void) | undefined;
  let destroyed = false;

  const applyFacing = () => {
    const flip = facing !== NATIVE_FACING[key];
    body.style.transform = dead ? '' : flip ? 'scaleX(-1)' : '';
  };

  const draw = (col: number, row: number) => {
    body.style.backgroundPosition = `${-col * w}px ${-row * height}px`;
  };

  const tick = () => {
    if (destroyed) return;
    const f = frameAt(key, current, (performance.now() - start) / 1000, speed);
    draw(f.col, f.row);
    if (f.finished) {
      const cb = onDone;
      onDone = undefined;
      current = 'idle';
      start = performance.now();
      speed = 1;
      cb?.();
    }
  };

  const run = () => {
    window.clearInterval(timer);
    timer = window.setInterval(tick, 1000 / 30);
    tick();
  };

  applyFacing();
  draw(0, 0);
  void preloadSheet(key);
  run();

  return {
    el,
    play(anim, o) {
      if (destroyed) return;
      if (anim === 'death') {
        dead = true;
        window.clearInterval(timer);
        const last = key === 'pet' ? { col: 1, row: 0 } : { col: meta.cols - 1, row: 2 };
        draw(last.col, last.row);
        const flip = facing !== NATIVE_FACING[key] ? ' scaleX(-1)' : '';
        body.style.transform = `translateY(10px) rotate(${facing === 'left' ? -80 : 80}deg)${flip}`;
        body.style.opacity = '0.0';
        window.setTimeout(() => o?.onDone?.(), 600);
        return;
      }
      if (dead) return;
      current = anim;
      start = performance.now();
      speed = o?.speed ?? 1;
      onDone = o?.onDone;
      run();
    },
    setFacing(f) {
      facing = f;
      applyFacing();
    },
    destroy() {
      destroyed = true;
      window.clearInterval(timer);
      el.remove();
    },
  };
}

/** Map an enemy profile id to its spritesheet key. */
export function enemySheetKey(enemyId: string): SheetKey {
  if (enemyId.includes('hayate')) return 'enemy1';
  if (enemyId.includes('aomizu')) return 'enemy2';
  return 'enemy3';
}
