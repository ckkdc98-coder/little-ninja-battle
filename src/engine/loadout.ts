import type {
  ElementType,
  EstimatedLoadoutMetrics,
  LoadoutValidation,
  SkillDefinition,
  TimingProbabilitySummary,
  TriggerTiming,
} from '../types/battle';
import {
  ALL_TIMINGS,
  MAX_LOADOUT_CHAKRA,
  TIMING_META,
  TOTAL_SKILL_SLOTS,
  UNLOCKED_SKILL_SLOTS,
} from './constants';

export type SkillLookup =
  | ReadonlyMap<string, SkillDefinition>
  | Record<string, SkillDefinition>;

/**
 * Resolves a single skill ID from either a `Map` or plain `Record`.
 */
export function getSkillFromLookup(
  skillId: string,
  skillMap: SkillLookup,
): SkillDefinition | undefined {
  if ('get' in skillMap && typeof skillMap.get === 'function') {
    return skillMap.get(skillId);
  }
  return (skillMap as Record<string, SkillDefinition>)[skillId];
}

/**
 * Converts an array of `SkillDefinition`s into a fast lookup `Map`.
 */
export function createSkillMap(
  skills: readonly SkillDefinition[],
): Map<string, SkillDefinition> {
  const map = new Map<string, SkillDefinition>();
  for (const skill of skills) {
    map.set(skill.id, skill);
  }
  return map;
}

/**
 * Resolves an ordered list of skill IDs into `SkillDefinition[]`, skipping unknown IDs.
 */
