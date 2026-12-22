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

/** Total visual skill slots in the loadout bar (all 10 open). */
export const TOTAL_SKILL_SLOTS = 10;

/** Number of unlocked equippable skill slots in the demo. */
export const UNLOCKED_SKILL_SLOTS = 10;

/** Number of switchable loadout configuration pages. */
export const LOADOUT_PAGE_COUNT = 3;

/** Maximum combined chakra cost allowed across the 10 skill slots. */
export const MAX_LOADOUT_CHAKRA = 900;

/** Maximum turn count before timeout HP% tie-break resolution (official 100-action limit). */
export const MAX_BATTLE_TURNS = 100;

/** Official +3% per-school passive enhancement factor from xxrz.pockie.cc wiki. */
export const SCHOOL_PASSIVE_ENHANCEMENT = 0.03;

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
  'before_enemy_turn',
  'turn_start',
  'pre_attack',
  'on_attack',
  'before_hit',
  'on_hit',
  'on_crit',
  'on_damaged',
  'on_dodge',
  'on_block',
  'low_hp',
  'on_death',
] as const;

/** The 8 trigger timings used by the 40 authentic Pockie Ninja regular skills. */
export const AUTHENTIC_TIMINGS: readonly TriggerTiming[] = [
  'opening',
  'pre_attack',
  'before_enemy_turn',
  'on_attack',
  'before_hit',
  'on_hit',
  'on_damaged',
  'on_death',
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
  'drunk',
  'daze',
  'weak',
  'invincible',
  'double_chakra',
  'five_elem_seal',
  'dead_demon',
  'clay_bomb',
  'death_mirage',
  'bloodboil',
  'sunset',
  'mist_hide',
  'thundercloud',
  'eight_gates',
  'cursed_seal',
  'snared',
  'charm',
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
  before_enemy_turn: {
    key: 'before_enemy_turn',
    label: '敵人行動前',
    emoji: '🚧',
    color: '#0ea5e9',
    description: '敵人回合開始行動前觸發干擾、減速或控制',
    order: 1,
  },
  turn_start: {
    key: 'turn_start',
    label: '回合開始',
    emoji: '🌅',
    color: '#38bdf8',
    description: '自身回合持續效果結算後觸發',
    order: 2,
  },
  pre_attack: {
    key: 'pre_attack',
    label: '攻擊前',
    emoji: '⚡',
    color: '#fb923c',
    description: '自身主攻擊出招前觸發強化、淨化或突襲',
    order: 3,
  },
  on_attack: {
    key: 'on_attack',
    label: '自己攻擊時',
    emoji: '🗡️',
    color: '#ef4444',
    description: '代替普通攻擊出招；總機率 ≥ 100% 且查克拉足夠時必發技能',
    order: 4,
  },
  before_hit: {
    key: 'before_hit',
    label: '受擊前',
    emoji: '🛡️',
    color: '#8b5cf6',
    description: '即將受到敵方攻擊命中前觸發護盾、替身或土流壁反射',
    order: 5,
  },
  on_hit: {
    key: 'on_hit',
    label: '命中後',
    emoji: '🎯',
    color: '#10b981',
    description: '近戰主攻擊成功命中敵人後觸發追擊',
    order: 6,
  },
  on_crit: {
    key: 'on_crit',
    label: '暴擊時',
    emoji: '💥',
    color: '#eab308',
    description: '主攻擊打出暴擊（≥230%）後觸發追擊',
    order: 7,
  },
  on_damaged: {
    key: 'on_damaged',
    label: '受擊時',
    emoji: '💢',
    color: '#f43f5e',
    description: '受到敵方攻擊傷害後觸發反擊、護身或回復',
    order: 8,
  },
  on_dodge: {
    key: 'on_dodge',
    label: '閃避時',
    emoji: '💨',
    color: '#14b8a6',
    description: '成功閃避敵方攻擊時觸發反擊',
    order: 9,
  },
  on_block: {
    key: 'on_block',
    label: '格擋時',
    emoji: '🛡️',
    color: '#6366f1',
    description: '成功格擋敵方攻擊時觸發反擊',
    order: 10,
  },
  low_hp: {
    key: 'low_hp',
    label: '低血量時',
    emoji: '❤️‍🔥',
    color: '#dc2626',
    description: '生命比例低於門檻時緊急觸發（受每場次數上限限制）',
    order: 11,
  },
  on_death: {
    key: 'on_death',
    label: '死亡時',
    emoji: '✨',
    color: '#eab308',
    description: '受到致命傷害生命歸零時嘗試復活續戰',
    order: 12,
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
    description: '被寒冰封鎖跳過回合；下次受非火系攻擊必中且承受雙倍傷害並碎冰',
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
  drunk: {
    key: 'drunk',
    label: '酒醉',
    emoji: '🍶',
    color: '#d97706',
    isDebuff: true,
    category: 'debuff',
    description: '命中率降低 12%、暴擊率降低 3%，受到火系攻擊時會被點燃灼燒',
  },
  daze: {
    key: 'daze',
    label: '麻痺',
    emoji: '⚡',
    color: '#eab308',
    isDebuff: true,
    category: 'debuff',
    description: '受到雷電麻痺影響，下次行動延遲（每場最多承受 4 次）',
  },
  weak: {
    key: 'weak',
    label: '虛弱',
    emoji: '🥀',
    color: '#f97316',
    isDebuff: true,
    category: 'cc',
    description: '體力透支無法行動並跳過自身回合',
  },
  invincible: {
    key: 'invincible',
    label: '無敵',
    emoji: '✨',
    color: '#38bdf8',
    isDebuff: false,
    category: 'buff',
    description: '祈禱庇護狀態，免疫受到的攻擊傷害',
  },
  double_chakra: {
    key: 'double_chakra',
    label: '查克拉加倍',
    emoji: '☯️',
    color: '#6366f1',
    isDebuff: true,
    category: 'debuff',
    description: '八卦掌封穴效果，施放技能消耗的查克拉翻倍',
  },
  five_elem_seal: {
    key: 'five_elem_seal',
    label: '五行封印',
    emoji: '🔒',
    color: '#a855f7',
    isDebuff: true,
    category: 'debuff',
    description: '無法施放火、水、土、雷、風五系忍術',
  },
  dead_demon: {
    key: 'dead_demon',
    label: '屍鬼封盡',
    emoji: '💀',
    color: '#7e22ce',
    isDebuff: true,
    category: 'debuff',
    description: '造成的傷害與回復效果降低 70%',
  },
  clay_bomb: {
    key: 'clay_bomb',
    label: '起爆黏土',
    emoji: '💣',
    color: '#ca8a04',
    isDebuff: true,
    category: 'debuff',
    description: '記錄期間承受的實際傷害，結束時引爆造成等量傷害',
  },
  death_mirage: {
    key: 'death_mirage',
    label: '死司憑血',
    emoji: '👁️',
    color: '#ec4899',
    isDebuff: true,
    category: 'dot',
    description: '每回合行動前流失 6% 最大生命與 6% 最大查克拉，施放消耗查克拉技能後解除',
  },
  bloodboil: {
    key: 'bloodboil',
    label: '熱血',
    emoji: '❤️‍🔥',
    color: '#ef4444',
    isDebuff: false,
    category: 'buff',
    description: '技能發動率加成 +15%，但施放消耗查克拉的傷害技能時承受 20% 反噬',
  },
  sunset: {
    key: 'sunset',
    label: '落日',
    emoji: '🌅',
    color: '#f59e0b',
    isDebuff: false,
    category: 'buff',
    description: '結界效果：隨戰鬥時間提升五系忍術打出雙倍傷害的機率（最高 30%），與霧隱互斥',
  },
  mist_hide: {
    key: 'mist_hide',
    label: '霧隱',
    emoji: '🌫️',
    color: '#06b6d4',
    isDebuff: false,
    category: 'buff',
    description: '結界效果：雙方免疫灼燒點燃，並隨時間提升先制無效反擊機率（最高 35%），與落日互斥',
  },
  thundercloud: {
    key: 'thundercloud',
    label: '雷雲',
    emoji: '⛈️',
    color: '#facc15',
    isDebuff: true,
    category: 'dot',
    description: '飛雷神雷雲附身，每回合行動前降下雷擊造成 7% 最大生命傷害並嘗試附加麻痺',
  },
  eight_gates: {
    key: 'eight_gates',
    label: '八門遁甲',
    emoji: '🥋',
    color: '#16a34a',
    isDebuff: false,
    category: 'buff',
    description: '開啟八門提升速度，每門提升 10% 出手速度（最多 8 門）',
  },
  cursed_seal: {
    key: 'cursed_seal',
    label: '天之咒印',
    emoji: '🔯',
    color: '#9333ea',
    isDebuff: false,
    category: 'buff',
    description: '每損失 1% 生命提升 0.5% 攻擊力，且受到封印類負面狀態持續回合減半',
  },
  snared: {
    key: 'snared',
    label: '網縛',
    emoji: '🕸️',
    color: '#94a3b8',
    isDebuff: true,
    category: 'debuff',
    description: '閃避率降低 6%，持續至下次行動結束',
  },
  charm: {
    key: 'charm',
    label: '魅惑',
    emoji: '💗',
    color: '#f472b6',
    isDebuff: true,
    category: 'cc',
    description: '陷入魅惑無法行動並跳過回合，受到雷系傷害時解除',
  },
};
