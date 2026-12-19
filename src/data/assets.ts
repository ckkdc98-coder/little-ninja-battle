import type { SkillDefinition } from '../types/battle';
import { ELEMENT_META } from '../engine/constants';

/** Relative static paths for optional original Grok-generated image drop-ins. */
export const ASSET_PATHS = {
  hero: './assets/hero-ninja.jpg',
  enemy: './assets/enemy-ninja.jpg',
  battleBackground: './assets/battle-background.jpg',
  skillIcons: './assets/skill-icons.jpg',
} as const;

/** Sprite sheet grid layout for `assets/skill-icons.jpg` (24 icons). */
export const SKILL_SPRITE_GRID = { cols: 6, rows: 4 } as const;

/** Runtime availability flags for optional drop-in image files. */
export interface AssetAvailability {
  hero: boolean;
  enemy: boolean;
  battleBackground: boolean;
  skillIcons: boolean;
}

const EMPTY_ASSETS: AssetAvailability = {
  hero: false,
  enemy: false,
  battleBackground: false,
  skillIcons: false,
};

const PROBE_TIMEOUT_MS = 4000;
let cachedProbePromise: Promise<AssetAvailability> | null = null;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeColor(color: string | undefined, fallback: string): string {
  if (!color) {
    return fallback;
  }
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color) ? color : fallback;
}

function probeSingleImage(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const img = new Image();

    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };

    const timer = window.setTimeout(() => finish(false), PROBE_TIMEOUT_MS);
    img.onload = () => finish(img.naturalWidth > 0);
    img.onerror = () => finish(false);
    img.src = src;
  });
}

/**
 * Probes `./assets/*.jpg` once in browser environments and caches the result.
 * Returns all `false` safely in Node/SSR environments where `Image` is unavailable.
 */
export function probeGameAssets(): Promise<AssetAvailability> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve({ ...EMPTY_ASSETS });
  }

  if (!cachedProbePromise) {
    cachedProbePromise = Promise.all([
      probeSingleImage(ASSET_PATHS.hero),
      probeSingleImage(ASSET_PATHS.enemy),
      probeSingleImage(ASSET_PATHS.battleBackground),
      probeSingleImage(ASSET_PATHS.skillIcons),
    ]).then(([hero, enemy, battleBackground, skillIcons]) => ({
      hero,
      enemy,
      battleBackground,
      skillIcons,
    }));
  }

  return cachedProbePromise;
}

/**
 * Renders either a 6x4 sprite crop from `assets/skill-icons.jpg` when present,
 * or a styled elemental emoji badge fallback.
 */
export function getSkillIconHtml(
  skill: SkillDefinition,
  assets: AssetAvailability,
  sizeClass = 'w-10 h-10',
): string {
  const safeName = escapeHtml(skill.name);
  const safeSize = escapeHtml(sizeClass);
  const elementColor = ELEMENT_META[skill.element]?.color ?? '#94a3b8';

  if (assets.skillIcons) {
    const { cols, rows } = SKILL_SPRITE_GRID;
    const clampedIndex = Math.max(
      0,
      Math.min(cols * rows - 1, Math.floor(skill.spriteIndex)),
    );
    const col = clampedIndex % cols;
    const row = Math.floor(clampedIndex / cols);
    const posX = cols > 1 ? (col / (cols - 1)) * 100 : 0;
    const posY = rows > 1 ? (row / (rows - 1)) * 100 : 0;

    return `<span class="skill-icon-sprite inline-block rounded-lg overflow-hidden shrink-0 ${safeSize}" role="img" aria-label="${safeName}" style="background-image:url('${ASSET_PATHS.skillIcons}');background-size:${cols * 100}% ${rows * 100}%;background-position:${posX.toFixed(4)}% ${posY.toFixed(4)}%;background-repeat:no-repeat;border:1px solid ${elementColor}88;"></span>`;
  }

  const safeEmoji = escapeHtml(skill.iconEmoji);
  return `<span class="skill-icon-badge inline-flex items-center justify-center rounded-lg shrink-0 select-none ${safeSize}" role="img" aria-label="${safeName}" style="background:radial-gradient(circle at 30% 25%, ${elementColor}4a, ${elementColor}1a 70%, rgba(15,23,42,0.92));border:1px solid ${elementColor}99;box-shadow:inset 0 1px 0 rgba(255,255,255,0.2), 0 0 12px ${elementColor}33;">${safeEmoji}</span>`;
}

/**
 * Returns an original inline anime-ninja SVG portrait placeholder
 * so both combatants look sharp before drop-in JPGs are added to `assets/`.
 */
