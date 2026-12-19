import type {
  ActiveStatus,
  BattleEvent,
  BattleEventType,
  BattleOptions,
  BattleParticipantInput,
  BattleResult,
  BattleStats,
  CombatantSide,
  CombatantSnapshot,
  FighterProfile,
  SkillDefinition,
  StatusApplication,
  StatusEffectType,
  TimelineEntry,
  TriggerTiming,
} from '../types/battle';
import {
  BASE_CRIT_MULTIPLIER,
  BLOCK_DAMAGE_REDUCTION,
  DEFAULT_LOW_HP_THRESHOLD,
  MAX_BATTLE_TURNS,
  MAX_BLOCK_RATE,
  MAX_DODGE_RATE,
  MAX_EFFECTIVE_SPEED,
  MIN_ATTACK_DAMAGE,
  MIN_EFFECTIVE_SPEED,
  STATUS_META,
  UPCOMING_TIMELINE_LENGTH,
} from './constants';
import { createSeededRng, generateBattleSeed } from './rng';

const TIME_EPSILON = 1e-6;
const RATIO_EPSILON = 1e-9;

interface InternalStatus extends ActiveStatus {
  /**
   * True when applied to the current turn's actor during/after main attack resolution,
   * preventing premature expiration at Step 9 of that exact same turn.
   */
  skipTurnEndTick: boolean;
}

interface InternalCooldown {
  remaining: number;
  skipTurnEndTick: boolean;
}

interface CombatantRuntime {
  side: CombatantSide;
  profile: FighterProfile;
  skills: SkillDefinition[];
  hp: number;
  chakra: number;
  shield: number;
  effectiveSpeed: number;
  nextActionTime: number;
  statuses: InternalStatus[];
  cooldowns: Map<string, InternalCooldown>;
  skillUses: Map<string, number>;
  stats: BattleStats;
}

function roundTime(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function roundDisplayTime(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function createEmptyStats(): BattleStats {
  return {
    damageDealt: 0,
    damageTaken: 0,
    healingDone: 0,
    shieldAbsorbed: 0,
    critsLanded: 0,
    dodges: 0,
    blocks: 0,
    skillsTriggered: 0,
    normalAttacks: 0,
    turnsTaken: 0,
    turnsSkipped: 0,
  };
}

function cloneStats(stats: BattleStats): BattleStats {
  return { ...stats };
}

function getStatusMagnitudeSum(
  combatant: CombatantRuntime,
  type: StatusEffectType,
): number {
  let total = 0;
  for (const status of combatant.statuses) {
    if (status.type === type && status.remainingTurns > 0) {
      total += status.magnitude;
    }
  }
  return total;
}

function hasStatus(
  combatant: CombatantRuntime,
  type: StatusEffectType,
): boolean {
  return combatant.statuses.some(
    (status) => status.type === type && status.remainingTurns > 0,
  );
}

function isCrowdControlled(combatant: CombatantRuntime): boolean {
  return hasStatus(combatant, 'stun') || hasStatus(combatant, 'freeze');
}

function isSealed(combatant: CombatantRuntime): boolean {
  return hasStatus(combatant, 'seal');
}

function calculateEffectiveSpeed(
  baseSpeed: number,
  statuses: readonly ActiveStatus[],
): number {
  let hastePct = 0;
  let slowPct = 0;
  for (const status of statuses) {
    if (status.remainingTurns <= 0) continue;
    if (status.type === 'haste') hastePct += Math.max(0, status.magnitude);
    if (status.type === 'slow') slowPct += Math.max(0, status.magnitude);
  }

  const raw = (baseSpeed * (1 + slowPct / 100)) / (1 + hastePct / 100);
  return roundTime(clamp(raw, MIN_EFFECTIVE_SPEED, MAX_EFFECTIVE_SPEED));
}

function refreshCombatantSpeed(
  combatant: CombatantRuntime,
  currentTime: number,
): void {
  const previousSpeed = combatant.effectiveSpeed;
  const nextSpeed = calculateEffectiveSpeed(
    combatant.profile.speed,
    combatant.statuses,
  );
  if (Math.abs(nextSpeed - previousSpeed) <= TIME_EPSILON) {
    combatant.effectiveSpeed = nextSpeed;
    return;
  }

  const remainingWait = Math.max(0, combatant.nextActionTime - currentTime);
  const scaledWait =
    previousSpeed > 0 ? remainingWait * (nextSpeed / previousSpeed) : nextSpeed;
  combatant.effectiveSpeed = nextSpeed;
  combatant.nextActionTime = roundTime(currentTime + scaledWait);
}

/**
 * Shared deterministic ATB tie-breaker:
 * 1. Smaller `nextActionTime`
 * 2. Smaller base `speed`
 * 3. `'player'`
 */
function pickNextSide(
  playerNextTime: number,
  playerBaseSpeed: number,
  enemyNextTime: number,
  enemyBaseSpeed: number,
): CombatantSide {
  if (Math.abs(playerNextTime - enemyNextTime) > TIME_EPSILON) {
    return playerNextTime < enemyNextTime ? 'player' : 'enemy';
  }
  if (Math.abs(playerBaseSpeed - enemyBaseSpeed) > TIME_EPSILON) {
    return playerBaseSpeed < enemyBaseSpeed ? 'player' : 'enemy';
  }
  return 'player';
}

function createSnapshot(combatant: CombatantRuntime): CombatantSnapshot {
  const hpPercent =
    combatant.profile.maxHp > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round((combatant.hp / combatant.profile.maxHp) * 10000) / 100,
          ),
        )
      : 0;

  return {
    side: combatant.side,
    id: combatant.profile.id,
    name: combatant.profile.name,
    title: combatant.profile.title,
    hp: combatant.hp,
    maxHp: combatant.profile.maxHp,
    hpPercent,
    chakra: combatant.chakra,
    maxChakra: combatant.profile.maxChakra,
    shield: combatant.shield,
    speed: combatant.profile.speed,
    effectiveSpeed: roundDisplayTime(combatant.effectiveSpeed),
    nextActionTime: roundDisplayTime(combatant.nextActionTime),
    statuses: combatant.statuses.map((s) => ({
      type: s.type,
      name: s.name,
      remainingTurns: s.remainingTurns,
      magnitude: s.magnitude,
      sourceSkillId: s.sourceSkillId,
      isDebuff: s.isDebuff,
    })),
  };
}

