/**
 * CONTRACT (owned by helium-sprites; replace stub bodies, keep these exported signatures).
 * Frame-animated spritesheet fighters. Sheets: hero/enemy1/enemy2/enemy3 = 4x4 (rows: idle, attack, hit, skill),
 * pet = 4x2 (row0 idle, row1 run/attack).
 */
export type SheetKey = 'hero' | 'enemy1' | 'enemy2' | 'enemy3' | 'pet';
export type SpriteAnim = 'idle' | 'attack' | 'hit' | 'skill' | 'death' | 'run';
export type Facing = 'left' | 'right';

export interface SpriteController {
  /** Root element (a canvas or div) appended into host; position/transform it freely (dash, shake). */
  readonly el: HTMLElement;
  /** Play an animation. idle loops by default; others play once then return to idle (death holds + fades). */
  play(anim: SpriteAnim, opts?: { onDone?: () => void; speed?: number }): void;
  setFacing(facing: Facing): void;
  destroy(): void;
}

/** Mount an animated sprite into host. Background (white) is removed at runtime. Hero native facing is right, enemies' native facing is left, pet right. */
export function mountSprite(
  host: HTMLElement,
  key: SheetKey,
  opts: { facing: Facing; height?: number },
): SpriteController {
  void host; void key; void opts;
  throw new Error('mountSprite stub: not implemented');
}

/** Map an enemy profile id to its spritesheet key. */
export function enemySheetKey(enemyId: string): SheetKey {
  void enemyId;
  return 'enemy1';
}