export function getFighterPortraitSvg(
  side: 'player' | 'enemy',
  accentColor?: string,
): string {
  if (side === 'player') {
    const accent = sanitizeColor(accentColor, '#38bdf8');
    const suffix = accent.slice(1).toLowerCase();
    return `<svg class="fighter-portrait-svg" viewBox="0 0 220 260" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <radialGradient id="hero-aura-${suffix}" cx="50%" cy="42%" r="55%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.38" />
      <stop offset="55%" stop-color="#312e81" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="hero-cloak-${suffix}" x1="30" y1="115" x2="175" y2="258" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#312e81" />
      <stop offset="55%" stop-color="#1e1b4b" />
      <stop offset="100%" stop-color="#0f172a" />
    </linearGradient>
    <linearGradient id="hero-scarf-${suffix}" x1="16" y1="126" x2="146" y2="162" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#dc2626" />
      <stop offset="60%" stop-color="#b91c1c" />
      <stop offset="100%" stop-color="#7f1d1d" />
    </linearGradient>
    <linearGradient id="hero-blade-${suffix}" x1="154" y1="24" x2="62" y2="220" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#f8fafc" />
      <stop offset="55%" stop-color="#cbd5e1" />
      <stop offset="100%" stop-color="${accent}" />
    </linearGradient>
  </defs>
  <circle cx="110" cy="118" r="96" fill="url(#hero-aura-${suffix})" />
  <circle cx="110" cy="118" r="78" stroke="${accent}" stroke-opacity="0.2" stroke-width="1.5" stroke-dasharray="10 8" />
  <path d="M168 28L178 34L98 188L84 180L168 28Z" fill="url(#hero-blade-${suffix})" stroke="#0f172a" stroke-width="1.5" />
  <path d="M164 35L172 39" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-opacity="0.85" />
  <path d="M80 174L104 188L99 196L75 182L80 174Z" fill="#eab308" stroke="#451a03" stroke-width="1.5" />
  <path d="M98 148C64 156 38 180 28 256H188C178 186 154 156 122 146L98 148Z" fill="url(#hero-cloak-${suffix})" stroke="#475569" stroke-opacity="0.55" stroke-width="2" />
  <path d="M88 158L116 202L144 156" stroke="${accent}" stroke-opacity="0.65" stroke-width="3" fill="none" />
  <path d="M108 134C72 134 40 144 14 166C34 165 50 171 64 178C76 164 94 156 116 154L108 134Z" fill="url(#hero-scarf-${suffix})" />
  <path d="M58 142C38 146 24 141 12 134C18 148 34 156 56 156L58 142Z" fill="#ef4444" />
  <path d="M74 128C74 114 148 112 152 132C154 146 138 160 112 160C88 160 72 146 74 128Z" fill="url(#hero-scarf-${suffix})" stroke="#450a0a" stroke-width="1.5" />
  <path d="M80 86C80 62 98 48 120 48C142 48 154 64 154 88C154 112 140 132 118 132C94 132 80 112 80 86Z" fill="#1e293b" stroke="#334155" stroke-width="1.5" />
  <path d="M72 78L60 54L82 64L86 42L104 58L116 38L128 56L144 46L146 66L164 62L152 84L72 78Z" fill="#0f172a" />
  <path d="M82 92C82 88 152 88 152 94L148 126C138 134 126 138 116 138C104 138 90 132 84 122L82 92Z" fill="#0f172a" />
  <path d="M84 90C96 86 138 86 150 92L150 100C136 96 98 96 84 100V90Z" fill="#1e293b" />
  <rect x="94" y="64" width="48" height="19" rx="4" fill="#94a3b8" stroke="#334155" stroke-width="1.5" />
  <path d="M106 73L118 67L130 73L118 79L106 73Z" fill="#0f172a" />
  <circle cx="118" cy="73" r="2.2" fill="${accent}" />
  <path d="M102 91L116 94L104 97L102 91Z" fill="${accent}" />
  <path d="M144 90L128 94L141 97L144 90Z" fill="${accent}" />
  <path d="M103 93L112 94.5" stroke="#e0f2fe" stroke-width="1.5" stroke-linecap="round" />
  <path d="M141 92.5L131 94.5" stroke="#e0f2fe" stroke-width="1.5" stroke-linecap="round" />
  <path d="M150 166L172 192L186 228" stroke="${accent}" stroke-opacity="0.45" stroke-width="2" stroke-linecap="round" />
</svg>`;
  }

  const accent = sanitizeColor(accentColor, '#ef4444');
  const suffix = accent.slice(1).toLowerCase();
  return `<svg class="fighter-portrait-svg" viewBox="0 0 220 260" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <radialGradient id="enemy-aura-${suffix}" cx="50%" cy="42%" r="55%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.42" />
      <stop offset="55%" stop-color="#4c1d95" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="enemy-cloak-${suffix}" x1="190" y1="112" x2="42" y2="258" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#2e1065" />
      <stop offset="50%" stop-color="#1e1b4b" />
      <stop offset="100%" stop-color="#090d16" />
    </linearGradient>
    <linearGradient id="enemy-mask-${suffix}" x1="68" y1="68" x2="148" y2="146" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#f1f5f9" />
      <stop offset="65%" stop-color="#cbd5e1" />
      <stop offset="100%" stop-color="#94a3b8" />
    </linearGradient>
    <linearGradient id="enemy-horn-${suffix}" x1="70" y1="24" x2="145" y2="78" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${accent}" />
      <stop offset="100%" stop-color="#1e1b4b" />
    </linearGradient>
  </defs>
  <circle cx="110" cy="118" r="96" fill="url(#enemy-aura-${suffix})" />
  <circle cx="110" cy="118" r="78" stroke="${accent}" stroke-opacity="0.26" stroke-width="1.5" stroke-dasharray="14 6" />
  <path d="M52 24L36 46L52 62L64 38L52 24Z" fill="${accent}" fill-opacity="0.85" />
  <path d="M168 38L182 54L168 70L160 50L168 38Z" fill="${accent}" fill-opacity="0.65" />
  <path d="M100 144C138 148 168 178 190 256H30C44 188 68 156 100 144Z" fill="url(#enemy-cloak-${suffix})" stroke="${accent}" stroke-opacity="0.45" stroke-width="2" />
  <path d="M148 134C178 142 198 162 212 186C190 178 172 178 152 182L148 134Z" fill="${accent}" fill-opacity="0.55" />
  <path d="M74 140C102 152 138 152 162 138L150 166C124 176 92 174 68 160L74 140Z" fill="#0f172a" stroke="${accent}" stroke-opacity="0.7" stroke-width="1.8" />
  <path d="M84 68C72 46 66 32 70 20C82 32 94 46 98 60L84 68Z" fill="url(#enemy-horn-${suffix})" stroke="#0f172a" stroke-width="1.5" />
  <path d="M132 62C144 42 152 28 148 16C136 28 122 44 118 58L132 62Z" fill="url(#enemy-horn-${suffix})" stroke="#0f172a" stroke-width="1.5" />
  <path d="M62 84L52 60L72 68L86 44L104 60L122 44L138 62L160 54L152 86L144 128H72L62 84Z" fill="#0f172a" />
  <path d="M68 82C68 62 86 52 108 52C130 52 142 66 142 88C142 114 128 138 104 138C80 138 68 114 68 82Z" fill="url(#enemy-mask-${suffix})" stroke="#0f172a" stroke-width="2" />
  <path d="M104 54L98 84L104 136" stroke="#334155" stroke-width="1.6" stroke-opacity="0.55" />
  <path d="M74 72L96 80" stroke="${accent}" stroke-width="2.4" stroke-linecap="round" />
  <path d="M134 72L112 80" stroke="${accent}" stroke-width="2.4" stroke-linecap="round" />
  <path d="M76 92L94 96L79 101L76 92Z" fill="#0f172a" />
  <path d="M130 92L112 96L127 101L130 92Z" fill="#0f172a" />
  <path d="M79 94L91 96.5" stroke="${accent}" stroke-width="2.5" stroke-linecap="round" />
  <path d="M127 94L115 96.5" stroke="${accent}" stroke-width="2.5" stroke-linecap="round" />
  <path d="M84 118C94 110 114 110 124 118C116 128 92 128 84 118Z" fill="#0f172a" />
  <path d="M88 118L94 124L100 116L106 124L112 116L118 122" stroke="${accent}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M62 190L38 222L54 226L34 252" stroke="${accent}" stroke-opacity="0.7" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
</svg>`;
}

/**
 * Renders the drop-in fighter portrait JPG when available, or the inline anime-ninja SVG placeholder.
 */
export function getFighterVisualHtml(
  side: 'player' | 'enemy',
  name: string,
  assets: AssetAvailability,
  accentColor?: string,
): string {
  const safeName = escapeHtml(name);
  if (side === 'player' && assets.hero) {
    return `<img src="${ASSET_PATHS.hero}" alt="${safeName}" class="fighter-portrait-img w-full h-full object-cover object-top" />`;
  }
  if (side === 'enemy' && assets.enemy) {
    return `<img src="${ASSET_PATHS.enemy}" alt="${safeName}" class="fighter-portrait-img w-full h-full object-cover object-top" />`;
  }
  return `<div class="w-full h-full flex items-end justify-center" role="img" aria-label="${safeName}">${getFighterPortraitSvg(side, accentColor)}</div>`;
}
