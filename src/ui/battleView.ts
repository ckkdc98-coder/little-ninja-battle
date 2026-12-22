import type {
  BattleEvent,
  BattleResult,
  CombatantSide,
  CombatantSnapshot,
  EnemyProfile,
  FighterProfile,
  SkillDefinition,
} from '../types/battle';
import { STATUS_META } from '../engine/constants';
import { SKILL_MAP } from '../data/skills';
import { ASSET_PATHS, skillIconCss, type AssetAvailability } from '../data/assets';
import { enemySheetKey, mountSprite, type SheetKey, type SpriteController } from '../data/sprites';
import { SPRITE_META } from '../data/spriteMeta';
import { createVfx, type VfxController, type VfxVariant } from '../vfx';
import { clampPct, formatLogLine, staggerOffset, STATUS_ICON_INDEX } from './battleHelpers';
import '../styles/battle.css';

export interface BattleViewOptions {
  result: BattleResult;
  playerProfile: FighterProfile;
  enemyProfile: EnemyProfile;
  playerSkills: SkillDefinition[];
  enemySkills: SkillDefinition[];
  assets: AssetAvailability;
  onRematch: () => void;
  onEditLoadout: () => void;
  onSwitchEnemy: (enemyId: string) => void;
  allEnemies: readonly EnemyProfile[];
}

export interface BattleViewController {
  destroy: () => void;
}

const ACTION_TYPES = new Set<BattleEvent['type']>([
  'normal_attack', 'opening_skill', 'before_enemy_skill', 'turn_start_skill', 'pre_attack_skill',
  'active_skill', 'before_hit_skill', 'on_hit_skill', 'on_crit_skill', 'on_damaged_skill',
  'on_dodge_skill', 'on_block_skill', 'low_hp_skill', 'on_death_skill',
]);

const BARRIER_MECHANICS = new Set<NonNullable<SkillDefinition['specialMechanic']>>([
  'prayer', 'static_field', 'mud_wall', 'substitution',
]);
const HEAL_MECHANICS = new Set<NonNullable<SkillDefinition['specialMechanic']>>([
  'mystical_palm', 'pre_healing', 'creation_rebirth',
]);
const MELEE_MECHANICS = new Set<NonNullable<SkillDefinition['specialMechanic']>>([
  'chidori', 'rasengan', 'assassinate', 'chakra_blade', 'crystal_blade', 'gale_palm',
]);

