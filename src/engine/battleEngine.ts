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
  ElementType,
  FighterProfile,
  SkillDefinition,
  SpecialMechanicId,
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
  SCHOOL_PASSIVE_ENHANCEMENT,
  STATUS_META,
  UPCOMING_TIMELINE_LENGTH,
} from './constants';
import { createSeededRng, generateBattleSeed } from './rng';

const TIME_EPSILON = 1e-6;
const RATIO_EPSILON = 1e-9;

/**
 * Approximate conversion from ATB timeline units to Pockie Ninja real-time battle seconds.
 * ESTIMATED conversion: standard ATB speed interval 1.25 corresponds to ~5.0s (`1.25 * 4 = 5.0s`, i.e. 4.0s per 1.0 ATB unit).
 */
const ATB_TIME_TO_BATTLE_SEC = 4;

/** Shared per-battle caps from official xxrz.pockie.cc combat mechanics. */
const MAX_STUNS_PER_BATTLE = 3; // Shared by Giant Waterfall & Great Strength
const MAX_DAZES_PER_BATTLE = 4; // Shared by Chidori, Thunderfall, & Flying Thunder God thundercloud
const MAX_MEDICAL_HEALS_PER_BATTLE = 3; // Shared by Mystical Palm & Pre-Healing Jutsu
const MAX_EIGHT_GATES = 8;

const FIVE_ELEMENTS: ReadonlySet<ElementType> = new Set<ElementType>([
  'fire',
  'water',
  'earth',
  'lightning',
  'wind',
]);

const NON_DAMAGING_MECHANICS: ReadonlySet<SpecialMechanicId> =
  new Set<SpecialMechanicId>([
    'sunset',
    'mist_hide',
    'liquor',
    'cursed_seal',
    'giant_waterfall',
    'great_mud_river',
    'earth_prison',
    'sexy_technique',
    'bloodboil',
    'detonating_clay',
    'flying_thunder_god',
    'snared',
    'tailed_beast_heart',
    'static_field',
    'mud_wall',
    'substitution',
    'death_mirage',
    'prayer',
    'eight_gates',
    'mystical_palm',
    'pre_healing',
    'creation_rebirth',
  ]);

const ONCE_PER_BATTLE_MECHANICS: ReadonlySet<SpecialMechanicId> =
  new Set<SpecialMechanicId>([
    'great_mud_river',
    'sexy_technique',
    'bloodboil',
    'detonating_clay',
    'static_field',
    'prayer',
    'creation_rebirth',
  ]);

const DEFAULT_MECHANIC_MULTIPLIERS: Partial<Record<SpecialMechanicId, number>> =
  {
    fireball: 1.3,
    balsam: 0.4,
    thunderfall: 0.8,
    chidori: 1.6,
    quickstep: 0.65,
    windstorm_array: 1.44,
    gale_palm: 1.08,
    rasengan: 1.8,
    lotus: 2.5,
    great_strength: 1.0,
    eight_trigram: 1.5,
    puppet: 0.48,
    bomb: 2.1,
    five_elem_seal: 1.0,
    dead_demon: 1.0,
    assassinate: 1.0,
    chakra_blade: 1.0,
  };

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
  /** Shared 3-stun cap received from Giant Waterfall / Great Strength. */
  stunCountReceived: number;
  /** Shared 4-daze cap received from Chidori / Thunderfall / Thundercloud. */
  dazeCountReceived: number;
  /** Shared 3-heal cap used across Mystical Palm & Pre-Healing Jutsu. */
  medicalHealCountUsed: number;
  /** Current number of Eight Inner Gates opened (0..8). */
  eightGatesOpened: number;
  /** True once Puppet has inflicted its 1x/battle Poison. */
  puppetPoisonApplied: boolean;
  /** True once Flying Thunder God has deployed its initial thundercloud. */
  ftgDeployed: boolean;
  /** Successful control count for Five Elements Seal (max 1/battle). */
  fiveElemSealAppliedCount: number;
  /** Successful control count for Dead Demon Consuming Seal (max 1/battle). */
  deadDemonAppliedCount: number;
  /** True while Static Field's shield remains > 0 on this combatant. */
  staticFieldActive: boolean;
  /** Accumulated actual HP damage taken while `clay_bomb` is active on this combatant. */
  clayBombDamage: number;
  /** Multiplicative permanent Defense factor (reduced by 20% per Earth Prison proc). */
  permanentDefMultiplier: number;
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

function removeStatus(
  combatant: CombatantRuntime,
  type: StatusEffectType,
): boolean {
  const before = combatant.statuses.length;
  combatant.statuses = combatant.statuses.filter((s) => s.type !== type);
  return combatant.statuses.length < before;
}

function isCrowdControlled(combatant: CombatantRuntime): boolean {
  return (
    hasStatus(combatant, 'stun') ||
    hasStatus(combatant, 'freeze') ||
    hasStatus(combatant, 'weak') ||
    hasStatus(combatant, 'charm')
  );
}

function getActiveCrowdControlType(
  combatant: CombatantRuntime,
): StatusEffectType {
  if (hasStatus(combatant, 'stun')) return 'stun';
  if (hasStatus(combatant, 'freeze')) return 'freeze';
  if (hasStatus(combatant, 'charm')) return 'charm';
  return 'weak';
}

function isSealed(combatant: CombatantRuntime): boolean {
  return hasStatus(combatant, 'seal');
}

function isSkillBlockedBySeal(
  combatant: CombatantRuntime,
  skill: SkillDefinition,
): boolean {
  if (hasStatus(combatant, 'seal')) {
    return true;
  }
  if (
    hasStatus(combatant, 'five_elem_seal') &&
    FIVE_ELEMENTS.has(skill.element)
  ) {
    return true;
  }
  return false;
}

function hasGenuineDebuff(combatant: CombatantRuntime): boolean {
  return combatant.statuses.some(
    (s) => s.remainingTurns > 0 && s.isDebuff && s.type !== 'thundercloud',
  );
}

function getCleansableDebuffs(combatant: CombatantRuntime): InternalStatus[] {
  return combatant.statuses.filter(
    (s) =>
      s.remainingTurns > 0 &&
      s.isDebuff &&
      s.type !== 'five_elem_seal' &&
      s.type !== 'thundercloud',
  );
}

function hasGenuineBuff(combatant: CombatantRuntime): boolean {
  if (combatant.shield > 0) {
    return true;
  }
  return combatant.statuses.some(
    (s) =>
      s.remainingTurns > 0 &&
      !s.isDebuff &&
      s.type !== 'sunset' &&
      s.type !== 'mist_hide' &&
      s.type !== 'cursed_seal',
  );
}

function isSpeedAffectingStatus(type: StatusEffectType): boolean {
  return (
    type === 'haste' ||
    type === 'slow' ||
    type === 'eight_gates' ||
    type === 'daze'
  );
}

function calculateEffectiveSpeed(
  baseSpeed: number,
  statuses: readonly ActiveStatus[],
): number {
  let hastePct = 0;
  let slowPct = 0;
  for (const status of statuses) {
    if (status.remainingTurns <= 0) continue;
    if (status.type === 'haste' || status.type === 'eight_gates') {
      hastePct += Math.max(0, status.magnitude);
    }
    if (status.type === 'slow' || status.type === 'daze') {
      slowPct += Math.max(0, status.magnitude);
    }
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
    stunCountReceived: 0,
    dazeCountReceived: 0,
    medicalHealCountUsed: 0,
    eightGatesOpened: 0,
    puppetPoisonApplied: false,
    ftgDeployed: false,
    fiveElemSealAppliedCount: 0,
    deadDemonAppliedCount: 0,
    staticFieldActive: false,
    clayBombDamage: 0,
    permanentDefMultiplier: 1,
  };
}

function formatTurnPrefix(turn: number): string {
  return turn === 0 ? '[開場]' : `[第${turn}回合]`;
}

function mapTimingToEventType(timing: TriggerTiming): BattleEventType {
  switch (timing) {
    case 'opening':
      return 'opening_skill';
    case 'before_enemy_turn':
      return 'before_enemy_skill';
    case 'turn_start':
      return 'turn_start_skill';
    case 'pre_attack':
      return 'pre_attack_skill';
    case 'on_attack':
      return 'active_skill';
    case 'before_hit':
      return 'before_hit_skill';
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
    case 'on_death':
      return 'on_death_skill';
  }
}

function isInternalBeforeHitSkill(skill: SkillDefinition): boolean {
  return Boolean(
    skill.isInternalRoll ||
      skill.specialMechanic === 'mud_wall' ||
      skill.specialMechanic === 'substitution',
  );
}

function isRangedSkill(skill?: SkillDefinition): boolean {
  if (!skill) return false;
  return Boolean(
    skill.isRanged ||
      skill.specialMechanic === 'fireball' ||
      skill.specialMechanic === 'bomb',
  );
}

function isDamagingSkill(skill: SkillDefinition): boolean {
  const mech = skill.specialMechanic;
  if (mech) {
    if (NON_DAMAGING_MECHANICS.has(mech)) {
      return false;
    }
    if (mech === 'crystal_blade' || DEFAULT_MECHANIC_MULTIPLIERS[mech]) {
      return true;
    }
  }
  return Boolean(skill.damageMultiplier && skill.damageMultiplier > 0);
}