/**
 * Projects upcoming ATB action order without mutating combatant state.
 * Lower `effectiveSpeed` produces shorter intervals and more frequent turns.
 */
export function computeUpcomingTimeline(
  player: Pick<
    CombatantSnapshot,
    'name' | 'speed' | 'effectiveSpeed' | 'nextActionTime' | 'hp'
  >,
  enemy: Pick<
    CombatantSnapshot,
    'name' | 'speed' | 'effectiveSpeed' | 'nextActionTime' | 'hp'
  >,
  count: number = UPCOMING_TIMELINE_LENGTH,
): TimelineEntry[] {
  if (count <= 0 || player.hp <= 0 || enemy.hp <= 0) {
    return [];
  }

  const timeline: TimelineEntry[] = [];
  let pNext = roundTime(player.nextActionTime);
  let eNext = roundTime(enemy.nextActionTime);
  const pInterval = clamp(
    player.effectiveSpeed,
    MIN_EFFECTIVE_SPEED,
    MAX_EFFECTIVE_SPEED,
  );
  const eInterval = clamp(
    enemy.effectiveSpeed,
    MIN_EFFECTIVE_SPEED,
    MAX_EFFECTIVE_SPEED,
  );

  for (let i = 0; i < count; i += 1) {
    const side = pickNextSide(pNext, player.speed, eNext, enemy.speed);
    if (side === 'player') {
      timeline.push({
        side: 'player',
        name: player.name,
        actionTime: roundDisplayTime(pNext),
      });
      pNext = roundTime(pNext + pInterval);
    } else {
      timeline.push({
        side: 'enemy',
        name: enemy.name,
        actionTime: roundDisplayTime(eNext),
      });
      eNext = roundTime(eNext + eInterval);
    }
  }

  return timeline;
}

function createCombatantRuntime(
  side: CombatantSide,
  input: BattleParticipantInput,
): CombatantRuntime {
  const initialSpeed = calculateEffectiveSpeed(input.profile.speed, []);
  return {
    side,
    profile: { ...input.profile },
    skills: input.skills.map((s) => ({ ...s })),
    hp: input.profile.maxHp,
    chakra: input.profile.maxChakra,
    shield: 0,
    effectiveSpeed: initialSpeed,
    nextActionTime: initialSpeed,
    statuses: [],
    cooldowns: new Map(),
    skillUses: new Map(),
    stats: createEmptyStats(),
  };
}

function formatTurnPrefix(turn: number): string {
  return turn === 0 ? '[開場]' : `[第${turn}回合]`;
}

function mapTimingToEventType(timing: TriggerTiming): BattleEventType {
  switch (timing) {
    case 'opening':
      return 'opening_skill';
    case 'turn_start':
      return 'turn_start_skill';
    case 'pre_attack':
      return 'pre_attack_skill';
    case 'on_attack':
      return 'active_skill';
    case 'on_hit':
      return 'on_hit_skill';
    case 'on_crit':
      return 'on_crit_skill';
    case 'on_damaged':
      return 'on_damaged_skill';
    case 'on_dodge':
      return 'on_dodge_skill';
    case 'on_block':
      return 'on_block_skill';
    case 'low_hp':
      return 'low_hp_skill';
  }
}

/**
 * Simulates a complete Little Ninja (小小忍者) auto-battle deterministically.
 */
