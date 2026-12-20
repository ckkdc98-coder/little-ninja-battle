import type {
  BattleEvent,
  BattleEventType,
  BattleResult,
  CombatantSnapshot,
  EnemyProfile,
  FighterProfile,
  SkillDefinition,
  TimelineEntry,
} from '../types/battle';
import {
  ELEMENT_META,
  MAX_BATTLE_TURNS,
  STATUS_META,
} from '../engine/constants';
import {
  ASSET_PATHS,
  getFighterVisualHtml,
  getSkillIconHtml,
  type AssetAvailability,
} from '../data/assets';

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

const SKILL_EVENT_TYPES = new Set<BattleEventType>([
  'opening_skill',
  'turn_start_skill',
  'pre_attack_skill',
  'active_skill',
  'on_hit_skill',
  'on_crit_skill',
  'on_damaged_skill',
  'on_dodge_skill',
  'on_block_skill',
  'low_hp_skill',
]);

const CC_STATUSES = new Set(['stun', 'freeze', 'seal']);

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

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function renderStatusPills(statuses: CombatantSnapshot['statuses']): string {
  if (statuses.length === 0) {
    return '';
  }
  return statuses
    .map((status) => {
      const meta = STATUS_META[status.type];
      const emoji = meta?.emoji ?? '✨';
      const title = meta
        ? `${meta.label}（剩餘 ${status.remainingTurns} 回合）：${meta.description}`
        : `${status.name}（剩餘 ${status.remainingTurns} 回合）`;
      const cls = status.isDebuff ? 'is-debuff' : 'is-buff';
      return `<span class="status-pill ${cls}" title="${escapeHtml(title)}">${emoji} ${escapeHtml(status.name)} ${status.remainingTurns}</span>`;
    })
    .join('');
}

function renderTimelineChips(entries: readonly TimelineEntry[]): string {
  return entries
    .slice(0, 6)
    .map((entry, idx) => {
      const sideCls = entry.side === 'player' ? 'chip-player' : 'chip-enemy';
      const nextCls = idx === 0 ? ' is-next' : '';
      const prefix = idx === 0 ? '▶ ' : '';
      return `<span class="timeline-chip ${sideCls}${nextCls}" title="預計行動時間 ${entry.actionTime.toFixed(2)}">${prefix}${escapeHtml(entry.name)}</span>`;
    })
    .join('');
}

function formatTurnLabel(turn: number): string {
  return turn <= 0 ? '開場' : `第 ${turn} / ${MAX_BATTLE_TURNS} 回合`;
}

function getLogCategoryClass(event: BattleEvent): string {
  if (event.type === 'battle_end') return 'log-end';
  if (event.isCrit) return 'log-crit';
  if (event.type === 'hot_tick' || (event.heal && event.heal > 0)) return 'log-heal';
  if (
    event.type === 'turn_skipped' ||
    event.type === 'seal_blocked' ||
    (event.statusType && CC_STATUSES.has(event.statusType))
  ) {
    return 'log-cc';
  }
  if (event.type === 'dot_tick') return 'log-dot';
  if (SKILL_EVENT_TYPES.has(event.type)) return 'log-skill';
  return 'log-system';
}

function getEventDelayMs(event: BattleEvent, speedMultiplier: 1 | 2): number {
  const isFast = speedMultiplier === 2;
  switch (event.type) {
    case 'battle_start':
      return isFast ? 140 : 300;
    case 'turn_start':
      return isFast ? 55 : 120;
    case 'status_applied':
    case 'chakra_shortage':
    case 'seal_blocked':
      return isFast ? 60 : 120;
    case 'dot_tick':
    case 'hot_tick':
      return isFast ? 140 : 300;
    case 'battle_end':
      return isFast ? 180 : 380;
    default:
      return isFast ? 240 : 520;
  }
}

function isOffensiveActionEvent(event: BattleEvent): boolean {
  if (!event.actorSide || !event.targetSide) return false;
  if (event.actorSide === event.targetSide) return false;
  if (
    event.type === 'status_applied' ||
    event.type === 'dot_tick' ||
    event.type === 'hot_tick' ||
    event.type === 'battle_end'
  ) {
    return false;
  }
  return event.type === 'normal_attack' || SKILL_EVENT_TYPES.has(event.type);
}

function renderBarLabel(hp: number, maxHp: number, shield: number): string {
  const base = `${hp}/${maxHp}`;
  if (shield > 0) {
    return `${base} <span class="shield-badge">🛡${shield}</span>`;
  }
  return base;
}

