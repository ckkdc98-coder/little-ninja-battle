/**
 * Core domain types for Little Ninja (小小忍者) Trigger-Combo Auto-Battle.
 */

/** All 10 ninja skill element categories (火水土雷風體術忍具封印幻術醫療). */
export type ElementType =
  | 'fire'
  | 'water'
  | 'earth'
  | 'lightning'
  | 'wind'
  | 'taijutsu'
  | 'ninjutsu_tool'
  | 'seal'
  | 'genjutsu'
  | 'medical';

/** Tactical role classification for skills (攻擊 / 控制 / 輔助 / 回復). */
export type SkillRole = 'attack' | 'control' | 'support' | 'heal';

/**
 * All 10 skill trigger timing categories:
 * - `opening`: 開場時 — triggers once at turn 0 before Turn 1
 * - `turn_start`: 回合開始 — triggers at start of actor's turn after DoT/HoT
 * - `pre_attack`: 攻擊前 — triggers right before actor's main attack
 * - `on_attack`: 自己攻擊時 — replaces Normal Attack (total eligible rate >= 100% guarantees skill trigger)
 * - `on_hit`: 命中後 — triggers after landing a non-dodged main attack
 * - `on_crit`: 暴擊時 — triggers when landing a Critical Hit (>= 230%)
 * - `on_damaged`: 受擊時 — triggers when taking damage from opponent's main attack
 * - `on_dodge`: 閃避時 — triggers when dodging opponent's main attack
 * - `on_block`: 格擋時 — triggers when blocking opponent's main attack
 * - `low_hp`: 低血量時 — triggers when HP% <= threshold, respecting `maxUsesPerBattle`
 */
export type TriggerTiming =
  | 'opening'
  | 'turn_start'
  | 'pre_attack'
  | 'on_attack'
  | 'on_hit'
  | 'on_crit'
  | 'on_damaged'
  | 'on_dodge'
  | 'on_block'
  | 'low_hp';

/** Supported combat buffs, debuffs, DoTs, HoTs, and crowd-control statuses. */
export type StatusEffectType =
  | 'burn'
  | 'poison'
  | 'bleed'
  | 'regen'
  | 'stun'
  | 'freeze'
  | 'seal'
  | 'atk_up'
  | 'def_down'
  | 'haste'
  | 'slow'
  | 'dodge_up'
  | 'block_up'
  | 'crit_up';

/** Status application descriptor attached to a skill. */
export interface StatusApplication {
  type: StatusEffectType;
  /** Duration in actor turns. */
  duration: number;
  /**
   * Flat per-turn amount for DoT/HoT (`burn`, `poison`, `bleed`, `regen`),
   * or percentage modifier (e.g. `25` for +25%) for stat/speed modifiers.
   */
  magnitude: number;
  /** Application probability percentage (0–100); defaults to 100. */
  chance?: number;
}

/** Active status instance currently affecting a combatant. */
export interface ActiveStatus {
  type: StatusEffectType;
  name: string;
  remainingTurns: number;
  magnitude: number;
  sourceSkillId: string;
  isDebuff: boolean;
}

/** Static definition of an equippable ninja skill. */
export interface SkillDefinition {
  id: string;
  name: string;
  element: ElementType;
  role: SkillRole;
  timing: TriggerTiming;
  /** Trigger probability percentage (1–100). */
  triggerRate: number;
  /** Chakra consumed per activation (typically 30–150). */
  chakraCost: number;
  /** Cooldown in owner turns (default 0). */
  cooldown?: number;
  /** Optional cap on how many times this skill may activate per battle. */
  maxUsesPerBattle?: number;
  /** HP percentage threshold for `low_hp` skills (default 45). */
  hpThresholdPercent?: number;
  /** Attack multiplier (e.g. 1.45 = 145% ATK; 0 or omitted for non-damaging skills). */
  damageMultiplier?: number;
  /** If true, cannot be dodged by the target. */
  guaranteedHit?: boolean;
  /** Bonus critical hit chance in percentage points. */
  bonusCritRate?: number;
  /** Additive bonus on top of BASE_CRIT_MULTIPLIER (2.30), e.g. 0.25 -> 2.55x. */
  bonusCritMultiplier?: number;
  /** Flat shield points granted to self. */
  shieldAmount?: number;
  /** Shield granted to self as ratio of maxHp (e.g. 0.15 = 15% maxHp). */
  shieldMaxHpRatio?: number;
  /** Flat HP restored to self. */
  healAmount?: number;
  /** HP restored to self as ratio of maxHp (e.g. 0.18 = 18% maxHp). */
  healMaxHpRatio?: number;
  /** Flat chakra restored to self. */
  chakraRestore?: number;
  /** Flat chakra drained from target. */
  chakraDrain?: number;
  /** If true, removes all active debuffs from self on activation. */
  cleanseDebuffs?: boolean;
  /** Status effects applied to self. */
  selfStatuses?: StatusApplication[];
  /** Status effects applied to target. */
  targetStatuses?: StatusApplication[];
  /** Traditional Chinese tactical description for the UI. */
  description: string;
  /** Fallback / badge emoji icon. */
  iconEmoji: string;
  /** 0-based index into `assets/skill-icons.jpg` sprite sheet grid. */
  spriteIndex: number;
}

/** Base combat attributes for player or AI ninja. */
export interface FighterProfile {
  id: string;
  name: string;
  title: string;
  avatarKey: 'hero' | 'enemy';
  maxHp: number;
  maxChakra: number;
  attack: number;
  defense: number;
  /** Action interval on ATB timeline — LOWER value acts MORE frequently (e.g. 1.15 < 1.40). */
  speed: number;
  /** Base critical hit probability (0–100). */
  critRate: number;
  /** Base dodge probability (0–100). */
  dodgeRate: number;
  /** Base block probability (0–100). */
  blockRate: number;
}

