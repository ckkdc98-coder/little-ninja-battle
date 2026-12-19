import type {
  ElementMeta,
  ElementType,
  RoleMeta,
  SkillRole,
  StatusEffectType,
  StatusMeta,
  TimingMeta,
  TriggerTiming,
} from '../types/battle';

/** Total visual skill slots in the loadout bar (6 unlocked + 4 locked). */
export const TOTAL_SKILL_SLOTS = 10;

/** Number of unlocked equippable skill slots in the demo. */
export const UNLOCKED_SKILL_SLOTS = 6;

/** Number of switchable loadout configuration pages. */
export const LOADOUT_PAGE_COUNT = 3;

/** Maximum combined chakra cost allowed across the 6 unlocked skill slots. */
export const MAX_LOADOUT_CHAKRA = 580;

/** Maximum turn count before timeout HP% tie-break resolution. */
export const MAX_BATTLE_TURNS = 60;

/** Base critical hit damage multiplier (230% minimum!). */
export const BASE_CRIT_MULTIPLIER = 2.3;

/** Percentage of incoming attack damage reduced on a successful block (40%). */
export const BLOCK_DAMAGE_REDUCTION = 0.40;

/** Lower bound clamp for effective ATB action interval. */
export const MIN_EFFECTIVE_SPEED = 0.55;

/** Upper bound clamp for effective ATB action interval. */
export const MAX_EFFECTIVE_SPEED = 2.80;

/** Default HP% threshold for `low_hp` triggered skills. */
export const DEFAULT_LOW_HP_THRESHOLD = 45;

/** Safety cap for buff-boosted dodge probability in standard combat. */
export const MAX_DODGE_RATE = 75;

/** Safety cap for buff-boosted block probability in standard combat. */
export const MAX_BLOCK_RATE = 75;

/** Minimum guaranteed damage floor before block/shield on a non-dodged attack. */
export const MIN_ATTACK_DAMAGE = 15;

/** Default number of projected entries in `upcomingTimeline`. */
export const UPCOMING_TIMELINE_LENGTH = 8;

export const ALL_ELEMENTS: readonly ElementType[] = [
  'fire',
  'water',
  'earth',
  'lightning',
  'wind',
  'taijutsu',
  'ninjutsu_tool',
  'seal',
  'genjutsu',
  'medical',
] as const;

export const ALL_ROLES: readonly SkillRole[] = [
  'attack',
  'control',
  'support',
  'heal',
] as const;

export const ALL_TIMINGS: readonly TriggerTiming[] = [
  'opening',
  'turn_start',
  'pre_attack',
  'on_attack',
  'on_hit',
  'on_crit',
  'on_damaged',
  'on_dodge',
  'on_block',
  'low_hp',
] as const;

export const ALL_STATUSES: readonly StatusEffectType[] = [
  'burn',
  'poison',
  'bleed',
  'regen',
  'stun',
  'freeze',
  'seal',
  'atk_up',
  'def_down',
  'haste',
  'slow',
  'dodge_up',
  'block_up',
  'crit_up',
] as const;

export const ELEMENT_META: Record<ElementType, ElementMeta> = {
  fire: {
    key: 'fire',
    label: '火',
    emoji: '🔥',
    color: '#ef4444',
  },
  water: {
    key: 'water',
    label: '水',
    emoji: '💧',
    color: '#3b82f6',
  },
  earth: {
    key: 'earth',
    label: '土',
    emoji: '🪨',
    color: '#d97706',
  },
  lightning: {
    key: 'lightning',
    label: '雷',
    emoji: '⚡',
    color: '#eab308',
  },
  wind: {
    key: 'wind',
    label: '風',
    emoji: '🌪️',
    color: '#10b981',
  },
  taijutsu: {
    key: 'taijutsu',
    label: '體術',
    emoji: '🥋',
    color: '#f97316',
  },
  ninjutsu_tool: {
    key: 'ninjutsu_tool',
    label: '忍具',
    emoji: '🗡️',
    color: '#94a3b8',
  },
  seal: {
    key: 'seal',
    label: '封印',
    emoji: '📜',
    color: '#a855f7',
  },
  genjutsu: {
    key: 'genjutsu',
    label: '幻術',
    emoji: '👁️',
    color: '#ec4899',
  },
  medical: {
    key: 'medical',
    label: '醫療',
    emoji: '💚',
    color: '#22c55e',
  },
};

export const ROLE_META: Record<SkillRole, RoleMeta> = {
  attack: {
    key: 'attack',
    label: '攻擊',
    emoji: '⚔️',
    color: '#ef4444',
  },
  control: {
    key: 'control',
    label: '控制',
    emoji: '⛓️',
    color: '#a855f7',
  },
  support: {
    key: 'support',
    label: '輔助',
    emoji: '🛡️',
    color: '#3b82f6',
  },
  heal: {
    key: 'heal',
    label: '回復',
    emoji: '💚',
    color: '#22c55e',
  },
};

