import type { LoadoutPage } from '../types/battle';

/**
 * Three switchable preset loadout pages demonstrating iconic Pockie Ninja builds:
 * 1. Sunset + Liquor + Fire/Bomb/Rasengan/Chidori guaranteed `on_attack` burst (109% >= 100%, 606 / 900)
 * 2. Quickstep + Control/CC + Follow-up across 6 distinct authentic timings (336 / 900)
 * 3. Mist-Hide + Thundercloud + Counter/Sustain/Revive defense build (712 / 900)
 */
export const DEFAULT_LOADOUT_PAGES: readonly LoadoutPage[] = [
  {
    id: 1,
    name: '配置一・日落酒火爆發流',
    description:
      '開場展開日落並灌醉敵人，堆疊火球、炸彈、螺旋丸、千鳥達 109% 主攻必發，輔以引爆黏土與烈風掌連擊爆發。',
    skillIds: [
      'fire_sunset',
      'tool_liquor',
      'fire_fireball',
      'tool_bomb',
      'wind_rasengan',
      'lightning_chidori',
      'earth_detonating_clay',
      'wind_gale_palm',
    ],
  },
  {
    id: 2,
    name: '配置二・瞬步控場追擊流',
    description:
      '橫跨開場、攻擊前、敵行動前、攻擊、命中後、受擊時 6 種時機，以咒印瞬步銜接結晶之刃、怪力、大瀑布、落雷與奈落見術。',
    skillIds: [
      'seal_cursed_seal',
      'wind_quickstep',
      'water_giant_waterfall',
      'water_crystal_blade',
      'body_great_strength',
      'lightning_thunderfall',
      'illusion_death_mirage',
      'heal_pre_healing',
    ],
  },
  {
    id: 3,
    name: '配置三・雷雲反傷再生流',
    description:
      '霧隱與飛雷神雷雲構築持久結界，搭配靜電結界、土流壁、風沙陣反傷、八卦掌／查克拉手術刀耗藍壓制及創造再生復活防線。',
    skillIds: [
      'water_mist_hide',
      'lightning_flying_thunder_god',
      'lightning_static_field',
      'earth_mud_wall',
      'wind_windstorm_array',
      'body_eight_trigram_palm',
      'heal_chakra_blade',
      'heal_creation_rebirth',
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
