import type { LoadoutPage } from '../types/battle';

/**
 * Three switchable preset loadout pages demonstrating distinct strategic builds:
 * 1. Guaranteed `on_attack` trigger stack (118% >= 100%) + pre_attack/on_crit/on_hit burst (483 / 580)
 * 2. Cross-timing reactive chain spanning 6 distinct trigger timings (458 / 580)
 * 3. Defensive water/earth/medical sustain & control build (573 / 580)
 */
export const DEFAULT_LOADOUT_PAGES: readonly LoadoutPage[] = [
  {
    id: 1,
    name: '配置一・烈焰必發流',
    description:
      '堆疊三個「自己攻擊時」忍術達 118% 必發（取代普攻），搭配攻擊前增傷與暴擊／命中連擊爆發。',
    skillIds: [
      'fire_ember_slash',
      'fire_phoenix_spiral',
      'lightning_arc_thrust',
      'taijutsu_crimson_surge',
      'lightning_flash_followup',
      'tool_venom_kunai',
    ],
  },
  {
    id: 2,
    name: '配置二・疾風反制連鎖',
    description:
      '橫跨回合開始、攻擊、命中、受擊、閃避與低血量 6 種時機，以加速閃避帶動反制與奪脈循環。',
    skillIds: [
      'wind_gale_step',
      'wind_razor_gust',
      'seal_karma_drain',
      'genjutsu_crimson_veil',
      'wind_phantom_riposte',
      'medical_spring_renewal',
    ],
  },
  {
    id: 3,
    name: '配置三・水土鐵壁回復',
    description:
      '開場水鏡護盾與格擋加成，配合冰凍控制、水土雙格擋反擊、回合淨化再生及低血量回生構築防線。',
    skillIds: [
      'water_mirror_barrier',
      'water_frost_prison',
      'water_tide_counter',
      'earth_quaking_counter',
      'medical_vital_mist',
      'medical_spring_renewal',
    ],
  },
];

/** Returns a deep copy of default loadout pages suitable for mutable UI state. */
export function cloneDefaultLoadoutPages(): LoadoutPage[] {
  return DEFAULT_LOADOUT_PAGES.map((page) => ({
    ...page,
    skillIds: [...page.skillIds],
  }));
}