function buildResultSkillsLine(
  label: string,
  skills: readonly SkillDefinition[],
  assets: AssetAvailability,
): string {
  if (skills.length === 0) {
    return `<div class="result-skill-row"><span class="result-skill-owner">${escapeHtml(label)}：</span><span class="result-skill-empty">僅普通攻擊</span></div>`;
  }
  const chips = skills
    .map((skill) => {
      const elColor = sanitizeColor(ELEMENT_META[skill.element]?.color, '#94a3b8');
      const iconHtml = assets.skillIcons
        ? getSkillIconHtml(skill, assets, 'skill-icon-xs')
        : escapeHtml(skill.iconEmoji);
      return `<span class="result-skill-chip" style="border-color:${elColor}66;">${iconHtml}<span>${escapeHtml(skill.name)}</span></span>`;
    })
    .join('');
  return `<div class="result-skill-row"><span class="result-skill-owner">${escapeHtml(label)}：</span>${chips}</div>`;
}

export function mountBattleView(
  container: HTMLElement,
  options: BattleViewOptions,
): BattleViewController {
  const {
    result,
    playerProfile,
    enemyProfile,
    playerSkills,
    enemySkills,
    assets,
    onRematch,
    onEditLoadout,
    onSwitchEnemy,
    allEnemies,
  } = options;

  const hasBg = assets.battleBackground;
  const bgClass = hasBg ? ' has-bg-image' : '';
  const bgStyle = hasBg
    ? ` style="background-image:url('${ASSET_PATHS.battleBackground}');"`
    : '';

  const enemyAccent = sanitizeColor(enemyProfile.accentColor, '#ef4444');
  const playerAvatarHtml = getFighterVisualHtml(
    'player',
    playerProfile.name,
    assets,
    undefined,
    'avatar',
  );
  const enemyAvatarHtml = getFighterVisualHtml(
    'enemy',
    enemyProfile.name,
    assets,
    enemyAccent,
    'avatar',
  );
  const playerStageHtml = getFighterVisualHtml(
    'player',
    playerProfile.name,
    assets,
    undefined,
    'stage',
  );
  const enemyStageHtml = getFighterVisualHtml(
    'enemy',
    enemyProfile.name,
    assets,
    enemyAccent,
    'stage',
  );
  const skillLookup = new Map<string, SkillDefinition>();
  for (const skill of [...playerSkills, ...enemySkills]) {
    skillLookup.set(skill.id, skill);
  }

  const winnerClass =
    result.winner === 'player'
      ? 'result-victory'
      : result.winner === 'enemy'
        ? 'result-defeat'
        : 'result-draw';
  const winnerBanner =
    result.winner === 'player'
      ? '🏆 勝利！'
      : result.winner === 'enemy'
        ? '💀 戰敗'
        : '🤝 平手';
  const endReasonText =
    result.endReason === 'ko'
      ? '擊倒對手'
      : '60 回合超時，以剩餘 HP% 判定勝負';

  const enemySwitcherButtons = allEnemies
    .map((enemy) => {
      const isCurrent = enemy.id === enemyProfile.id;
      const accent = sanitizeColor(enemy.accentColor, '#94a3b8');
      return `<button type="button" class="ctrl-btn result-enemy-btn${isCurrent ? ' is-active' : ''}" data-enemy-id="${escapeHtml(enemy.id)}" style="--enemy-accent:${accent};">[${escapeHtml(enemy.difficultyLabel)}] ${escapeHtml(enemy.name)}</button>`;
    })
    .join('');

  container.innerHTML = `
    <div class="battle-screen">
      <header class="battle-hud" aria-label="戰鬥狀態列">
        <div class="hud-fighter hud-player">
          <div class="hud-avatar" data-role="player-avatar">${playerAvatarHtml}</div>
          <div class="hud-bars-col">
            <div class="hud-name-row">
              <span class="hud-name">${escapeHtml(playerProfile.name)}</span>
              <span class="hud-speed-tag" data-role="player-speed" title="ATB 行動間隔（數值越低出手越快）">速 ${result.initialPlayer.effectiveSpeed.toFixed(2)}</span>
            </div>
            <div class="hp-bar-track hp-track-player" role="progressbar" aria-label="玩家生命值" aria-valuemin="0" aria-valuemax="${result.initialPlayer.maxHp}" aria-valuenow="${result.initialPlayer.hp}" data-role="player-hp-track">
              <div class="hp-bar-lag" data-role="player-hp-lag" style="width:100%;"></div>
              <div class="hp-bar-fill hp-fill-player" data-role="player-hp-fill" style="width:100%;"></div>
              <div class="shield-bar-overlay" data-role="player-shield-fill" style="width:0%;"></div>
              <span class="bar-label" data-role="player-hp-label">${renderBarLabel(result.initialPlayer.hp, result.initialPlayer.maxHp, result.initialPlayer.shield)}</span>
            </div>
            <div class="cp-bar-track cp-track-player" role="progressbar" aria-label="玩家查克拉" aria-valuemin="0" aria-valuemax="${result.initialPlayer.maxChakra}" aria-valuenow="${result.initialPlayer.chakra}" data-role="player-cp-track">
              <div class="cp-bar-fill" data-role="player-cp-fill" style="width:100%;"></div>
              <span class="bar-label" data-role="player-cp-label">${result.initialPlayer.chakra}/${result.initialPlayer.maxChakra} CP</span>
            </div>
            <div class="status-row" data-role="player-statuses" aria-label="玩家狀態"></div>
          </div>
        </div>

        <div class="hud-vs-center">
          <div class="vs-emblem">VS</div>
          <div class="turn-badge" data-role="turn-badge">開場</div>
        </div>

        <div class="hud-fighter hud-enemy">
          <div class="hud-bars-col">
            <div class="hud-name-row">
              <span class="hud-speed-tag" data-role="enemy-speed" title="ATB 行動間隔（數值越低出手越快）">速 ${result.initialEnemy.effectiveSpeed.toFixed(2)}</span>
              <span class="hud-name">${escapeHtml(enemyProfile.name)}</span>
            </div>
            <div class="hp-bar-track hp-track-enemy" role="progressbar" aria-label="敵方生命值" aria-valuemin="0" aria-valuemax="${result.initialEnemy.maxHp}" aria-valuenow="${result.initialEnemy.hp}" data-role="enemy-hp-track">
              <div class="hp-bar-lag" data-role="enemy-hp-lag" style="width:100%;"></div>
              <div class="hp-bar-fill hp-fill-enemy" data-role="enemy-hp-fill" style="width:100%;"></div>
              <div class="shield-bar-overlay" data-role="enemy-shield-fill" style="width:0%;"></div>
              <span class="bar-label" data-role="enemy-hp-label">${renderBarLabel(result.initialEnemy.hp, result.initialEnemy.maxHp, result.initialEnemy.shield)}</span>
            </div>
            <div class="cp-bar-track cp-track-enemy" role="progressbar" aria-label="敵方查克拉" aria-valuemin="0" aria-valuemax="${result.initialEnemy.maxChakra}" aria-valuenow="${result.initialEnemy.chakra}" data-role="enemy-cp-track">
              <div class="cp-bar-fill" data-role="enemy-cp-fill" style="width:100%;"></div>
              <span class="bar-label" data-role="enemy-cp-label">${result.initialEnemy.chakra}/${result.initialEnemy.maxChakra} CP</span>
            </div>
            <div class="status-row" data-role="enemy-statuses" aria-label="敵方狀態"></div>
          </div>
          <div class="hud-avatar" data-role="enemy-avatar" style="--enemy-accent:${enemyAccent};">${enemyAvatarHtml}</div>
        </div>
      </header>

      <section class="timeline-strip" aria-label="速度時間軸">
        <span class="timeline-label">出招次序</span>
        <div class="timeline-chips" data-role="timeline-chips">${renderTimelineChips(result.initialTimeline)}</div>
      </section>

      <main class="battle-stage${bgClass}"${bgStyle} data-role="battle-stage">
        <div class="stage-arena">
          <div class="stage-fighter stage-player" data-role="stage-player">
            <div class="aura-flash-layer" data-role="player-aura"></div>
            <div class="fighter-figure">${playerStageHtml}</div>
            <div class="fighter-nameplate">
              <span>${escapeHtml(playerProfile.name)}</span>
            </div>
            <div class="floating-numbers-layer" data-role="player-floats"></div>
          </div>

          <div class="stage-fighter stage-enemy" data-role="stage-enemy" style="--enemy-accent:${enemyAccent};">
            <div class="aura-flash-layer" data-role="enemy-aura"></div>
            <div class="fighter-figure">${enemyStageHtml}</div>
            <div class="fighter-nameplate">
              <span>${escapeHtml(enemyProfile.name)}</span>
            </div>
            <div class="floating-numbers-layer" data-role="enemy-floats"></div>
          </div>
        </div>

        <div class="skill-cutin" data-role="skill-cutin" aria-live="polite"></div>
      </main>

      <section class="battle-controls" aria-label="戰鬥控制">
        <div class="ctrl-group">
          <button type="button" class="ctrl-btn is-active" data-action="speed-1x">1x</button>
          <button type="button" class="ctrl-btn" data-action="speed-2x">2x</button>
          <button type="button" class="ctrl-btn ctrl-btn-primary" data-action="skip">⏭ 跳過</button>
        </div>
        <div class="ctrl-group">
          <button type="button" class="ctrl-btn is-hidden" data-action="show-result" hidden style="display:none;">📊 查看結算</button>
          <button type="button" class="ctrl-btn" data-action="edit-loadout">🔧 返回改配</button>
        </div>
      </section>

      <section class="battle-log-panel" aria-label="戰鬥日誌">
        <div class="battle-log-header">
          <span>戰鬥日誌</span>
          <span class="battle-log-meta" data-role="log-count">0 / ${result.events.length} · Seed #${result.seed}</span>
        </div>
        <div class="battle-log-list" data-role="log-list" role="log" aria-live="polite"></div>
      </section>

      <div class="result-overlay is-hidden" data-role="result-overlay" role="dialog" aria-modal="true" aria-label="戰鬥結算">
        <div class="result-card">
          <div class="result-header ${winnerClass}">
            <div class="result-banner">${winnerBanner}</div>
            <div class="result-subtitle">第 ${result.totalTurns} 回合 · ${endReasonText}</div>
          </div>

          <div class="result-stats-grid">
            <div class="result-stat-box is-highlight">
              <span class="stat-label">總造成傷害</span>
              <strong class="stat-value">${result.playerStats.damageDealt}</strong>
            </div>
            <div class="result-stat-box is-highlight">
              <span class="stat-label">總承受傷害</span>
              <strong class="stat-value">${result.playerStats.damageTaken}</strong>
            </div>
            <div class="result-stat-box">
              <span class="stat-label">剩餘血量 %</span>
              <strong class="stat-value">${result.finalPlayer.hpPercent.toFixed(1)}% vs ${result.finalEnemy.hpPercent.toFixed(1)}%</strong>
            </div>
            <div class="result-stat-box">
              <span class="stat-label">暴擊次數</span>
              <strong class="stat-value">${result.playerStats.critsLanded}</strong>
            </div>
            <div class="result-stat-box">
              <span class="stat-label">閃避 / 格擋</span>
              <strong class="stat-value">${result.playerStats.dodges} / ${result.playerStats.blocks}</strong>
            </div>
            <div class="result-stat-box">
              <span class="stat-label">總回復</span>
              <strong class="stat-value">${result.playerStats.healingDone}</strong>
            </div>
            <div class="result-stat-box">
              <span class="stat-label">護盾吸收</span>
              <strong class="stat-value">${result.playerStats.shieldAbsorbed}</strong>
            </div>
            <div class="result-stat-box">
              <span class="stat-label">技能觸發 / 普攻</span>
              <strong class="stat-value">${result.playerStats.skillsTriggered} / ${result.playerStats.normalAttacks}</strong>
            </div>
          </div>

          <div class="result-skills-summary">
            ${buildResultSkillsLine('我方', playerSkills, assets)}
            ${buildResultSkillsLine(enemyProfile.name, enemySkills, assets)}
          </div>

          <div class="result-actions">
            <button type="button" class="ctrl-btn ctrl-btn-primary" data-action="rematch">⚔️ 再打一次</button>
            <button type="button" class="ctrl-btn" data-action="result-edit-loadout">🔧 返回改配</button>
            <button type="button" class="ctrl-btn" data-action="close-result">📜 檢視戰鬥日誌</button>
          </div>

          <div class="result-enemy-switcher">
            <span class="switcher-label">切換對手再戰：</span>
            <div class="switcher-buttons">${enemySwitcherButtons}</div>
          </div>
        </div>
      </div>
    </div>
  `;

  const q = <T extends HTMLElement>(role: string): T => {
    const el = container.querySelector<T>(`[data-role="${role}"]`);
    if (!el) {
      throw new Error(`Missing battle view element: ${role}`);
    }
    return el;
  };

  const turnBadgeEl = q<HTMLElement>('turn-badge');
  const timelineChipsEl = q<HTMLElement>('timeline-chips');
  const battleStageEl = q<HTMLElement>('battle-stage');
  const skillCutinEl = q<HTMLElement>('skill-cutin');
  const logListEl = q<HTMLElement>('log-list');
  const logCountEl = q<HTMLElement>('log-count');
  const resultOverlayEl = q<HTMLElement>('result-overlay');

  const speed1Btn = container.querySelector<HTMLButtonElement>('[data-action="speed-1x"]');
  const speed2Btn = container.querySelector<HTMLButtonElement>('[data-action="speed-2x"]');
  const skipBtn = container.querySelector<HTMLButtonElement>('[data-action="skip"]');
  const showResultBtn = container.querySelector<HTMLButtonElement>('[data-action="show-result"]');
  const editLoadoutBtn = container.querySelector<HTMLButtonElement>('[data-action="edit-loadout"]');
  const rematchBtn = container.querySelector<HTMLButtonElement>('[data-action="rematch"]');
  const resultEditBtn = container.querySelector<HTMLButtonElement>('[data-action="result-edit-loadout"]');
  const closeResultBtn = container.querySelector<HTMLButtonElement>('[data-action="close-result"]');

  const sideRefs = {
    player: {
      speedEl: q<HTMLElement>('player-speed'),
      hpTrackEl: q<HTMLElement>('player-hp-track'),
      hpLagEl: q<HTMLElement>('player-hp-lag'),
      hpFillEl: q<HTMLElement>('player-hp-fill'),
      shieldFillEl: q<HTMLElement>('player-shield-fill'),
      hpLabelEl: q<HTMLElement>('player-hp-label'),
      cpTrackEl: q<HTMLElement>('player-cp-track'),
      cpFillEl: q<HTMLElement>('player-cp-fill'),
      cpLabelEl: q<HTMLElement>('player-cp-label'),
      statusesEl: q<HTMLElement>('player-statuses'),
      stageEl: q<HTMLElement>('stage-player'),
      floatsEl: q<HTMLElement>('player-floats'),
      auraEl: q<HTMLElement>('player-aura'),
      lastHp: result.initialPlayer.hp,
    },
    enemy: {
      speedEl: q<HTMLElement>('enemy-speed'),
      hpTrackEl: q<HTMLElement>('enemy-hp-track'),
      hpLagEl: q<HTMLElement>('enemy-hp-lag'),
      hpFillEl: q<HTMLElement>('enemy-hp-fill'),
      shieldFillEl: q<HTMLElement>('enemy-shield-fill'),
      hpLabelEl: q<HTMLElement>('enemy-hp-label'),
      cpTrackEl: q<HTMLElement>('enemy-cp-track'),
      cpFillEl: q<HTMLElement>('enemy-cp-fill'),
      cpLabelEl: q<HTMLElement>('enemy-cp-label'),
      statusesEl: q<HTMLElement>('enemy-statuses'),
      stageEl: q<HTMLElement>('stage-enemy'),
      floatsEl: q<HTMLElement>('enemy-floats'),
      auraEl: q<HTMLElement>('enemy-aura'),
      lastHp: result.initialEnemy.hp,
    },
  };

  let destroyed = false;
  let finished = false;
  let speedMultiplier: 1 | 2 = 1;
  let eventIndex = 0;
  let playbackTimer: number | null = null;
  let cutinTimer: number | null = null;
  let overlayTimer: number | null = null;
  const activeTimers = new Set<number>();
  const animTimers = new Map<string, number>();

  const scheduleManagedTimer = (fn: () => void, ms: number): number => {
    const id = window.setTimeout(() => {
      activeTimers.delete(id);
      if (!destroyed) {
        fn();
      }
    }, ms);
    activeTimers.add(id);
    return id;
  };

  const clearPlaybackTimer = (): void => {
    if (playbackTimer !== null) {
      window.clearTimeout(playbackTimer);
      playbackTimer = null;
    }
  };

  const clearCutinTimer = (): void => {
    if (cutinTimer !== null) {
      window.clearTimeout(cutinTimer);
      cutinTimer = null;
    }
  };

  const triggerAnim = (
    key: string,
    el: HTMLElement,
    className: string,
    durationMs: number,
  ): void => {
    const prevTimer = animTimers.get(key);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      activeTimers.delete(prevTimer);
    }
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);

    const timerId = window.setTimeout(() => {
      activeTimers.delete(timerId);
      animTimers.delete(key);
      if (!destroyed) {
        el.classList.remove(className);
      }
    }, durationMs);
    activeTimers.add(timerId);
    animTimers.set(key, timerId);
  };

  const spawnFloat = (
    side: 'player' | 'enemy',
    text: string,
    variantClass: string,
    offsetIndex = 0,
  ): void => {
    const layer = sideRefs[side].floatsEl;
    const node = document.createElement('div');
    node.className = `float-num ${variantClass}`;
    node.textContent = text;
    if (offsetIndex > 0) {
      node.style.marginTop = `${offsetIndex * -26}px`;
      node.style.marginLeft = `${offsetIndex % 2 === 1 ? 18 : -18}px`;
    }
    layer.appendChild(node);
    scheduleManagedTimer(() => {
      node.remove();
    }, 980);
  };

  const showCutin = (
    text: string,
    elementColor?: string,
    isCrit = false,
    skill?: SkillDefinition,
  ): void => {
    clearCutinTimer();
    skillCutinEl.classList.remove('is-visible');
    void skillCutinEl.offsetWidth;
    if (skill && assets.skillIcons) {
      const iconHtml = getSkillIconHtml(skill, assets, 'skill-icon-xs');
      skillCutinEl.innerHTML = `${iconHtml}<span class="skill-cutin-text">${escapeHtml(text)}</span>`;
    } else {
      skillCutinEl.textContent = text;
    }
    if (isCrit) {
      skillCutinEl.style.borderColor = '#facc15';
      skillCutinEl.style.boxShadow = '0 0 24px rgba(250, 204, 21, 0.55)';
    } else if (elementColor) {
      const safe = sanitizeColor(elementColor, '#38bdf8');
      skillCutinEl.style.borderColor = safe;
      skillCutinEl.style.boxShadow = `0 0 20px ${safe}88`;
    } else {
      skillCutinEl.style.borderColor = '';
      skillCutinEl.style.boxShadow = '';
    }
    skillCutinEl.classList.add('is-visible');

    cutinTimer = window.setTimeout(() => {
      cutinTimer = null;
      if (!destroyed) {
        skillCutinEl.classList.remove('is-visible');
      }
    }, speedMultiplier === 2 ? 320 : 540);
  };

  const updateSnapshotSide = (
    side: 'player' | 'enemy',
    snapshot: CombatantSnapshot,
    snapImmediately: boolean,
  ): void => {
    const ref = sideRefs[side];
    const hpPct =
      snapshot.maxHp > 0 ? clampPercent((snapshot.hp / snapshot.maxHp) * 100) : 0;
    const shieldPct =
      snapshot.maxHp > 0
        ? clampPercent((snapshot.shield / snapshot.maxHp) * 100)
        : 0;
    const cpPct =
      snapshot.maxChakra > 0
        ? clampPercent((snapshot.chakra / snapshot.maxChakra) * 100)
        : 0;

    ref.speedEl.textContent = `速 ${snapshot.effectiveSpeed.toFixed(2)}`;
    ref.hpTrackEl.setAttribute('aria-valuenow', String(snapshot.hp));
    ref.cpTrackEl.setAttribute('aria-valuenow', String(snapshot.chakra));

    if (snapImmediately || snapshot.hp >= ref.lastHp) {
      ref.hpLagEl.style.transition = 'none';
      ref.hpLagEl.style.width = `${hpPct}%`;
      if (snapImmediately) {
        ref.hpFillEl.style.transition = 'none';
        ref.hpFillEl.style.width = `${hpPct}%`;
        void ref.hpFillEl.offsetWidth;
        ref.hpFillEl.style.transition = '';
      } else {
        ref.hpFillEl.style.width = `${hpPct}%`;
      }
      void ref.hpLagEl.offsetWidth;
      ref.hpLagEl.style.transition = '';
    } else {
      ref.hpFillEl.style.width = `${hpPct}%`;
      ref.hpLagEl.style.width = `${hpPct}%`;
    }
    ref.lastHp = snapshot.hp;

    ref.shieldFillEl.style.width = `${shieldPct}%`;
    ref.hpLabelEl.innerHTML = renderBarLabel(
      snapshot.hp,
      snapshot.maxHp,
      snapshot.shield,
    );

    ref.cpFillEl.style.width = `${cpPct}%`;
    ref.cpLabelEl.textContent = `${snapshot.chakra}/${snapshot.maxChakra} CP`;
    ref.statusesEl.innerHTML = renderStatusPills(snapshot.statuses);
    ref.stageEl.classList.toggle('is-ko', snapshot.hp <= 0);
  };

  const applyHudFromState = (
    turn: number,
    playerSnap: CombatantSnapshot,
    enemySnap: CombatantSnapshot,
    timeline: readonly TimelineEntry[],
    snapImmediately: boolean,
  ): void => {
    turnBadgeEl.textContent = formatTurnLabel(turn);
    updateSnapshotSide('player', playerSnap, snapImmediately);
    updateSnapshotSide('enemy', enemySnap, snapImmediately);
    timelineChipsEl.innerHTML = renderTimelineChips(timeline);
  };

  const appendLogEntry = (event: BattleEvent): void => {
    if (!event.log || event.log.trim().length === 0) {
      return;
    }
    const row = document.createElement('div');
    row.className = `log-entry ${getLogCategoryClass(event)}`;
    row.textContent = event.log;
    logListEl.appendChild(row);
  };

  const scrollLogToBottom = (smooth: boolean): void => {
    if (smooth && typeof logListEl.scrollTo === 'function') {
      logListEl.scrollTo({ top: logListEl.scrollHeight, behavior: 'smooth' });
    } else {
      logListEl.scrollTop = logListEl.scrollHeight;
    }
  };

  const updateLogCount = (shown: number): void => {
    logCountEl.textContent = `${shown} / ${result.events.length} · Seed #${result.seed}`;
  };

  const revealResultOverlay = (): void => {
    if (destroyed) return;
    finished = true;
    clearPlaybackTimer();
    if (skipBtn) {
      skipBtn.disabled = true;
    }
    if (showResultBtn) {
      showResultBtn.hidden = false;
      showResultBtn.style.display = '';
      showResultBtn.classList.remove('is-hidden');
    }
    resultOverlayEl.classList.remove('is-hidden');
  };

  const playEventVisuals = (event: BattleEvent): void => {
    const actorSide = event.actorSide;
    const targetSide = event.targetSide;
    const isSkillEvent = SKILL_EVENT_TYPES.has(event.type);
    const isAttack = isOffensiveActionEvent(event);

    // Cut-in banner for skill activations and crits
    if (isSkillEvent && event.skillName) {
      const elMeta = event.element ? ELEMENT_META[event.element] : undefined;
      const elLabel = elMeta ? `[${elMeta.label}] ` : '';
      const prefix = event.isCrit ? '💥 暴擊！ ' : '';
      const skillDef = event.skillId ? skillLookup.get(event.skillId) : undefined;
      showCutin(
        `${prefix}${elLabel}${event.skillName}！`,
        elMeta?.color,
        Boolean(event.isCrit),
        skillDef,
      );
    } else if (event.type === 'normal_attack' && event.isCrit) {
      showCutin('💥 暴擊！', '#facc15', true);
    }

    // Lunge animation for attacks / offensive skills / counters
    if (isAttack && actorSide) {
      const actorStage = sideRefs[actorSide].stageEl;
      if (actorSide === 'player') {
        triggerAnim('player-action', actorStage, 'anim-lunge-right', 420);
      } else {
        triggerAnim('enemy-action', actorStage, 'anim-lunge-left', 420);
      }
    }

    // Reactions & floating numbers
    if (targetSide && event.isDodge) {
      triggerAnim(`${targetSide}-react`, sideRefs[targetSide].stageEl, 'anim-dodge-hop', 420);
      spawnFloat(targetSide, '閃避!', 'float-dodge', 0);
    } else if (event.type === 'dot_tick' && actorSide) {
      if ((event.damage ?? 0) > 0) {
        triggerAnim(`${actorSide}-react`, sideRefs[actorSide].stageEl, 'anim-hit-recoil', 360);
        spawnFloat(actorSide, `-${event.damage} 持續`, 'float-dot', 0);
      }
      if (event.shieldAbsorbed && event.shieldAbsorbed > 0) {
        spawnFloat(
          actorSide,
          `🛡-${event.shieldAbsorbed}`,
          'float-shield',
          (event.damage ?? 0) > 0 ? 1 : 0,
        );
      }
    } else if (
      targetSide &&
      ((event.damage ?? 0) > 0 || (event.shieldAbsorbed ?? 0) > 0)
    ) {
      let floatOffset = 0;
      const damage = event.damage ?? 0;
      const absorbed = event.shieldAbsorbed ?? 0;
      const totalHit = damage + absorbed;

      if (event.isBlock) {
        triggerAnim(
          `${targetSide}-react`,
          sideRefs[targetSide].stageEl,
          'anim-block-guard',
          420,
        );
        spawnFloat(targetSide, `-${totalHit} 格擋`, 'float-block', floatOffset++);
      } else if (event.isCrit) {
        triggerAnim(
          `${targetSide}-react`,
          sideRefs[targetSide].stageEl,
          'anim-hit-recoil',
          440,
        );
        triggerAnim('stage-shake', battleStageEl, 'anim-stage-shake', 420);
        spawnFloat(
          targetSide,
          damage > 0 ? `-${damage} 暴擊!` : '暴擊!',
          'float-crit',
          floatOffset++,
        );
      } else {
        triggerAnim(
          `${targetSide}-react`,
          sideRefs[targetSide].stageEl,
          'anim-hit-recoil',
          380,
        );
        if (damage > 0) {
          spawnFloat(targetSide, `-${damage}`, 'float-damage', floatOffset++);
        }
      }

      if (absorbed > 0) {
        spawnFloat(targetSide, `🛡-${absorbed}`, 'float-shield', floatOffset);
      }
    }

    // Heal & Shield gain pulses
    if (actorSide && event.heal && event.heal > 0) {
      triggerAnim(`${actorSide}-aura`, sideRefs[actorSide].stageEl, 'anim-buff-pulse', 480);
      spawnFloat(actorSide, `+${event.heal} 回復`, 'float-heal', 0);
    }

    if (actorSide && event.shieldGained && event.shieldGained > 0) {
      triggerAnim(`${actorSide}-aura`, sideRefs[actorSide].stageEl, 'anim-buff-pulse', 480);
      spawnFloat(
        actorSide,
        `+${event.shieldGained} 護盾`,
        'float-shield',
        event.heal && event.heal > 0 ? 1 : 0,
      );
    }

    // Buff aura on non-damaging support skills without direct heal/shield
    if (
      actorSide &&
      isSkillEvent &&
      !isAttack &&
      !(event.heal && event.heal > 0) &&
      !(event.shieldGained && event.shieldGained > 0)
    ) {
      triggerAnim(`${actorSide}-aura`, sideRefs[actorSide].stageEl, 'anim-buff-pulse', 480);
    }

    // Crowd control skip float
    if (event.type === 'turn_skipped' && actorSide) {
      spawnFloat(actorSide, '無法行動!', 'float-status', 0);
    }
  };

  const stepNextEvent = (): void => {
    if (destroyed || finished) return;

    if (eventIndex >= result.events.length) {
      applyHudFromState(
        result.totalTurns,
        result.finalPlayer,
        result.finalEnemy,
        [],
        false,
      );
      overlayTimer = window.setTimeout(() => {
        overlayTimer = null;
        revealResultOverlay();
      }, speedMultiplier === 2 ? 200 : 420);
      return;
    }

    const event = result.events[eventIndex++];
    applyHudFromState(
      event.turn,
      event.playerSnapshot,
      event.enemySnapshot,
      event.upcomingTimeline,
      false,
    );
    playEventVisuals(event);
    appendLogEntry(event);
    updateLogCount(eventIndex);
    scrollLogToBottom(speedMultiplier === 1 && event.type !== 'turn_start' && event.type !== 'status_applied');

    if (event.type === 'battle_end' || eventIndex >= result.events.length) {
      finished = true;
      if (skipBtn) {
        skipBtn.disabled = true;
      }
      overlayTimer = window.setTimeout(() => {
        overlayTimer = null;
        revealResultOverlay();
      }, getEventDelayMs(event, speedMultiplier));
      return;
    }

    const delay = getEventDelayMs(event, speedMultiplier);
    playbackTimer = window.setTimeout(() => {
      playbackTimer = null;
      stepNextEvent();
    }, delay);
  };

  const skipToEnd = (): void => {
    if (destroyed) return;
    clearPlaybackTimer();
    clearCutinTimer();
    if (overlayTimer !== null) {
      window.clearTimeout(overlayTimer);
      overlayTimer = null;
    }
    skillCutinEl.classList.remove('is-visible');

    const fragment = document.createDocumentFragment();
    while (eventIndex < result.events.length) {
      const event = result.events[eventIndex++];
      if (event.log && event.log.trim().length > 0) {
        const row = document.createElement('div');
        row.className = `log-entry ${getLogCategoryClass(event)}`;
        row.textContent = event.log;
        fragment.appendChild(row);
      }
    }
    logListEl.appendChild(fragment);
    updateLogCount(result.events.length);
    scrollLogToBottom(false);

    applyHudFromState(
      result.totalTurns,
      result.finalPlayer,
      result.finalEnemy,
      [],
      true,
    );
    revealResultOverlay();
  };

  const setSpeed = (nextSpeed: 1 | 2): void => {
    speedMultiplier = nextSpeed;
    speed1Btn?.classList.toggle('is-active', nextSpeed === 1);
    speed2Btn?.classList.toggle('is-active', nextSpeed === 2);
  };

  // Wire controls
  const onSpeed1 = () => setSpeed(1);
  const onSpeed2 = () => setSpeed(2);
  const onSkip = () => skipToEnd();
  const onShowResult = () => resultOverlayEl.classList.remove('is-hidden');
  const onCloseResult = () => resultOverlayEl.classList.add('is-hidden');
  const onEdit = () => onEditLoadout();
  const onRematchClick = () => onRematch();
  const onOverlayBackdropClick = (ev: MouseEvent) => {
    if (ev.target === resultOverlayEl) {
      resultOverlayEl.classList.add('is-hidden');
    }
  };
  const onEnemySwitchClick = (ev: Event) => {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>(
      '[data-enemy-id]',
    );
    const enemyId = target?.dataset.enemyId;
    if (enemyId) {
      onSwitchEnemy(enemyId);
    }
  };

  speed1Btn?.addEventListener('click', onSpeed1);
  speed2Btn?.addEventListener('click', onSpeed2);
  skipBtn?.addEventListener('click', onSkip);
  showResultBtn?.addEventListener('click', onShowResult);
  closeResultBtn?.addEventListener('click', onCloseResult);
  editLoadoutBtn?.addEventListener('click', onEdit);
  resultEditBtn?.addEventListener('click', onEdit);
  rematchBtn?.addEventListener('click', onRematchClick);
  resultOverlayEl.addEventListener('click', onOverlayBackdropClick);

  const switcherEl = container.querySelector<HTMLElement>('.result-enemy-switcher');
  switcherEl?.addEventListener('click', onEnemySwitchClick);

  // Initialize HUD state cleanly and start playback
  applyHudFromState(
    0,
    result.initialPlayer,
    result.initialEnemy,
    result.initialTimeline,
    true,
  );
  updateLogCount(0);

  if (result.events.length === 0) {
    skipToEnd();
  } else {
    playbackTimer = window.setTimeout(() => {
      playbackTimer = null;
      stepNextEvent();
    }, 180);
  }

  return {
    destroy: () => {
      destroyed = true;
      clearPlaybackTimer();
      clearCutinTimer();
      if (overlayTimer !== null) {
        window.clearTimeout(overlayTimer);
        overlayTimer = null;
      }
      for (const timerId of activeTimers) {
        window.clearTimeout(timerId);
      }
      activeTimers.clear();
      animTimers.clear();

      speed1Btn?.removeEventListener('click', onSpeed1);
      speed2Btn?.removeEventListener('click', onSpeed2);
      skipBtn?.removeEventListener('click', onSkip);
      showResultBtn?.removeEventListener('click', onShowResult);
      closeResultBtn?.removeEventListener('click', onCloseResult);
      editLoadoutBtn?.removeEventListener('click', onEdit);
      resultEditBtn?.removeEventListener('click', onEdit);
      rematchBtn?.removeEventListener('click', onRematchClick);
      resultOverlayEl.removeEventListener('click', onOverlayBackdropClick);
      switcherEl?.removeEventListener('click', onEnemySwitchClick);
      container.innerHTML = '';
    },
  };
}