function resolveSkillDamageMultiplier(skill: SkillDefinition): number {
  const mech = skill.specialMechanic;
  if (mech === 'crystal_blade') {
    return 1;
  }
  if (skill.damageMultiplier && skill.damageMultiplier > 0) {
    return skill.damageMultiplier;
  }
  if (mech && DEFAULT_MECHANIC_MULTIPLIERS[mech]) {
    return DEFAULT_MECHANIC_MULTIPLIERS[mech]!;
  }
  return 1;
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
  const enableSchoolPassives = options?.enableSchoolPassives ?? false;
  const schoolBonus = enableSchoolPassives ? SCHOOL_PASSIVE_ENHANCEMENT : 0;
  const schoolEffectMult = 1 + schoolBonus;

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

  function getBattleTimeSec(): number {
    return Math.max(0, currentTime * ATB_TIME_TO_BATTLE_SEC);
  }

  function isMistHideActiveOnField(): boolean {
    return hasStatus(player, 'mist_hide') || hasStatus(enemy, 'mist_hide');
  }

  function getEffectiveTriggerRate(
    actor: CombatantRuntime,
    skill: SkillDefinition,
  ): number {
    const baseRate =
      skill.specialMechanic === 'flying_thunder_god' && actor.ftgDeployed
        ? 30
        : Math.max(0, skill.triggerRate);
    const bloodboilBonus = hasStatus(actor, 'bloodboil') ? 0.15 : 0;
    return Math.max(
      0,
      Math.round(baseRate * (1 + schoolBonus + bloodboilBonus)),
    );
  }

  function getEffectiveChakraCost(
    actor: CombatantRuntime,
    skill: SkillDefinition,
  ): number {
    const baseCost =
      skill.specialMechanic === 'flying_thunder_god' && actor.ftgDeployed
        ? 0
        : Math.max(0, skill.chakraCost);
    return hasStatus(actor, 'double_chakra') ? baseCost * 2 : baseCost;
  }

  function applyDeadDemonHealReduction(
    recipient: CombatantRuntime,
    rawHeal: number,
  ): number {
    const clamped = Math.max(0, Math.round(rawHeal));
    if (clamped <= 0) return 0;
    if (hasStatus(recipient, 'dead_demon')) {
      return Math.max(1, Math.round(clamped * 0.3));
    }
    return clamped;
  }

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

  function recordClayBombDamage(
    victim: CombatantRuntime,
    hpLost: number,
  ): void {
    if (hpLost <= 0) return;
    const clay = victim.statuses.find(
      (s) => s.type === 'clay_bomb' && s.remainingTurns > 0,
    );
    if (clay) {
      victim.clayBombDamage += hpLost;
      clay.magnitude = victim.clayBombDamage;
    }
  }

  /**
   * Cross-side damage application (preserves `attacker.stats.damageDealt === defender.stats.damageTaken`).
   */
  function applyDamage(
    attacker: CombatantRuntime,
    defender: CombatantRuntime,
    rawIncomingDamage: number,
  ): { shieldAbsorbed: number; hpDirectedDamage: number; hpLost: number } {
    const incoming = Math.max(0, Math.round(rawIncomingDamage));
    const shieldAbsorbed = Math.min(defender.shield, incoming);
    defender.shield -= shieldAbsorbed;
    if (defender.shield <= 0) {
      defender.shield = 0;
      defender.staticFieldActive = false;
    }
    defender.stats.shieldAbsorbed += shieldAbsorbed;

    const hpDirectedDamage = incoming - shieldAbsorbed;
    const hpLost = Math.min(defender.hp, hpDirectedDamage);
    defender.hp -= hpLost;

    if (attacker.side !== defender.side) {
      attacker.stats.damageDealt += hpLost;
      defender.stats.damageTaken += hpLost;
    }

    recordClayBombDamage(defender, hpLost);

    return { shieldAbsorbed, hpDirectedDamage, hpLost };
  }

  /**
   * Self-inflicted recoil damage (Rasengan 30%, Bloodboil 20%).
   * Deducts self HP directly without corrupting cross-side `damageDealt === damageTaken`.
   */
  function applySelfRecoilDamage(
    actor: CombatantRuntime,
    rawRecoil: number,
  ): number {
    const incoming = Math.max(0, Math.round(rawRecoil));
    const hpLost = Math.min(actor.hp, incoming);
    actor.hp -= hpLost;
    return hpLost;
  }

  function isSkillReady(
    combatant: CombatantRuntime,
    opponent: CombatantRuntime,
    skill: SkillDefinition,
    incomingWasRanged: boolean = false,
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

    const mech = skill.specialMechanic;
    if (mech && ONCE_PER_BATTLE_MECHANICS.has(mech) && uses >= 1) {
      return false;
    }
    if (mech === 'five_elem_seal' && combatant.fiveElemSealAppliedCount >= 1) {
      return false;
    }
    if (mech === 'dead_demon' && combatant.deadDemonAppliedCount >= 1) {
      return false;
    }
    if (
      (mech === 'mystical_palm' || mech === 'pre_healing') &&
      combatant.medicalHealCountUsed >= MAX_MEDICAL_HEALS_PER_BATTLE
    ) {
      return false;
    }
    if (mech === 'eight_gates' && combatant.eightGatesOpened >= MAX_EIGHT_GATES) {
      return false;
    }
    if (mech === 'windstorm_array' && incomingWasRanged) {
      return false;
    }
    if (mech === 'tailed_beast_heart') {
      if (getCleansableDebuffs(combatant).length === 0) {
        return false;
      }
    } else if (mech === 'giant_waterfall' || skill.requiresSelfDebuff) {
      if (!hasGenuineDebuff(combatant)) {
        return false;
      }
      if (
        mech === 'giant_waterfall' &&
        opponent.stunCountReceived >= MAX_STUNS_PER_BATTLE
      ) {
        return false;
      }
    }
    if (mech === 'sexy_technique' || skill.requiresTargetBuff) {
      if (!hasGenuineBuff(opponent)) {
        return false;
      }
    }

    return true;
  }

  function isSkillEligibleAndAffordable(
    combatant: CombatantRuntime,
    opponent: CombatantRuntime,
    skill: SkillDefinition,
    incomingWasRanged: boolean = false,
  ): boolean {
    if (isSkillBlockedBySeal(combatant, skill)) {
      return false;
    }
    if (!isSkillReady(combatant, opponent, skill, incomingWasRanged)) {
      return false;
    }
    return combatant.chakra >= getEffectiveChakraCost(combatant, skill);
  }

  function tryTriggerOnDeath(
    dying: CombatantRuntime,
    other: CombatantRuntime,
    turn: number,
  ): boolean {
    if (battleEnded || dying.hp > 0) {
      return false;
    }
    // Stun, Freeze, Seal, or Charm blocks Creation Rebirth / on_death activation
    if (
      hasStatus(dying, 'stun') ||
      hasStatus(dying, 'freeze') ||
      hasStatus(dying, 'seal') ||
      hasStatus(dying, 'charm')
    ) {
      return false;
    }

    for (const skill of dying.skills) {
      if (skill.timing !== 'on_death') continue;
      if (!isSkillEligibleAndAffordable(dying, other, skill)) continue;

      let reviveRate: number;
      if (skill.specialMechanic === 'creation_rebirth') {
        const battleTimeSec = getBattleTimeSec();
        const decayed = clamp(100 - 12 * Math.sqrt(battleTimeSec / 2), 0, 100);
        const bloodboilBonus = hasStatus(dying, 'bloodboil') ? 0.15 : 0;
        reviveRate = clamp(
          decayed * (1 + schoolBonus + bloodboilBonus),
          0,
          100,
        );
      } else {
        reviveRate = getEffectiveTriggerRate(dying, skill);
      }

      if (reviveRate > 0 && (reviveRate >= 100 || rng() * 100 < reviveRate)) {
        const cost = getEffectiveChakraCost(dying, skill);
        const chakraSpent = Math.min(dying.chakra, cost);
        dying.chakra -= chakraSpent;
        if (chakraSpent > 0) {
          removeStatus(dying, 'death_mirage');
        }
        dying.stats.skillsTriggered += 1;

        const prevUses = dying.skillUses.get(skill.id) ?? 0;
        dying.skillUses.set(skill.id, prevUses + 1);

        if (skill.cooldown && skill.cooldown > 0) {
          dying.cooldowns.set(skill.id, {
            remaining: skill.cooldown,
            skipTurnEndTick: false,
          });
        }

        const healRatio = skill.healMaxHpRatio ?? 0.25;
        const rawHeal =
          (skill.healAmount ?? 0) +
          dying.profile.maxHp * healRatio * schoolEffectMult;
        const revivedHp = Math.min(
          dying.profile.maxHp,
          Math.max(1, applyDeadDemonHealReduction(dying, rawHeal)),
        );
        dying.hp = revivedHp;
        dying.stats.healingDone += revivedHp;

        emitEvent({
          turn,
          type: 'revive',
          actorSide: dying.side,
          targetSide: dying.side,
          skillId: skill.id,
          skillName: skill.name,
          element: skill.element,
          timing: 'on_death',
          chakraSpent,
          heal: revivedHp,
          log: `${formatTurnPrefix(turn)} ${dying.profile.name} 使用 ${skill.name}，逆轉死劫復活並回復 ${revivedHp} 點生命！`,
        });
        return true;
      }
    }

    return false;
  }

  function checkAndEmitKo(turn: number): boolean {
    if (battleEnded) {
      return true;
    }

    if (player.hp <= 0) {
      tryTriggerOnDeath(player, enemy, turn);
    }
    if (enemy.hp <= 0) {
      tryTriggerOnDeath(enemy, player, turn);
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

  function applyStatusEffect(
    source: CombatantRuntime,
    target: CombatantRuntime,
    app: StatusApplication,
    sourceSkillId: string,
    turn: number,
    activeTurnOwnerSide: CombatantSide | null,
    isPostMainPhase: boolean,
    allowOnZeroHp: boolean = false,
  ): string | null {
    if (!allowOnZeroHp && target.hp <= 0) {
      return null;
    }
    // Mist-Hide field aura grants Burn/Ignite immunity to BOTH combatants
    if (app.type === 'burn' && isMistHideActiveOnField()) {
      return null;
    }

    const chance = app.chance ?? 100;
    if (chance < 100 && rng() * 100 >= chance) {
      return null;
    }

    // Cursed Seal of Heaven halves incoming sealing debuff durations
    let effectiveDuration = app.duration;
    if (
      hasStatus(target, 'cursed_seal') &&
      (app.type === 'five_elem_seal' ||
        app.type === 'dead_demon' ||
        app.type === 'seal')
    ) {
      effectiveDuration = Math.max(1, Math.floor(app.duration / 2));
    }

    const meta = STATUS_META[app.type];
    const skipTurnEndTick =
      activeTurnOwnerSide !== null &&
      target.side === activeTurnOwnerSide &&
      isPostMainPhase;

    if (app.type === 'clay_bomb') {
      target.clayBombDamage = 0;
    }

    const existing = target.statuses.find((s) => s.type === app.type);
    if (existing) {
      existing.remainingTurns = Math.max(
        existing.remainingTurns,
        effectiveDuration,
      );
      existing.magnitude =
        app.type === 'clay_bomb'
          ? target.clayBombDamage
          : Math.max(existing.magnitude, app.magnitude);
      existing.sourceSkillId = sourceSkillId;
      existing.skipTurnEndTick = existing.skipTurnEndTick || skipTurnEndTick;
    } else {
      target.statuses.push({
        type: app.type,
        name: meta.label,
        remainingTurns: effectiveDuration,
        magnitude: app.magnitude,
        sourceSkillId,
        isDebuff: meta.isDebuff,
        skipTurnEndTick,
      });
    }

    if (isSpeedAffectingStatus(app.type)) {
      refreshCombatantSpeed(target, currentTime);
    }

    const durationDisplay =
      effectiveDuration >= 900 ? '永久' : `持續 ${effectiveDuration} 回合`;

    emitEvent({
      turn,
      type: 'status_applied',
      actorSide: source.side,
      targetSide: target.side,
      skillId: sourceSkillId,
      statusType: app.type,
      log: `${formatTurnPrefix(turn)} ${target.profile.name} 獲得狀態【${meta.label}】（${durationDisplay}）`,
    });

    return meta.label;
  }

  function tryApplyCappedStun(
    source: CombatantRuntime,
    target: CombatantRuntime,
    sourceSkillId: string,
    duration: number,
    turn: number,
    activeTurnOwnerSide: CombatantSide | null,
    isPostMainPhase: boolean,
    allowOnZeroHp: boolean = false,
  ): boolean {
    if (target.stunCountReceived >= MAX_STUNS_PER_BATTLE) {
      return false;
    }
    const applied = applyStatusEffect(
      source,
      target,
      { type: 'stun', duration, magnitude: 1 },
      sourceSkillId,
      turn,
      activeTurnOwnerSide,
      isPostMainPhase,
      allowOnZeroHp,
    );
    if (applied) {
      target.stunCountReceived += 1;
      return true;
    }
    return false;
  }

  function tryApplyCappedDaze(
    source: CombatantRuntime,
    target: CombatantRuntime,
    sourceSkillId: string,
    turn: number,
    activeTurnOwnerSide: CombatantSide | null,
    isPostMainPhase: boolean,
  ): boolean {
    if (target.hp <= 0 || target.dazeCountReceived >= MAX_DAZES_PER_BATTLE) {
      return false;
    }
    const alreadyDazed = hasStatus(target, 'daze');
    const applied = applyStatusEffect(
      source,
      target,
      { type: 'daze', duration: 1, magnitude: 35 },
      sourceSkillId,
      turn,
      activeTurnOwnerSide,
      isPostMainPhase,
    );
    if (applied) {
      target.dazeCountReceived += 1;
      if (alreadyDazed) {
        // Push next action back slightly even when refreshing an active Daze
        target.nextActionTime = roundTime(
          target.nextActionTime + target.profile.speed * 0.35,
        );
      }
      return true;
    }
    return false;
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
      if (!isSkillEligibleAndAffordable(combatant, opponent, skill)) {
        continue;
      }
      const effectiveRate = getEffectiveTriggerRate(combatant, skill);
      if (rng() * 100 < effectiveRate) {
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

  /**
   * Turn 0 `opening` skills roll sequentially per equipped skill (faster combatant first).
   */
  function rollOpeningSkills(
    actor: CombatantRuntime,
    opponent: CombatantRuntime,
  ): void {
    if (battleEnded || actor.hp <= 0 || opponent.hp <= 0) {
      return;
    }
    for (const skill of actor.skills) {
      if (skill.timing !== 'opening') continue;
      if (battleEnded || actor.hp <= 0 || opponent.hp <= 0) break;
      if (isSealed(actor) || isCrowdControlled(actor)) break;
      if (!isSkillEligibleAndAffordable(actor, opponent, skill)) continue;

      const effectiveRate = getEffectiveTriggerRate(actor, skill);
      if (effectiveRate >= 100 ? rng() >= 0 : rng() * 100 < effectiveRate) {
        executeSkillAction(
          actor,
          opponent,
          skill,
          0,
          null,
          false,
          false,
          false,
        );
        if (checkAndEmitKo(0)) {
          return;
        }
      }
    }
  }

  /**
   * Authentic Pockie Ninja shared candidate pool for non-opening, non-main-attack timings:
   * - Eligible skills with `effectiveTriggerRate >= 100` activate independently in slot order.
   * - Eligible skills with `effectiveTriggerRate < 100` share a SINGLE weighted candidate interval
   *   `roll = rng() * Math.max(100, sumRates)`, activating at most ONE `< 100%` skill per timing check.
   */
  function rollTimingSkillsSharedPool(
    actor: CombatantRuntime,
    opponent: CombatantRuntime,
    timing: Exclude<TriggerTiming, 'opening' | 'on_attack' | 'low_hp' | 'on_death'>,
    turn: number,
    activeTurnOwnerSide: CombatantSide | null,
    isCounter: boolean,
    isPostMainPhase: boolean,
    optionsFilter?: {
      excludeInternalBeforeHit?: boolean;
      incomingWasRanged?: boolean;
    },
  ): void {
    if (battleEnded || actor.hp <= 0 || opponent.hp <= 0) {
      return;
    }
    if (isSealed(actor) || isCrowdControlled(actor)) {
      return;
    }

    const excludeInternal = optionsFilter?.excludeInternalBeforeHit ?? false;
    const incomingWasRanged = optionsFilter?.incomingWasRanged ?? false;

    // Pass 1: >= 100% effective rate skills fire independently
    for (const skill of actor.skills) {
      if (skill.timing !== timing) continue;
      if (excludeInternal && isInternalBeforeHitSkill(skill)) continue;
      if (battleEnded || actor.hp <= 0 || opponent.hp <= 0) return;
      if (isSealed(actor) || isCrowdControlled(actor)) return;
      if (
        !isSkillEligibleAndAffordable(
          actor,
          opponent,
          skill,
          incomingWasRanged,
        )
      ) {
        continue;
      }

      const rate = getEffectiveTriggerRate(actor, skill);
      if (rate >= 100) {
        // Consume rng() identically to sequential 100% roll so existing seeded tests stay deterministic
        rng();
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

    if (
      battleEnded ||
      actor.hp <= 0 ||
      opponent.hp <= 0 ||
      isSealed(actor) ||
      isCrowdControlled(actor)
    ) {
      return;
    }

    // Pass 2: < 100% effective rate skills share ONE candidate pool
    const sub100Candidates: Array<{ skill: SkillDefinition; rate: number }> =
      [];
    for (const skill of actor.skills) {
      if (skill.timing !== timing) continue;
      if (excludeInternal && isInternalBeforeHitSkill(skill)) continue;
      if (
        !isSkillEligibleAndAffordable(
          actor,
          opponent,
          skill,
          incomingWasRanged,
        )
      ) {
        continue;
      }
      const rate = getEffectiveTriggerRate(actor, skill);
      if (rate > 0 && rate < 100) {
        sub100Candidates.push({ skill, rate });
      }
    }

    if (sub100Candidates.length === 0) {
      return;
    }

    const sumRates = sub100Candidates.reduce((sum, c) => sum + c.rate, 0);
    const roll = rng() * Math.max(100, sumRates);
    let selected: SkillDefinition | undefined;
    let cumulative = 0;

    for (const candidate of sub100Candidates) {
      cumulative += candidate.rate;
      if (roll < cumulative) {
        selected = candidate.skill;
        break;
      }
    }
    if (sumRates >= 100 && !selected) {
      selected = sub100Candidates[sub100Candidates.length - 1].skill;
    }

    if (selected) {
      executeSkillAction(
        actor,
        opponent,
        selected,
        turn,
        activeTurnOwnerSide,
        false,
        isCounter,
        isPostMainPhase,
      );
      checkAndEmitKo(turn);
    }
  }

  function computeRawAttackPreviewDamage(
    attacker: CombatantRuntime,
    defender: CombatantRuntime,
    skill: SkillDefinition | undefined,
    damageMultiplier: number,
  ): number {
    if (skill?.specialMechanic === 'crystal_blade') {
      return 1;
    }
    const atkUpPct = getStatusMagnitudeSum(attacker, 'atk_up');
    const cursedSealAtkPct = hasStatus(attacker, 'cursed_seal')
      ? Math.max(
          0,
          ((attacker.profile.maxHp - attacker.hp) / attacker.profile.maxHp) *
            100,
        ) * 0.5
      : 0;
    const totalAtkUpPct = atkUpPct + cursedSealAtkPct;
    const defDownPct = getStatusMagnitudeSum(defender, 'def_down');
    const effectiveDefense =
      defender.profile.defense *
      defender.permanentDefMultiplier *
      Math.max(0, 1 - defDownPct / 100);
    const multScale = skill ? schoolEffectMult : 1;

    const formulaDmg = Math.max(
      MIN_ATTACK_DAMAGE,
      Math.round(
        attacker.profile.attack *
          damageMultiplier *
          multScale *
          (1 + totalAtkUpPct / 100) *
          (1 + defDownPct / 100) -
          effectiveDefense * 0.65,
      ),
    );
    const maxHpRatio =
      skill?.targetMaxHpDamageRatio ??
      (skill?.specialMechanic === 'great_strength' ? 0.07 : 0);
    const maxHpBonus =
      maxHpRatio > 0
        ? Math.round(defender.profile.maxHp * maxHpRatio * multScale)
        : 0;
    const total = formulaDmg + maxHpBonus;
    return hasStatus(attacker, 'dead_demon')
      ? Math.max(1, Math.round(total * 0.3))
      : total;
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

    const mech = skill?.specialMechanic;
    const attackIsRanged = isRangedSkill(skill);

    // 0a. Bomb kickback check: opponent can kick Bomb back using opponent's Attack!
    if (mech === 'bomb' && !isCrowdControlled(defender)) {
      // ESTIMATED turn-based slope approximating xxrz.pockie.cc time-scaling kickback chance (10% -> max 50%)
      const kickbackChance = Math.min(50, 10 + turn * 1.5);
      if (rng() * 100 < kickbackChance) {
        if (hasStatus(attacker, 'invincible')) {
          emitEvent({
            turn,
            type: eventType,
            actorSide: attacker.side,
            targetSide: attacker.side,
            skillId: skill?.id,
            skillName: actionName,
            element: skill?.element,
            timing: skill?.timing,
            chakraSpent,
            damage: 0,
            log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 使用 ${actionName}，被 ${defender.profile.name} 踢回，但因【無敵】免疫傷害`,
          });
          return;
        }
        const rawKickback = computeRawAttackPreviewDamage(
          defender,
          attacker,
          skill,
          damageMultiplier,
        );
        const { shieldAbsorbed, hpDirectedDamage } = applyDamage(
          defender,
          attacker,
          rawKickback,
        );
        emitEvent({
          turn,
          type: eventType,
          actorSide: attacker.side,
          targetSide: attacker.side,
          skillId: skill?.id,
          skillName: actionName,
          element: skill?.element,
          timing: skill?.timing,
          chakraSpent,
          damage: hpDirectedDamage,
          shieldAbsorbed: shieldAbsorbed > 0 ? shieldAbsorbed : undefined,
          log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 使用 ${actionName}，遭 ${defender.profile.name} 一腳踢回反炸自身，造成 ${hpDirectedDamage} 點傷害`,
        });
        checkAndEmitKo(turn);
        return;
      }
    }

    // 0b. Fireball vs Frozen target immunity (xxrz.pockie.cc wiki: Frozen targets take 0 damage from Fireball)
    if (mech === 'fireball' && hasStatus(defender, 'freeze')) {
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
        log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 使用 ${actionName}，${defender.profile.name} 處於【冰凍】狀態免疫傷害`,
      });
      return;
    }

    // 0c. Mist-Hide preemptive nullify & counterattack (scales with battle time up to 35%)
    if (
      !isCounter &&
      hasStatus(defender, 'mist_hide') &&
      !isCrowdControlled(defender)
    ) {
      const mistChance = Math.min(35, Math.sqrt(getBattleTimeSec() / 2) * 3.5);
      if (mistChance > 0 && rng() * 100 < mistChance) {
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
          log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 使用 ${actionName}，被 ${defender.profile.name} 藉【霧隱】先制無效化！`,
        });
        if (defender.hp > 0 && attacker.hp > 0) {
          resolveAttackDamageAndReactions(defender, attacker, {
            skill: undefined,
            actionName: '霧隱反擊',
            eventType: 'on_damaged_skill',
            damageMultiplier: 1.0,
            chakraSpent: 0,
            turn,
            activeTurnOwnerSide,
            allowReactions: false,
            isCounter: true,
            isPostMainPhase: true,
          });
          checkAndEmitKo(turn);
        }
        return;
      }
    }

    const targetFrozenForShatter =
      hasStatus(defender, 'freeze') && (!skill || skill.element !== 'fire');

    // 1. Dodge check (unless guaranteedHit or Frozen non-fire shatter)
    if (!skill?.guaranteedHit && !targetFrozenForShatter) {
      const dodgeBonus = getStatusMagnitudeSum(defender, 'dodge_up');
      const snaredPenalty = getStatusMagnitudeSum(defender, 'snared');
      const drunkAttackerBonus = hasStatus(attacker, 'drunk') ? 12 : 0;
      const cappedBuffedDodge = Math.min(
        MAX_DODGE_RATE,
        defender.profile.dodgeRate + dodgeBonus,
      );
      const baseDodge = Math.max(defender.profile.dodgeRate, cappedBuffedDodge);
      const effectiveDodgeRate = clamp(
        baseDodge + drunkAttackerBonus - snaredPenalty,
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
          rollTimingSkillsSharedPool(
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

    // 1b. Defender `before_hit` phase (Static Field, Prayer Invincible, Substitution / Mud Wall)
    if (!isCounter && defender.hp > 0) {
      if (!isSealed(defender) && !isCrowdControlled(defender)) {
        // Non-internal `before_hit` shared pool (e.g. Static Field 24%)
        rollTimingSkillsSharedPool(
          defender,
          attacker,
          'before_hit',
          turn,
          activeTurnOwnerSide,
          true,
          isPostMainPhase,
          {
            excludeInternalBeforeHit: true,
            incomingWasRanged: attackIsRanged,
          },
        );
        if (battleEnded) return;
      }

      // Prayer `invincible` check -> incoming attack deals 0 damage!
      if (hasStatus(defender, 'invincible')) {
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
          isCounter: isCounter || undefined,
          log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 使用 ${actionName}，${defender.profile.name} 處於【無敵】狀態免疫傷害`,
        });
        return;
      }

      // Internal-roll `before_hit` skills (Substitution 17% & Mud Wall 19% — mutually exclusive on same hit!)
      if (!isCrowdControlled(defender)) {
        for (const bhSkill of defender.skills) {
          if (
            bhSkill.timing !== 'before_hit' ||
            !isInternalBeforeHitSkill(bhSkill)
          ) {
            continue;
          }
          if (
            !isSkillEligibleAndAffordable(
              defender,
              attacker,
              bhSkill,
              attackIsRanged,
            )
          ) {
            continue;
          }
          // Mud Wall only blocks & reflects melee attacks
          if (bhSkill.specialMechanic === 'mud_wall' && attackIsRanged) {
            continue;
          }

          const internalRate = getEffectiveTriggerRate(defender, bhSkill);
          if (internalRate > 0 && rng() * 100 < internalRate) {
            const bhCost = getEffectiveChakraCost(defender, bhSkill);
            const bhSpent = Math.min(defender.chakra, bhCost);
            defender.chakra -= bhSpent;
            if (bhSpent > 0) {
              removeStatus(defender, 'death_mirage');
            }
            defender.stats.skillsTriggered += 1;
            defender.skillUses.set(
              bhSkill.id,
              (defender.skillUses.get(bhSkill.id) ?? 0) + 1,
            );
            if (bhSkill.cooldown && bhSkill.cooldown > 0) {
              defender.cooldowns.set(bhSkill.id, {
                remaining: bhSkill.cooldown,
                skipTurnEndTick: activeTurnOwnerSide === defender.side,
              });
            }

            if (bhSkill.specialMechanic === 'mud_wall') {
              const incomingPreview = computeRawAttackPreviewDamage(
                attacker,
                defender,
                skill,
                damageMultiplier,
              );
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
                log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 使用 ${actionName}，被 ${defender.profile.name} 的 ${bhSkill.name} 完全擋下！`,
              });

              let rawReflected = Math.max(
                1,
                Math.round(incomingPreview * 0.6 * schoolEffectMult),
              );
              if (hasStatus(defender, 'dead_demon')) {
                rawReflected = Math.max(1, Math.round(rawReflected * 0.3));
              }
              const {
                shieldAbsorbed: refShield,
                hpDirectedDamage: refHpDmg,
              } = applyDamage(defender, attacker, rawReflected);

              emitEvent({
                turn,
                type: 'reflect',
                actorSide: defender.side,
                targetSide: attacker.side,
                skillId: bhSkill.id,
                skillName: bhSkill.name,
                element: bhSkill.element,
                timing: 'before_hit',
                chakraSpent: bhSpent,
                damage: refHpDmg,
                shieldAbsorbed: refShield > 0 ? refShield : undefined,
                isCounter: true,
                log: `${formatTurnPrefix(turn)} ${defender.profile.name} 使用 ${bhSkill.name}，反射造成 ${refHpDmg} 點傷害`,
              });
              checkAndEmitKo(turn);
              return;
            }

            // Substitution Technique (or generic internal evade): evades completely & copies attacker's burn
            defender.stats.dodges += 1;
            emitEvent({
              turn,
              type: 'before_hit_skill',
              actorSide: defender.side,
              targetSide: defender.side,
              skillId: bhSkill.id,
              skillName: bhSkill.name,
              element: bhSkill.element,
              timing: 'before_hit',
              chakraSpent: bhSpent,
              log: `${formatTurnPrefix(turn)} ${defender.profile.name} 使用 ${bhSkill.name}，化為替身閃過攻擊`,
            });

            const attackerBurn = attacker.statuses.find(
              (s) => s.type === 'burn' && s.remainingTurns > 0,
            );
            if (attackerBurn) {
              applyStatusEffect(
                attacker,
                defender,
                {
                  type: 'burn',
                  duration: attackerBurn.remainingTurns,
                  magnitude: attackerBurn.magnitude,
                },
                bhSkill.id,
                turn,
                activeTurnOwnerSide,
                isPostMainPhase,
              );
            }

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
              log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 使用 ${actionName}，被替身術完全規避！`,
            });
            return;
          }
        }
      }
    }

    // 2. Base damage calculation
    let baseDamage: number;
    if (mech === 'crystal_blade') {
      baseDamage = 1;
    } else {
      const atkUpPct = getStatusMagnitudeSum(attacker, 'atk_up');
      const cursedSealAtkPct = hasStatus(attacker, 'cursed_seal')
        ? Math.max(
            0,
            ((attacker.profile.maxHp - attacker.hp) / attacker.profile.maxHp) *
              100,
          ) * 0.5
        : 0;
      const totalAtkUpPct = atkUpPct + cursedSealAtkPct;
      const defDownPct = getStatusMagnitudeSum(defender, 'def_down');
      const effectiveDefense =
        defender.profile.defense *
        defender.permanentDefMultiplier *
        Math.max(0, 1 - defDownPct / 100);
      const multScale = skill ? schoolEffectMult : 1;

      const formulaDamage = Math.max(
        MIN_ATTACK_DAMAGE,
        Math.round(
          attacker.profile.attack *
            damageMultiplier *
            multScale *
            (1 + totalAtkUpPct / 100) *
            (1 + defDownPct / 100) -
            effectiveDefense * 0.65,
        ),
      );
      const maxHpBonusRatio =
        skill?.targetMaxHpDamageRatio ??
        (mech === 'great_strength' ? 0.07 : 0);
      const maxHpBonusDmg =
        maxHpBonusRatio > 0
          ? Math.round(
              defender.profile.maxHp * maxHpBonusRatio * multScale,
            )
          : 0;
      baseDamage = formulaDamage + maxHpBonusDmg;
    }

    // 3. Critical hit check (always >= 230%!)
    const critUpPct = getStatusMagnitudeSum(attacker, 'crit_up');
    const drunkCritPenalty = hasStatus(attacker, 'drunk') ? 3 : 0;
    const effectiveCritRate = clamp(
      attacker.profile.critRate +
        (skill?.bonusCritRate ?? 0) +
        critUpPct -
        drunkCritPenalty,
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

    // 3b. Sunset 5-element 2x damage bonus
    if (
      skill &&
      FIVE_ELEMENTS.has(skill.element) &&
      hasStatus(attacker, 'sunset')
    ) {
      const sunsetChance = Math.min(30, Math.sqrt(getBattleTimeSec() / 2) * 3);
      if (sunsetChance > 0 && rng() * 100 < sunsetChance) {
        postCritDamage *= 2;
      }
    }

    // 3c. Frozen shatter 2x damage bonus against Frozen target hit by non-Fire attack
    if (targetFrozenForShatter) {
      postCritDamage *= 2;
    }

    // 3d. Dead Demon Consuming Seal 70% outgoing damage reduction
    if (hasStatus(attacker, 'dead_demon')) {
      postCritDamage = Math.max(1, Math.round(postCritDamage * 0.3));
    }

    // 4. Block check (reduces damage by 40%; frozen targets cannot block)
    let isBlock = false;
    let finalIncomingDamage = postCritDamage;
    if (!targetFrozenForShatter) {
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
      isBlock = effectiveBlockRate > 0 && rng() * 100 < effectiveBlockRate;
      if (isBlock) {
        finalIncomingDamage = Math.max(
          1,
          Math.round(postCritDamage * (1 - BLOCK_DAMAGE_REDUCTION)),
        );
        defender.stats.blocks += 1;
      }
    }

    // 4b. Static Field vs Lightning damage: reduces damage by 1/3 & restores 1 shield per 3 dmg
    if (
      skill?.element === 'lightning' &&
      defender.staticFieldActive &&
      defender.shield > 0
    ) {
      const restoredShield = Math.floor(finalIncomingDamage / 3);
      defender.shield += restoredShield;
      finalIncomingDamage = Math.max(
        0,
        Math.round((finalIncomingDamage * 2) / 3),
      );
    }

    // 5. Shield absorption & HP deduction
    const { shieldAbsorbed, hpDirectedDamage } = applyDamage(
      attacker,
      defender,
      finalIncomingDamage,
    );

    if (targetFrozenForShatter) {
      removeStatus(defender, 'freeze');
    }
    if (skill?.element === 'lightning') {
      removeStatus(defender, 'charm');
    }
    if (mech === 'crystal_blade') {
      removeStatus(defender, 'burn');
      removeStatus(defender, 'bloodboil');
    }

    // 6. Optional secondary skill effects on self / target (cleanse, heal, lifesteal, shield, chakra)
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
    const rawDirectHeal = skill
      ? ((skill.healAmount ?? 0) +
          (skill.healMaxHpRatio ?? 0) * attacker.profile.maxHp) *
        schoolEffectMult
      : 0;
    const lifestealRatio =
      skill?.lifestealRatio ?? (mech === 'assassinate' ? 0.5 : 0);
    const rawLifesteal =
      lifestealRatio > 0 && hpDirectedDamage > 0
        ? hpDirectedDamage * lifestealRatio
        : 0;
    const totalRawHeal = rawDirectHeal + rawLifesteal;
    if (totalRawHeal > 0) {
      const modifiedHeal = applyDeadDemonHealReduction(attacker, totalRawHeal);
      healed = Math.min(attacker.profile.maxHp - attacker.hp, modifiedHeal);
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
          ((skill.shieldAmount ?? 0) +
            (skill.shieldMaxHpRatio ?? 0) * attacker.profile.maxHp) *
            schoolEffectMult,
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
    const drainRatio =
      skill?.chakraDrainMaxRatio ?? (mech === 'chakra_blade' ? 0.15 : 0);
    const flatDrain = skill?.chakraDrain ?? 0;
    if ((flatDrain > 0 || drainRatio > 0) && defender.hp > 0) {
      const refMaxChakra = skill?.chakraDrainFromTargetMax
        ? defender.profile.maxChakra
        : attacker.profile.maxChakra;
      const requestedDrain = Math.round(flatDrain + refMaxChakra * drainRatio);
      chakraDrained = Math.min(defender.chakra, Math.max(0, requestedDrain));
      defender.chakra -= chakraDrained;
      if (skill?.chakraDrainSteal && chakraDrained > 0) {
        const stolen = Math.min(
          attacker.profile.maxChakra - attacker.chakra,
          chakraDrained,
        );
        attacker.chakra += stolen;
        chakraRestored += stolen;
      }
    }

    // Build crisp Traditional Chinese combat log effect clause
    const effects: string[] = [];
    const hitPrefix = [
      targetFrozenForShatter ? '碎冰雙倍' : '',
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

    // 7. Bespoke authentic on-hit status mechanics & generic statuses
    const handledSelfStatuses = new Set<StatusEffectType>();
    const handledTargetStatuses = new Set<StatusEffectType>();

    if (skill) {
      if (mech === 'fireball' || mech === 'balsam') {
        handledTargetStatuses.add('burn');
        if (
          hpDirectedDamage > 0 &&
          defender.hp > 0 &&
          hasStatus(defender, 'drunk') &&
          !isMistHideActiveOnField()
        ) {
          const burnTick = Math.max(1, Math.round(hpDirectedDamage * 0.4));
          applyStatusEffect(
            attacker,
            defender,
            { type: 'burn', duration: 3, magnitude: burnTick },
            skill.id,
            turn,
            activeTurnOwnerSide,
            isPostMainPhase,
          );
        }
      } else if (mech === 'crystal_blade') {
        handledTargetStatuses.add('freeze');
        removeStatus(defender, 'burn');
        removeStatus(defender, 'bloodboil');
        if (defender.hp > 0) {
          applyStatusEffect(
            attacker,
            defender,
            { type: 'freeze', duration: 3, magnitude: 1 },
            skill.id,
            turn,
            activeTurnOwnerSide,
            isPostMainPhase,
          );
        }
      } else if (mech === 'chidori' || mech === 'thunderfall') {
        handledTargetStatuses.add('daze');
        tryApplyCappedDaze(
          attacker,
          defender,
          skill.id,
          turn,
          activeTurnOwnerSide,
          isPostMainPhase,
        );
      } else if (mech === 'lotus') {
        handledSelfStatuses.add('weak');
        handledSelfStatuses.add('def_down');
        if (attacker.hp > 0) {
          applyStatusEffect(
            attacker,
            attacker,
            { type: 'weak', duration: 1, magnitude: 1 },
            skill.id,
            turn,
            activeTurnOwnerSide,
            isPostMainPhase,
          );
          applyStatusEffect(
            attacker,
            attacker,
            { type: 'def_down', duration: 2, magnitude: 30 },
            skill.id,
            turn,
            activeTurnOwnerSide,
            isPostMainPhase,
          );
        }
      } else if (mech === 'great_strength') {
        handledTargetStatuses.add('stun');
        // Inflicts stun even on a 0-HP lethal blow so Creation Rebirth is suppressed while stunned!
        tryApplyCappedStun(
          attacker,
          defender,
          skill.id,
          1,
          turn,
          activeTurnOwnerSide,
          isPostMainPhase,
          true,
        );
      } else if (mech === 'eight_trigram') {
        handledTargetStatuses.add('double_chakra');
        if (defender.hp > 0) {
          applyStatusEffect(
            attacker,
            defender,
            { type: 'double_chakra', duration: 999, magnitude: 100 },
            skill.id,
            turn,
            activeTurnOwnerSide,
            isPostMainPhase,
          );
        }
      } else if (mech === 'puppet') {
        handledTargetStatuses.add('poison');
        if (!attacker.puppetPoisonApplied && defender.hp > 0) {
          attacker.puppetPoisonApplied = true;
          const poisonDmg = Math.max(
            1,
            Math.round(defender.profile.maxHp * 0.03),
          );
          applyStatusEffect(
            attacker,
            defender,
            { type: 'poison', duration: 12, magnitude: poisonDmg },
            skill.id,
            turn,
            activeTurnOwnerSide,
            isPostMainPhase,
          );
        }
      } else if (mech === 'five_elem_seal') {
        handledTargetStatuses.add('five_elem_seal');
        if (defender.hp > 0 && attacker.fiveElemSealAppliedCount < 1) {
          const label = applyStatusEffect(
            attacker,
            defender,
            { type: 'five_elem_seal', duration: 5, magnitude: 1 },
            skill.id,
            turn,
            activeTurnOwnerSide,
            isPostMainPhase,
          );
          if (label) {
            attacker.fiveElemSealAppliedCount += 1;
          }
        }
      } else if (mech === 'dead_demon') {
        handledTargetStatuses.add('dead_demon');
        if (defender.hp > 0 && attacker.deadDemonAppliedCount < 1) {
          const label = applyStatusEffect(
            attacker,
            defender,
            { type: 'dead_demon', duration: 5, magnitude: 70 },
            skill.id,
            turn,
            activeTurnOwnerSide,
            isPostMainPhase,
          );
          if (label) {
            attacker.deadDemonAppliedCount += 1;
          }
        }
      } else if (mech === 'assassinate' && attacker.hp > 0) {
        const copyTypes: readonly StatusEffectType[] = [
          'poison',
          'drunk',
          'burn',
        ];
        for (const cType of copyTypes) {
          const found = defender.statuses.find(
            (s) => s.type === cType && s.remainingTurns > 0,
          );
          if (found) {
            applyStatusEffect(
              defender,
              attacker,
              {
                type: cType,
                duration: found.remainingTurns,
                magnitude: found.magnitude,
              },
              skill.id,
              turn,
              activeTurnOwnerSide,
              isPostMainPhase,
            );
          }
        }
      }
    }

    if (skill?.selfStatuses && attacker.hp > 0) {
      for (const app of skill.selfStatuses) {
        if (handledSelfStatuses.has(app.type)) continue;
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
        if (handledTargetStatuses.has(app.type)) continue;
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

    // 7b. Self-recoil damage (Rasengan 30% / skill.recoilDamageRatio, plus Bloodboil 20% on damaging chakra skills)
    if (skill && hpDirectedDamage > 0 && attacker.hp > 0) {
      const skillRecoilRatio =
        skill.recoilDamageRatio ?? (mech === 'rasengan' ? 0.3 : 0);
      if (skillRecoilRatio > 0) {
        const recoilLost = applySelfRecoilDamage(
          attacker,
          Math.max(1, Math.round(hpDirectedDamage * skillRecoilRatio)),
        );
        if (recoilLost > 0) {
          emitEvent({
            turn,
            type: 'recoil',
            actorSide: attacker.side,
            targetSide: attacker.side,
            skillId: skill.id,
            skillName: skill.name,
            damage: recoilLost,
            log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 承受 ${skill.name} 反噬，損失 ${recoilLost} 點生命`,
          });
        }
      }
      if (
        hasStatus(attacker, 'bloodboil') &&
        chakraSpent > 0 &&
        attacker.hp > 0
      ) {
        const bloodboilRecoil = applySelfRecoilDamage(
          attacker,
          Math.max(1, Math.round(hpDirectedDamage * 0.2)),
        );
        if (bloodboilRecoil > 0) {
          emitEvent({
            turn,
            type: 'recoil',
            actorSide: attacker.side,
            targetSide: attacker.side,
            skillId: skill.id,
            skillName: '熱血',
            statusType: 'bloodboil',
            damage: bloodboilRecoil,
            log: `${formatTurnPrefix(turn)} ${attacker.profile.name} 受到【熱血】反噬，損失 ${bloodboilRecoil} 點生命`,
          });
        }
      }
    }

    // 8. Check Death / Creation Rebirth / KO immediately
    const defenderHitZero = defender.hp <= 0;
    if (checkAndEmitKo(turn)) {
      return;
    }
    // If defender died to this blow and revived via Creation Rebirth, end reaction chain on this hit
    if (defenderHitZero) {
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
      rollTimingSkillsSharedPool(
        defender,
        attacker,
        'on_block',
        turn,
        activeTurnOwnerSide,
        true,
        true,
        { incomingWasRanged: attackIsRanged },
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
      rollTimingSkillsSharedPool(
        defender,
        attacker,
        'on_damaged',
        turn,
        activeTurnOwnerSide,
        true,
        true,
        { incomingWasRanged: attackIsRanged },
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
      rollTimingSkillsSharedPool(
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

    // Melee follow-up `on_hit` skills (ranged projectiles like Fireball/Bomb skip melee `on_hit`)
    if (
      !attackIsRanged &&
      attacker.hp > 0 &&
      defender.hp > 0 &&
      !isSealed(attacker) &&
      !isCrowdControlled(attacker)
    ) {
      rollTimingSkillsSharedPool(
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
    const mech = skill.specialMechanic;
    const effectiveCost = getEffectiveChakraCost(actor, skill);
    const chakraSpent = Math.min(actor.chakra, effectiveCost);
    actor.chakra -= chakraSpent;
    actor.stats.skillsTriggered += 1;

    // Official xxrz.pockie.cc rule: casting any skill that spends chakra clears Death Mirage on the caster!
    if (chakraSpent > 0) {
      removeStatus(actor, 'death_mirage');
    }

    const prevUses = actor.skillUses.get(skill.id) ?? 0;
    actor.skillUses.set(skill.id, prevUses + 1);

    const effectiveCooldown =
      skill.cooldown ?? (mech === 'eight_gates' ? 2 : 0);
    if (effectiveCooldown > 0) {
      actor.cooldowns.set(skill.id, {
        remaining: effectiveCooldown,
        skipTurnEndTick: activeTurnOwnerSide === actor.side,
      });
    }

    const eventType = mapTimingToEventType(skill.timing);

    // Damaging skills run through hit/crit/block/shield resolution
    if (isDamagingSkill(skill)) {
      resolveAttackDamageAndReactions(actor, opponent, {
        skill,
        actionName: skill.name,
        eventType,
        damageMultiplier: resolveSkillDamageMultiplier(skill),
        chakraSpent,
        turn,
        activeTurnOwnerSide,
        allowReactions,
        isCounter,
        isPostMainPhase,
      });
      return;
    }

    // Death Mirage Jutsu (`death_mirage`): independent hit check before applying curse
    if (mech === 'death_mirage') {
      if (!skill.guaranteedHit && !hasStatus(opponent, 'freeze')) {
        const dodgeBonus = getStatusMagnitudeSum(opponent, 'dodge_up');
        const snaredPenalty = getStatusMagnitudeSum(opponent, 'snared');
        const drunkPenalty = hasStatus(actor, 'drunk') ? 12 : 0;
        const cappedBuffedDodge = Math.min(
          MAX_DODGE_RATE,
          opponent.profile.dodgeRate + dodgeBonus,
        );
        const effectiveDodge = clamp(
          Math.max(opponent.profile.dodgeRate, cappedBuffedDodge) +
            drunkPenalty -
            snaredPenalty,
          0,
          100,
        );
        if (effectiveDodge > 0 && rng() * 100 < effectiveDodge) {
          opponent.stats.dodges += 1;
          emitEvent({
            turn,
            type: eventType,
            actorSide: actor.side,
            targetSide: opponent.side,
            skillId: skill.id,
            skillName: skill.name,
            element: skill.element,
            timing: skill.timing,
            chakraSpent,
            isDodge: true,
            isCounter: isCounter || undefined,
            log: `${formatTurnPrefix(turn)} ${actor.profile.name} 使用 ${skill.name}，被 ${opponent.profile.name} 閃避！`,
          });
          return;
        }
      }

      emitEvent({
        turn,
        type: eventType,
        actorSide: actor.side,
        targetSide: opponent.side,
        skillId: skill.id,
        skillName: skill.name,
        element: skill.element,
        timing: skill.timing,
        chakraSpent,
        isCounter: isCounter || undefined,
        log: `${formatTurnPrefix(turn)} ${actor.profile.name} 使用 ${skill.name}，施展死司憑血詛咒`,
      });
      applyStatusEffect(
        actor,
        opponent,
        { type: 'death_mirage', duration: 999, magnitude: 6 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
      return;
    }

    // Non-damaging support / heal / control / buff skill resolution
    const handledSelfStatuses = new Set<StatusEffectType>();
    const handledTargetStatuses = new Set<StatusEffectType>();

    let cleansedCount = 0;
    if (skill.cleanseDebuffs) {
      const before = actor.statuses.length;
      actor.statuses = actor.statuses.filter((s) => !s.isDebuff);
      cleansedCount = before - actor.statuses.length;
      if (cleansedCount > 0) {
        refreshCombatantSpeed(actor, currentTime);
      }
    } else if (mech === 'tailed_beast_heart') {
      const cleansable = getCleansableDebuffs(actor);
      if (cleansable.length > 0) {
        const idx =
          cleansable.length === 1 ? 0 : Math.floor(rng() * cleansable.length);
        const targetDebuff = cleansable[idx];
        const idxInStatuses = actor.statuses.indexOf(targetDebuff);
        if (idxInStatuses >= 0) {
          actor.statuses.splice(idxInStatuses, 1);
          cleansedCount = 1;
          if (isSpeedAffectingStatus(targetDebuff.type)) {
            refreshCombatantSpeed(actor, currentTime);
          }
        }
      }
    }

    if (mech === 'mystical_palm' || mech === 'pre_healing') {
      actor.medicalHealCountUsed += 1;
      if (removeStatus(actor, 'poison')) {
        cleansedCount += 1;
      }
    }

    let healed = 0;
    const healMaxRatio =
      skill.healMaxHpRatio ?? (mech === 'pre_healing' ? 0.03 : 0);
    const healMissingRatio =
      skill.healMissingHpRatio ?? (mech === 'mystical_palm' ? 0.11 : 0);
    const missingHp = Math.max(0, actor.profile.maxHp - actor.hp);
    const rawHealTotal =
      ((skill.healAmount ?? 0) +
        healMaxRatio * actor.profile.maxHp +
        healMissingRatio * missingHp) *
      schoolEffectMult;
    if (rawHealTotal > 0) {
      const modHeal = applyDeadDemonHealReduction(actor, rawHealTotal);
      healed = Math.min(actor.profile.maxHp - actor.hp, modHeal);
      actor.hp += healed;
      actor.stats.healingDone += healed;
    }

    let shieldGained = 0;
    const shieldMaxRatio =
      skill.shieldMaxHpRatio ?? (mech === 'static_field' ? 0.18 : 0);
    if ((skill.shieldAmount ?? 0) > 0 || shieldMaxRatio > 0) {
      shieldGained = Math.max(
        0,
        Math.round(
          ((skill.shieldAmount ?? 0) + shieldMaxRatio * actor.profile.maxHp) *
            schoolEffectMult,
        ),
      );
      actor.shield += shieldGained;
      if (mech === 'static_field' && shieldGained > 0) {
        actor.staticFieldActive = true;
      }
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
    const drainRatio =
      skill.chakraDrainMaxRatio ?? (mech === 'earth_prison' ? 0.03 : 0);
    const fromTargetMax =
      skill.chakraDrainFromTargetMax ?? mech === 'earth_prison';
    const stealChakra = skill.chakraDrainSteal ?? mech === 'earth_prison';
    if (
      ((skill.chakraDrain ?? 0) > 0 || drainRatio > 0) &&
      opponent.hp > 0
    ) {
      const refMax = fromTargetMax
        ? opponent.profile.maxChakra
        : actor.profile.maxChakra;
      let requestedDrain = Math.round(
        (skill.chakraDrain ?? 0) + refMax * drainRatio,
      );
      if (mech === 'earth_prison' && hasStatus(opponent, 'double_chakra')) {
        requestedDrain *= 2;
      }
      chakraDrained = Math.min(opponent.chakra, Math.max(0, requestedDrain));
      opponent.chakra -= chakraDrained;

      if (stealChakra && chakraDrained > 0) {
        const rawStealRestore =
          mech === 'earth_prison' && hasStatus(actor, 'double_chakra')
            ? Math.round(chakraDrained / 2)
            : chakraDrained;
        const stolen = Math.min(
          actor.profile.maxChakra - actor.chakra,
          rawStealRestore,
        );
        actor.chakra += stolen;
        chakraRestored += stolen;
      }
    }

    if (mech === 'earth_prison' && opponent.hp > 0) {
      // ESTIMATED scaling for demo DEF: permanently lowers target Defense by 20%
      opponent.permanentDefMultiplier =
        Math.round(opponent.permanentDefMultiplier * 0.8 * 10000) / 10000;
    }

    const effects: string[] = [];
    if (cleansedCount > 0) effects.push('淨化自身負面狀態');
    if (healed > 0) effects.push(`回復 ${healed} 點生命`);
    if (shieldGained > 0) effects.push(`獲得 ${shieldGained} 點護盾`);
    if (chakraRestored > 0) effects.push(`回復 ${chakraRestored} 點查克拉`);
    if (chakraDrained > 0) effects.push(`削減敵方 ${chakraDrained} 點查克拉`);
    if (mech === 'earth_prison') effects.push('永久降低敵方 20% 防禦');

    // Weather cancellation, burn removal & FTG cloud shift announcements before emitting skill event
    if (mech === 'sunset') {
      removeStatus(actor, 'mist_hide');
      removeStatus(opponent, 'mist_hide');
    } else if (mech === 'mist_hide') {
      removeStatus(actor, 'sunset');
      removeStatus(opponent, 'sunset');
      removeStatus(actor, 'burn');
      removeStatus(opponent, 'burn');
    } else if (mech === 'giant_waterfall' || mech === 'sexy_technique') {
      if (removeStatus(opponent, 'burn')) {
        effects.push('熄滅敵方灼燒');
      }
    }

    let ftgTarget: CombatantRuntime = opponent;
    if (mech === 'flying_thunder_god') {
      if (!actor.ftgDeployed) {
        actor.ftgDeployed = true;
        ftgTarget = opponent;
        effects.push(`在 ${opponent.profile.name} 頭頂召喚雷雲`);
      } else {
        if (hasStatus(opponent, 'thundercloud')) {
          removeStatus(opponent, 'thundercloud');
          ftgTarget = actor;
          effects.push(`雷雲轉移至 ${actor.profile.name} 頭頂`);
        } else {
          removeStatus(actor, 'thundercloud');
          ftgTarget = opponent;
          effects.push(`雷雲轉移至 ${opponent.profile.name} 頭頂`);
        }
      }
    }

    if (effects.length === 0) {
      effects.push('施展忍術效果');
    }

    const targetsOpponent =
      Boolean(skill.targetStatuses && skill.targetStatuses.length > 0) ||
      chakraDrained > 0 ||
      mech === 'liquor' ||
      mech === 'giant_waterfall' ||
      mech === 'great_mud_river' ||
      mech === 'earth_prison' ||
      mech === 'sexy_technique' ||
      mech === 'detonating_clay' ||
      mech === 'snared' ||
      mech === 'five_elem_seal' ||
      mech === 'dead_demon' ||
      (mech === 'flying_thunder_god' && ftgTarget.side === opponent.side);

    emitEvent({
      turn,
      type: eventType,
      actorSide: actor.side,
      targetSide: targetsOpponent ? opponent.side : actor.side,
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

    // Apply bespoke authentic non-damaging statuses
    if (mech === 'sunset') {
      handledSelfStatuses.add('sunset');
      applyStatusEffect(
        actor,
        actor,
        { type: 'sunset', duration: 999, magnitude: 30 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'mist_hide') {
      handledSelfStatuses.add('mist_hide');
      applyStatusEffect(
        actor,
        actor,
        { type: 'mist_hide', duration: 999, magnitude: 35 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'liquor') {
      handledTargetStatuses.add('drunk');
      applyStatusEffect(
        actor,
        opponent,
        { type: 'drunk', duration: 999, magnitude: 12 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'cursed_seal') {
      handledSelfStatuses.add('cursed_seal');
      applyStatusEffect(
        actor,
        actor,
        { type: 'cursed_seal', duration: 999, magnitude: 50 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'bloodboil') {
      handledSelfStatuses.add('bloodboil');
      applyStatusEffect(
        actor,
        actor,
        { type: 'bloodboil', duration: 5, magnitude: 15 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'detonating_clay') {
      handledTargetStatuses.add('clay_bomb');
      applyStatusEffect(
        actor,
        opponent,
        { type: 'clay_bomb', duration: 2, magnitude: 0 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'flying_thunder_god') {
      handledSelfStatuses.add('thundercloud');
      handledTargetStatuses.add('thundercloud');
      applyStatusEffect(
        actor,
        ftgTarget,
        { type: 'thundercloud', duration: 999, magnitude: 7 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'snared') {
      handledTargetStatuses.add('snared');
      applyStatusEffect(
        actor,
        opponent,
        { type: 'snared', duration: 1, magnitude: 6 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'giant_waterfall') {
      handledTargetStatuses.add('stun');
      removeStatus(opponent, 'burn');
      tryApplyCappedStun(
        actor,
        opponent,
        skill.id,
        1,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'great_mud_river') {
      handledTargetStatuses.add('slow');
      applyStatusEffect(
        actor,
        opponent,
        { type: 'slow', duration: 3, magnitude: 50 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        true, // Keep full 3-turn slow window while pushing back current action interval
      );
    } else if (mech === 'sexy_technique') {
      handledTargetStatuses.add('charm');
      removeStatus(opponent, 'burn');
      applyStatusEffect(
        actor,
        opponent,
        { type: 'charm', duration: 2, magnitude: 1 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'five_elem_seal') {
      handledTargetStatuses.add('five_elem_seal');
      const label = applyStatusEffect(
        actor,
        opponent,
        { type: 'five_elem_seal', duration: 5, magnitude: 1 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
      if (label) {
        actor.fiveElemSealAppliedCount += 1;
      }
    } else if (mech === 'dead_demon') {
      handledTargetStatuses.add('dead_demon');
      const label = applyStatusEffect(
        actor,
        opponent,
        { type: 'dead_demon', duration: 5, magnitude: 70 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
      if (label) {
        actor.deadDemonAppliedCount += 1;
      }
    } else if (mech === 'prayer') {
      handledSelfStatuses.add('invincible');
      applyStatusEffect(
        actor,
        actor,
        { type: 'invincible', duration: 2, magnitude: 1 },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'eight_gates') {
      handledSelfStatuses.add('eight_gates');
      actor.eightGatesOpened = Math.min(
        MAX_EIGHT_GATES,
        actor.eightGatesOpened + 1,
      );
      applyStatusEffect(
        actor,
        actor,
        {
          type: 'eight_gates',
          duration: 999,
          magnitude: actor.eightGatesOpened * 10,
        },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    } else if (mech === 'pre_healing') {
      handledSelfStatuses.add('regen');
      const regenTick = Math.max(
        1,
        Math.round(actor.profile.maxHp * 0.03 * schoolEffectMult),
      );
      applyStatusEffect(
        actor,
        actor,
        { type: 'regen', duration: 2, magnitude: regenTick },
        skill.id,
        turn,
        activeTurnOwnerSide,
        isPostMainPhase,
      );
    }

    if (skill.selfStatuses && actor.hp > 0) {
      for (const app of skill.selfStatuses) {
        if (handledSelfStatuses.has(app.type)) continue;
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
        if (handledTargetStatuses.has(app.type)) continue;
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
      // `clay_bomb` ticks and detonates before the afflicted combatant's turn (Step 2d)
      if (status.type === 'clay_bomb') {
        remainingStatuses.push(status);
        continue;
      }
      if (status.remainingTurns >= 900) {
        remainingStatuses.push(status);
        continue;
      }
      status.remainingTurns -= 1;
      if (status.remainingTurns > 0) {
        remainingStatuses.push(status);
      } else if (isSpeedAffectingStatus(status.type)) {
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
    rollOpeningSkills(opener, other);
  }

  // --- Main ATB Turn Loop (up to maxTurns = 100) ---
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

    // Step 1a: Turn-start DoT ticks (`burn`, `poison`, `bleed`, `death_mirage`)
    const dotStatuses = actor.statuses.filter(
      (s) =>
        (s.type === 'burn' ||
          s.type === 'poison' ||
          s.type === 'bleed' ||
          s.type === 'death_mirage') &&
        s.remainingTurns > 0,
    );
    for (const dot of dotStatuses) {
      if (battleEnded || actor.hp <= 0) break;

      if (dot.type === 'death_mirage') {
        const rawHpDrain = Math.max(1, Math.round(actor.profile.maxHp * 0.06));
        const cpDrain = Math.min(
          actor.chakra,
          Math.max(1, Math.round(actor.profile.maxChakra * 0.06)),
        );
        actor.chakra -= cpDrain;
        const { shieldAbsorbed, hpDirectedDamage } = applyDamage(
          opponent,
          actor,
          rawHpDrain,
        );
        emitEvent({
          turn: currentTurn,
          type: 'dot_tick',
          actorSide: actor.side,
          targetSide: actor.side,
          statusType: 'death_mirage',
          damage: hpDirectedDamage,
          chakraDrained: cpDrain,
          shieldAbsorbed: shieldAbsorbed > 0 ? shieldAbsorbed : undefined,
          log: `[第${currentTurn}回合] ${actor.profile.name} 受到【死司憑血】侵蝕，損失 ${hpDirectedDamage} 點生命與 ${cpDrain} 點查克拉`,
        });
      } else {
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
      }

      if (checkAndEmitKo(currentTurn)) {
        break;
      }
    }
    if (battleEnded) break;

    // Step 1b: Turn-start HoT ticks (`regen`)
    const hotStatuses = actor.statuses.filter(
      (s) => s.type === 'regen' && s.remainingTurns > 0,
    );
    for (const hot of hotStatuses) {
      const rawHeal = applyDeadDemonHealReduction(actor, hot.magnitude);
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

    // Step 1c: Flying Thunder God `thundercloud` strike (7% Max HP + Daze; absorbed by Static Field)
    if (hasStatus(actor, 'thundercloud') && actor.hp > 0) {
      const rawCloudDmg = Math.max(1, Math.round(actor.profile.maxHp * 0.07));
      removeStatus(actor, 'charm');

      if (actor.staticFieldActive && actor.shield > 0) {
        const shieldRestored = Math.max(1, Math.floor(rawCloudDmg / 3));
        actor.shield += shieldRestored;
        emitEvent({
          turn: currentTurn,
          type: 'thundercloud_tick',
          actorSide: opponent.side,
          targetSide: actor.side,
          statusType: 'thundercloud',
          damage: 0,
          shieldGained: shieldRestored,
          log: `[第${currentTurn}回合] ${actor.profile.name} 的【靜電結界】吸收雷雲落雷，轉化為 ${shieldRestored} 點護盾`,
        });
      } else {
        const { shieldAbsorbed, hpDirectedDamage } = applyDamage(
          opponent,
          actor,
          rawCloudDmg,
        );
        emitEvent({
          turn: currentTurn,
          type: 'thundercloud_tick',
          actorSide: opponent.side,
          targetSide: actor.side,
          statusType: 'thundercloud',
          damage: hpDirectedDamage,
          shieldAbsorbed: shieldAbsorbed > 0 ? shieldAbsorbed : undefined,
          log: `[第${currentTurn}回合] 雷雲劈落擊中 ${actor.profile.name}，造成 ${hpDirectedDamage} 點雷擊傷害`,
        });
        if (checkAndEmitKo(currentTurn)) {
          break;
        }
        tryApplyCappedDaze(
          opponent,
          actor,
          'flying_thunder_god',
          currentTurn,
          actor.side,
          false,
        );
      }
    }
    if (battleEnded) break;

    // Step 2: Detonating Clay (`clay_bomb`) expiration & detonation check
    const clayStatus = actor.statuses.find(
      (s) => s.type === 'clay_bomb' && s.remainingTurns > 0,
    );
    if (clayStatus) {
      clayStatus.remainingTurns -= 1;
      if (clayStatus.remainingTurns <= 0) {
        const accumulated = actor.clayBombDamage;
        actor.clayBombDamage = 0;
        removeStatus(actor, 'clay_bomb');

        const { shieldAbsorbed, hpDirectedDamage } = applyDamage(
          opponent,
          actor,
          accumulated,
        );
        emitEvent({
          turn: currentTurn,
          type: 'detonate',
          actorSide: opponent.side,
          targetSide: actor.side,
          statusType: 'clay_bomb',
          damage: hpDirectedDamage,
          shieldAbsorbed: shieldAbsorbed > 0 ? shieldAbsorbed : undefined,
          log: `[第${currentTurn}回合] ${actor.profile.name} 身上的【起爆黏土】引爆，造成 ${hpDirectedDamage} 點爆炸傷害！`,
        });
        if (checkAndEmitKo(currentTurn)) {
          break;
        }
      }
    }
    if (battleEnded) break;

    // Step 3: Opponent's `before_enemy_turn` skills (Giant Waterfall, Great Mud River, Earth Prison, Sexy Technique)
    if (!isSealed(opponent) && !isCrowdControlled(opponent)) {
      rollTimingSkillsSharedPool(
        opponent,
        actor,
        'before_enemy_turn',
        currentTurn,
        actor.side,
        false,
        false,
      );
      if (battleEnded) break;
    }

    // Step 3b: Low-HP Check at Turn Start
    checkLowHpSkills(actor, opponent, currentTurn, actor.side, false);
    if (battleEnded) break;

    // Step 4: Crowd Control Check (`stun` / `freeze` / `charm` / `weak`)
    if (isCrowdControlled(actor)) {
      const ccType = getActiveCrowdControlType(actor);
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
      rollTimingSkillsSharedPool(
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
      rollTimingSkillsSharedPool(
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
      const unsealedOnAttack = equippedOnAttack.filter(
        (s) => !isSkillBlockedBySeal(actor, s),
      );

      if (equippedOnAttack.length > 0 && unsealedOnAttack.length === 0) {
        emitEvent({
          turn: currentTurn,
          type: 'seal_blocked',
          actorSide: actor.side,
          statusType: 'five_elem_seal',
          log: `[第${currentTurn}回合] ${actor.profile.name} 受到【五行封印】限制無法施放五系忍術，改為普通攻擊`,
        });
        executeNormalAttack(actor, opponent, currentTurn);
      } else {
        const readyOnAttack = unsealedOnAttack.filter((s) =>
          isSkillReady(actor, opponent, s),
        );
        const affordableOnAttack = readyOnAttack.filter(
          (s) => actor.chakra >= getEffectiveChakraCost(actor, s),
        );

        if (affordableOnAttack.length === 0) {
          if (
            readyOnAttack.length > 0 ||
            (unsealedOnAttack.length > 0 &&
              unsealedOnAttack.some(
                (s) => actor.chakra < getEffectiveChakraCost(actor, s),
              ))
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
          const candidates = affordableOnAttack.map((skill) => ({
            skill,
            rate: getEffectiveTriggerRate(actor, skill),
          }));
          const totalRate = candidates.reduce((sum, c) => sum + c.rate, 0);
          const roll = rng() * Math.max(100, totalRate);
          let selectedSkill: SkillDefinition | undefined;
          let cumulative = 0;

          for (const candidate of candidates) {
            cumulative += candidate.rate;
            if (roll < cumulative) {
              selectedSkill = candidate.skill;
              break;
            }
          }
          if (totalRate >= 100 && !selectedSkill) {
            selectedSkill = candidates[candidates.length - 1].skill;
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
    }

    if (battleEnded) break;

    // Step 9: End of Turn status & cooldown tick
    tickEndOfTurn(actor);
  }

  // --- 100-Turn Timeout Tie-Break (lower HP% loses) ---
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