function esc(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const other = (s: CombatantSide): CombatantSide => (s === 'player' ? 'enemy' : 'player');

function portraitStyle(key: SheetKey, size: number): string {
  const m = SPRITE_META[key];
  const S = m.frameH * 0.42;
  const x0 = Math.max(0, m.frameW * 0.5 - S / 2);
  const y0 = m.frameH * 0.02;
  const k = size / S;
  return `background-image:url('${m.file}');background-size:${m.cols * m.frameW * k}px ${m.rows * m.frameH * k}px;background-position:${-x0 * k}px ${-y0 * k}px;`;
}

function hudHtml(side: CombatantSide, name: string, key: SheetKey): string {
  return `<div class="bv-hud bv-hud-${side}" data-side="${side}">
    <div class="bv-portrait" style="${portraitStyle(key, 52)}"></div>
    <div class="bv-hud-main">
      <div class="bv-name">${esc(name)}</div>
      <div class="bv-bar bv-hp"><i data-role="hp-fill"></i><span data-role="hp-text"></span></div>
      <div class="bv-bar bv-ck"><i data-role="ck-fill"></i></div>
      <div class="bv-status" data-role="status"></div>
    </div>
  </div>`;
}

export function mountBattleView(container: HTMLElement, options: BattleViewOptions): BattleViewController {
  const { result, playerProfile, enemyProfile, onRematch, onEditLoadout, onSwitchEnemy, allEnemies } = options;
  const enemyKey = enemySheetKey(enemyProfile.id);

  container.innerHTML = `<div class="bv2">
    <div class="bv-hudbar">
      ${hudHtml('player', playerProfile.name, 'hero')}
      <div class="bv-vs">VS</div>
      ${hudHtml('enemy', enemyProfile.name, enemyKey)}
    </div>
    <div class="bv-stage" data-role="stage">
      <div class="bv-fighter bv-pet-wrap" data-role="pet-wrap"></div>
      <div class="bv-fighter bv-hero-wrap" data-role="hero-wrap"></div>
      <div class="bv-fighter bv-enemy-wrap" data-role="enemy-wrap"></div>
      <div class="bv-floaters" data-role="floaters"></div>
    </div>
    <div class="bv-bottom">
      <div class="bv-log" data-role="log" aria-live="polite"></div>
      <div class="bv-ctrl">
        <button data-act="speed" class="bv-btn">1x</button>
        <button data-act="skip" class="bv-btn">跳過</button>
      </div>
    </div>
    <div class="bv-result" data-role="result" hidden></div>
  </div>`;

  const root = container.querySelector<HTMLElement>('.bv2')!;
  const q = <T extends HTMLElement>(role: string) => root.querySelector<T>(`[data-role="${role}"]`)!;
  const stage = q('stage');
  stage.style.backgroundImage = `url('${ASSET_PATHS.battleBackground2}')`;
  const logEl = q('log');
  const floaters = q('floaters');
  const resultEl = q('result');
  const wraps = { player: q('hero-wrap'), enemy: q('enemy-wrap'), pet: q('pet-wrap') };

  let alive = true;
  let speed = 1;
  let skipping = false;
  const timers = new Set<number>();
  const sprites: Partial<Record<'player' | 'enemy' | 'pet', SpriteController>> = {};
  let vfx: VfxController | null = null;

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      if (!alive) return resolve();
      const t = skipping ? 0 : ms / speed;
      const id = window.setTimeout(() => { timers.delete(id); resolve(); }, t);
      timers.add(id);
    });

  // ---------- layout ----------
  function layout(): void {
    const h = stage.clientHeight;
    const w = stage.clientWidth;
    const fh = Math.max(100, Math.min(250, Math.round(Math.min(h * 0.42, w * 0.42))));
    stage.style.setProperty('--fh', `${fh}px`);
    for (const [k, s] of Object.entries(sprites) as ['player' | 'enemy' | 'pet', SpriteController][]) {
      void k; void s; // sprites are sized once at mount; stage scales via CSS transform (see below)
    }
  }

  function mountSprites(): void {
    const h = stage.clientHeight || 300;
    const w = stage.clientWidth || 390;
    const fh = Math.max(100, Math.min(250, Math.round(Math.min(h * 0.42, w * 0.42))));
    try {
      sprites.player = mountSprite(wraps.player, 'hero', { facing: 'right', height: fh });
      sprites.enemy = mountSprite(wraps.enemy, enemyKey, { facing: 'left', height: fh });
      sprites.pet = mountSprite(wraps.pet, 'pet', { facing: 'right', height: Math.round(fh * 0.42) });
    } catch {
      /* sprites optional: CSS fallback shows nothing */
    }
  }

  // ---------- HUD ----------
  const hudEls = {
    player: root.querySelector<HTMLElement>('.bv-hud-player')!,
    enemy: root.querySelector<HTMLElement>('.bv-hud-enemy')!,
  };
  function setHud(side: CombatantSide, snap: CombatantSnapshot): void {
    const hud = hudEls[side];
    const pct = clampPct((snap.hp / snap.maxHp) * 100);
    hud.querySelector<HTMLElement>('[data-role="hp-fill"]')!.style.width = `${pct}%`;
    hud.querySelector<HTMLElement>('[data-role="hp-text"]')!.textContent = `${Math.max(0, Math.round(snap.hp))}/${snap.maxHp}`;
    hud.querySelector<HTMLElement>('[data-role="ck-fill"]')!.style.width = `${clampPct((snap.chakra / snap.maxChakra) * 100)}%`;
    hud.querySelector<HTMLElement>('[data-role="status"]')!.innerHTML = snap.statuses
      .map((s) => {
        const meta = STATUS_META[s.type];
        const title = `${meta?.label ?? s.name}（剩 ${s.remainingTurns} 回合）`;
        const cls = s.isDebuff ? 'is-debuff' : 'is-buff';
        return `<span class="bv-st ${cls}" title="${esc(title)}" aria-label="${esc(title)}"><span class="bv-st-ic" style="${skillIconCss(STATUS_ICON_INDEX[s.type] ?? 0)}"></span><b>${s.remainingTurns}</b></span>`;
      })
      .join('');
  }
  setHud('player', result.initialPlayer);
  setHud('enemy', result.initialEnemy);

  const snapOf = (ev: BattleEvent, side: CombatantSide) => (side === 'player' ? ev.playerSnapshot : ev.enemySnapshot);
  function applyEvent(ev: BattleEvent): void {
    setHud('player', ev.playerSnapshot);
    setHud('enemy', ev.enemySnapshot);
  }

  // ---------- log ----------
  function addLog(ev: BattleEvent): void {
    const line = document.createElement('div');
    line.className = 'bv-log-line';
    line.textContent = formatLogLine(ev.log);
    logEl.appendChild(line);
    while (logEl.childElementCount > 80) logEl.firstElementChild?.remove();
    logEl.scrollTop = logEl.scrollHeight;
  }

  // ---------- floating numbers (never overlap) ----------
  const activeNums: Record<CombatantSide, number> = { player: 0, enemy: 0 };
  function centerOf(side: CombatantSide): { x: number; y: number } {
    const el = sprites[side]?.el ?? wraps[side];
    const r = el.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    return { x: r.left - s.left + r.width / 2, y: r.top - s.top + r.height * 0.5 };
  }
  function floatText(side: CombatantSide, text: string, kind: 'dmg' | 'crit' | 'heal' | 'info'): void {
    if (skipping || !alive) return;
    const off = staggerOffset(activeNums[side]);
    activeNums[side] += 1;
    const c = centerOf(side);
    c.x = wraps[side].offsetLeft; // rest position: numbers don't follow a dashing attacker onto the target's numbers
    const el = document.createElement('div');
    el.className = `bv-float is-${kind}`;
    el.textContent = text;
    el.style.left = `${c.x + off.dx}px`;
    el.style.top = `${c.y - 40 + off.dy}px`;
    el.style.animationDelay = `${off.delayMs / speed}ms`;
    el.style.animationDuration = `${1.0 / speed}s`;
    floaters.appendChild(el);
    const total = off.delayMs / speed + 1000 / speed;
    const id = window.setTimeout(() => { timers.delete(id); el.remove(); activeNums[side] = Math.max(0, activeNums[side] - 1); }, total + 60);
    timers.add(id);
  }

  // ---------- motion helpers ----------
  function dash(wrap: HTMLElement, px: number, ms: number): void {
    wrap.style.transitionDuration = `${skipping ? 0 : ms / speed}ms`;
    wrap.style.setProperty('--dx', `${px}px`);
  }
  function play(side: 'player' | 'enemy' | 'pet', anim: Parameters<SpriteController['play']>[0], onDone?: () => void): void {
    sprites[side]?.play(anim, { speed, onDone });
  }
  function castVfx(opts: {
    element: BattleEvent['element'] & string;
    variant?: VfxVariant;
    from: CombatantSide | { x: number; y: number };
    to: CombatantSide | { x: number; y: number };
    ms?: number;
  }): Promise<void> {
    return new Promise<void>((resolve) => {
      if (!vfx || skipping) return resolve();
      vfx.cast({
        element: opts.element,
        variant: opts.variant,
        from: typeof opts.from === 'string' ? centerOf(opts.from) : opts.from,
        to: typeof opts.to === 'string' ? centerOf(opts.to) : opts.to,
        durationMs: (opts.ms ?? 720) / speed,
        onImpact: () => resolve(),
      });
    });
  }

  function hitReaction(side: CombatantSide): void {
    play(side, 'hit');
    const wrap = wraps[side];
    const dir = side === 'player' ? -1 : 1;
    dash(wrap, dir * 14, 90);
    wrap.classList.add('is-flash');
    const id = window.setTimeout(() => { timers.delete(id); dash(wrap, 0, 160); wrap.classList.remove('is-flash'); }, 150 / speed);
    timers.add(id);
  }

  function resolveVfxVariant(
    skill: SkillDefinition | undefined,
    element: BattleEvent['element'] & string,
    healed: number,
    shield: number,
    selfOnly: boolean,
  ): VfxVariant | undefined {
    const mech = skill?.specialMechanic;
    if ((mech && BARRIER_MECHANICS.has(mech)) || shield > 0) return 'barrier';
    if ((mech && HEAL_MECHANICS.has(mech)) || (selfOnly && healed > 0)) return 'heal';
    if (skill?.element === 'ninjutsu_tool' || element === 'ninjutsu_tool') return 'glaive';
    return selfOnly ? 'buff' : undefined;
  }

  // ---------- event playback ----------
  async function runAction(ev: BattleEvent): Promise<void> {
    const actor = ev.actorSide ?? 'player';
    const target = ev.targetSide ?? other(actor);
    const skill = ev.skillId ? SKILL_MAP.get(ev.skillId) : undefined;
    const element = ev.element ?? skill?.element ?? 'taijutsu';
    const dmg = ev.damage ?? 0;
    const healed = ev.heal ?? 0;
    const shield = ev.shieldGained ?? 0;
    const isNormal = ev.type === 'normal_attack';
    const melee = isNormal || (
      !skill?.isRanged && (
        element === 'taijutsu' ||
        (skill?.specialMechanic !== undefined && MELEE_MECHANICS.has(skill.specialMechanic))
      )
    );
    const stageW = stage.clientWidth;
    const reach = Math.max(60, stageW * 0.3);
    const actorDir = actor === 'player' ? 1 : -1;

    const selfOnly = (healed > 0 || shield > 0 || (!dmg && !ev.isDodge && target === actor)) && dmg === 0;
    const targetsSelf = selfOnly || target === actor;

    if (targetsSelf) {
      play(actor, 'skill');
      const variant = resolveVfxVariant(skill, element, healed, shield, true);
      const el = variant === 'heal' ? 'medical' : element;
      await castVfx({ element: el, variant, from: actor, to: actor, ms: 760 });
      applyEvent(ev);
      if (healed > 0) floatText(actor, `+${Math.round(healed)}`, 'heal');
      if (shield > 0) floatText(actor, `盾 ${Math.round(shield)}`, 'info');
      await sleep(360);
      return;
    }

    if (actor === 'player') {
      // pet joins in: lunge behind the hero
      dash(wraps.pet, reach * 0.35, 200);
      play('pet', 'attack', () => dash(wraps.pet, 0, 240));
    }

    const attackVariant = resolveVfxVariant(skill, element, healed, shield, false);
    if (melee) {
      dash(wraps[actor], actorDir * reach, 190);
      play(actor, 'attack');
      await sleep(210);
      await castVfx({ element: isNormal ? 'taijutsu' : element, variant: attackVariant, from: actor, to: target, ms: 380 });
    } else {
      play(actor, 'skill');
      await sleep(260);
      await castVfx({ element, variant: attackVariant, from: actor, to: target, ms: 720 });
    }

    // impact moment
    applyEvent(ev);
    if (ev.isDodge && dmg <= 0) {
      const isSubstitution = (ev.skillId?.includes('substitution') ?? false)
        || (ev.skillId?.includes('替身') ?? false)
        || ev.log.includes('替身');
      floatText(target, isSubstitution ? '替身' : '閃避', 'info');
      dash(wraps[target], other(actor) === 'player' ? -26 : 26, 80);
      const id = window.setTimeout(() => { timers.delete(id); dash(wraps[target], 0, 160); }, 180 / speed);
      timers.add(id);
    } else {
      if (dmg > 0) {
        hitReaction(target);
        floatText(target, `${Math.round(dmg)}`, ev.isCrit ? 'crit' : 'dmg');
      }
      if (ev.isBlock) floatText(target, '格擋', 'info');
      if (healed > 0) floatText(actor, `+${Math.round(healed)}`, 'heal');
      if (shield > 0) floatText(actor, `盾 ${Math.round(shield)}`, 'info');
    }
    await sleep(melee ? 160 : 240);
    if (melee) dash(wraps[actor], 0, 220);
    await sleep(melee ? 240 : 120);
  }

  async function runRevive(ev: BattleEvent): Promise<void> {
    const side = ev.targetSide ?? ev.actorSide ?? 'player';
    const wrap = wraps[side];
    wrap.style.opacity = '';
    wrap.classList.remove('is-flash');
    const spr = sprites[side];
    if (spr) {
      spr.el.style.opacity = '';
      spr.el.style.transform = '';
      const body = spr.el.querySelector<HTMLElement>('.spr-body');
      if (body) body.style.opacity = '';
      spr.setFacing(side === 'player' ? 'right' : 'left');
    }
    play(side, 'idle');
    await castVfx({ element: 'medical', variant: 'heal', from: side, to: side, ms: 760 });
    applyEvent(ev);
    floatText(side, `復活 +${Math.round(ev.heal ?? 0)}`, 'heal');
    await sleep(360);
  }

  async function runDetonate(ev: BattleEvent): Promise<void> {
    const target = ev.targetSide ?? ev.actorSide ?? 'enemy';
    const dmg = ev.damage ?? 0;
    await castVfx({ element: 'fire', from: target, to: target, ms: 620 });
    applyEvent(ev);
    if (dmg > 0) {
      hitReaction(target);
      floatText(target, `引爆 ${Math.round(dmg)}`, 'crit');
    }
    await sleep(320);
  }

  async function runThundercloud(ev: BattleEvent): Promise<void> {
    const target = ev.targetSide ?? ev.actorSide ?? 'enemy';
    const dmg = ev.damage ?? 0;
    const shield = ev.shieldGained ?? 0;
    const pt = centerOf(target);
    await castVfx({ element: 'lightning', from: { x: pt.x, y: Math.max(0, pt.y - 180) }, to: target, ms: 560 });
    applyEvent(ev);
    if (dmg > 0) {
      hitReaction(target);
      floatText(target, `雷雲 ${Math.round(dmg)}`, 'dmg');
    } else if (shield > 0) {
      floatText(target, `盾 +${Math.round(shield)}`, 'info');
    }
    await sleep(280);
  }

  async function runRecoil(ev: BattleEvent): Promise<void> {
    const side = ev.targetSide ?? ev.actorSide;
    const dmg = ev.damage ?? 0;
    applyEvent(ev);
    if (side && dmg > 0) {
      hitReaction(side);
      floatText(side, `反噬 ${Math.round(dmg)}`, 'dmg');
    }
    await sleep(240);
  }

  async function runReflect(ev: BattleEvent): Promise<void> {
    const actor = ev.actorSide ?? 'player';
    const target = ev.targetSide ?? other(actor);
    const dmg = ev.damage ?? 0;
    play(actor, 'skill');
    await castVfx({ element: ev.element ?? 'earth', variant: 'barrier', from: actor, to: target, ms: 620 });
    applyEvent(ev);
    if (dmg > 0) {
      hitReaction(target);
      floatText(target, `反彈 ${Math.round(dmg)}`, 'dmg');
    }
    await sleep(280);
  }

  async function playAll(): Promise<void> {
    for (const ev of result.events) {
      if (!alive) return;
      if (ev.type === 'battle_end') break;
      addLog(ev);
      if (ACTION_TYPES.has(ev.type)) {
        await runAction(ev);
      } else if (ev.type === 'revive') {
        await runRevive(ev);
      } else if (ev.type === 'detonate') {
        await runDetonate(ev);
      } else if (ev.type === 'thundercloud_tick') {
        await runThundercloud(ev);
      } else if (ev.type === 'recoil') {
        await runRecoil(ev);
      } else if (ev.type === 'reflect') {
        await runReflect(ev);
      } else {
        applyEvent(ev);
        const d = ev.damage ?? 0;
        if (d > 0) {
          const side = ev.targetSide ?? ev.actorSide;
          if (side) { floatText(side, `${Math.round(d)}`, 'dmg'); hitReaction(side); }
        }
        if ((ev.heal ?? 0) > 0 && ev.actorSide) floatText(ev.actorSide, `+${Math.round(ev.heal ?? 0)}`, 'heal');
        await sleep(ev.type === 'turn_start' ? 120 : 300);
      }
    }
    if (!alive) return;
    const last = result.events[result.events.length - 1];
    if (last) { applyEvent(last); if (last.type === 'battle_end') addLog(last); }
    skipping = false;
    if (result.winner === 'player') play('enemy', 'death');
    else if (result.winner === 'enemy') play('player', 'death');
    await sleep(700);
    showResult();
  }

  // ---------- settlement ----------
  function showResult(): void {
    if (!alive) return;
    const won = result.winner === 'player';
    const draw = result.winner === 'draw';
    const ps = result.playerStats;
    resultEl.hidden = false;
    resultEl.innerHTML = `<div class="bv-result-card ${won ? 'is-win' : draw ? 'is-draw' : 'is-lose'}">
      <div class="bv-result-title">${won ? '勝利' : draw ? '平手' : '敗北'}</div>
      <div class="bv-result-sub">${esc(playerProfile.name)} VS ${esc(enemyProfile.name)}</div>
      <div class="bv-result-stats">
        <div><span>總造成傷害</span><b>${Math.round(ps.damageDealt)}</b></div>
        <div><span>總承受傷害</span><b>${Math.round(ps.damageTaken)}</b></div>
        <div><span>回合數</span><b>${result.totalTurns}</b></div>
        <div><span>技能觸發</span><b>${ps.skillsTriggered}</b></div>
      </div>
      <div class="bv-result-actions">
        <button class="bv-btn bv-btn-main" data-act="again">再打一次</button>
        <button class="bv-btn" data-act="edit">調整技能</button>
      </div>
      <div class="bv-result-enemies">${allEnemies
        .filter((e) => e.id !== enemyProfile.id)
        .map((e) => `<button class="bv-btn bv-btn-sm" data-enemy="${esc(e.id)}">挑戰 ${esc(e.name)}</button>`)
        .join('')}</div>
    </div>`;
    resultEl.querySelector('[data-act="again"]')?.addEventListener('click', () => onRematch());
    resultEl.querySelector('[data-act="edit"]')?.addEventListener('click', () => onEditLoadout());
    resultEl.querySelectorAll<HTMLElement>('[data-enemy]').forEach((b) =>
      b.addEventListener('click', () => onSwitchEnemy(b.dataset.enemy ?? '')),
    );
  }

  // ---------- controls ----------
  root.querySelector('[data-act="speed"]')?.addEventListener('click', (e) => {
    speed = speed === 1 ? 2 : 1;
    (e.currentTarget as HTMLElement).textContent = `${speed}x`;
  });
  root.querySelector('[data-act="skip"]')?.addEventListener('click', () => { skipping = true; });

  // ---------- boot ----------
  layout();
  mountSprites();
  try { vfx = createVfx(stage); } catch { vfx = null; }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => vfx?.resize()) : null;
  ro?.observe(stage);
  const startId = window.setTimeout(() => { timers.delete(startId); void playAll(); }, 700);
  timers.add(startId);
  void snapOf; // helper kept for future per-side lookups

  return {
    destroy() {
      alive = false;
      for (const t of timers) window.clearTimeout(t);
      timers.clear();
      ro?.disconnect();
      vfx?.destroy();
      for (const s of Object.values(sprites)) s?.destroy();
      container.innerHTML = '';
    },
  };
}
