/**
 * Three.js VFX overlay (free, original particle effects in the spirit of the 00gamedevs free VFX packs).
 * One transparent, pointer-events:none canvas per battlefield. All effects are additive particles driven by
 * small per-kind emitters; the render loop only runs while something is alive.
 */
import * as THREE from 'three';
import type { ElementType } from '../types/battle';

export type VfxVariant = 'default' | 'barrier' | 'glaive' | 'heal' | 'buff' | 'debuff';
export interface VfxPoint { x: number; y: number } // CSS px relative to host element top-left

export interface VfxCastOptions {
  element: ElementType;
  variant?: VfxVariant;
  from: VfxPoint;
  to: VfxPoint;
  durationMs?: number;
  /** Fired once when the projectile reaches the target (burst starts). */
  onImpact?: () => void;
  onDone?: () => void;
}

export interface VfxController {
  cast(opts: VfxCastOptions): void;
  resize(): void;
  setQuality(q: 'high' | 'low'): void;
  destroy(): void;
}

export type VfxKind =
  | 'fireball' | 'lightning' | 'vortex' | 'tidal' | 'heal' | 'glaive' | 'barrier'
  | 'rockfall' | 'rune' | 'illusion' | 'slash' | 'buff' | 'debuff';

/** Pure mapping from skill element / role variant to an effect kind. */
export function resolveVfxKind(element: ElementType, variant: VfxVariant = 'default'): VfxKind {
  switch (variant) {
    case 'heal': return 'heal';
    case 'barrier': return 'barrier';
    case 'glaive': return 'glaive';
    case 'buff': return 'buff';
    case 'debuff': return 'debuff';
    default: break;
  }
  switch (element) {
    case 'fire': return 'fireball';
    case 'lightning': return 'lightning';
    case 'wind': return 'vortex';
    case 'water': return 'tidal';
    case 'medical': return 'heal';
    case 'ninjutsu_tool': return 'glaive';
    case 'earth': return 'rockfall';
    case 'seal': return 'rune';
    case 'genjutsu': return 'illusion';
    case 'taijutsu': return 'slash';
    default: return 'slash';
  }
}

/** Fraction of the duration at which the effect "hits" per kind. */
export const IMPACT_FRACTION: Record<VfxKind, number> = {
  fireball: 0.55, lightning: 0.22, vortex: 0.55, tidal: 0.6, heal: 0.2, glaive: 0.5,
  barrier: 0.2, rockfall: 0.5, rune: 0.35, illusion: 0.35, slash: 0.3, buff: 0.2, debuff: 0.2,
};

export function scaleParticleCount(n: number, quality: 'high' | 'low'): number {
  return Math.max(1, Math.round(quality === 'low' ? n * 0.5 : n));
}

const MAX_PARTICLES = 3000;
const MAX_CASTS = 6;
type RGB = [number, number, number];
const hex = (h: number): RGB => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

interface Cast {
  kind: VfxKind;
  t0: number;
  dur: number;
  from: VfxPoint;
  to: VfxPoint;
  impacted: boolean;
  acc: number;
  seed: number;
  onImpact?: () => void;
  onDone?: () => void;
  done: boolean;
}

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.8)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.22)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  return t;
}

const VERT = `
attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
varying float vAlpha; varying vec3 vColor;
void main(){ vAlpha=aAlpha; vColor=aColor; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=aSize; gl_Position=projectionMatrix*mv; }`;
const FRAG = `
uniform sampler2D map; varying float vAlpha; varying vec3 vColor;
void main(){ vec4 t=texture2D(map, gl_PointCoord); float a=t.a*vAlpha; vec3 core=mix(vColor, vec3(1.0), smoothstep(0.55,1.0,t.a)*0.6); gl_FragColor=vec4(core*a, a*0.85); }`;