export const TIMING_META: Record<TriggerTiming, TimingMeta> = {
  opening: {
    key: 'opening',
    label: '開場時',
    emoji: '🎬',
    color: '#f59e0b',
    description: '戰鬥開始時擲骰觸發一次，之後不再觸發',
    order: 0,
  },
  turn_start: {
    key: 'turn_start',
    label: '回合開始',
    emoji: '🌅',
    color: '#38bdf8',
    description: '自身回合持續效果結算後逐一擲骰觸發',
    order: 1,
  },
  pre_attack: {
    key: 'pre_attack',
    label: '攻擊前',
    emoji: '⚡',
    color: '#fb923c',
    description: '自身主攻擊出招前逐一擲骰觸發',
    order: 2,
  },
  on_attack: {
    key: 'on_attack',
    label: '自己攻擊時',
    emoji: '🗡️',
    color: '#ef4444',
    description: '代替普通攻擊出招；總機率 ≥ 100% 且查克拉足夠時必發技能',
    order: 3,
  },
  on_hit: {
    key: 'on_hit',
    label: '命中後',
    emoji: '🎯',
    color: '#10b981',
    description: '主攻擊成功命中敵人後逐一擲骰追擊',
    order: 4,
  },
  on_crit: {
    key: 'on_crit',
    label: '暴擊時',
    emoji: '💥',
    color: '#eab308',
    description: '主攻擊打出暴擊（≥230%）後逐一擲骰追擊',
    order: 5,
  },
  on_damaged: {
    key: 'on_damaged',
    label: '受擊時',
    emoji: '💢',
    color: '#f43f5e',
    description: '受到敵方攻擊傷害後逐一擲骰反擊或護身',
    order: 6,
  },
  on_dodge: {
    key: 'on_dodge',
    label: '閃避時',
    emoji: '💨',
    color: '#14b8a6',
    description: '成功閃避敵方攻擊時逐一擲骰反擊',
    order: 7,
  },
  on_block: {
    key: 'on_block',
    label: '格擋時',
    emoji: '🛡️',
    color: '#6366f1',
    description: '成功格擋敵方攻擊時逐一擲骰反擊',
    order: 8,
  },
  low_hp: {
    key: 'low_hp',
    label: '低血量時',
    emoji: '❤️‍🔥',
    color: '#dc2626',
    description: '生命比例低於門檻時緊急觸發（受每場次數上限限制）',
    order: 9,
  },
};

export const STATUS_META: Record<StatusEffectType, StatusMeta> = {
  burn: {
    key: 'burn',
    label: '灼燒',
    emoji: '🔥',
    color: '#ef4444',
    isDebuff: true,
    category: 'dot',
    description: '每回合開始時受到火焰持續傷害',
  },
  poison: {
    key: 'poison',
    label: '中毒',
    emoji: '☠️',
    color: '#84cc16',
    isDebuff: true,
    category: 'dot',
    description: '每回合開始時受到毒素持續傷害',
  },
  bleed: {
    key: 'bleed',
    label: '流血',
    emoji: '🩸',
    color: '#dc2626',
    isDebuff: true,
    category: 'dot',
    description: '每回合開始時受到流血持續傷害',
  },
  regen: {
    key: 'regen',
    label: '再生',
    emoji: '💚',
    color: '#22c55e',
    isDebuff: false,
    category: 'hot',
    description: '每回合開始時持續回復生命值',
  },
  stun: {
    key: 'stun',
    label: '眩暈',
    emoji: '💫',
    color: '#eab308',
    isDebuff: true,
    category: 'cc',
    description: '無法行動並跳過自身回合',
  },
  freeze: {
    key: 'freeze',
    label: '冰凍',
    emoji: '❄️',
    color: '#38bdf8',
    isDebuff: true,
    category: 'cc',
    description: '被寒冰封鎖，跳過自身回合',
  },
  seal: {
    key: 'seal',
    label: '封印',
    emoji: '📜',
    color: '#a855f7',
    isDebuff: true,
    category: 'debuff',
    description: '無法施放任何忍術技能，只能使用普通攻擊',
  },
  atk_up: {
    key: 'atk_up',
    label: '攻擊提升',
    emoji: '⚔️',
    color: '#f97316',
    isDebuff: false,
    category: 'buff',
    description: '提升造成的攻擊與技能傷害',
  },
  def_down: {
    key: 'def_down',
    label: '破甲',
    emoji: '🔻',
    color: '#f43f5e',
    isDebuff: true,
    category: 'debuff',
    description: '防禦下降並承受額外傷害',
  },
  haste: {
    key: 'haste',
    label: '加速',
    emoji: '⏩',
    color: '#10b981',
    isDebuff: false,
    category: 'buff',
    description: '縮短出招間隔，出手更頻密',
  },
  slow: {
    key: 'slow',
    label: '減速',
    emoji: '⏪',
    color: '#64748b',
    isDebuff: true,
    category: 'debuff',
    description: '延長出招間隔，出手變慢',
  },
  dodge_up: {
    key: 'dodge_up',
    label: '閃避提升',
    emoji: '💨',
    color: '#14b8a6',
    isDebuff: false,
    category: 'buff',
    description: '提升閃避敵方攻擊的機率',
  },
  block_up: {
    key: 'block_up',
    label: '格擋提升',
    emoji: '🛡️',
    color: '#6366f1',
    isDebuff: false,
    category: 'buff',
    description: '提升格擋敵方攻擊減傷的機率',
  },
  crit_up: {
    key: 'crit_up',
    label: '暴擊提升',
    emoji: '💥',
    color: '#facc15',
    isDebuff: false,
    category: 'buff',
    description: '提升打出暴擊的機率',
  },
};