export type EnemyDifficulty = 'easy' | 'medium' | 'hard';

/** AI opponent profile with preset difficulty and skill loadout. */
export interface EnemyProfile extends FighterProfile {
  difficulty: EnemyDifficulty;
  difficultyLabel: string;
  tagline: string;
  accentColor: string;
  skillIds: string[];
}

/** Saved skill configuration page (3 pages supported in Skill Builder). */
export interface LoadoutPage {
  id: number;
  name: string;
  description: string;
  skillIds: string[];
}

/** Aggregated trigger probability and chakra cost for a single timing category. */
export interface TimingProbabilitySummary {
  timing: TriggerTiming;
  label: string;
  skillCount: number;
  totalTriggerRate: number;
  isGuaranteed: boolean;
  totalChakraCost: number;
}

/** Tactical preview scores for an equipped skill loadout. */
export interface EstimatedLoadoutMetrics {
  offenseScore: number;
  controlCount: number;
  sustainScore: number;
  defenseScore: number;
  timingDiversity: number;
  elements: ElementType[];
}

/** Full validation result and tactical breakdown for a skill loadout. */
export interface LoadoutValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
  totalChakraCost: number;
  maxChakraBudget: number;
  isOverBudget: boolean;
  equippedCount: number;
  unlockedSlots: number;
  totalSlots: number;
  timingBreakdown: TimingProbabilitySummary[];
  onAttackTotalRate: number;
  onAttackGuaranteed: boolean;
  estimatedMetrics: EstimatedLoadoutMetrics;
}

export type CombatantSide = 'player' | 'enemy';

/** Immutable point-in-time state of a combatant for UI playback and testing. */
export interface CombatantSnapshot {
  side: CombatantSide;
  id: string;
  name: string;
  title: string;
  hp: number;
  maxHp: number;
  hpPercent: number;
  chakra: number;
  maxChakra: number;
  shield: number;
  speed: number;
  effectiveSpeed: number;
  nextActionTime: number;
  statuses: ActiveStatus[];
}

/** Projected upcoming turn entry on the ATB speed bar. */
export interface TimelineEntry {
  side: CombatantSide;
  name: string;
  actionTime: number;
}

/** Granular battle event categories emitted during simulation. */
export type BattleEventType =
  | 'battle_start'
  | 'opening_skill'
  | 'turn_start'
  | 'dot_tick'
  | 'hot_tick'
  | 'turn_skipped'
  | 'turn_start_skill'
  | 'pre_attack_skill'
  | 'normal_attack'
  | 'active_skill'
  | 'on_hit_skill'
  | 'on_crit_skill'
  | 'on_damaged_skill'
  | 'on_dodge_skill'
  | 'on_block_skill'
  | 'low_hp_skill'
  | 'chakra_shortage'
  | 'seal_blocked'
  | 'status_applied'
  | 'battle_end';

/** Single discrete event in a simulated battle replay. */
export interface BattleEvent {
  id: number;
  turn: number;
  type: BattleEventType;
  actorSide?: CombatantSide;
  targetSide?: CombatantSide;
  skillId?: string;
  skillName?: string;
  element?: ElementType;
  timing?: TriggerTiming;
  chakraSpent?: number;
  damage?: number;
  shieldAbsorbed?: number;
  shieldGained?: number;
  heal?: number;
  chakraRestored?: number;
  chakraDrained?: number;
  isCrit?: boolean;
  isDodge?: boolean;
  isBlock?: boolean;
  isCounter?: boolean;
  statusType?: StatusEffectType;
  log: string;
  playerSnapshot: CombatantSnapshot;
  enemySnapshot: CombatantSnapshot;
  upcomingTimeline: TimelineEntry[];
}

/** Cumulative combat performance statistics for one participant. */
export interface BattleStats {
  damageDealt: number;
  damageTaken: number;
  healingDone: number;
  shieldAbsorbed: number;
  critsLanded: number;
  dodges: number;
  blocks: number;
  skillsTriggered: number;
  normalAttacks: number;
  turnsTaken: number;
  turnsSkipped: number;
}

/** Fighter profile paired with resolved equipped skills for battle entry. */
export interface BattleParticipantInput {
  profile: FighterProfile;
  skills: SkillDefinition[];
}

/** Optional deterministic simulation parameters. */
export interface BattleOptions {
  seed?: number;
  rng?: () => number;
  maxTurns?: number;
}

/** Complete deterministic battle simulation output and replay log. */
export interface BattleResult {
  seed: number;
  winner: 'player' | 'enemy' | 'draw';
  endReason: 'ko' | 'timeout';
  totalTurns: number;
  initialPlayer: CombatantSnapshot;
  initialEnemy: CombatantSnapshot;
  initialTimeline: TimelineEntry[];
  events: BattleEvent[];
  finalPlayer: CombatantSnapshot;
  finalEnemy: CombatantSnapshot;
  playerStats: BattleStats;
  enemyStats: BattleStats;
}

/** Display metadata for an element category. */
export interface ElementMeta {
  key: ElementType;
  label: string;
  emoji: string;
  color: string;
}

/** Display metadata for a skill role. */
export interface RoleMeta {
  key: SkillRole;
  label: string;
  emoji: string;
  color: string;
}

/** Display metadata for a skill trigger timing category. */
export interface TimingMeta {
  key: TriggerTiming;
  label: string;
  emoji: string;
  color: string;
  description: string;
  order: number;
}

/** Display metadata for a combat status effect. */
export interface StatusMeta {
  key: StatusEffectType;
  label: string;
  emoji: string;
  color: string;
  isDebuff: boolean;
  category: 'dot' | 'hot' | 'cc' | 'buff' | 'debuff';
  description: string;
}