export function resolveLoadoutSkills(
  skillIds: readonly string[],
  skillMap: SkillLookup,
): SkillDefinition[] {
  const resolved: SkillDefinition[] = [];
  for (const id of skillIds) {
    const skill = getSkillFromLookup(id, skillMap);
    if (skill) {
      resolved.push(skill);
    }
  }
  return resolved;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function computeEstimatedMetrics(
  skills: readonly SkillDefinition[],
): EstimatedLoadoutMetrics {
  let rawOffense = 0;
  let controlCount = 0;
  let rawSustain = 0;
  let rawDefense = 0;

  const distinctTimings = new Set<TriggerTiming>();
  const distinctElements: ElementType[] = [];
  const seenElements = new Set<ElementType>();

  for (const skill of skills) {
    distinctTimings.add(skill.timing);
    if (!seenElements.has(skill.element)) {
      seenElements.add(skill.element);
      distinctElements.push(skill.element);
    }

    const rateFactor = Math.min(1, Math.max(0.15, skill.triggerRate / 100));

    // Offense contribution: direct damage, max-HP ratio damage, bonus crit, offensive buffs/debuffs, DoT
    if (skill.damageMultiplier && skill.damageMultiplier > 0) {
      rawOffense += skill.damageMultiplier * 18 * rateFactor;
    }
    const targetMaxHpRatio =
      skill.targetMaxHpDamageRatio ??
      (skill.specialMechanic === 'great_strength' ? 0.07 : 0);
    if (targetMaxHpRatio > 0) {
      rawOffense += targetMaxHpRatio * 220 * rateFactor;
    }
    if (skill.bonusCritRate) {
      rawOffense += skill.bonusCritRate * 0.2 * rateFactor;
    }
    if (skill.bonusCritMultiplier) {
      rawOffense += skill.bonusCritMultiplier * 16 * rateFactor;
    }
    const recoilRatio =
      skill.recoilDamageRatio ??
      (skill.specialMechanic === 'rasengan' ? 0.3 : 0);
    if (recoilRatio > 0) {
      rawSustain -= recoilRatio * 8 * rateFactor;
    }

    const drainMaxRatio =
      skill.chakraDrainMaxRatio ??
      (skill.specialMechanic === 'chakra_blade'
        ? 0.15
        : skill.specialMechanic === 'earth_prison'
          ? 0.03
          : 0);
    const drainSteal =
      skill.chakraDrainSteal ?? skill.specialMechanic === 'earth_prison';

    let isControlSkill =
      skill.role === 'control' ||
      (skill.chakraDrain ?? 0) > 0 ||
      drainMaxRatio > 0;

    if (
      skill.specialMechanic === 'giant_waterfall' ||
      skill.specialMechanic === 'great_mud_river' ||
      skill.specialMechanic === 'earth_prison' ||
      skill.specialMechanic === 'sexy_technique' ||
      skill.specialMechanic === 'five_elem_seal' ||
      skill.specialMechanic === 'dead_demon' ||
      skill.specialMechanic === 'eight_trigram' ||
      skill.specialMechanic === 'snared' ||
      skill.specialMechanic === 'great_strength' ||
      skill.specialMechanic === 'crystal_blade'
    ) {
      isControlSkill = true;
    }

    if (
      skill.specialMechanic === 'detonating_clay' ||
      skill.specialMechanic === 'flying_thunder_god' ||
      skill.specialMechanic === 'quickstep'
    ) {
      rawOffense += 16 * rateFactor;
    }

    for (const status of skill.selfStatuses ?? []) {
      if (status.type === 'atk_up' || status.type === 'crit_up') {
        rawOffense += (status.magnitude * 0.35 + status.duration * 3) * rateFactor;
      }
      if (status.type === 'haste' || status.type === 'eight_gates') {
        rawOffense += Math.max(10, status.magnitude * 0.25) * rateFactor;
      }
      if (
        status.type === 'bloodboil' ||
        status.type === 'sunset' ||
        status.type === 'cursed_seal'
      ) {
        rawOffense += 14 * rateFactor;
      }
      if (status.type === 'regen') {
        rawSustain += (status.magnitude * status.duration * 0.14) * rateFactor;
      }
      if (status.type === 'dodge_up' || status.type === 'block_up') {
        rawDefense += (status.magnitude * 0.55 + status.duration * 4) * rateFactor;
      }
      if (status.type === 'invincible' || status.type === 'mist_hide') {
        rawDefense += 18 * rateFactor;
      }
    }

    for (const status of skill.targetStatuses ?? []) {
      const chanceFactor = Math.min(1, (status.chance ?? 100) / 100);
      if (
        status.type === 'burn' ||
        status.type === 'poison' ||
        status.type === 'bleed'
      ) {
        rawOffense +=
          status.magnitude * status.duration * 0.11 * rateFactor * chanceFactor;
      }
      if (
        status.type === 'death_mirage' ||
        status.type === 'thundercloud' ||
        status.type === 'clay_bomb' ||
        status.type === 'drunk'
      ) {
        rawOffense += 14 * rateFactor * chanceFactor;
      }
      if (status.type === 'def_down') {
        rawOffense += status.magnitude * 0.4 * rateFactor * chanceFactor;
      }
      if (
        status.type === 'stun' ||
        status.type === 'freeze' ||
        status.type === 'seal' ||
        status.type === 'slow' ||
        status.type === 'daze' ||
        status.type === 'charm' ||
        status.type === 'five_elem_seal' ||
        status.type === 'dead_demon' ||
        status.type === 'double_chakra' ||
        status.type === 'snared'
      ) {
        isControlSkill = true;
        rawDefense += 8 * rateFactor * chanceFactor;
      }
    }

    if (isControlSkill) {
      controlCount += 1;
    }

    // Sustain contribution: heals, missing-HP heals, lifesteal, chakra recovery/steal, debuff cleanse, revival
    if (skill.healAmount) {
      rawSustain += skill.healAmount * 0.12 * rateFactor;
    }
    const healMaxHpRatio =
      skill.healMaxHpRatio ??
      (skill.specialMechanic === 'pre_healing' ? 0.06 : 0);
    if (healMaxHpRatio > 0) {
      rawSustain += healMaxHpRatio * 190 * rateFactor;
    }
    const healMissingRatio =
      skill.healMissingHpRatio ??
      (skill.specialMechanic === 'mystical_palm' ? 0.11 : 0);
    if (healMissingRatio > 0) {
      rawSustain += healMissingRatio * 180 * rateFactor;
    }
    const lifestealRatio =
      skill.lifestealRatio ??
      (skill.specialMechanic === 'assassinate' ? 0.5 : 0);
    if (lifestealRatio > 0) {
      rawSustain +=
        lifestealRatio * (skill.damageMultiplier || 1) * 28 * rateFactor;
    }
    if (skill.chakraRestore) {
      rawSustain += skill.chakraRestore * 0.12 * rateFactor;
    }
    if (drainMaxRatio > 0) {
      rawOffense += drainMaxRatio * 80 * rateFactor;
      if (drainSteal) {
        rawSustain += drainMaxRatio * 120 * rateFactor;
      }
    }
    if (
      skill.cleanseDebuffs ||
      skill.specialMechanic === 'tailed_beast_heart' ||
      skill.specialMechanic === 'mystical_palm' ||
      skill.specialMechanic === 'pre_healing'
    ) {
      rawSustain += 14 * rateFactor;
    }
    if (
      skill.timing === 'on_death' ||
      skill.specialMechanic === 'creation_rebirth'
    ) {
      rawSustain += 22 * rateFactor;
      rawDefense += 14 * rateFactor;
    }

    // Defense contribution: shields & reactive counter/survival timings
    if (skill.shieldAmount) {
      rawDefense += skill.shieldAmount * 0.13 * rateFactor;
    }
    const shieldMaxHpRatio =
      skill.shieldMaxHpRatio ??
      (skill.specialMechanic === 'static_field' ? 0.18 : 0);
    if (shieldMaxHpRatio > 0) {
      rawDefense += shieldMaxHpRatio * 200 * rateFactor;
    }
    if (
      skill.timing === 'before_hit' ||
      skill.timing === 'before_enemy_turn' ||
      skill.timing === 'on_damaged' ||
      skill.timing === 'on_dodge' ||
      skill.timing === 'on_block' ||
      skill.timing === 'low_hp'
    ) {
      rawDefense += 10 * rateFactor;
    }
  }

  return {
    offenseScore: clampScore(rawOffense),
    controlCount,
    sustainScore: clampScore(rawSustain),
    defenseScore: clampScore(rawDefense),
    timingDiversity: distinctTimings.size,
    elements: distinctElements,
  };
}

/**
 * Validates an equipped skill loadout against slot capacity, uniqueness,
 * skill existence, and chakra budget, while computing per-timing trigger probabilities.
 */
export function validateLoadout(
  skillIds: readonly string[],
  skillMap: SkillLookup,
): LoadoutValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  const equippedCount = skillIds.length;
  if (equippedCount === 0) {
    errors.push('請至少裝備 1 個技能才可開始戰鬥。');
  } else if (equippedCount > UNLOCKED_SKILL_SLOTS) {
    errors.push(
      `最多只能裝備 ${UNLOCKED_SKILL_SLOTS} 個技能（總槽位 ${UNLOCKED_SKILL_SLOTS}/${TOTAL_SKILL_SLOTS}），目前已選擇 ${equippedCount} 個。`,
    );
  }

  const seenIds = new Set<string>();
  const duplicateIds: string[] = [];
  const unknownIds: string[] = [];
  const resolvedAll: SkillDefinition[] = [];
  const uniqueResolved: SkillDefinition[] = [];

  for (const id of skillIds) {
    const skill = getSkillFromLookup(id, skillMap);
    if (!skill) {
      if (!unknownIds.includes(id)) {
        unknownIds.push(id);
      }
      continue;
    }

    resolvedAll.push(skill);

    if (seenIds.has(id)) {
      if (!duplicateIds.includes(skill.name)) {
        duplicateIds.push(skill.name);
      }
    } else {
      seenIds.add(id);
      uniqueResolved.push(skill);
    }
  }

  if (unknownIds.length > 0) {
    errors.push(`存在無效或未知的技能 ID：${unknownIds.join('、')}。`);
  }

  if (duplicateIds.length > 0) {
    errors.push(`同一技能不可重複裝備：${duplicateIds.join('、')}。`);
  }

  const totalChakraCost = resolvedAll.reduce(
    (sum, skill) => sum + Math.max(0, skill.chakraCost),
    0,
  );
  const isOverBudget = totalChakraCost > MAX_LOADOUT_CHAKRA;

  if (isOverBudget) {
    const excess = totalChakraCost - MAX_LOADOUT_CHAKRA;
    errors.push(
      `查克拉配置超支（${totalChakraCost} / ${MAX_LOADOUT_CHAKRA}），超出 ${excess} 點，請卸下或更換低消耗技能！`,
    );
  }

  // Group unique valid equipped skills by trigger timing
  const byTiming = new Map<TriggerTiming, SkillDefinition[]>();
  for (const timing of ALL_TIMINGS) {
    byTiming.set(timing, []);
  }
  for (const skill of uniqueResolved) {
    byTiming.get(skill.timing)?.push(skill);
  }

  const timingBreakdown: TimingProbabilitySummary[] = [];
  for (const timing of ALL_TIMINGS) {
    const group = byTiming.get(timing) ?? [];
    if (group.length === 0 && timing !== 'on_attack') {
      continue;
    }
    const totalTriggerRate = group.reduce((sum, s) => sum + s.triggerRate, 0);
    const groupChakra = group.reduce((sum, s) => sum + s.chakraCost, 0);
    const isGuaranteed =
      timing === 'on_attack' ? totalTriggerRate >= 100 : totalTriggerRate >= 100;

    timingBreakdown.push({
      timing,
      label: TIMING_META[timing].label,
      skillCount: group.length,
      totalTriggerRate,
      isGuaranteed,
      totalChakraCost: groupChakra,
    });
  }

  const onAttackSummary = timingBreakdown.find((t) => t.timing === 'on_attack');
  const onAttackTotalRate = onAttackSummary?.totalTriggerRate ?? 0;
  const onAttackGuaranteed = onAttackTotalRate >= 100;

  if (uniqueResolved.length > 0) {
    if (onAttackTotalRate === 0) {
      warnings.push('尚未配置「自己攻擊時」技能，主行動將只會發動普通攻擊。');
    } else if (onAttackTotalRate < 100) {
      warnings.push(
        `「自己攻擊時」機率總和為 ${onAttackTotalRate}%（未達 100%），仍有 ${100 - onAttackTotalRate}% 機率發動普通攻擊。`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    totalChakraCost,
    maxChakraBudget: MAX_LOADOUT_CHAKRA,
    isOverBudget,
    equippedCount,
    unlockedSlots: UNLOCKED_SKILL_SLOTS,
    totalSlots: TOTAL_SKILL_SLOTS,
    timingBreakdown,
    onAttackTotalRate,
    onAttackGuaranteed,
    estimatedMetrics: computeEstimatedMetrics(uniqueResolved),
  };
}