export function simulateBattle(
  playerInput: BattleParticipantInput,
  enemyInput: BattleParticipantInput,
  options?: BattleOptions,
): BattleResult {
  const seed = options?.seed ?? generateBattleSeed();
  const rng = options?.rng ?? createSeededRng(seed);
  const maxTurns = options?.maxTurns ?? MAX_BATTLE_TURNS;

  const player = createCombatantRuntime('player', playerInput);
  const enemy = createCombatantRuntime('enemy', enemyInput);

  const initialPlayer = createSnapshot(player);
  const initialEnemy = createSnapshot(enemy);
  const initialTimeline = computeUpcomingTimeline(initialPlayer, initialEnemy);

  const events: BattleEvent[] = [];
  let nextEventId = 1;
  let currentTurn = 0;
  let currentTime = 0;
  let battleEnded = false;
  let winner: 'player' | 'enemy' | 'draw' = 'draw';
  let endReason: 'ko' | 'timeout' = 'timeout';
  const lowHpTriggeredInCurrentTurn = new Set<string>();

  function emitEvent(
    partial: Omit<
      BattleEvent,
      'id' | 'playerSnapshot' | 'enemySnapshot' | 'upcomingTimeline'
    >,
  ): void {
    const playerSnapshot = createSnapshot(player);
    const enemySnapshot = createSnapshot(enemy);
    events.push({
      ...partial,
      id: nextEventId++,
      playerSnapshot,
      enemySnapshot,
      upcomingTimeline: computeUpcomingTimeline(playerSnapshot, enemySnapshot),
    });
  }

  function checkAndEmitKo(turn: number): boolean {
    if (battleEnded) {
      return true;
    }
    if (player.hp > 0 && enemy.hp > 0) {
      return false;
    }

    battleEnded = true;
    endReason = 'ko';

    if (enemy.hp <= 0 && player.hp > 0) {
      winner = 'player';
      emitEvent({
        turn,
        type: 'battle_end',
        actorSide: 'player',
        targetSide: 'enemy',
        log: `${formatTurnPrefix(turn)} ${enemy.profile.name} 力竭倒下，${player.profile.name} 獲得勝利！`,
      });
    } else if (player.hp <= 0 && enemy.hp > 0) {
      winner = 'enemy';
      emitEvent({
        turn,
        type: 'battle_end',
        actorSide: 'enemy',
        targetSide: 'player',
        log: `${formatTurnPrefix(turn)} ${player.profile.name} 力竭倒下，${enemy.profile.name} 獲得勝利！`,
      });
    } else {
      winner = 'draw';
      emitEvent({
        turn,
        type: 'battle_end',
        log: `${formatTurnPrefix(turn)} 雙方同時倒下，判定平手！`,
      });
    }

    return true;
  }

  function applyDamage(
    attacker: CombatantRuntime,
    defender: CombatantRuntime,
    rawIncomingDamage: number,
  ): { shieldAbsorbed: number; hpDirectedDamage: number; hpLost: number } {
    const incoming = Math.max(0, Math.round(rawIncomingDamage));
    const shieldAbsorbed = Math.min(defender.shield, incoming);
    defender.shield -= shieldAbsorbed;
    defender.stats.shieldAbsorbed += shieldAbsorbed;

    const hpDirectedDamage = incoming - shieldAbsorbed;
    const hpLost = Math.min(defender.hp, hpDirectedDamage);
    defender.hp -= hpLost;

    attacker.stats.damageDealt += hpLost;
    defender.stats.damageTaken += hpLost;

    return { shieldAbsorbed, hpDirectedDamage, hpLost };
  }

  function isSkillReady(
    combatant: CombatantRuntime,
    skill: SkillDefinition,
  ): boolean {
    const cd = combatant.cooldowns.get(skill.id);
    if (cd && cd.remaining > 0) {
      return false;
    }
    const uses = combatant.skillUses.get(skill.id) ?? 0;
    if (
      skill.maxUsesPerBattle !== undefined &&
      uses >= skill.maxUsesPerBattle
    ) {
      return false;
    }
    return true;
  }

  function isSkillEligibleAndAffordable(
    combatant: CombatantRuntime,
    skill: SkillDefinition,
  ): boolean {
    return isSkillReady(combatant, skill) && combatant.chakra >= skill.chakraCost;
  }

  function applyStatusEffect(
    source: CombatantRuntime,
    target: CombatantRuntime,
    app: StatusApplication,
    sourceSkillId: string,
    turn: number,
    activeTurnOwnerSide: CombatantSide | null,
    isPostMainPhase: boolean,
  ): string | null {
    if (target.hp <= 0) {
      return null;
    }
    const chance = app.chance ?? 100;
    if (chance < 100 && rng() * 100 >= chance) {
      return null;
    }

    const meta = STATUS_META[app.type];
    const skipTurnEndTick =
      activeTurnOwnerSide !== null &&
      target.side === activeTurnOwnerSide &&
      isPostMainPhase;

    const existing = target.statuses.find((s) => s.type === app.type);
    if (existing) {
      existing.remainingTurns = Math.max(existing.remainingTurns, app.duration);
      existing.magnitude = Math.max(existing.magnitude, app.magnitude);
      existing.sourceSkillId = sourceSkillId;
      existing.skipTurnEndTick = existing.skipTurnEndTick || skipTurnEndTick;
    } else {
      target.statuses.push({
        type: app.type,
        name: meta.label,
        remainingTurns: app.duration,
        magnitude: app.magnitude,
        sourceSkillId,
        isDebuff: meta.isDebuff,
        skipTurnEndTick,
      });
    }

    if (app.type === 'haste' || app.type === 'slow') {
      refreshCombatantSpeed(target, currentTime);
    }

    emitEvent({
      turn,
      type: 'status_applied',
      actorSide: source.side,
      targetSide: target.side,
      skillId: sourceSkillId,
      statusType: app.type,
      log: `${formatTurnPrefix(turn)} ${target.profile.name} 獲得狀態【${meta.label}】（持續 ${app.duration} 回合）`,
    });

    return meta.label;
  }

  function checkLowHpSkills(
    combatant: CombatantRuntime,
    opponent: CombatantRuntime,
    turn: number,
    activeTurnOwnerSide: CombatantSide | null,
    isPostMainPhase: boolean,
  ): void {
    if (
      battleEnded ||
      combatant.hp <= 0 ||
      opponent.hp <= 0 ||
      isSealed(combatant) ||
      isCrowdControlled(combatant)
    ) {
      return;
    }

    for (const skill of combatant.skills) {
      if (skill.timing !== 'low_hp') continue;
      if (battleEnded || combatant.hp <= 0 || opponent.hp <= 0) break;
      if (isSealed(combatant) || isCrowdControlled(combatant)) break;

      const turnKey = `${combatant.side}:${skill.id}`;
      if (lowHpTriggeredInCurrentTurn.has(turnKey)) {
        continue;
      }

      const threshold = skill.hpThresholdPercent ?? DEFAULT_LOW_HP_THRESHOLD;
      const currentHpPct = (combatant.hp / combatant.profile.maxHp) * 100;
      if (currentHpPct > threshold + RATIO_EPSILON) {
        continue;
      }
      if (!isSkillEligibleAndAffordable(combatant, skill)) {
        continue;
      }
      if (rng() * 100 < skill.triggerRate) {
        lowHpTriggeredInCurrentTurn.add(turnKey);
        executeSkillAction(
          combatant,
          opponent,
          skill,
          turn,
          activeTurnOwnerSide,
          false,
          true,
          isPostMainPhase,
        );
        if (checkAndEmitKo(turn)) {
          return;
        }
      }
    }
  }

  function rollTimingSkillsSequential(
    actor: CombatantRuntime,
    opponent: CombatantRuntime,
    timing: Exclude<TriggerTiming, 'on_attack' | 'low_hp'>,
    turn: number,
    activeTurnOwnerSide: CombatantSide | null,
    isCounter: boolean,
    isPostMainPhase: boolean,
  ): void {
    if (battleEnded || actor.hp <= 0 || opponent.hp <= 0) {
      return;
    }

    for (const skill of actor.skills) {
      if (skill.timing !== timing) continue;
      if (battleEnded || actor.hp <= 0 || opponent.hp <= 0) break;
      if (isSealed(actor) || isCrowdControlled(actor)) break;
      if (!isSkillEligibleAndAffordable(actor, skill)) continue;

      if (rng() * 100 < skill.triggerRate) {
        executeSkillAction(
          actor,
          opponent,
          skill,
          turn,
          activeTurnOwnerSide,
          false,
          isCounter,
          isPostMainPhase,
        );
        if (checkAndEmitKo(turn)) {
          return;
        }
      }
    }
  }

  function resolveAttackDamageAndReactions(
    attacker: CombatantRuntime,
    defender: CombatantRuntime,
    actionConfig: {
      skill?: SkillDefinition;
      actionName: string;
      eventType: BattleEventType;
      damageMultiplier: number;
      chakraSpent: number;
      turn: number;
      activeTurnOwnerSide: CombatantSide | null;
      allowReactions: boolean;
      isCounter: boolean;
      isPostMainPhase: boolean;
    },
  ): void {
    const {
      skill,
      actionName,
      eventType,
      damageMultiplier,
      chakraSpent,
      turn,
      activeTurnOwnerSide,
      allowReactions,
      isCounter,
      isPostMainPhase,
    } = actionConfig;

    // 1. Dodge check (unless guaranteedHit)
    if (!skill?.guaranteedHit) {
      const dodgeBonus = getStatusMagnitudeSum(defender, 'dodge_up');
      const cappedBuffedDodge = Math.min(
        MAX_DODGE_RATE,
        defender.profile.dodgeRate + dodgeBonus,
      );
      const effectiveDodgeRate = clamp(
        Math.max(defender.profile.dodgeRate, cappedBuffedDodge),
        0,
        100,
      );

      if (effectiveDodgeRate > 0 && rng() * 100 < effectiveDodgeRate) {
        defender.stats.dodges += 1;
        emitEvent({
          turn,
          type: eventType,
          actorSide: attacker.side,
          targetSide: defender.side,
          skillId: skill?.id,
          skillName: actionName,
          element: skill?.element,
          timing: skill?.timing,
          chakraSpent,
          damage: 0,
          isDodge: true,
          isCounter,
          log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 使用 ${actionName}，被 ${defender.profile.name} 靈巧閃避！`,
        });

        if (
          allowReactions &&
          !isCounter &&
          defender.hp > 0 &&
          attacker.hp > 0 &&
          !isSealed(defender) &&
          !isCrowdControlled(defender)
        ) {
          rollTimingSkillsSequential(
            defender,
            attacker,
            'on_dodge',
            turn,
            activeTurnOwnerSide,
            true,
            true,
          );
        }
        return;
      }
    }

    // 2. Base damage calculation
    const atkUpPct = getStatusMagnitudeSum(attacker, 'atk_up');
    const defDownPct = getStatusMagnitudeSum(defender, 'def_down');
    const effectiveDefense =
      defender.profile.defense * Math.max(0, 1 - defDownPct / 100);

    const baseDamage = Math.max(
      MIN_ATTACK_DAMAGE,
      Math.round(
        attacker.profile.attack *
          damageMultiplier *
          (1 + atkUpPct / 100) *
          (1 + defDownPct / 100) -
          effectiveDefense * 0.65,
      ),
    );

    // 3. Critical hit check (always >= 230%!)
    const critUpPct = getStatusMagnitudeSum(attacker, 'crit_up');
    const effectiveCritRate = clamp(
      attacker.profile.critRate + (skill?.bonusCritRate ?? 0) + critUpPct,
      0,
      100,
    );
    const isCrit = effectiveCritRate > 0 && rng() * 100 < effectiveCritRate;
    let postCritDamage = baseDamage;
    if (isCrit) {
      const critMultiplier =
        BASE_CRIT_MULTIPLIER + Math.max(0, skill?.bonusCritMultiplier ?? 0);
      postCritDamage = Math.ceil(baseDamage * critMultiplier);
      attacker.stats.critsLanded += 1;
    }

    // 4. Block check (reduces damage by 40%)
    const blockBonus = getStatusMagnitudeSum(defender, 'block_up');
    const cappedBuffedBlock = Math.min(
      MAX_BLOCK_RATE,
      defender.profile.blockRate + blockBonus,
    );
    const effectiveBlockRate = clamp(
      Math.max(defender.profile.blockRate, cappedBuffedBlock),
      0,
      100,
    );
    const isBlock = effectiveBlockRate > 0 && rng() * 100 < effectiveBlockRate;
    let finalIncomingDamage = postCritDamage;
    if (isBlock) {
      finalIncomingDamage = Math.max(
        1,
        Math.round(postCritDamage * (1 - BLOCK_DAMAGE_REDUCTION)),
      );
      defender.stats.blocks += 1;
    }

    // 5. Shield absorption & HP deduction
    const { shieldAbsorbed, hpDirectedDamage } = applyDamage(
      attacker,
      defender,
      finalIncomingDamage,
    );

    // 6. Optional secondary skill effects on self / target (cleanse, heal, shield, chakra)
    let cleansedCount = 0;
    if (skill?.cleanseDebuffs) {
      const before = attacker.statuses.length;
      attacker.statuses = attacker.statuses.filter((s) => !s.isDebuff);
      cleansedCount = before - attacker.statuses.length;
      if (cleansedCount > 0) {
        refreshCombatantSpeed(attacker, currentTime);
      }
    }

    let healed = 0;
    if (skill && ((skill.healAmount ?? 0) > 0 || (skill.healMaxHpRatio ?? 0) > 0)) {
      const rawHeal = Math.round(
        (skill.healAmount ?? 0) +
          (skill.healMaxHpRatio ?? 0) * attacker.profile.maxHp,
      );
      healed = Math.min(attacker.profile.maxHp - attacker.hp, Math.max(0, rawHeal));
      attacker.hp += healed;
      attacker.stats.healingDone += healed;
    }

    let shieldGained = 0;
    if (
      skill &&
      ((skill.shieldAmount ?? 0) > 0 || (skill.shieldMaxHpRatio ?? 0) > 0)
    ) {
      shieldGained = Math.max(
        0,
        Math.round(
          (skill.shieldAmount ?? 0) +
            (skill.shieldMaxHpRatio ?? 0) * attacker.profile.maxHp,
        ),
      );
      attacker.shield += shieldGained;
    }

    let chakraRestored = 0;
    if (skill?.chakraRestore && skill.chakraRestore > 0) {
      chakraRestored = Math.min(
        attacker.profile.maxChakra - attacker.chakra,
        Math.round(skill.chakraRestore),
      );
      attacker.chakra += chakraRestored;
    }

    let chakraDrained = 0;
    if (skill?.chakraDrain && skill.chakraDrain > 0 && defender.hp > 0) {
      chakraDrained = Math.min(defender.chakra, Math.round(skill.chakraDrain));
      defender.chakra -= chakraDrained;
    }

    // Build crisp Traditional Chinese combat log effect clause
    const effects: string[] = [];
    const hitPrefix = [
      isCrit ? '暴擊' : '',
      isBlock ? '遭格擋後' : '',
    ]
      .filter(Boolean)
      .join('');

    if (shieldAbsorbed > 0 && hpDirectedDamage === 0) {
      effects.push(`${hitPrefix}由護盾完全吸收 ${shieldAbsorbed} 點傷害`);
    } else if (shieldAbsorbed > 0) {
      effects.push(
        `${hitPrefix}造成 ${hpDirectedDamage} 點傷害（護盾吸收 ${shieldAbsorbed} 點）`,
      );
    } else {
      effects.push(`${hitPrefix}造成 ${hpDirectedDamage} 點傷害`);
    }
    if (healed > 0) effects.push(`回復 ${healed} 點生命`);
    if (shieldGained > 0) effects.push(`獲得 ${shieldGained} 點護盾`);
    if (chakraRestored > 0) effects.push(`回復 ${chakraRestored} 點查克拉`);
    if (chakraDrained > 0) effects.push(`削減敵方 ${chakraDrained} 點查克拉`);
    if (cleansedCount > 0) effects.push('淨化自身負面狀態');

    emitEvent({
      turn,
      type: eventType,
      actorSide: attacker.side,
      targetSide: defender.side,
      skillId: skill?.id,
      skillName: actionName,
      element: skill?.element,
      timing: skill?.timing,
      chakraSpent,
      damage: hpDirectedDamage,
      shieldAbsorbed: shieldAbsorbed > 0 ? shieldAbsorbed : undefined,
      shieldGained: shieldGained > 0 ? shieldGained : undefined,
      heal: healed > 0 ? healed : undefined,
      chakraRestored: chakraRestored > 0 ? chakraRestored : undefined,
      chakraDrained: chakraDrained > 0 ? chakraDrained : undefined,
      isCrit: isCrit || undefined,
      isBlock: isBlock || undefined,
      isCounter: isCounter || undefined,
      log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 使用 ${actionName}，${effects.join('，')}`,
    });

    // 7. Apply selfStatuses and targetStatuses
    if (skill?.selfStatuses && attacker.hp > 0) {
      for (const app of skill.selfStatuses) {
        applyStatusEffect(
          attacker,
          attacker,
          app,
          skill.id,
          turn,
          activeTurnOwnerSide,
          isPostMainPhase,
        );
      }
    }
    if (skill?.targetStatuses && defender.hp > 0) {
      for (const app of skill.targetStatuses) {
        applyStatusEffect(
          attacker,
          defender,
          app,
          skill.id,
          turn,
          activeTurnOwnerSide,
          isPostMainPhase,
        );
      }
    }

    // 8. Check KO immediately
    if (checkAndEmitKo(turn)) {
      return;
    }

    // 9. Defender low-HP survival check
    checkLowHpSkills(defender, attacker, turn, activeTurnOwnerSide, true);
    if (checkAndEmitKo(turn)) {
      return;
    }

    // 10. Reactive counter & follow-up chains (guarded by allowReactions && !isCounter)
    if (!allowReactions || isCounter) {
      return;
    }

    if (
      isBlock &&
      defender.hp > 0 &&
      attacker.hp > 0 &&
      !isSealed(defender) &&
      !isCrowdControlled(defender)
    ) {
      rollTimingSkillsSequential(
        defender,
        attacker,
        'on_block',
        turn,
        activeTurnOwnerSide,
        true,
        true,
      );
      if (checkAndEmitKo(turn)) return;
    }

    if (
      finalIncomingDamage > 0 &&
      defender.hp > 0 &&
      attacker.hp > 0 &&
      !isSealed(defender) &&
      !isCrowdControlled(defender)
    ) {
      rollTimingSkillsSequential(
        defender,
        attacker,
        'on_damaged',
        turn,
        activeTurnOwnerSide,
        true,
        true,
      );
      if (checkAndEmitKo(turn)) return;
    }

    if (
      isCrit &&
      attacker.hp > 0 &&
      defender.hp > 0 &&
      !isSealed(attacker) &&
      !isCrowdControlled(attacker)
    ) {
      rollTimingSkillsSequential(
        attacker,
        defender,
        'on_crit',
        turn,
        activeTurnOwnerSide,
        true,
        true,
      );
      if (checkAndEmitKo(turn)) return;
    }

    if (
      attacker.hp > 0 &&
      defender.hp > 0 &&
      !isSealed(attacker) &&
      !isCrowdControlled(attacker)
    ) {
      rollTimingSkillsSequential(
        attacker,
        defender,
        'on_hit',
        turn,
        activeTurnOwnerSide,
        true,
        true,
      );
      checkAndEmitKo(turn);
    }
  }

  function executeSkillAction(
    actor: CombatantRuntime,
    opponent: CombatantRuntime,
    skill: SkillDefinition,
    turn: number,
    activeTurnOwnerSide: CombatantSide | null,
    allowReactions: boolean,
    isCounter: boolean,
    isPostMainPhase: boolean,
  ): void {
    // Spend chakra, record use count, set cooldown
    const chakraSpent = Math.min(actor.chakra, Math.max(0, skill.chakraCost));
    actor.chakra -= chakraSpent;
    actor.stats.skillsTriggered += 1;

    const prevUses = actor.skillUses.get(skill.id) ?? 0;
    actor.skillUses.set(skill.id, prevUses + 1);

    if (skill.cooldown && skill.cooldown > 0) {
      actor.cooldowns.set(skill.id, {
        remaining: skill.cooldown,
        skipTurnEndTick: activeTurnOwnerSide === actor.side,
      });
    }

    const eventType = mapTimingToEventType(skill.timing);

    // Damaging skills run through hit/crit/block/shield resolution
    if (skill.damageMultiplier && skill.damageMultiplier > 0) {
      resolveAttackDamageAndReactions(actor, opponent, {
        skill,
        actionName: skill.name,
        eventType,
        damageMultiplier: skill.damageMultiplier,
        chakraSpent,
        turn,
        activeTurnOwnerSide,
        allowReactions,
        isCounter,
        isPostMainPhase,
      });
      return;
    }

    // Non-damaging support / heal / control / buff skill resolution
    let cleansedCount = 0;
    if (skill.cleanseDebuffs) {
      const before = actor.statuses.length;
      actor.statuses = actor.statuses.filter((s) => !s.isDebuff);
      cleansedCount = before - actor.statuses.length;
      if (cleansedCount > 0) {
        refreshCombatantSpeed(actor, currentTime);
      }
    }

    let healed = 0;
    if ((skill.healAmount ?? 0) > 0 || (skill.healMaxHpRatio ?? 0) > 0) {
      const rawHeal = Math.round(
        (skill.healAmount ?? 0) +
          (skill.healMaxHpRatio ?? 0) * actor.profile.maxHp,
      );
      healed = Math.min(actor.profile.maxHp - actor.hp, Math.max(0, rawHeal));
      actor.hp += healed;
      actor.stats.healingDone += healed;
    }

    let shieldGained = 0;
    if ((skill.shieldAmount ?? 0) > 0 || (skill.shieldMaxHpRatio ?? 0) > 0) {
      shieldGained = Math.max(
        0,
        Math.round(
          (skill.shieldAmount ?? 0) +
            (skill.shieldMaxHpRatio ?? 0) * actor.profile.maxHp,
        ),
      );
      actor.shield += shieldGained;
    }

    let chakraRestored = 0;
    if (skill.chakraRestore && skill.chakraRestore > 0) {
      chakraRestored = Math.min(
        actor.profile.maxChakra - actor.chakra,
        Math.round(skill.chakraRestore),
      );
      actor.chakra += chakraRestored;
    }

    let chakraDrained = 0;
    if (skill.chakraDrain && skill.chakraDrain > 0 && opponent.hp > 0) {
      chakraDrained = Math.min(opponent.chakra, Math.round(skill.chakraDrain));
      opponent.chakra -= chakraDrained;
    }

    const hasTargetEffect =
      (skill.targetStatuses && skill.targetStatuses.length > 0) ||
      chakraDrained > 0;

    const effects: string[] = [];
    if (cleansedCount > 0) effects.push('淨化自身負面狀態');
    if (healed > 0) effects.push(`回復 ${healed} 點生命`);
    if (shieldGained > 0) effects.push(`獲得 ${shieldGained} 點護盾`);
    if (chakraRestored > 0) effects.push(`回復 ${chakraRestored} 點查克拉`);
    if (chakraDrained > 0) effects.push(`削減敵方 ${chakraDrained} 點查克拉`);
    if (effects.length === 0) {
      effects.push('施展忍術效果');
    }

    emitEvent({
      turn,
      type: eventType,
      actorSide: actor.side,
      targetSide: hasTargetEffect ? opponent.side : actor.side,
      skillId: skill.id,
      skillName: skill.name,
      element: skill.element,
      timing: skill.timing,
      chakraSpent,
      shieldGained: shieldGained > 0 ? shieldGained : undefined,
      heal: healed > 0 ? healed : undefined,
      chakraRestored: chakraRestored > 0 ? chakraRestored : undefined,
      chakraDrained: chakraDrained > 0 ? chakraDrained : undefined,
      isCounter: isCounter || undefined,
      log: `${formatTurnPrefix(turn)} ${actor.profile.name} 使用 ${skill.name}，${effects.join('，')}`,
    });

    if (skill.selfStatuses && actor.hp > 0) {
      for (const app of skill.selfStatuses) {
        applyStatusEffect(
          actor,
          actor,
          app,
          skill.id,
          turn,
          activeTurnOwnerSide,
          isPostMainPhase,
        );
      }
    }

    if (skill.targetStatuses && opponent.hp > 0) {
      for (const app of skill.targetStatuses) {
        applyStatusEffect(
          actor,
          opponent,
          app,
          skill.id,
          turn,
          activeTurnOwnerSide,
          isPostMainPhase,
        );
      }
    }
  }

  function executeNormalAttack(
    actor: CombatantRuntime,
    opponent: CombatantRuntime,
    turn: number,
  ): void {
    actor.stats.normalAttacks += 1;
    resolveAttackDamageAndReactions(actor, opponent, {
      skill: undefined,
      actionName: '普通攻擊',
      eventType: 'normal_attack',
      damageMultiplier: 1.0,
      chakraSpent: 0,
      turn,
      activeTurnOwnerSide: actor.side,
      allowReactions: true,
      isCounter: false,
      isPostMainPhase: true,
    });
  }

  function tickEndOfTurn(actor: CombatantRuntime): void {
    let speedStatusChanged = false;
    const remainingStatuses: InternalStatus[] = [];

    for (const status of actor.statuses) {
      if (status.skipTurnEndTick) {
        status.skipTurnEndTick = false;
        remainingStatuses.push(status);
        continue;
      }
      status.remainingTurns -= 1;
      if (status.remainingTurns > 0) {
        remainingStatuses.push(status);
      } else if (status.type === 'haste' || status.type === 'slow') {
        speedStatusChanged = true;
      }
    }
    actor.statuses = remainingStatuses;

    if (speedStatusChanged) {
      refreshCombatantSpeed(actor, currentTime);
    }

    for (const [skillId, cd] of actor.cooldowns.entries()) {
      if (cd.skipTurnEndTick) {
        cd.skipTurnEndTick = false;
        continue;
      }
      cd.remaining -= 1;
      if (cd.remaining <= 0) {
        actor.cooldowns.delete(skillId);
      }
    }
  }

  // --- Battle Start Event (Turn 0) ---
  emitEvent({
    turn: 0,
    type: 'battle_start',
    log: `[開場] 戰鬥開始！${player.profile.name} 對決 ${enemy.profile.name}`,
  });

  // --- Opening Phase (Turn 0): faster speed rolls first, once per battle ---
  const firstOpeningSide = pickNextSide(
    player.nextActionTime,
    player.profile.speed,
    enemy.nextActionTime,
    enemy.profile.speed,
  );
  const openingOrder: [CombatantRuntime, CombatantRuntime] =
    firstOpeningSide === 'player' ? [player, enemy] : [enemy, player];

  for (const opener of openingOrder) {
    if (battleEnded) break;
    const other = opener.side === 'player' ? enemy : player;
    rollTimingSkillsSequential(
      opener,
      other,
      'opening',
      0,
      null,
      false,
      false,
    );
  }

  // --- Main ATB Turn Loop (up to maxTurns = 60) ---
  while (currentTurn < maxTurns && !battleEnded) {
    const actingSide = pickNextSide(
      player.nextActionTime,
      player.profile.speed,
      enemy.nextActionTime,
      enemy.profile.speed,
    );
    const actor = actingSide === 'player' ? player : enemy;
    const opponent = actingSide === 'player' ? enemy : player;

    currentTime = actor.nextActionTime;
    actor.nextActionTime = roundTime(
      actor.nextActionTime + actor.effectiveSpeed,
    );
    currentTurn += 1;
    lowHpTriggeredInCurrentTurn.clear();
    actor.stats.turnsTaken += 1;

    emitEvent({
      turn: currentTurn,
      type: 'turn_start',
      actorSide: actor.side,
      log: `[第${currentTurn}回合] 輪到 ${actor.profile.name} 行動`,
    });

    // Step 2a: Turn-start DoT ticks (`burn`, `poison`, `bleed`)
    const dotStatuses = actor.statuses.filter(
      (s) =>
        (s.type === 'burn' || s.type === 'poison' || s.type === 'bleed') &&
        s.remainingTurns > 0,
    );
    for (const dot of dotStatuses) {
      if (battleEnded || actor.hp <= 0) break;
      const { shieldAbsorbed, hpDirectedDamage } = applyDamage(
        opponent,
        actor,
        dot.magnitude,
      );
      const label = STATUS_META[dot.type].label;
      const dmgDesc =
        shieldAbsorbed > 0 && hpDirectedDamage === 0
          ? `由護盾吸收 ${shieldAbsorbed} 點傷害`
          : shieldAbsorbed > 0
            ? `損失 ${hpDirectedDamage} 點生命（護盾吸收 ${shieldAbsorbed} 點）`
            : `損失 ${hpDirectedDamage} 點生命`;

      emitEvent({
        turn: currentTurn,
        type: 'dot_tick',
        actorSide: actor.side,
        targetSide: actor.side,
        statusType: dot.type,
        damage: hpDirectedDamage,
        shieldAbsorbed: shieldAbsorbed > 0 ? shieldAbsorbed : undefined,
        log: `[第${currentTurn}回合] ${actor.profile.name} 受到【${label}】影響，${dmgDesc}`,
      });

      if (checkAndEmitKo(currentTurn)) {
        break;
      }
    }
    if (battleEnded) break;

    // Step 2b: Turn-start HoT ticks (`regen`)
    const hotStatuses = actor.statuses.filter(
      (s) => s.type === 'regen' && s.remainingTurns > 0,
    );
    for (const hot of hotStatuses) {
      const rawHeal = Math.max(0, Math.round(hot.magnitude));
      const healed = Math.min(actor.profile.maxHp - actor.hp, rawHeal);
      actor.hp += healed;
      actor.stats.healingDone += healed;

      emitEvent({
        turn: currentTurn,
        type: 'hot_tick',
        actorSide: actor.side,
        targetSide: actor.side,
        statusType: 'regen',
        heal: healed,
        log: `[第${currentTurn}回合] ${actor.profile.name} 觸發【再生】，回復 ${healed} 點生命`,
      });
    }

    // Step 3: Low-HP Check at Turn Start
    checkLowHpSkills(actor, opponent, currentTurn, actor.side, false);
    if (battleEnded) break;

    // Step 4: Crowd Control Check (`stun` / `freeze`)
    if (isCrowdControlled(actor)) {
      const ccType: StatusEffectType = hasStatus(actor, 'stun')
        ? 'stun'
        : 'freeze';
      const ccLabel = STATUS_META[ccType].label;
      actor.stats.turnsSkipped += 1;

      emitEvent({
        turn: currentTurn,
        type: 'turn_skipped',
        actorSide: actor.side,
        statusType: ccType,
        log: `[第${currentTurn}回合] ${actor.profile.name} 處於【${ccLabel}】狀態，無法行動！`,
      });

      tickEndOfTurn(actor);
      continue;
    }

    // Step 5: Turn-Start Skills (`turn_start`)
    if (!isSealed(actor)) {
      rollTimingSkillsSequential(
        actor,
        opponent,
        'turn_start',
        currentTurn,
        actor.side,
        false,
        false,
      );
      if (battleEnded) break;
    }

    // Step 6: Pre-Attack Skills (`pre_attack`)
    if (!isSealed(actor)) {
      rollTimingSkillsSequential(
        actor,
        opponent,
        'pre_attack',
        currentTurn,
        actor.side,
        false,
        false,
      );
      if (battleEnded) break;
    }

    // Step 7: Main Action (`on_attack` vs Normal Attack)
    if (isSealed(actor)) {
      emitEvent({
        turn: currentTurn,
        type: 'seal_blocked',
        actorSide: actor.side,
        statusType: 'seal',
        log: `[第${currentTurn}回合] ${actor.profile.name} 受到【封印】限制無法施放忍術，改為普通攻擊`,
      });
      executeNormalAttack(actor, opponent, currentTurn);
    } else {
      const equippedOnAttack = actor.skills.filter(
        (s) => s.timing === 'on_attack',
      );
      const readyOnAttack = equippedOnAttack.filter((s) =>
        isSkillReady(actor, s),
      );
      const affordableOnAttack = readyOnAttack.filter(
        (s) => actor.chakra >= s.chakraCost,
      );

      if (affordableOnAttack.length === 0) {
        if (
          readyOnAttack.length > 0 ||
          (equippedOnAttack.length > 0 &&
            equippedOnAttack.some((s) => actor.chakra < s.chakraCost))
        ) {
          emitEvent({
            turn: currentTurn,
            type: 'chakra_shortage',
            actorSide: actor.side,
            log: `[第${currentTurn}回合] ${actor.profile.name} 查克拉不足，改為使用普通攻擊`,
          });
        }
        executeNormalAttack(actor, opponent, currentTurn);
      } else {
        const totalRate = affordableOnAttack.reduce(
          (sum, s) => sum + Math.max(0, s.triggerRate),
          0,
        );
        const roll = rng() * Math.max(100, totalRate);
        let selectedSkill: SkillDefinition | undefined;
        let cumulative = 0;

        for (const skill of affordableOnAttack) {
          cumulative += Math.max(0, skill.triggerRate);
          if (roll < cumulative) {
            selectedSkill = skill;
            break;
          }
        }
        if (totalRate >= 100 && !selectedSkill) {
          selectedSkill = affordableOnAttack[affordableOnAttack.length - 1];
        }

        if (selectedSkill) {
          executeSkillAction(
            actor,
            opponent,
            selectedSkill,
            currentTurn,
            actor.side,
            true,
            false,
            true,
          );
        } else {
          executeNormalAttack(actor, opponent, currentTurn);
        }
      }
    }

    if (battleEnded) break;

    // Step 9: End of Turn status & cooldown tick
    tickEndOfTurn(actor);
  }

  // --- 60-Turn Timeout Tie-Break (lower HP% loses) ---
  if (!battleEnded) {
    battleEnded = true;
    endReason = 'timeout';

    const playerRatio =
      player.profile.maxHp > 0 ? player.hp / player.profile.maxHp : 0;
    const enemyRatio =
      enemy.profile.maxHp > 0 ? enemy.hp / enemy.profile.maxHp : 0;
    const playerPctDisplay = (playerRatio * 100).toFixed(1);
    const enemyPctDisplay = (enemyRatio * 100).toFixed(1);

    if (playerRatio > enemyRatio + RATIO_EPSILON) {
      winner = 'player';
      emitEvent({
        turn: currentTurn,
        type: 'battle_end',
        actorSide: 'player',
        targetSide: 'enemy',
        log: `[第${currentTurn}回合] 達到 ${maxTurns} 回合上限，${player.profile.name} 生命比例較高（${playerPctDisplay}% vs ${enemyPctDisplay}%），判定獲勝！`,
      });
    } else if (enemyRatio > playerRatio + RATIO_EPSILON) {
      winner = 'enemy';
      emitEvent({
        turn: currentTurn,
        type: 'battle_end',
        actorSide: 'enemy',
        targetSide: 'player',
        log: `[第${currentTurn}回合] 達到 ${maxTurns} 回合上限，${enemy.profile.name} 生命比例較高（${enemyPctDisplay}% vs ${playerPctDisplay}%），判定獲勝！`,
      });
    } else {
      winner = 'draw';
      emitEvent({
        turn: currentTurn,
        type: 'battle_end',
        log: `[第${currentTurn}回合] 達到 ${maxTurns} 回合上限，雙方生命比例相同（${playerPctDisplay}%），判定平手！`,
      });
    }
  }

  return {
    seed,
    winner,
    endReason,
    totalTurns: currentTurn,
    initialPlayer,
    initialEnemy,
    initialTimeline,
    events,
    finalPlayer: createSnapshot(player),
    finalEnemy: createSnapshot(enemy),
    playerStats: cloneStats(player.stats),
    enemyStats: cloneStats(enemy.stats),
  };
}