export function createVfx(host: HTMLElement): VfxController {
  let quality: 'high' | 'low' =
    typeof window !== 'undefined' && window.innerWidth < 600 ? 'low' : 'high';
  const casts: Cast[] = [];
  let destroyed = false;
  let raf = 0;
  let last = 0;

  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.OrthographicCamera | null = null;
  let geom: THREE.BufferGeometry | null = null;
  let points: THREE.Points | null = null;
  const pos = new Float32Array(MAX_PARTICLES * 3);
  const col = new Float32Array(MAX_PARTICLES * 3);
  const siz = new Float32Array(MAX_PARTICLES);
  const alp = new Float32Array(MAX_PARTICLES);
  // particle state
  const px = new Float32Array(MAX_PARTICLES), py = new Float32Array(MAX_PARTICLES);
  const vx = new Float32Array(MAX_PARTICLES), vy = new Float32Array(MAX_PARTICLES);
  const life = new Float32Array(MAX_PARTICLES), maxLife = new Float32Array(MAX_PARTICLES);
  const s0 = new Float32Array(MAX_PARTICLES), s1 = new Float32Array(MAX_PARTICLES);
  const grav = new Float32Array(MAX_PARTICLES);
  const damp = new Float32Array(MAX_PARTICLES);
  const cr = new Float32Array(MAX_PARTICLES), cg = new Float32Array(MAX_PARTICLES), cb = new Float32Array(MAX_PARTICLES);
  let count = 0;
  let canvas: HTMLCanvasElement | null = null;
  let dpr = 1;

  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' });
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x000000, 0);
    canvas = renderer.domElement;
    canvas.className = 'vfx-canvas';
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:6;';
    host.appendChild(canvas);
    scene = new THREE.Scene();
    camera = new THREE.OrthographicCamera(0, 100, 0, 100, -10, 10);
    geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute('aColor', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute('aSize', new THREE.BufferAttribute(siz, 1).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute('aAlpha', new THREE.BufferAttribute(alp, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: glowTexture() } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    points = new THREE.Points(geom, mat);
    points.frustumCulled = false;
    scene.add(points);
  } catch {
    renderer = null;
  }

  function resize(): void {
    if (!renderer || !camera) return;
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.left = 0; camera.right = w; camera.top = 0; camera.bottom = h;
    camera.updateProjectionMatrix();
  }
  resize();
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => resize());
    ro.observe(host);
  }

  const q = (n: number) => scaleParticleCount(n, quality);

  function emit(x: number, y: number, vxx: number, vyy: number, lifeS: number, size0: number, size1: number, c: RGB, g = 0, d = 0): void {
    if (count >= MAX_PARTICLES) return;
    const i = count++;
    px[i] = x; py[i] = y; vx[i] = vxx; vy[i] = vyy;
    life[i] = maxLife[i] = lifeS; s0[i] = size0; s1[i] = size1; grav[i] = g; damp[i] = d;
    cr[i] = c[0]; cg[i] = c[1]; cb[i] = c[2];
  }
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  function burst(x: number, y: number, n: number, speed: number, lifeS: number, size: number, colors: RGB[], g = 0): void {
    for (let k = 0; k < q(n); k++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rnd(0.3, 1) * speed;
      emit(x, y, Math.cos(a) * sp, Math.sin(a) * sp, rnd(0.6, 1) * lifeS, size, size * 0.2, colors[k % colors.length], g, 2);
    }
  }
  function ring(x: number, y: number, n: number, radius: number, expand: number, lifeS: number, size: number, c: RGB, squashY = 1): void {
    for (let k = 0; k < q(n); k++) {
      const a = (k / q(n)) * Math.PI * 2;
      emit(x + Math.cos(a) * radius, y + Math.sin(a) * radius * squashY, Math.cos(a) * expand, Math.sin(a) * expand * squashY, lifeS, size, size * 0.3, c, 0, 1.5);
    }
  }

  const FIRE: RGB[] = [hex(0xff5a1f), hex(0xffa326), hex(0xffe27a)];
  const BLUE: RGB[] = [hex(0x3aa0ff), hex(0x8fd6ff), hex(0xffffff)];
  const GREEN: RGB[] = [hex(0x5df08a), hex(0xb7ffc8), hex(0xffffff)];
  const PURPLE: RGB[] = [hex(0xa855f7), hex(0xd8a6ff), hex(0xff7ad9)];
  const BROWN: RGB[] = [hex(0x9a6b3c), hex(0xc99a5b), hex(0x6b4423)];
  const WHITE: RGB[] = [hex(0xffffff), hex(0xffb3b3), hex(0xff5a5a)];
  const SILVER: RGB[] = [hex(0xe8f4ff), hex(0x7fe0d0), hex(0xffffff)];

  function stepCast(c: Cast, dt: number, now: number): void {
    const t = (now - c.t0) / c.dur; // 0..1
    const ip = IMPACT_FRACTION[c.kind];
    const travel = Math.min(1, t / ip);
    const ease = 1 - Math.pow(1 - travel, 2);
    const dx = c.to.x - c.from.x, dy = c.to.y - c.from.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / len, ny = dx / len;
    const hx = c.from.x + dx * ease;
    const hy = c.from.y + dy * ease;
    const flying = t < ip;
    c.acc += dt;
    const doEmit = c.acc > 0.016;
    if (doEmit) c.acc = 0;
    let justImpacted = false;
    if (!c.impacted && t >= ip) { c.impacted = true; justImpacted = true; c.onImpact?.(); }

    switch (c.kind) {
      case 'fireball':
        if (flying && doEmit) {
          for (let k = 0; k < q(5); k++) emit(hx + rnd(-6, 6), hy + rnd(-6, 6), rnd(-30, 30) - dx / c.dur * 80, rnd(-40, 20), rnd(0.25, 0.45), rnd(26, 40), 4, FIRE[k % 3], -60, 2);
          emit(hx, hy, 0, 0, 0.05, 60, 50, hex(0xffd27a));
        }
        if (justImpacted) { burst(c.to.x, c.to.y, 90, 330, 0.55, 34, FIRE, -40); ring(c.to.x, c.to.y, 30, 12, 260, 0.4, 24, hex(0xffa326), 0.6); }
        break;
      case 'lightning':
        if (t < ip + 0.3 && doEmit) {
          const seg = 9;
          let ax = c.from.x, ay = c.from.y;
          for (let s = 1; s <= seg; s++) {
            const f = s / seg;
            const jitter = (1 - Math.abs(f - 0.5) * 1.2) * 26;
            const bx = c.from.x + dx * f + nx * rnd(-jitter, jitter) * (s === seg ? 0 : 1);
            const by = c.from.y + dy * f + ny * rnd(-jitter, jitter) * (s === seg ? 0 : 1);
            const steps = Math.max(2, q(Math.hypot(bx - ax, by - ay) / 9));
            for (let k = 0; k < steps; k++) {
              const u = k / steps;
              emit(ax + (bx - ax) * u, ay + (by - ay) * u, 0, 0, 0.16, 34, 14, k % 3 === 0 ? hex(0xffffff) : hex(0xb9a0ff));
            }
            ax = bx; ay = by;
          }
          if (Math.random() < 0.5) { // branch
            const f = rnd(0.3, 0.8);
            const bx0 = c.from.x + dx * f, by0 = c.from.y + dy * f;
            for (let k = 0; k < q(8); k++) emit(bx0 + nx * k * 7 * (Math.random() < 0.5 ? 1 : -1) + dx / len * k * 4, by0 + ny * k * 7 + dy / len * k * 4, 0, 0, 0.07, 12, 4, hex(0x9d7bff));
          }
        }
        if (justImpacted) { burst(c.to.x, c.to.y, 70, 260, 0.35, 26, [hex(0xffffff), hex(0xc9b3ff), hex(0xffe066)]); }
        break;
      case 'vortex':
        if (flying && doEmit) {
          const a = now * 0.02;
          for (let k = 0; k < q(6); k++) {
            const aa = a + k * 1.05;
            emit(hx + Math.cos(aa) * 26, hy + Math.sin(aa) * 26 * 0.8, Math.cos(aa + 1.57) * 140, Math.sin(aa + 1.57) * 110, 0.35, 20, 6, k % 2 ? hex(0x7dffb0) : hex(0x2fd16f), 0, 2);
          }
        }
        if (justImpacted) { ring(c.to.x, c.to.y, 40, 10, 240, 0.5, 20, hex(0x7dffb0), 0.7); burst(c.to.x, c.to.y, 50, 200, 0.5, 18, GREEN); }
        if (!flying && t < 0.9 && doEmit) {
          const a = now * 0.03;
          for (let k = 0; k < q(4); k++) { const aa = a + k * 1.6; const r = 30 + 20 * (t - ip); emit(c.to.x + Math.cos(aa) * r, c.to.y + Math.sin(aa) * r * 0.7, -Math.sin(aa) * 120, Math.cos(aa) * 90 - 50, 0.3, 16, 4, hex(0xb7ffc8), 0, 1); }
        }
        break;
      case 'tidal':
        if (flying && doEmit) {
          for (let k = -4; k <= 4; k++) {
            const bend = 1 - Math.abs(k) / 5;
            emit(hx + nx * k * 11 - dx / len * (1 - bend) * 24, hy + ny * k * 11 - dy / len * (1 - bend) * 24, dx / c.dur * 40 + rnd(-10, 10), rnd(-60, -20), 0.35, 26 + bend * 14, 8, k % 2 ? BLUE[0] : BLUE[1], 120, 1);
          }
        }
        if (justImpacted) { burst(c.to.x, c.to.y, 90, 280, 0.6, 24, BLUE, 420); ring(c.to.x, c.to.y, 28, 8, 200, 0.45, 20, hex(0x8fd6ff), 0.45); }
        break;
      case 'heal':
        if (doEmit && t < 0.85) emit(c.to.x + rnd(-34, 34), c.to.y + rnd(0, 50), rnd(-8, 8), rnd(-110, -60), rnd(0.5, 0.9), rnd(16, 26), 3, GREEN[Math.floor(Math.random() * 3)], 0, 0.5);
        if (justImpacted) { ring(c.to.x, c.to.y + 30, 36, 6, 130, 0.7, 18, hex(0x9dffc0), 0.35); }
        break;
      case 'glaive':
        if (flying && doEmit) {
          const a = now * 0.05;
          for (let b = 0; b < 3; b++) {
            const aa = a + b * 2.094;
            for (let k = 0; k < q(3); k++) emit(hx + Math.cos(aa) * (8 + k * 8), hy + Math.sin(aa) * (8 + k * 8) * 0.9, 0, 0, 0.18, 16 - k * 3, 4, SILVER[k % 3]);
          }
        }
        if (justImpacted) { burst(c.to.x, c.to.y, 50, 300, 0.35, 16, SILVER); ring(c.to.x, c.to.y, 20, 6, 220, 0.3, 14, hex(0xe8f4ff), 0.5); }
        break;
      case 'barrier': {
        if (doEmit && t < 0.9) {
          const R = 56 + Math.sin(now * 0.012) * 3;
          const n = q(10);
          for (let k = 0; k < n; k++) {
            const a = Math.random() * Math.PI; // upper dome
            emit(c.to.x + Math.cos(a) * R * 1.05, c.to.y + 20 - Math.sin(a) * R * 1.1, 0, 0, 0.2, 18, 8, k % 3 ? hex(0x6cc4ff) : hex(0xe0f4ff));
          }
          for (let k = 0; k < q(4); k++) { const a = Math.random() * Math.PI * 2; emit(c.to.x + Math.cos(a) * R, c.to.y + 20 + Math.sin(a) * 14, 0, -30, 0.3, 14, 3, hex(0xbfe8ff)); }
        }
        if (justImpacted) ring(c.to.x, c.to.y + 20, 36, 20, 150, 0.4, 18, hex(0x6cc4ff), 0.6);
        break;
      }
      case 'rockfall':
        if (flying && doEmit) emit(hx + rnd(-8, 8), hy + rnd(-8, 8), rnd(-20, 20), rnd(-40, 0), 0.4, rnd(24, 38), 10, BROWN[Math.floor(Math.random() * 3)], 300, 1);
        if (justImpacted) {
          for (let k = 0; k < q(36); k++) emit(c.to.x + rnd(-40, 40), c.to.y + 30, rnd(-150, 150), rnd(-420, -200), rnd(0.5, 0.9), rnd(24, 44), 8, BROWN[k % 3], 900, 0.3);
          burst(c.to.x, c.to.y + 30, 30, 200, 0.4, 28, [hex(0xd9c4a0), hex(0xb89a6a)]);
        }
        break;
      case 'rune': {
        if (flying && doEmit) {
          for (let k = 0; k < q(5); k++) emit(c.from.x + dx * Math.random() * ease, c.from.y + dy * Math.random() * ease + rnd(-8, 8), 0, 0, 0.25, 14, 4, PURPLE[k % 3]);
        }
        if (!flying && t < 0.9 && doEmit) {
          const a = now * 0.004;
          for (let k = 0; k < q(14); k++) { const aa = a + (k / q(14)) * Math.PI * 2; emit(c.to.x + Math.cos(aa) * 52, c.to.y + 26 + Math.sin(aa) * 20, 0, 0, 0.15, 14, 8, PURPLE[0]); }
          for (let k = 0; k < q(8); k++) { const aa = -a * 2 + (k / q(8)) * Math.PI * 2; emit(c.to.x + Math.cos(aa) * 28, c.to.y + 26 + Math.sin(aa) * 11, 0, 0, 0.15, 12, 6, PURPLE[1]); }
          emit(c.to.x, c.to.y + rnd(-30, 10), 0, -50, 0.5, 18, 2, PURPLE[2]);
        }
        break;
      }
      case 'illusion':
        if (flying && doEmit) {
          const a = now * 0.03;
          for (let k = 0; k < q(5); k++) { const aa = a + k * 1.25; emit(hx + Math.cos(aa) * 16, hy + Math.sin(aa) * 16, Math.cos(aa) * 40, Math.sin(aa) * 40, 0.4, 18, 4, PURPLE[k % 3]); }
        }
        if (justImpacted || (!flying && t < 0.85 && doEmit && Math.random() < 0.3)) {
          const r0 = justImpacted ? 6 : 14;
          ring(c.to.x, c.to.y - 6, justImpacted ? 40 : 14, r0, justImpacted ? 150 : 60, 0.7, 20, PURPLE[(Math.random() * 3) | 0], 0.8);
        }
        break;
      case 'slash':
        if (flying && doEmit) {
          for (let k = 0; k < q(4); k++) emit(hx - dx / len * k * 14, hy - dy / len * k * 14 + rnd(-8, 8), 0, 0, 0.18, 18 - k * 3, 4, WHITE[k % 3]);
        }
        if (justImpacted) {
          for (let k = -8; k <= 8; k++) { // crescent slash
            const f = k / 8; const bx = c.to.x + f * 54, by = c.to.y - 6 + (f * f - 0.4) * 38;
            emit(bx, by, f * 40, 0, 0.28, 24 - Math.abs(f) * 12, 6, WHITE[Math.abs(k) % 3]);
          }
          ring(c.to.x, c.to.y, 26, 8, 260, 0.3, 16, hex(0xff8a8a), 0.5);
          burst(c.to.x, c.to.y, 30, 240, 0.3, 14, WHITE);
        }
        break;
      case 'buff':
      case 'debuff': {
        const isBuff = c.kind === 'buff';
        const colors = isBuff ? [hex(0xffd84a), hex(0xfff3a8), hex(0x8dffb0)] : [hex(0xb04aff), hex(0xff6ad0), hex(0x6a2c9e)];
        if (doEmit && t < 0.85) emit(c.to.x + rnd(-30, 30), c.to.y + (isBuff ? 40 : -30), 0, isBuff ? -rnd(70, 130) : rnd(60, 110), 0.7, rnd(14, 22), 3, colors[(Math.random() * 3) | 0], 0, 0.3);
        if (justImpacted) ring(c.to.x, c.to.y + 10, 30, isBuff ? 50 : 8, isBuff ? -90 : 90, 0.6, 16, colors[0], 0.4);
        break;
      }
    }
    if (t >= 1) { c.done = true; c.onDone?.(); }
  }

  function frame(now: number): void {
    raf = 0;
    if (destroyed) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (const c of casts) if (!c.done) stepCast(c, dt, now);
    for (let i = casts.length - 1; i >= 0; i--) if (casts[i].done) casts.splice(i, 1);

    // integrate particles (swap-remove)
    for (let i = 0; i < count; ) {
      life[i] -= dt;
      if (life[i] <= 0) {
        const j = --count;
        if (i !== j) {
          px[i] = px[j]; py[i] = py[j]; vx[i] = vx[j]; vy[i] = vy[j]; life[i] = life[j]; maxLife[i] = maxLife[j];
          s0[i] = s0[j]; s1[i] = s1[j]; grav[i] = grav[j]; damp[i] = damp[j]; cr[i] = cr[j]; cg[i] = cg[j]; cb[i] = cb[j];
        }
        continue;
      }
      const dmp = Math.max(0, 1 - damp[i] * dt);
      vx[i] *= dmp; vy[i] = vy[i] * dmp + grav[i] * dt;
      px[i] += vx[i] * dt; py[i] += vy[i] * dt;
      i++;
    }
    for (let i = 0; i < count; i++) {
      const f = 1 - life[i] / maxLife[i];
      pos[i * 3] = px[i]; pos[i * 3 + 1] = py[i]; pos[i * 3 + 2] = 0;
      col[i * 3] = cr[i]; col[i * 3 + 1] = cg[i]; col[i * 3 + 2] = cb[i];
      siz[i] = (s0[i] + (s1[i] - s0[i]) * f) * dpr * 1.4;
      alp[i] = f < 0.08 ? f / 0.08 : 1 - Math.pow((f - 0.08) / 0.92, 1.6);
    }
    if (renderer && scene && camera && geom && points) {
      geom.setDrawRange(0, count);
      (geom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (geom.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
      (geom.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (geom.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      renderer.render(scene, camera);
    }
    if (casts.length > 0 || count > 0) raf = requestAnimationFrame(frame);
    else if (renderer) renderer.clear();
  }

  function ensureLoop(): void {
    if (!raf && !destroyed) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }

  return {
    cast(o) {
      if (destroyed) { o.onImpact?.(); o.onDone?.(); return; }
      const dur = o.durationMs ?? 750;
      const kind = resolveVfxKind(o.element, o.variant);
      if (!renderer || casts.length >= MAX_CASTS) {
        // graceful fallback: still honour timing so the battle flow is unchanged
        window.setTimeout(() => o.onImpact?.(), dur * IMPACT_FRACTION[kind]);
        window.setTimeout(() => o.onDone?.(), dur);
        return;
      }
      const c: Cast = { kind, t0: performance.now(), dur, from: o.from, to: o.to, impacted: false, acc: 0, seed: Math.random(), onImpact: o.onImpact, onDone: o.onDone, done: false };
      casts.push(c);
      ensureLoop();
    },
    resize,
    setQuality(v) { quality = v; },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      for (const c of casts) { c.onImpact && !c.impacted && c.onImpact(); c.onDone?.(); }
      casts.length = 0;
      geom?.dispose();
      renderer?.dispose();
      canvas?.remove();
    },
  };
}
